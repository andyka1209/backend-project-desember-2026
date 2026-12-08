import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbTx } from '../config/db';
import { env } from '../config/env';
import { orderItems, orders } from '../config/schema/commerce';
import { issuedTickets, payments, poolSchedules, ticketBookings, tickets } from '../config/schema/products';
import { AppError } from '../utils/app-error';
import { localDateKey } from '../utils/date.helper';
import type { PaginationQuery } from '../utils/query.helper';
import { createNotification } from './activity.service';

export const verifyTicketSchema = z.object({
  ticketCode: z
    .string()
    .trim()
    // Kasir sering mengetik huruf kecil; kode selalu disimpan uppercase.
    .transform((value) => value.toUpperCase())
    .pipe(z.string().min(8, 'Kode tiket minimal 8 karakter').max(80, 'Kode tiket terlalu panjang')),
});

/**
 * Pemetaan status tiket ke istilah dokumen:
 *   pending   -> pembayaran belum lunas (belum ada tiket terbit)
 *   paid      -> issued_tickets.status = 'unused'
 *   used      -> issued_tickets.status = 'checked_in'
 *   expired   -> issued_tickets.status = 'expired'
 *   cancelled -> issued_tickets.status = 'cancelled'
 */
export type DocumentTicketStatus = 'pending' | 'paid' | 'used' | 'expired' | 'cancelled';

function toDocumentStatus(status: string): DocumentTicketStatus {
  switch (status) {
    case 'unused':
      return 'paid';
    case 'checked_in':
      return 'used';
    case 'expired':
      return 'expired';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'pending';
  }
}

interface TicketContext {
  ticket: typeof issuedTickets.$inferSelect;
  booking: typeof ticketBookings.$inferSelect;
  payment: typeof payments.$inferSelect | undefined;
  order: typeof orders.$inferSelect | undefined;
  schedule: typeof poolSchedules.$inferSelect | undefined;
  ticketName: string | null;
}

/** Ambil tiket + semua konteksnya dengan lock berurutan (booking dulu, lalu tiket). */
async function loadTicketContext(tx: DbTx, ticketCode: string): Promise<TicketContext | null> {
  const [found] = await tx
    .select({ id: issuedTickets.id, bookingId: issuedTickets.bookingId })
    .from(issuedTickets)
    .where(eq(issuedTickets.ticketCode, ticketCode));

  if (!found) return null;

  const [booking] = await tx
    .select()
    .from(ticketBookings)
    .where(eq(ticketBookings.id, found.bookingId))
    .for('update');

  const [ticket] = await tx
    .select()
    .from(issuedTickets)
    .where(eq(issuedTickets.id, found.id))
    .for('update');

  if (!ticket || !booking) return null;

  const payment = booking.orderId
    ? (
        await tx
          .select()
          .from(payments)
          .where(eq(payments.orderRef, booking.orderId))
      )[0]
    : (await tx.select().from(payments).where(eq(payments.bookingId, booking.id)))[0];

  const order = booking.orderId
    ? (await tx.select().from(orders).where(eq(orders.id, booking.orderId)))[0]
    : undefined;

  const schedule = order?.scheduleId
    ? (await tx.select().from(poolSchedules).where(eq(poolSchedules.id, order.scheduleId)))[0]
    : undefined;

  const ticketName = booking.ticketId
    ? (await tx.select({ name: tickets.name }).from(tickets).where(eq(tickets.id, booking.ticketId)))[0]
        ?.name ?? null
    : null;

  return { ticket, booking, payment, order, schedule, ticketName };
}

