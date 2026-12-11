import crypto from 'node:crypto';
import { and, eq, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbTx } from '../config/db';
import { env, MIN_PAYABLE_AMOUNT } from '../config/env';
import { orderItems, orders, type Order } from '../config/schema/commerce';
import { issuedTickets, payments, ticketBookings } from '../config/schema/products';
import { markPoolBookingCancelledForOrder } from '../utils/transaction.helper';
import { AppError } from '../utils/app-error';
import { addMinutes, localDateKey } from '../utils/date.helper';
import {
  formatRupiah,
  issueTicketsIdempotently,
  lockAndPriceOrderItem,
  releaseInventoryForOrder,
  reserveInventoryForOrder,
  reserveScheduleCapacity,
  loadScheduleCapacity,
  toRupiah,
  ORDER_ITEM_KINDS,
} from '../utils/transaction.helper';
import { createNotification, recordAuditLog } from './activity.service';

/* -------------------------------------------------------------------------- */
/*                                    Schema                                  */
/* -------------------------------------------------------------------------- */

export const createOrderSchema = z.object({
  // Sewa kolam penuh wajib lewat pengajuan + persetujuan admin.
  itemKind: z.enum(ORDER_ITEM_KINDS).refine((kind) => kind === 'ticket', {
    message: 'Checkout publik hanya untuk tiket; sewa kolam melalui pengajuan admin',
  }),
  itemId: z.string().uuid('ID item tidak valid'),
  scheduleId: z.string().uuid('scheduleId wajib berupa UUID jadwal'),
  visitDate: z.string().datetime({ offset: true }),
  quantity: z.coerce.number().int().min(1, 'Jumlah minimal 1').max(100),
  notes: z.string().trim().max(500).optional(),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const createSnapTokenSchema = z.object({
  orderId: z.string().uuid('orderId tidak valid'),
});

export const midtransWebhookSchema = z.object({
  order_id: z.string().min(1),
  status_code: z.string().min(1),
  gross_amount: z.string().min(1),
  signature_key: z.string().min(1),
  transaction_status: z.string().min(1),
  fraud_status: z.string().optional(),
  transaction_id: z.string().optional(),
  payment_type: z.string().optional(),
});

export type MidtransWebhookPayload = z.infer<typeof midtransWebhookSchema>;

export interface MidtransConfig {
  serverKey: string;
  signatureSecret: string;
  isProduction: boolean;
}

export type PaymentMethod = 'cash' | 'bank_transfer' | 'e_wallet' | 'card';

/** Channel pembayaran yang dikirim ke Snap (dari `MIDTRANS_ENABLED_PAYMENTS`). */
const enabledPayments = env.MIDTRANS_ENABLED_PAYMENTS.split(',')
  .map((value) => value.trim())
  .filter(Boolean);

/** Ubah ZodError menjadi AppError 400 dengan pesan bahasa Indonesia. */
export function parseOrThrow<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const message = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
      .join('; ');
    throw new AppError(400, 'VALIDATION_ERROR', message);
  }
  return result.data;
}

export function mapMidtransPaymentType(paymentType: string | undefined): PaymentMethod | null {
  if (!paymentType) return null;
  const value = paymentType.toLowerCase();

  if (value === 'credit_card') return 'card';
  if (value.startsWith('bank_transfer') || value === 'echannel' || value === 'cstore') {
    return 'bank_transfer';
  }
  if (value === 'qris' || value === 'gopay' || value === 'shopeepay' || value === 'akulaku') {
    return 'e_wallet';
  }
  return null;
}

function toMinorUnits(raw: string): number {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(raw.trim());
  if (!match) {
    throw new AppError(400, 'INVALID_WEBHOOK_AMOUNT', 'Format gross_amount webhook tidak valid');
  }
  const units = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(units)) {
    throw new AppError(400, 'INVALID_WEBHOOK_AMOUNT', 'Nilai gross_amount webhook di luar batas');
  }
  return units;
}

