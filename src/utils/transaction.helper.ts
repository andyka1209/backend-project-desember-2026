import crypto from 'node:crypto';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { DbTx } from '../config/db';
import { poolBookings } from '../config/schema/commerce';
import {
  issuedTickets,
  poolSchedules,
  ticketBookings,
  tickets,
  type TicketBooking,
} from '../config/schema/products';
import { AppError } from './app-error';
import { isDateWithin, localDateKey } from './date.helper';

/**
 * Lingkup final: hanya `ticket` (tiket masuk, terikat sesi kolam) dan
 * `pool_rental` (sewa kolam penuh yang sudah disetujui admin).
 */
export const ORDER_ITEM_KINDS = ['ticket', 'pool_rental'] as const;
export type OrderItemKind = (typeof ORDER_ITEM_KINDS)[number];

export interface OrderItemInput {
  orderType: OrderItemKind;
  itemId: string;
  scheduleId: string;
  visitDate: string;
  quantity: number;
}

export interface PricedOrderItem {
  orderType: OrderItemKind;
  itemName: string;
  ticketId: string | null;
  scheduleId: string;
  quantity: number;
  unitPrice: number;
  totalAmount: number;
}

/**
 * Harga order disimpan sebagai numeric "12,2" (string) di Postgres.
 * Semua perhitungan dilakukan dalam integer rupiah agar tidak ada pembulatan.
 */
export function toRupiah(value: string | number): number {
  const amount = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(amount)) {
    throw new AppError(500, 'INVALID_STORED_PRICE', 'Harga tersimpan tidak valid');
  }
  return Math.round(amount);
}

export function formatRupiah(value: number): string {
  return value.toFixed(2);
}

export function generateBookingCode(): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const random = crypto.randomBytes(5).toString('hex').toUpperCase();
  return `SWM-${date}-${random}`;
}

export function generateTicketCode(): string {
  return `TIX-${crypto.randomBytes(9).toString('hex').toUpperCase()}`;
}