/** Validasi bisnis yang sama untuk `check` maupun `confirm`. */
function assertTicketUsable(ctx: TicketContext): void {
  if (ctx.ticket.status !== 'unused') {
    if (ctx.ticket.status === 'checked_in') {
      throw new AppError(409, 'TICKET_ALREADY_USED', 'Tiket sudah pernah digunakan');
    }
    if (ctx.ticket.status === 'expired') {
      throw new AppError(409, 'TICKET_EXPIRED', 'Tiket sudah kedaluwarsa');
    }
    throw new AppError(409, 'TICKET_CANCELLED', 'Tiket sudah dibatalkan');
  }

  if (!ctx.payment || ctx.payment.status !== 'paid') {
    throw new AppError(409, 'TICKET_NOT_PAID', 'Tiket belum dibayar');
  }

  if (ctx.booking.status === 'completed') {
    throw new AppError(409, 'TICKET_ALREADY_USED', 'Tiket sudah selesai digunakan');
  }
  if (ctx.booking.status === 'cancelled' || ctx.booking.status === 'expired') {
    throw new AppError(409, 'TICKET_CANCELLED', 'Booking sudah dibatalkan atau kedaluwarsa');
  }

  const visitDay = ctx.ticket.visitDate ?? localDateKey(ctx.booking.visitDate);
  const today = localDateKey(new Date());
  if (visitDay !== today) {
    throw new AppError(
      409,
      'TICKET_WRONG_DATE',
      `Tiket hanya berlaku pada tanggal kunjungan (${visitDay}), bukan hari ini (${today})`,
    );
  }
}

export interface TicketCheckResult {
  ticketCode: string;
  status: DocumentTicketStatus;
  usable: boolean;
  ticketName: string | null;
  orderCode: string | null;
  visitDate: string | null;
  schedule: { name: string; startTime: string; endTime: string } | null;
  quantity: number;
  remainingTickets: number;
  usedAt: Date | null;
  holderName?: string;
}

/** Langkah 1: periksa tiket tanpa mengubah apa pun. */
export async function checkTicket(rawCode: string): Promise<TicketCheckResult> {
  const { ticketCode } = verifyTicketSchema.parse({ ticketCode: rawCode });

  return db.transaction(async (tx) => {
    const ctx = await loadTicketContext(tx, ticketCode);
    if (!ctx) {
      throw new AppError(404, 'TICKET_NOT_FOUND', 'Kode tiket tidak ditemukan');
    }

    assertTicketUsable(ctx);

    const remaining = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(issuedTickets)
      .where(
        and(eq(issuedTickets.bookingId, ctx.booking.id), eq(issuedTickets.status, 'unused')),
      );

    return buildResult(ctx, Number(remaining[0]?.count ?? 0));
  });
}

/** Langkah 2: kasir mengonfirmasi; tiket dikonsumsi tepat sekali (atomik). */
export async function confirmTicket(rawCode: string, adminId: string): Promise<TicketCheckResult> {
  const { ticketCode } = verifyTicketSchema.parse({ ticketCode: rawCode });

  return db.transaction(async (tx) => {
    const ctx = await loadTicketContext(tx, ticketCode);
    if (!ctx) {
      throw new AppError(404, 'TICKET_NOT_FOUND', 'Kode tiket tidak ditemukan');
    }

    assertTicketUsable(ctx);

    const [consumed] = await tx
      .update(issuedTickets)
      .set({ status: 'checked_in', usedAt: new Date(), verifiedBy: adminId })
      .where(and(eq(issuedTickets.id, ctx.ticket.id), eq(issuedTickets.status, 'unused')))
      .returning();

    if (!consumed) {
      throw new AppError(409, 'TICKET_ALREADY_USED', 'Tiket baru saja digunakan petugas lain');
    }

    ctx.ticket = consumed;

    const remaining = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(issuedTickets)
      .where(
        and(eq(issuedTickets.bookingId, ctx.booking.id), eq(issuedTickets.status, 'unused')),
      );
    const remainingCount = Number(remaining[0]?.count ?? 0);

    if (remainingCount === 0) {
      await tx
        .update(ticketBookings)
        .set({ status: 'completed' })
        .where(eq(ticketBookings.id, ctx.booking.id));

      if (ctx.order) {
        await tx
          .update(orders)
          .set({ status: 'completed', updatedAt: new Date() })
          .where(eq(orders.id, ctx.order.id));
        await tx
          .update(orderItems)
          .set({ status: 'used' })
          .where(eq(orderItems.orderId, ctx.order.id));
      }
    }

    await createNotification(tx, {
      userId: ctx.booking.userId,
      type: 'ticket',
      title: 'Tiket digunakan',
      body: `Tiket ${ctx.ticket.ticketCode} telah dipindai di pintu masuk.`,
      referenceId: ctx.ticket.ticketCode,
    });

    return buildResult(ctx, remainingCount);
  });
}