function generateOrderCode(): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `ORD-${date}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

export function orderExpiryDate(from = new Date()): Date {
  return addMinutes(from, env.ORDER_EXPIRY_MINUTES);
}

/**
 * Kapasitas sesi untuk sewa kolam. Satu order sewa mengunci SELURUH kolam pada
 * sesi tersebut (bukan hanya jumlah peserta).
 */
function scheduleCapacity(tx: DbTx, scheduleId: string): Promise<number> {
  return loadScheduleCapacity(tx, scheduleId);
}

/* -------------------------------------------------------------------------- */
/*                                Checkout                                    */
/* -------------------------------------------------------------------------- */

/**
 * Fase 3: kuota jadwal & stok tiket DIPESAN saat checkout (atomik), bukan saat
 * webhook. `expiresAt` menentukan kapan reservasi dilepas otomatis.
 */
export async function createOrder(userId: string, rawInput: unknown) {
  const input = parseOrThrow(createOrderSchema, rawInput);

  const created = await db.transaction(async (tx) => {
    const priced = await lockAndPriceOrderItem(tx, {
      orderType: input.itemKind,
      itemId: input.itemId,
      scheduleId: input.scheduleId,
      visitDate: input.visitDate,
      quantity: input.quantity,
    });

    if (priced.totalAmount < MIN_PAYABLE_AMOUNT) {
      throw new AppError(
        409,
        'ORDER_NOT_PAYABLE',
        'Total pesanan Rp0. Sesi ini tidak dapat dibeli lewat pembayaran online.',
      );
    }

    // Saat checkout sewa kolam, SELURUH kapasitas sesi yang dipesan sehingga
    // sisa kuotanya tidak bisa dibeli orang lain sebagai tiket.
    const reserveQuantity =
      priced.orderType === 'pool_rental'
        ? await scheduleCapacity(tx, priced.scheduleId)
        : priced.quantity;

    await reserveInventoryForOrder(tx, {
      orderType: priced.orderType,
      scheduleId: priced.scheduleId,
      ticketId: priced.ticketId,
      quantity: reserveQuantity,
    });

    const orderCode = generateOrderCode();
    const visitDay = localDateKey(new Date(input.visitDate));

    const [order] = await tx
      .insert(orders)
      .values({
        orderCode,
        userId,
        status: 'pending_payment',
        itemKind: priced.orderType,
        itemId: input.itemId,
        itemName: priced.itemName,
        quantity: priced.quantity,
        unitPrice: formatRupiah(priced.unitPrice),
        totalAmount: formatRupiah(priced.totalAmount),
        scheduleId: priced.scheduleId,
        visitDate: visitDay,
        notes: input.notes ?? null,
        inventoryReserved: true,
        expiresAt: orderExpiryDate(),
      })
      .returning();

    if (!order) {
      throw new AppError(500, 'ORDER_CREATE_FAILED', 'Gagal membuat pesanan');
    }

    // Buku besar tiket (mekanisme lama) dibuat sekarang agar penerbitan tiket
    // saat pembayaran tetap memakai jalur idempoten yang sudah teruji.
    const [booking] = await tx
      .insert(ticketBookings)
      .values({
        bookingCode: `BKG-${orderCode.slice(4)}`,
        userId,
        orderType: priced.orderType,
        ticketId: priced.ticketId,
        // `ticket_bookings.schedule_id` bertipe uuid, tetapi untuk sewa kolam
        // jadwal resminya tetap disimpan di `orders.schedule_id`.
        scheduleId: null,
        orderId: order.id,
        visitDate: new Date(input.visitDate),
        quantity: priced.quantity,
        unitPrice: formatRupiah(priced.unitPrice),
        totalAmount: formatRupiah(priced.totalAmount),
        // Kuota sudah dipesan saat checkout; penanda ini berarti "reservasi aktif".
        inventoryDeducted: true,
        status: 'pending',
      })
      .returning();

    if (!booking) {
      throw new AppError(500, 'BOOKING_CREATE_FAILED', 'Gagal membuat data booking');
    }

    const [payment] = await tx
      .insert(payments)
      .values({
        bookingId: booking.id,
        // `payments.order_id` (varchar) berisi order code; relasi uuid ada di `order_ref`.
        orderId: orderCode,
        orderRef: order.id,
        amount: order.totalAmount,
        method: 'e_wallet',
        status: 'pending',
      })
      .returning();

    if (!payment) {
      throw new AppError(500, 'PAYMENT_CREATE_FAILED', 'Gagal membuat data pembayaran');
    }

    await tx.insert(orderItems).values({
      orderId: order.id,
      itemKind: priced.orderType,
      itemId: input.itemId,
      itemName: priced.itemName,
      quantity: priced.quantity,
      unitPrice: formatRupiah(priced.unitPrice),
      lineTotal: formatRupiah(priced.totalAmount),
      status: 'pending',
      ticketBookingId: booking.id,
    });

    await createNotification(tx, {
      userId,
      type: 'order',
      title: 'Pesanan dibuat',
      body: `${priced.itemName} · ${order.quantity} × Rp${priced.unitPrice.toLocaleString('id-ID')}. Selesaikan pembayaran sebelum ${formatWib(order.expiresAt)}.`,
      referenceId: order.orderCode,
      data: { orderId: order.id },
    });

    return { order, payment, booking };
  });

  return created;
}

export const cancelMyOrderSchema = z.object({
  reason: z.string().trim().max(300, 'Alasan maksimal 300 karakter').optional(),
});

/**
 * Pembatalan oleh pelanggan: hanya order yang masih menunggu pembayaran.
 * Stok/kuota dikembalikan, tiket yang belum terbit tidak akan dibuat.
 */
export async function cancelMyOrder(userId: string, orderId: string, rawInput: unknown) {
  const { reason } = parseOrThrow(cancelMyOrderSchema, rawInput ?? {});

  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .for('update');

    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Pesanan tidak ditemukan');
    }
    if (order.status !== 'pending_payment') {
      throw new AppError(
        409,
        'ORDER_NOT_CANCELLABLE',
        'Hanya pesanan yang belum dibayar yang dapat dibatalkan sendiri',
      );
    }

    if (order.inventoryReserved) {
      await releaseInventoryForOrder(tx, {
        orderType: order.itemKind,
        scheduleId: order.scheduleId,
        ticketId: order.itemKind === 'ticket' ? order.itemId : null,
        quantity: order.quantity,
        orderId: order.id,
      });
    }
    await markPoolBookingCancelledForOrder(tx, order.id);

    await tx
      .update(orders)
      .set({ status: 'cancelled', inventoryReserved: false, updatedAt: new Date() })
      .where(eq(orders.id, order.id));

    await tx
      .update(payments)
      .set({ status: 'failed', updatedAt: new Date() })
      .where(eq(payments.orderRef, order.id));

    const bookings = await tx
      .select({ id: ticketBookings.id })
      .from(ticketBookings)
      .where(eq(ticketBookings.orderId, order.id));

    if (bookings.length > 0) {
      const ids = bookings.map((row) => row.id);
      await tx
        .update(issuedTickets)
        .set({ status: 'cancelled' })
        .where(and(inArray(issuedTickets.bookingId, ids), eq(issuedTickets.status, 'unused')));
      await tx
        .update(ticketBookings)
        .set({ status: 'cancelled', inventoryDeducted: false })
        .where(inArray(ticketBookings.id, ids));
    }

    await tx.update(orderItems).set({ status: 'cancelled' }).where(eq(orderItems.orderId, order.id));

    await recordAuditLog(tx, {
      actorId: userId,
      action: 'order.cancel_by_customer',
      entity: 'orders',
      entityId: order.id,
      metadata: { orderCode: order.orderCode, reason: reason ?? null },
    });

    await createNotification(tx, {
      userId,
      type: 'order',
      title: 'Pesanan dibatalkan',
      body: `Pesanan ${order.orderCode} berhasil dibatalkan${reason ? `: ${reason}` : '.'}`,
      referenceId: order.orderCode,
      data: { orderId: order.id },
    });

    return { id: order.id, orderCode: order.orderCode, status: 'cancelled' as const };
  });
}

function formatWib(date: Date): string {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: env.APP_TIMEZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export { formatWib, toMinorUnits, generateOrderCode };

/* -------------------------------------------------------------------------- */
/*                                Midtrans Snap                               */
/* -------------------------------------------------------------------------- */

/** Token Snap dianggap basi lebih awal dari expiry charge agar tidak dipakai ulang. */
const SNAP_TOKEN_TTL_MINUTES = 15;

export async function createSnapToken(
  userId: string,
  userEmail: string,
  orderId: string,
  config: MidtransConfig,
) {
  if (!config.serverKey) {
    throw new AppError(
      500,
      'MIDTRANS_CONFIG_MISSING',
      'Midtrans belum dikonfigurasi. Hubungi administrator.',
    );
  }

  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .limit(1);

    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Pesanan tidak ditemukan');
    }
    if (order.status === 'paid' || order.status === 'completed') {
      throw new AppError(409, 'ORDER_ALREADY_PAID', 'Pesanan sudah dibayar');
    }
    if (order.status === 'cancelled' || order.status === 'expired') {
      throw new AppError(409, 'ORDER_NOT_PAYABLE', 'Pesanan sudah dibatalkan atau kedaluwarsa');
    }
    if (isOrderExpired(order)) {
      await expireOrderInTransaction(tx, order);
      throw new AppError(409, 'ORDER_EXPIRED', 'Batas waktu pembayaran sudah lewat');
    }
    if (toRupiah(order.totalAmount) < MIN_PAYABLE_AMOUNT) {
      throw new AppError(400, 'ORDER_NOT_PAYABLE', 'Pesanan ini tidak memerlukan pembayaran');
    }

    const [payment] = await tx
      .select()
      .from(payments)
      .where(eq(payments.orderRef, order.id))
      .for('update');

    if (!payment) {
      throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Data pembayaran tidak ditemukan');
    }
    if (payment.status === 'paid') {
      throw new AppError(409, 'ORDER_ALREADY_PAID', 'Pesanan sudah dibayar');
    }

    const tokenStillValid =
      payment.snapToken &&
      payment.snapTokenExpiresAt &&
      payment.snapTokenExpiresAt.getTime() > Date.now();

    if (tokenStillValid) {
      return {
        orderId: order.orderCode,
        token: payment.snapToken,
        redirectUrl: payment.redirectUrl,
        amount: payment.amount,
        expiresAt: order.expiresAt,
      };
    }

    const baseUrl = config.isProduction
      ? 'https://app.midtrans.com'
      : 'https://app.sandbox.midtrans.com';
    const authorization = Buffer.from(`${config.serverKey}:`).toString('base64');

    const grossAmount = toRupiah(order.totalAmount);
    const unitPrice = toRupiah(order.unitPrice);
    // Midtrans menolak bila jumlah item_details tidak sama dengan gross_amount.
    // Harga satuan disimpan 2 desimal, jadi total (sudah dibulatkan) bisa beda
    // dari unitPrice x quantity. Tambahkan baris penyesuaian agar selalu sama.
    const itemDetails: Array<{ id: string; name: string; price: number; quantity: number }> = [
      {
        id: order.itemId,
        name: order.itemName.slice(0, 50),
        price: unitPrice,
        quantity: order.quantity,
      },
    ];
    const remainder = grossAmount - unitPrice * order.quantity;
    // Midtrans tidak menerima item detail dengan harga negatif.
    // Hanya tambahkan baris penyesuaian bila sisa pembulatan positif.
    if (remainder > 0) {
      itemDetails.push({
        id: 'adjustment',
        name: 'Penyesuaian pembulatan',
        price: remainder,
        quantity: 1,
      });
    } else if (remainder < 0) {
      // Jika satuan x qty lebih besar dari total, kurangi qty pada item utama
      // agar total item_details selalu sama dengan gross_amount.
      itemDetails[0].quantity = Math.max(1, Math.floor(grossAmount / unitPrice));
    }

    let responseBody: { token?: string; redirect_url?: string; error_messages?: string[] };

    try {
      const response = await fetch(`${baseUrl}/snap/v1/transactions`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Basic ${authorization}`,
        },
        body: JSON.stringify({
          transaction_details: {
            order_id: order.orderCode,
            gross_amount: grossAmount,
          },
          item_details: itemDetails,
          customer_details: { email: userEmail },
          // Tanpa daftar ini, merchant yang belum mengatur channel di dashboard
          // diarahkan ke halaman Snap kosong ("No payment channels available").
          ...(enabledPayments.length > 0 ? { enabled_payments: enabledPayments } : {}),
          expiry: {
            unit: 'minutes',
            duration: Math.max(1, Math.round((order.expiresAt.getTime() - Date.now()) / 60_000)),
          },
          callbacks: { finish: `${env.APP_FRONTEND_URL}/orders/${order.id}` },
        }),
        signal: AbortSignal.timeout(10_000),
      });

      // Kalau kredensial salah, Midtrans membalas 401 TANPA body JSON sehingga
      // response.json() akan melempar error. Tangani statusnya lebih dulu agar
      // pesannya jelas: ini masalah konfigurasi server, bukan pesanan pelanggan.
      const rawText = await response.text();
      try {
        responseBody = rawText ? (JSON.parse(rawText) as typeof responseBody) : {};
      } catch {
        responseBody = {};
      }

      if (response.status === 401 || response.status === 403) {
        throw new AppError(
          500,
          'MIDTRANS_CONFIG_MISSING',
          'Server key Midtrans tidak valid. Isi MIDTRANS_SERVER_KEY dengan Server Key dari dashboard Midtrans (lihat .env.example).',
        );
      }

      if (!response.ok || typeof responseBody.token !== 'string') {
        const detail =
          responseBody.error_messages?.join(', ') ||
          rawText.slice(0, 200) ||
          `HTTP ${response.status}`;
        throw new AppError(
          502,
          'MIDTRANS_ERROR',
          `Gagal membuat token pembayaran: ${detail}`,
        );
      }
    } catch (error) {
      // AppError yang sudah informatif diteruskan apa adanya.
      if (error instanceof AppError) throw error;
      throw new AppError(
        502,
        'MIDTRANS_ERROR',
        `Gagal menghubungi Midtrans: ${error instanceof Error ? error.message : 'tidak diketahui'}`,
      );
    }

    const [updated] = await tx
      .update(payments)
      .set({
        snapToken: responseBody.token,
        snapTokenExpiresAt: addMinutes(new Date(), SNAP_TOKEN_TTL_MINUTES),
        redirectUrl: responseBody.redirect_url ?? null,
        updatedAt: new Date(),
      })
      .where(eq(payments.id, payment.id))
      .returning();

    if (!updated) {
      throw new AppError(500, 'PAYMENT_UPDATE_FAILED', 'Gagal menyimpan token pembayaran');
    }

    return {
      orderId: order.orderCode,
      token: updated.snapToken,
      redirectUrl: updated.redirectUrl,
      amount: updated.amount,
      expiresAt: order.expiresAt,
    };
  });
}