export function generatePoolRequestCode(): string {
  return `PLR-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

/** Kolom `pool_schedules.id` bertipe uuid. */
async function lockSchedule(tx: DbTx, scheduleId: string) {
  const [schedule] = await tx
    .select()
    .from(poolSchedules)
    .where(eq(poolSchedules.id, scheduleId))
    .for('update');

  if (!schedule || schedule.deletedAt) {
    throw new AppError(404, 'SCHEDULE_NOT_FOUND', 'Jadwal tidak ditemukan');
  }
  if (schedule.status !== 'active' || !schedule.isActive) {
    throw new AppError(409, 'SCHEDULE_INACTIVE', 'Jadwal tidak tersedia');
  }
  return schedule;
}

/**
 * Lock baris sumber, pastikan item valid & kuota cukup, lalu hitung harga dari DB.
 * `reserve` = true berarti kuota dikurangi saat ini juga (dipakai checkout).
 */
export async function lockAndPriceOrderItem(
  tx: DbTx,
  input: OrderItemInput,
): Promise<PricedOrderItem> {
  const schedule = await lockSchedule(tx, input.scheduleId);
  const visitDay = localDateKey(new Date(input.visitDate));

  if (visitDay !== schedule.scheduleDate) {
    throw new AppError(
      409,
      'SCHEDULE_DATE_MISMATCH',
      'Tanggal kunjungan tidak sesuai tanggal jadwal',
    );
  }

  // Jadwal yang sudah lewat tidak boleh dibeli lagi (sama seperti pengajuan sewa kolam).
  const today = localDateKey(new Date());
  if (schedule.scheduleDate < today) {
    throw new AppError(409, 'SCHEDULE_IN_PAST', 'Jadwal sudah lewat');
  }

  if (input.quantity > schedule.capacity - schedule.bookedCapacity) {
    throw new AppError(409, 'SCHEDULE_FULL', 'Kuota jadwal tidak mencukupi');
  }

  switch (input.orderType) {
    case 'ticket': {
      const [ticket] = await tx
        .select()
        .from(tickets)
        .where(eq(tickets.id, input.itemId))
        .for('update');

      if (!ticket || ticket.deletedAt) {
        throw new AppError(404, 'TICKET_NOT_FOUND', 'Tiket tidak ditemukan');
      }
      if (ticket.status !== 'active' || !ticket.isActive) {
        throw new AppError(409, 'TICKET_INACTIVE', 'Tiket tidak tersedia');
      }
      if (!isDateWithin(visitDay, ticket.validFrom, ticket.validUntil)) {
        throw new AppError(
          409,
          'TICKET_OUT_OF_VALIDITY',
          'Tanggal kunjungan di luar masa berlaku tiket',
        );
      }
      if (ticket.stock < input.quantity) {
        throw new AppError(409, 'INSUFFICIENT_STOCK', 'Stok tiket tidak mencukupi');
      }

      const unitPrice = toRupiah(ticket.price);
      return {
        orderType: 'ticket',
        itemName: ticket.name,
        ticketId: ticket.id,
        scheduleId: schedule.id,
        quantity: input.quantity,
        unitPrice,
        totalAmount: unitPrice * input.quantity,
      };
    }

    case 'pool_rental': {
      const unitPrice = toRupiah(schedule.rentalPrice);
      if (unitPrice <= 0) {
        throw new AppError(
          409,
          'POOL_NOT_RENTABLE',
          'Sesi ini tidak dapat disewa penuh (harga sewa belum ditetapkan)',
        );
      }

      // `rentalPrice` adalah harga sewa SELURUH kolam per sesi (bukan per peserta),
      // jadi total tidak dikalikan jumlah peserta.
      return {
        orderType: 'pool_rental',
        itemName: `Sewa ${schedule.name}`,
        ticketId: null,
        scheduleId: schedule.id,
        quantity: input.quantity,
        unitPrice,
        totalAmount: unitPrice,
      };
    }

    default: {
      const exhaustive: never = input.orderType;
      throw new AppError(
        400,
        'INVALID_ORDER_TYPE',
        `Tipe order tidak dikenal: ${String(exhaustive)}`,
      );
    }
  }
}

/**
 * Tangkap kuota/stok saat order dibuat (Fase 3: reservasi saat checkout).
 * Atomik: `UPDATE ... WHERE ...` sehingga dua checkout bersamaan tidak bisa
 * memesan melebihi kapasitas.
 */
export async function reserveInventoryForOrder(
  tx: DbTx,
  params: {
    orderType: OrderItemKind;
    scheduleId: string;
    ticketId: string | null;
    quantity: number;
  },
): Promise<void> {
  if (params.orderType === 'ticket' && params.ticketId) {
    const updatedTicket = await tx
      .update(tickets)
      .set({
        stock: sql`${tickets.stock} - ${params.quantity}`,
        updatedAt: new Date(),
      })
      .where(sql`${tickets.id} = ${params.ticketId} and ${tickets.stock} >= ${params.quantity}`)
      .returning({ id: tickets.id });

    if (updatedTicket.length === 0) {
      throw new AppError(409, 'INSUFFICIENT_STOCK', 'Stok tiket tidak mencukupi');
    }
  }

  await reserveScheduleCapacity(tx, params.scheduleId, params.quantity);
}

/** Pesan kuota jadwal (dipakai juga saat approve sewa kolam). */
export async function reserveScheduleCapacity(
  tx: DbTx,
  scheduleId: string,
  quantity: number,
): Promise<void> {
  const updated = await tx
    .update(poolSchedules)
    .set({
      bookedCapacity: sql`${poolSchedules.bookedCapacity} + ${quantity}`,
      updatedAt: new Date(),
    })
    .where(
      sql`${poolSchedules.id} = ${scheduleId} and ${poolSchedules.bookedCapacity} + ${quantity} <= ${poolSchedules.capacity}`,
    )
    .returning({ id: poolSchedules.id });

  if (updated.length === 0) {
    throw new AppError(409, 'SCHEDULE_FULL', 'Kuota jadwal tidak mencukupi');
  }
}

/**
 * Tandai pengajuan sewa kolam yang terkait order sebagai dibatalkan.
 * Kapasitas jadwal dilepas terpisah oleh `releaseInventoryForOrder`, jadi helper
 * ini hanya menyinkronkan status `pool_bookings` agar tidak ada double-release.
 */
export async function markPoolBookingCancelledForOrder(tx: DbTx, orderId: string): Promise<void> {
  await tx
    .update(poolBookings)
    .set({
      status: 'cancelled',
      inventoryDeducted: false,
      cancelledAt: new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(poolBookings.orderId, orderId), ne(poolBookings.status, 'cancelled')));
}

/** Kembalikan kuota/stok saat order expired, dibatalkan, atau gagal bayar. */
export async function releaseInventoryForOrder(
  tx: DbTx,
  params: {
    orderType: OrderItemKind;
    scheduleId: string | null;
    ticketId: string | null;
    quantity: number;
    /** Wajib untuk `pool_rental` agar pengajuan ikut ditutup. */
    orderId?: string | null;
  },
): Promise<void> {
  if (params.orderType === 'ticket' && params.ticketId) {
    await tx
      .update(tickets)
      .set({
        stock: sql`${tickets.stock} + ${params.quantity}`,
        updatedAt: new Date(),
      })
      .where(eq(tickets.id, params.ticketId));
  }

  if (params.scheduleId) {
    // Sewa kolam mengunci SELURUH kapasitas sesi, jadi pelepasan pun memakai
    // kapasitas penuh — bukan `params.quantity` (yang bernilai 1 untuk satu order sewa).
    const quantity =
      params.orderType === 'pool_rental'
        ? await loadScheduleCapacity(tx, params.scheduleId)
        : params.quantity;
    await releaseScheduleCapacity(tx, params.scheduleId, quantity);
  }

  // Sewa kolam penuh: pengajuannya juga harus ditutup agar tidak menggantung
  // di status `approved` setelah order dibatalkan/kedaluwarsa/direfund.
  if (params.orderType === 'pool_rental' && params.orderId) {
    await markPoolBookingCancelledForOrder(tx, params.orderId);
  }
}

/** Kapasitas sesi (dipakai untuk mengunci seluruh kolam pada order sewa). */
export async function loadScheduleCapacity(tx: DbTx, scheduleId: string): Promise<number> {
  const [schedule] = await tx
    .select({ capacity: poolSchedules.capacity })
    .from(poolSchedules)
    .where(eq(poolSchedules.id, scheduleId))
    .limit(1);

  return schedule?.capacity ?? 0;
}

export async function releaseScheduleCapacity(
  tx: DbTx,
  scheduleId: string,
  quantity: number,
): Promise<void> {
  await tx
    .update(poolSchedules)
    .set({
      bookedCapacity: sql`GREATEST(${poolSchedules.bookedCapacity} - ${quantity}, 0)`,
      updatedAt: new Date(),
    })
    .where(eq(poolSchedules.id, scheduleId));
}

/**
 * Pemotongan stok lama (dipakai mekanisme booking pre-v2).
 * Tetap dipertahankan agar data lama/pemanggilan lama tidak rusak.
 */
export async function deductInventoryAtomically(tx: DbTx, booking: TicketBooking): Promise<void> {
  if (booking.inventoryDeducted) return;

  if (booking.orderType === 'ticket') {
    if (!booking.ticketId) return;
    const updated = await tx
      .update(tickets)
      .set({ stock: sql`${tickets.stock} - ${booking.quantity}`, updatedAt: new Date() })
      .where(sql`${tickets.id} = ${booking.ticketId} and ${tickets.stock} >= ${booking.quantity}`)
      .returning({ id: tickets.id });
    if (updated.length === 0) {
      throw new AppError(409, 'INSUFFICIENT_STOCK', 'Stok tiket tidak mencukupi');
    }
  }

  await tx
    .update(ticketBookings)
    .set({ inventoryDeducted: true })
    .where(eq(ticketBookings.id, booking.id));
}

/** Kebalikan dari `deductInventoryAtomically`. */
export async function releaseInventoryAtomically(tx: DbTx, booking: TicketBooking): Promise<void> {
  if (!booking.inventoryDeducted) return;

  if (booking.orderType === 'ticket' && booking.ticketId) {
    await tx
      .update(tickets)
      .set({ stock: sql`${tickets.stock} + ${booking.quantity}`, updatedAt: new Date() })
      .where(eq(tickets.id, booking.ticketId));
  }

  await tx
    .update(ticketBookings)
    .set({ inventoryDeducted: false })
    .where(eq(ticketBookings.id, booking.id));
}

/** Terbitkan e-ticket sekali saja (idempotent). Hanya untuk order bertipe `ticket`. */
export async function issueTicketsIdempotently(tx: DbTx, booking: TicketBooking) {
  if (booking.orderType !== 'ticket') {
    return [];
  }

  const allIssued = await tx
    .select({ id: issuedTickets.id, status: issuedTickets.status })
    .from(issuedTickets)
    .where(eq(issuedTickets.bookingId, booking.id));

  if (allIssued.length >= booking.quantity) {
    return allIssued;
  }

  const visitDate = localDateKey(booking.visitDate);
  const issued = await tx
    .insert(issuedTickets)
    .values(
      Array.from({ length: booking.quantity - allIssued.length }, () => ({
        bookingId: booking.id,
        ticketCode: generateTicketCode(),
        visitDate,
      })),
    )
    .returning({ id: issuedTickets.id, status: issuedTickets.status });

  return [...allIssued, ...issued];
}