function buildResult(ctx: TicketContext, remaining: number): TicketCheckResult {
  return {
    ticketCode: ctx.ticket.ticketCode,
    status: toDocumentStatus(ctx.ticket.status),
    usable: ctx.ticket.status === 'unused',
    ticketName: ctx.ticketName,
    orderCode: ctx.order?.orderCode ?? ctx.booking.bookingCode,
    visitDate: ctx.ticket.visitDate ?? localDateKey(ctx.booking.visitDate),
    schedule: ctx.schedule
      ? {
          name: ctx.schedule.name,
          startTime: ctx.schedule.startTime,
          endTime: ctx.schedule.endTime,
        }
      : null,
    quantity: ctx.booking.quantity,
    remainingTickets: remaining,
    usedAt: ctx.ticket.usedAt,
  };
}

/* -------------------------------------------------------------------------- */
/*                          Tiket Saya (pelanggan)                            */
/* -------------------------------------------------------------------------- */

export async function listMyTickets(
  userId: string,
  pagination: PaginationQuery,
  statusFilter?: DocumentTicketStatus,
) {
  // Filter 'pending' harus menampilkan pesanan yang belum punya tiket terbit,
  // jadi sumber datanya ticket_bookings (bukan issued_tickets).

  const conditions = [eq(ticketBookings.userId, userId), eq(ticketBookings.orderType, 'ticket')];

  if (statusFilter) {
    switch (statusFilter) {
      case 'pending':
        conditions.push(and(isNull(issuedTickets.id), eq(orders.status, 'pending_payment'))!);
        break;
      case 'paid':
        conditions.push(eq(issuedTickets.status, 'unused'));
        break;
      case 'used':
        conditions.push(eq(issuedTickets.status, 'checked_in'));
        break;
      case 'expired':
        conditions.push(
          or(eq(issuedTickets.status, 'expired'), and(isNull(issuedTickets.id), eq(ticketBookings.status, 'expired')))!,
        );
        break;
      case 'cancelled':
        conditions.push(
          or(eq(issuedTickets.status, 'cancelled'), and(isNull(issuedTickets.id), eq(ticketBookings.status, 'cancelled')))!,
        );
        break;
    }
  }

  const where = and(...conditions)!;

  const [rows, countRows] = await Promise.all([
    db
      .select({
        ticketCode: issuedTickets.ticketCode,
        ticketStatus: issuedTickets.status,
        visitDate: issuedTickets.visitDate,
        usedAt: issuedTickets.usedAt,
        bookingCode: ticketBookings.bookingCode,
        bookingStatus: ticketBookings.status,
        orderCode: orders.orderCode,
        orderStatus: orders.status,
        orderId: orders.id,
        orderTotal: orders.totalAmount,
        orderExpiresAt: orders.expiresAt,
        ticketName: tickets.name,
        scheduleName: poolSchedules.name,
        startTime: poolSchedules.startTime,
        endTime: poolSchedules.endTime,
        scheduleDate: poolSchedules.scheduleDate,
      })
      .from(ticketBookings)
      .leftJoin(issuedTickets, eq(issuedTickets.bookingId, ticketBookings.id))
      .leftJoin(tickets, eq(tickets.id, ticketBookings.ticketId))
      .leftJoin(orders, eq(orders.id, ticketBookings.orderId))
      .leftJoin(poolSchedules, eq(poolSchedules.id, orders.scheduleId))
      .where(where)
      .orderBy(desc(ticketBookings.createdAt))
      .limit(pagination.limit)
      .offset(pagination.offset),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(ticketBookings)
      .leftJoin(issuedTickets, eq(issuedTickets.bookingId, ticketBookings.id))
      .leftJoin(orders, eq(orders.id, ticketBookings.orderId))
      .where(where),
  ]);

  const items = rows.map((row) => ({
    ticketCode: row.ticketCode,
    status: row.ticketStatus
      ? toDocumentStatus(row.ticketStatus)
      : row.orderStatus === 'pending_payment'
        ? ('pending' as const)
        : row.bookingStatus === 'expired'
          ? ('expired' as const)
          : ('cancelled' as const),
    ticketName: row.ticketName,
    visitDate: row.visitDate ?? null,
    usedAt: row.usedAt,
    orderCode: row.orderCode,
    bookingCode: row.bookingCode,
    orderId: row.orderId,
    totalAmount: row.orderTotal,
    expiresAt: row.orderExpiresAt,
    schedule: row.scheduleName
      ? {
          name: row.scheduleName,
          date: row.scheduleDate,
          startTime: row.startTime,
          endTime: row.endTime,
        }
      : null,
  }));

  return {
    items,
    total: Number(countRows[0]?.count ?? 0),
  };
}