/* -------------------------------------------------------------------------- */
/*                                  Expiry                                    */
/* -------------------------------------------------------------------------- */

export function isOrderExpired(order: Pick<Order, 'expiresAt'>, now = new Date()): boolean {
  return order.expiresAt.getTime() <= now.getTime();
}

/**
 * Lepas reservasi kuota dan tandai order + pembayaran + tiket sebagai kedaluwarsa.
 * Idempotent: hanya berjalan bila order masih `pending_payment`.
 */
export async function expireOrderInTransaction(tx: DbTx, order: Order): Promise<boolean> {
  if (order.status !== 'pending_payment') return false;

  await releaseInventoryForOrder(tx, {
    orderType: order.itemKind,
    scheduleId: order.scheduleId,
    ticketId: resolveTicketId(order),
    quantity: order.quantity,
    orderId: order.id,
  });

  await tx
    .update(orders)
    .set({ status: 'expired', inventoryReserved: false, updatedAt: new Date() })
    .where(eq(orders.id, order.id));

  await tx
    .update(payments)
    .set({ status: 'expired', updatedAt: new Date() })
    .where(eq(payments.orderRef, order.id));

  await tx
    .update(ticketBookings)
    .set({ status: 'expired', inventoryDeducted: false })
    .where(eq(ticketBookings.orderId, order.id));

  await markPoolBookingCancelledForOrder(tx, order.id);

  await tx
    .update(orderItems)
    .set({ status: 'expired' })
    .where(eq(orderItems.orderId, order.id));

  await createNotification(tx, {
    userId: order.userId,
    type: 'payment',
    title: 'Pesanan kedaluwarsa',
    body: `Pesanan ${order.orderCode} tidak dibayar dalam ${env.ORDER_EXPIRY_MINUTES} menit sehingga dibatalkan otomatis.`,
    referenceId: order.orderCode,
    data: { orderId: order.id },
  });

  return true;
}

