import { and, count, desc, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../config/db';
import { orderItems, orders, poolBookings } from '../config/schema/commerce';
import { payments, poolSchedules, ticketBookings } from '../config/schema/products';
import { AppError } from '../utils/app-error';
import { dateAtLocalTime, localDateKey } from '../utils/date.helper';
import type { PaginationQuery } from '../utils/query.helper';
import {
  formatRupiah,
  generateBookingCode,
  generatePoolRequestCode,
  markPoolBookingCancelledForOrder,
  reserveScheduleCapacity,
  toRupiah,
} from '../utils/transaction.helper';
import { createNotification, recordAuditLog } from './activity.service';
import { cancelMyOrder, formatWib, orderExpiryDate } from './order.service';

export const createPoolBookingSchema = z.object({
  scheduleId: z.string().uuid('scheduleId harus UUID jadwal'),
  participantCount: z.coerce.number().int().min(1, 'Jumlah peserta minimal 1').max(500),
  notes: z.string().trim().max(500).optional(),
});

export const rejectPoolBookingSchema = z.object({
  reason: z.string().trim().min(3, 'Alasan penolakan minimal 3 karakter').max(300),
});

/**
 * Pengajuan sewa kolam penuh. Data jadwal (tanggal & jam) diambil dari
 * `pool_schedules`, bukan dari input klien, agar tidak bisa dipalsukan.
 */
export async function requestPoolBooking(userId: string, rawInput: unknown) {
  const input = createPoolBookingSchema.parse(rawInput);

  return db.transaction(async (tx) => {
    const [schedule] = await tx
      .select()
      .from(poolSchedules)
      .where(eq(poolSchedules.id, input.scheduleId))
      .for('update');

    if (!schedule || schedule.deletedAt) {
      throw new AppError(404, 'SCHEDULE_NOT_FOUND', 'Jadwal tidak ditemukan');
    }
    if (schedule.status !== 'active' || !schedule.isActive) {
      throw new AppError(409, 'SCHEDULE_INACTIVE', 'Jadwal tidak tersedia');
    }

    const price = toRupiah(schedule.rentalPrice);
    if (price <= 0) {
      throw new AppError(
        409,
        'POOL_NOT_RENTABLE',
        'Sesi ini tidak dapat disewa penuh (harga sewa belum ditetapkan)',
      );
    }

    const today = localDateKey(new Date());
    if (schedule.scheduleDate < today) {
      throw new AppError(409, 'SCHEDULE_IN_PAST', 'Jadwal sudah lewat');
    }
    if (schedule.bookedCapacity >= schedule.capacity) {
      throw new AppError(409, 'SCHEDULE_FULL', 'Kuota jadwal sudah penuh');
    }
    // Sewa "kolam penuh": sesi yang sudah terjual sebagian (tiket) tidak bisa disewa penuh.
    if (schedule.bookedCapacity > 0) {
      throw new AppError(
        409,
        'SCHEDULE_PARTIALLY_BOOKED',
        'Sesi ini sudah memiliki tiket terjual sehingga tidak dapat disewa penuh',
      );
    }

    // Cek bentrok: satu sesi hanya boleh punya satu pengajuan aktif.
    const [existing] = await tx
      .select({ id: poolBookings.id })
      .from(poolBookings)
      .where(
        and(
          eq(poolBookings.scheduleId, schedule.id),
          sql`${poolBookings.status} in ('requested','approved')`,
        ),
      )
      .limit(1);

    if (existing) {
      throw new AppError(
        409,
        'SCHEDULE_ALREADY_REQUESTED',
        'Sesi ini sudah diajukan atau disewa oleh pelanggan lain',
      );
    }

    // Harga `rentalPrice` adalah harga sewa SELURUH kolam per sesi, bukan per peserta.
    const total = price;

    const [request] = await tx
      .insert(poolBookings)
      .values({
        requestCode: generatePoolRequestCode(),
        userId,
        scheduleId: schedule.id,
        bookingDate: schedule.scheduleDate,
        startTime: schedule.startTime,
        endTime: schedule.endTime,
        participantCount: input.participantCount,
        price: formatRupiah(total),
        notes: input.notes ?? null,
        status: 'requested',
      })
      .returning();

    if (!request) {
      throw new AppError(500, 'POOL_REQUEST_FAILED', 'Gagal membuat pengajuan sewa kolam');
    }

    await createNotification(tx, {
      userId,
      type: 'pool_booking',
      title: 'Pengajuan sewa kolam diterima',
      body: `Pengajuan ${request.requestCode} untuk ${schedule.name} (${schedule.scheduleDate}) sedang menunggu persetujuan admin.`,
      referenceId: request.requestCode,
      data: { poolBookingId: request.id },
    });

    return request;
  });
}

export async function listMyPoolBookings(userId: string, pagination: PaginationQuery) {
  const where = eq(poolBookings.userId, userId);

  const [items, totalRows] = await Promise.all([
    db
      .select({
        poolBooking: poolBookings,
        scheduleName: poolSchedules.name,
      })
      .from(poolBookings)
      .leftJoin(poolSchedules, eq(poolSchedules.id, poolBookings.scheduleId))
      .where(where)
      .orderBy(desc(poolBookings.createdAt))
      .limit(pagination.limit)
      .offset(pagination.offset),
    db.select({ value: count() }).from(poolBookings).where(where),
  ]);

  return {
    items: items.map((row) => ({ ...row.poolBooking, scheduleName: row.scheduleName })),
    total: Number(totalRows[0]?.value ?? 0),
  };
}

export async function listPoolBookings(
  pagination: PaginationQuery,
  statusFilter?: string,
) {
  const conditions: (SQL | undefined)[] = [];
  if (statusFilter) {
    conditions.push(eq(poolBookings.status, statusFilter as 'requested'));
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [items, totalRows] = await Promise.all([
    db
      .select({
        poolBooking: poolBookings,
        scheduleName: poolSchedules.name,
      })
      .from(poolBookings)
      .leftJoin(poolSchedules, eq(poolSchedules.id, poolBookings.scheduleId))
      .where(where)
      .orderBy(desc(poolBookings.createdAt))
      .limit(pagination.limit)
      .offset(pagination.offset),
    db.select({ value: count() }).from(poolBookings).where(where),
  ]);

  return {
    items: items.map((row) => ({ ...row.poolBooking, scheduleName: row.scheduleName })),
    total: Number(totalRows[0]?.value ?? 0),
  };
}

/**
 * Approve: kuota jadwal dipesan sekarang, lalu order pending dibuat
 * sehingga pelanggan bisa membayar lewat alur Midtrans yang sama.
 */
export async function approvePoolBooking(
  actor: { id: string; email: string },
  poolBookingId: string,
  ipAddress?: string,
) {
  return db.transaction(async (tx) => {
    const [request] = await tx
      .select()
      .from(poolBookings)
      .where(eq(poolBookings.id, poolBookingId))
      .for('update');

    if (!request) {
      throw new AppError(404, 'POOL_BOOKING_NOT_FOUND', 'Pengajuan sewa kolam tidak ditemukan');
    }
    if (request.status !== 'requested') {
      throw new AppError(
        409,
        'POOL_BOOKING_NOT_PENDING',
        `Pengajuan berstatus ${request.status} tidak dapat disetujui`,
      );
    }

    // Kunci SELURUH kolam: sesi yang sudah terjual sebagian (tiket) tidak boleh disewakan.
    const [schedule] = await tx
      .select()
      .from(poolSchedules)
      .where(eq(poolSchedules.id, request.scheduleId))
      .for('update');

    if (!schedule || schedule.deletedAt) {
      throw new AppError(404, 'SCHEDULE_NOT_FOUND', 'Jadwal tidak ditemukan');
    }
    if (schedule.bookedCapacity > 0) {
      throw new AppError(
        409,
        'SCHEDULE_PARTIALLY_BOOKED',
        'Sesi ini sudah memiliki tiket terjual sehingga tidak dapat disewa penuh',
      );
    }

    await reserveScheduleCapacity(tx, request.scheduleId, schedule.capacity);

    // Satu order = satu sesi kolam penuh, jadi kuantitas order adalah 1 dan
    // harga satuan sama dengan total sewa. `participantCount` hanya informasi
    // jumlah peserta untuk admin dan tidak memengaruhi harga.
    const rentalQuantity = 1;
    const totalAmount = request.price;

    const [order] = await tx
      .insert(orders)
      .values({
        orderCode: `ORD-${request.requestCode.slice(4)}`,
        userId: request.userId,
        status: 'pending_payment',
        itemKind: 'pool_rental',
        itemId: request.scheduleId,
        itemName: `Sewa kolam ${request.bookingDate}`,
        quantity: rentalQuantity,
        unitPrice: formatRupiah(toRupiah(totalAmount)),
        totalAmount,
        scheduleId: request.scheduleId,
        visitDate: request.bookingDate,
        startTime: request.startTime,
        endTime: request.endTime,
        inventoryReserved: true,
        expiresAt: orderExpiryDate(),
      })
      .returning();

    if (!order) {
      throw new AppError(500, 'ORDER_CREATE_FAILED', 'Gagal membuat pesanan sewa kolam');
    }

    // `payments.booking_id` tidak nullable. Buat baris buku besar tiket juga
    // untuk sewa kolam supaya alur Snap/webhook yang sama bisa dipakai.
    const [booking] = await tx
      .insert(ticketBookings)
      .values({
        bookingCode: generateBookingCode(),
        userId: request.userId,
        orderType: 'pool_rental',
        ticketId: null,
        scheduleId: null,
        orderId: order.id,
        visitDate: dateAtLocalTime(request.bookingDate, request.startTime),
        quantity: rentalQuantity,
        unitPrice: order.unitPrice,
        totalAmount,
        inventoryDeducted: true,
        status: 'pending',
      })
      .returning();

    if (!booking) {
      throw new AppError(500, 'BOOKING_CREATE_FAILED', 'Gagal membuat data booking sewa kolam');
    }

    const [payment] = await tx
      .insert(payments)
      .values({
        bookingId: booking.id,
        orderId: order.orderCode,
        orderRef: order.id,
        amount: totalAmount,
        method: 'e_wallet',
        status: 'pending',
      })
      .returning();

    if (!payment) {
      throw new AppError(500, 'PAYMENT_CREATE_FAILED', 'Gagal membuat data pembayaran sewa kolam');
    }

    await tx.insert(orderItems).values({
      orderId: order.id,
      itemKind: 'pool_rental',
      itemId: request.scheduleId,
      itemName: order.itemName,
      quantity: rentalQuantity,
      unitPrice: order.unitPrice,
      lineTotal: totalAmount,
      status: 'pending',
      ticketBookingId: booking.id,
    });

    await tx
      .update(poolBookings)
      .set({
        status: 'approved',
        approvedBy: actor.id,
        approvedAt: new Date(),
        inventoryDeducted: true,
        orderId: order.id,
        updatedAt: new Date(),
      })
      .where(eq(poolBookings.id, request.id));

    await recordAuditLog(tx, {
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'pool_booking.approve',
      entity: 'pool_bookings',
      entityId: request.id,
      metadata: { orderId: order.id, amount: totalAmount },
      ipAddress,
    });

    await createNotification(tx, {
      userId: request.userId,
      type: 'pool_booking',
      title: 'Pengajuan sewa kolam disetujui',
      body: `Pengajuan ${request.requestCode} disetujui. Total Rp${toRupiah(totalAmount).toLocaleString('id-ID')}. Selesaikan pembayaran sebelum ${formatWib(order.expiresAt)}.`,
      referenceId: order.orderCode,
      data: { orderId: order.id, poolBookingId: request.id },
    });

    return { poolBookingId: request.id, orderId: order.id, orderCode: order.orderCode };
  });
}

export async function rejectPoolBooking(
  actor: { id: string; email: string },
  poolBookingId: string,
  rawInput: unknown,
  ipAddress?: string,
) {
  const input = rejectPoolBookingSchema.parse(rawInput);

  return db.transaction(async (tx) => {
    const [request] = await tx
      .select()
      .from(poolBookings)
      .where(eq(poolBookings.id, poolBookingId))
      .for('update');

    if (!request) {
      throw new AppError(404, 'POOL_BOOKING_NOT_FOUND', 'Pengajuan sewa kolam tidak ditemukan');
    }
    if (request.status !== 'requested') {
      throw new AppError(
        409,
        'POOL_BOOKING_NOT_PENDING',
        `Pengajuan berstatus ${request.status} tidak dapat ditolak`,
      );
    }

    await tx
      .update(poolBookings)
      .set({
        status: 'rejected',
        rejectionReason: input.reason,
        approvedBy: actor.id,
        updatedAt: new Date(),
      })
      .where(eq(poolBookings.id, request.id));

    await recordAuditLog(tx, {
      actorId: actor.id,
      actorEmail: actor.email,
      action: 'pool_booking.reject',
      entity: 'pool_bookings',
      entityId: request.id,
      metadata: { reason: input.reason },
      ipAddress,
    });

    await createNotification(tx, {
      userId: request.userId,
      type: 'pool_booking',
      title: 'Pengajuan sewa kolam ditolak',
      body: `Pengajuan ${request.requestCode} ditolak: ${input.reason}`,
      referenceId: request.requestCode,
    });

    return { id: request.id, status: 'rejected' };
  });
}

/**
 * Pelanggan membatalkan pengajuan. Yang belum disetujui cukup ditandai batal;
 * yang sudah disetujui dibatalkan lewat order agar kuota dikembalikan.
 */
export async function cancelPoolBooking(userId: string, poolBookingId: string) {
  const [request] = await db
    .select()
    .from(poolBookings)
    .where(eq(poolBookings.id, poolBookingId))
    .limit(1);

  if (!request || request.userId !== userId) {
    throw new AppError(404, 'POOL_BOOKING_NOT_FOUND', 'Pengajuan sewa kolam tidak ditemukan');
  }

  if (request.status === 'approved' && request.orderId) {
    await cancelMyOrder(userId, request.orderId, {
      reason: 'Dibatalkan melalui pengajuan sewa kolam',
    });
    return { id: request.id, status: 'cancelled' as const };
  }

  if (request.status !== 'requested') {
    throw new AppError(
      409,
      'POOL_BOOKING_NOT_CANCELLABLE',
      'Pengajuan yang sudah diproses tidak dapat dibatalkan. Hubungi admin.',
    );
  }

  const cancelled = await db
    .update(poolBookings)
    .set({ status: 'cancelled', cancelledAt: new Date(), updatedAt: new Date() })
    .where(and(eq(poolBookings.id, request.id), eq(poolBookings.status, 'requested')))
    .returning({ id: poolBookings.id });

  if (cancelled.length === 0) {
    throw new AppError(
      409,
      'POOL_BOOKING_NOT_CANCELLABLE',
      'Status pengajuan baru saja berubah. Muat ulang lalu coba lagi.',
    );
  }

  return { id: request.id, status: 'cancelled' as const };
}