/* -------------------------------------------------------------------------- */
/*                     Detail order + struk digital (pelanggan)               */
/* -------------------------------------------------------------------------- */

export async function getOrderReceipt(requesterId: string, orderId: string, isAdmin: boolean) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);

  if (!order || (!isAdmin && order.userId !== requesterId)) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Pesanan tidak ditemukan');
  }

  const [items, paymentRows, ticketRows] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
    db.select().from(payments).where(eq(payments.orderRef, order.id)),
    db
      .select({
        ticketCode: issuedTickets.ticketCode,
        status: issuedTickets.status,
        visitDate: issuedTickets.visitDate,
        usedAt: issuedTickets.usedAt,
      })
      .from(issuedTickets)
      .innerJoin(ticketBookings, eq(ticketBookings.id, issuedTickets.bookingId))
      .where(eq(ticketBookings.orderId, order.id)),
  ]);

  const payment = paymentRows[0];

  return {
    ...order,
    items,
    tickets: ticketRows.map((row) => ({ ...row, status: toDocumentStatus(row.status) })),
    payment: payment
      ? {
          orderId: payment.orderId,
          status: payment.status,
          method: payment.method,
          amount: payment.amount,
          paidAt: payment.paidAt,
          redirectUrl: payment.redirectUrl,
        }
      : null,
    receipt: {
      number: order.orderCode,
      issuedAt: order.createdAt,
      paidAt: payment?.paidAt ?? null,
      itemName: order.itemName,
      quantity: order.quantity,
      unitPrice: order.unitPrice,
      totalAmount: order.totalAmount,
      visitDate: order.visitDate,
      paymentMethod: payment?.method ?? null,
      paymentStatus: payment?.status ?? null,
      timezone: env.APP_TIMEZONE,
    },
  };
}

/** Dipakai admin untuk melihat tiket yang terbit pada beberapa booking sekaligus. */
export async function listTicketsForBookings(bookingIds: number[]) {
  if (bookingIds.length === 0) return [];
  return db
    .select({
      bookingId: issuedTickets.bookingId,
      ticketCode: issuedTickets.ticketCode,
      status: issuedTickets.status,
      usedAt: issuedTickets.usedAt,
      visitDate: issuedTickets.visitDate,
    })
    .from(issuedTickets)
    .where(inArray(issuedTickets.bookingId, bookingIds));
}