/** Job berkala: sapu order pending yang lewat `expiresAt`. */
export async function expireStaleOrders(limit = 200): Promise<number> {
  const stale = await db
    .select()
    .from(orders)
    .where(and(eq(orders.status, 'pending_payment'), lte(orders.expiresAt, new Date())))
    .limit(limit);

  let expired = 0;
  for (const candidate of stale) {
    try {
      await db.transaction(async (tx) => {
        const [locked] = await tx
          .select()
          .from(orders)
          .where(eq(orders.id, candidate.id))
          .for('update');
        if (!locked) return;
        if (await expireOrderInTransaction(tx, locked)) expired += 1;
      });
    } catch (error) {
      console.error(`[job] gagal memproses kedaluwarsa order ${candidate.id}:`, error);
    }
  }
  return expired;
}

/** Job berkala: tiket yang lewat hari kunjungan menjadi `expired`. */
export async function expireStaleTickets(limit = 500): Promise<number> {
  const today = localDateKey(new Date());

  const stale = await db
    .select({ id: issuedTickets.id })
    .from(issuedTickets)
    .where(
      and(
        eq(issuedTickets.status, 'unused'),
        sql`${issuedTickets.visitDate} is not null`,
        sql`${issuedTickets.visitDate} < ${today}`,
      ),
    )
    .limit(limit);

  if (stale.length === 0) return 0;

  const updated = await db
    .update(issuedTickets)
    .set({ status: 'expired' })
    .where(
      and(
        inArray(
          issuedTickets.id,
          stale.map((row) => row.id),
        ),
        eq(issuedTickets.status, 'unused'),
      ),
    )
    .returning({ id: issuedTickets.id });

  return updated.length;
}

/** Tiket order ini berupa `itemId` langsung; tidak perlu query tambahan. */
function resolveTicketId(order: Order): string | null {
  return order.itemKind === 'ticket' ? order.itemId : null;
}

/* -------------------------------------------------------------------------- */
/*                                  Webhook                                   */
/* -------------------------------------------------------------------------- */

export function verifyMidtransSignature(
  payload: MidtransWebhookPayload,
  config: MidtransConfig,
): boolean {
  const signature = payload.signature_key.trim();
  if (!/^[a-f0-9]{128}$/i.test(signature)) return false;

  const expected = crypto
    .createHash('sha512')
    .update(
      `${payload.order_id}${payload.status_code}${payload.gross_amount}${config.signatureSecret}`,
    )
    .digest();

  const actual = Buffer.from(signature, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

const FINAL_NON_PAID_PAYMENT_STATUSES: string[] = ['expired', 'failed', 'refunded'];
const INVENTORY_ALREADY_RELEASED: string[] = ['cancelled', 'expired', 'refunded'];

export interface WebhookResult {
  idempotent: boolean;
  orderStatus: string;
  paymentStatus: string;
  issuedTicketsCount: number;
  needsRefund?: boolean;
  message?: string;
}

/**
 * Semua keadaan yang mungkin terjadi di webhook selalu dibalas 2xx (kecuali
 * signature/nominal tidak valid) supaya Midtrans berhenti mengulang notifikasi.
 * Uang yang sudah masuk tetapi pesanan tidak bisa dipenuhi ditandai `needsRefund`.
 */
export async function handleMidtransWebhook(
  rawPayload: unknown,
  config: MidtransConfig,
): Promise<WebhookResult> {
  const payload = parseOrThrow(midtransWebhookSchema, rawPayload);

  if (!config.signatureSecret) {
    throw new AppError(
      500,
      'MIDTRANS_CONFIG_MISSING',
      'Midtrans belum dikonfigurasi',
    );
  }
  if (!verifyMidtransSignature(payload, config)) {
    throw new AppError(401, 'INVALID_SIGNATURE', 'Signature notifikasi Midtrans tidak valid');
  }

  return db.transaction(async (tx) => {
    const [payment] = await tx
      .select()
      .from(payments)
      .where(eq(payments.orderId, payload.order_id))
      .for('update');

    if (!payment) {
      throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Data pembayaran tidak ditemukan');
    }

    if (toMinorUnits(payload.gross_amount) !== toMinorUnits(payment.amount)) {
      throw new AppError(409, 'PAYMENT_AMOUNT_MISMATCH', 'Nominal notifikasi tidak cocok');
    }

    const [order] = payment.orderRef
      ? await tx.select().from(orders).where(eq(orders.id, payment.orderRef)).for('update')
      : [];

    const status = payload.transaction_status.toLowerCase();
    const fraud = payload.fraud_status?.toLowerCase();

    const successful =
      payload.status_code === '200' &&
      (status === 'settlement' || (status === 'capture' && (!fraud || fraud === 'accept')));
    const failed =
      status === 'deny' ||
      status === 'cancel' ||
      status === 'failure' ||
      (status === 'capture' && fraud === 'deny');
    const expired = status === 'expire';
    const refunded =
      status === 'refund' ||
      status === 'partial_refund' ||
      status === 'chargeback' ||
      status === 'partial_chargeback';

    // Refund harus diproses lebih dulu: saat itu payment masih `paid`.
    if (refunded) {
      if (payment.status === 'refunded') {
        return idempotentResult(payment.status, order?.status ?? 'unknown');
      }
      if (order && !INVENTORY_ALREADY_RELEASED.includes(order.status)) {
        await releaseInventoryForOrder(tx, {
          orderType: order.itemKind,
          scheduleId: order.scheduleId,
          ticketId: order.itemKind === 'ticket' ? order.itemId : null,
          quantity: order.quantity,
          orderId: order.id,
        });
        await markPoolBookingCancelledForOrder(tx, order.id);
      }
      await tx
        .update(issuedTickets)
        .set({ status: 'cancelled' })
        .where(
          and(eq(issuedTickets.bookingId, payment.bookingId), eq(issuedTickets.status, 'unused')),
        );
      await tx
        .update(payments)
        .set({
          status: 'refunded',
          providerRef: payload.transaction_id ?? payment.providerRef,
          updatedAt: new Date(),
        })
        .where(eq(payments.id, payment.id));
      await markOrderAndBooking(tx, order, payment.bookingId, 'refunded', 'cancelled');
      await notifyUser(tx, order, 'Pesanan direfund', 'Dana pesanan Anda dikembalikan.');
      return {
        idempotent: false,
        orderStatus: 'refunded',
        paymentStatus: 'refunded',
        issuedTicketsCount: 0,
      };
    }

    // Idempotensi: notifikasi ulang untuk payment yang sudah final.
    if (payment.status === 'paid' || payment.status === 'paid_unfulfilled') {
      return idempotentResult(payment.status, order?.status ?? 'paid');
    }

    if (successful) {
      return confirmSuccessfulPayment(tx, {
        order,
        payment,
        payload,
      });
    }

    if (expired || failed) {
      if (FINAL_NON_PAID_PAYMENT_STATUSES.includes(payment.status)) {
        return idempotentResult(payment.status, order?.status ?? 'unknown');
      }

      const nextStatus = expired ? 'expired' : 'failed';
      const orderStillPending = !order || order.status === 'pending_payment';

      if (order && orderStillPending) {
        await releaseInventoryForOrder(tx, {
          orderType: order.itemKind,
          scheduleId: order.scheduleId,
          ticketId: order.itemKind === 'ticket' ? order.itemId : null,
          quantity: order.quantity,
          orderId: order.id,
        });
        await markPoolBookingCancelledForOrder(tx, order.id);
      }

      await tx
        .update(payments)
        .set({
          status: nextStatus,
          providerRef: payload.transaction_id ?? payment.providerRef,
          updatedAt: new Date(),
        })
        .where(eq(payments.id, payment.id));

      if (orderStillPending) {
        await markOrderAndBooking(
          tx,
          order,
          payment.bookingId,
          expired ? 'expired' : 'cancelled',
          expired ? 'expired' : 'cancelled',
        );
        await notifyUser(
          tx,
          order,
          expired ? 'Pesanan kedaluwarsa' : 'Pembayaran gagal',
          expired
            ? 'Batas waktu pembayaran habis. Silakan buat pesanan baru.'
            : 'Pembayaran tidak berhasil. Silakan coba lagi.',
        );
      }

      return {
        idempotent: false,
        orderStatus: expired ? 'expired' : 'cancelled',
        paymentStatus: nextStatus,
        issuedTicketsCount: 0,
      };
    }

    return {
      idempotent: false,
      orderStatus: order?.status ?? 'pending_payment',
      paymentStatus: payment.status,
      issuedTicketsCount: 0,
      message: `Status ${payload.transaction_status} belum mengubah data`,
    };
  });
}

async function confirmSuccessfulPayment(
  tx: DbTx,
  ctx: { order: Order | undefined; payment: typeof payments.$inferSelect; payload: MidtransWebhookPayload },
): Promise<WebhookResult> {
  const { order, payment, payload } = ctx;

  // Settlement yang datang setelah order expired: kuota sudah dilepas.
  // Coba pesan ulang; bila tidak tersedia, tandai perlu refund (jangan 409).
  let inventoryOk = true;

  if (order) {
    // Order yang sudah dibatalkan/expired/refund tidak boleh "hidup kembali"
    // hanya karena webhook settlement datang terlambat.
    const orderStillPending = order.status === 'pending_payment';
    if (!orderStillPending) {
      inventoryOk = false;
    } else if (!order.inventoryReserved) {
      try {
        await reserveInventoryForOrder(tx, {
          orderType: order.itemKind,
          scheduleId: order.scheduleId!,
          ticketId: order.itemKind === 'ticket' ? order.itemId : null,
          quantity: order.quantity,
        });
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        inventoryOk = false;
      }
    }
  }

  if (!inventoryOk) {
    await tx
      .update(payments)
      .set({
        status: 'paid_unfulfilled',
        method: mapMidtransPaymentType(payload.payment_type) ?? payment.method ?? undefined,
        providerRef: payload.transaction_id ?? payment.providerRef,
        paidAt: payment.paidAt ?? new Date(),
        updatedAt: new Date(),
      })
      .where(eq(payments.id, payment.id));

    if (order) {
      const refundReason =
        order.status === 'pending_payment'
          ? 'Kuota tidak tersedia saat pembayaran diterima'
          : `Pembayaran diterima setelah pesanan berstatus ${order.status}`;
      await tx
        .update(orders)
        .set({ status: 'cancelled', needsRefund: true, refundReason, updatedAt: new Date() })
        .where(eq(orders.id, order.id));
      await notifyUser(
        tx,
        order,
        'Pembayaran diterima, pesanan tidak diproses',
        'Dana sudah diterima tetapi pesanan tidak dapat dipenuhi. Tim kami akan memproses pengembalian dana.',
      );
    }

    return {
      idempotent: false,
      orderStatus: 'cancelled',
      paymentStatus: 'paid_unfulfilled',
      issuedTicketsCount: 0,
      needsRefund: true,
      message: 'Dana diterima tetapi pesanan tidak dapat dipenuhi; ditandai untuk refund',
    };
  }

  const [booking] = await tx
    .select()
    .from(ticketBookings)
    .where(eq(ticketBookings.id, payment.bookingId))
    .for('update');

  let issuedCount = 0;
  if (booking) {
    if (!booking.inventoryDeducted) {
      await tx
        .update(ticketBookings)
        .set({ inventoryDeducted: true })
        .where(eq(ticketBookings.id, booking.id));
    }
    const issued = await issueTicketsIdempotently(tx, {
      ...booking,
      inventoryDeducted: true,
    });
    issuedCount = issued.length;

    await tx
      .update(ticketBookings)
      .set({ status: 'confirmed' })
      .where(eq(ticketBookings.id, booking.id));
  }

  await tx
    .update(payments)
    .set({
      status: 'paid',
      method: mapMidtransPaymentType(payload.payment_type) ?? payment.method ?? undefined,
      providerRef: payload.transaction_id ?? payment.providerRef,
      paidAt: payment.paidAt ?? new Date(),
      updatedAt: new Date(),
    })
    .where(eq(payments.id, payment.id));

  if (order) {
    await tx
      .update(orders)
      .set({ status: 'paid', updatedAt: new Date() })
      .where(eq(orders.id, order.id));
    await tx
      .update(orderItems)
      .set({ status: 'paid' })
      .where(eq(orderItems.orderId, order.id));
  }

  await notifyUser(
    tx,
    order,
    'Pembayaran berhasil',
    issuedCount > 0
      ? `Pembayaran diterima. ${issuedCount} tiket Anda sudah terbit dan bisa dilihat di menu Tiket Saya.`
      : 'Pembayaran diterima. Tunjukkan bukti pesanan saat check-in.',
  );

  return {
    idempotent: false,
    orderStatus: 'paid',
    paymentStatus: 'paid',
    issuedTicketsCount: issuedCount,
  };
}

function idempotentResult(paymentStatus: string, orderStatus: string): WebhookResult {
  return {
    idempotent: true,
    orderStatus,
    paymentStatus,
    issuedTicketsCount: 0,
    message: 'Notifikasi sudah pernah diproses',
  };
}

async function markOrderAndBooking(
  tx: DbTx,
  order: Order | undefined,
  bookingId: number,
  orderStatus: 'cancelled' | 'expired' | 'refunded',
  bookingStatus: 'cancelled' | 'expired',
): Promise<void> {
  if (order) {
    await tx
      .update(orders)
      .set({ status: orderStatus, inventoryReserved: false, updatedAt: new Date() })
      .where(eq(orders.id, order.id));

    await tx
      .update(orderItems)
      .set({ status: orderStatus === 'refunded' ? 'cancelled' : orderStatus })
      .where(eq(orderItems.orderId, order.id));
  }

  await tx
    .update(ticketBookings)
    .set({ status: bookingStatus, inventoryDeducted: false })
    .where(eq(ticketBookings.id, bookingId));
}

async function notifyUser(
  tx: DbTx,
  order: Order | undefined,
  title: string,
  body: string,
): Promise<void> {
  if (!order) return;
  await createNotification(tx, {
    userId: order.userId,
    type: 'payment',
    title,
    body,
    referenceId: order.orderCode,
    data: { orderId: order.id },
  });
}

/* -------------------------------------------------------------------------- */
/*                        Sinkronisasi status (Check status)                  */
/* -------------------------------------------------------------------------- */

/**
 * Tanya status transaksi langsung ke Midtrans (Status API), lalu proses dengan
 * `handleMidtransWebhook` yang sama. Dipakai tombol "Check status" dan polling
 * aplikasi, sehingga status tetap ter-update walau webhook tidak sampai
 * (mis. server masih di localhost).
 */
export async function syncOrderPaymentStatus(
  userId: string,
  orderId: string,
  config: MidtransConfig,
  isAdmin = false,
): Promise<{ synced: boolean; orderStatus: string; message: string }> {
  if (!config.serverKey || !config.signatureSecret) {
    throw new AppError(500, 'MIDTRANS_CONFIG_MISSING', 'Midtrans belum dikonfigurasi');
  }

  const findOrder = async () => {
    const [row] = await db
      .select()
      .from(orders)
      .where(
        isAdmin
          ? eq(orders.id, orderId)
          : and(eq(orders.id, orderId), eq(orders.userId, userId)),
      )
      .limit(1);
    return row;
  };

  const order = await findOrder();
  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Pesanan tidak ditemukan');
  }
  if (order.status === 'paid' || order.status === 'completed') {
    return { synced: false, orderStatus: order.status, message: 'Pesanan sudah dibayar' };
  }

  const baseUrl = config.isProduction
    ? 'https://api.midtrans.com'
    : 'https://api.sandbox.midtrans.com';
  const authorization = Buffer.from(`${config.serverKey}:`).toString('base64');

  let body: Record<string, unknown> = {};
  try {
    const response = await fetch(`${baseUrl}/v2/${encodeURIComponent(order.orderCode)}/status`, {
      headers: { Accept: 'application/json', Authorization: `Basic ${authorization}` },
      signal: AbortSignal.timeout(10_000),
    });
    const rawText = await response.text();
    try {
      body = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      body = {};
    }
    if (response.status === 401 || response.status === 403) {
      throw new AppError(
        500,
        'MIDTRANS_CONFIG_MISSING',
        'Server key Midtrans tidak valid atau tidak cocok dengan mode sandbox/production',
      );
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      502,
      'MIDTRANS_ERROR',
      `Gagal menghubungi Midtrans: ${error instanceof Error ? error.message : 'tidak diketahui'}`,
    );
  }

  // Midtrans membalas status_code "404" bila transaksi belum dibuat di sisi mereka
  // (pelanggan belum memilih channel pembayaran).
  if (
    String(body.status_code ?? '') === '404' ||
    typeof body.transaction_status !== 'string' ||
    typeof body.order_id !== 'string' ||
    typeof body.gross_amount !== 'string'
  ) {
    return { synced: false, orderStatus: order.status, message: 'Belum ada transaksi di Midtrans' };
  }

  // Respons ini datang langsung dari Midtrans lewat HTTPS dengan Server Key kita,
  // jadi aman dipercaya. Signature dihitung ulang dengan secret yang sama dengan
  // jalur webhook supaya lolos verifikasi.
  body.signature_key = crypto
    .createHash('sha512')
    .update(`${body.order_id}${body.status_code}${body.gross_amount}${config.signatureSecret}`)
    .digest('hex');

  await handleMidtransWebhook(body, config);

  // Baca ulang dari database supaya hasilnya akurat.
  const fresh = await findOrder();
  return {
    synced: true,
    orderStatus: fresh?.status ?? order.status,
    message: 'Status disinkronkan dengan Midtrans',
  };
}