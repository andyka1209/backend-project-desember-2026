import { and, asc, count, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbExecutor } from '../config/db';
import { orderItems, orders, poolBookings } from '../config/schema/commerce';
import { issuedTickets, payments, poolSchedules, ticketBookings } from '../config/schema/products';
import { users } from '../config/schema/users';
import { AppError } from '../utils/app-error';
import { csvTextCell } from '../utils/csv';
import { dateAtLocalTime, localDateKey } from '../utils/date.helper';
import type { PaginationQuery } from '../utils/query.helper';
import { markPoolBookingCancelledForOrder, releaseInventoryForOrder } from '../utils/transaction.helper';
import { createNotification, recordAuditLog } from './activity.service';

/* -------------------------------------------------------------------------- */
/*                          Manajemen pelanggan                               */
/* -------------------------------------------------------------------------- */

export const updateCustomerStatusSchema = z.object({
  status: z.enum(['active', 'inactive', 'suspended'], {
    message: 'Status harus active, inactive, atau suspended',
  }),
  reason: z.string().trim().max(300).optional(),
});

export async function listCustomers(query: PaginationQuery & { status?: string }) {
  const conditions: (SQL | undefined)[] = [];
  if (query.search) {
    const pattern = `%${query.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(or(ilike(users.name, pattern), ilike(users.email, pattern)));
  }
  if (query.status) conditions.push(eq(users.status, query.status as 'active'));

  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [items, totalRows] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        phone: users.phone,
        role: users.role,
        status: users.status,
        isVerified: users.isVerified,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt))
      .limit(query.limit)
      .offset(query.offset),
    db.select({ value: count() }).from(users).where(where),
  ]);

  return { items, total: Number(totalRows[0]?.value ?? 0) };
}

export async function getCustomerDetail(customerId: string) {
  const [customer] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      address: users.address,
      role: users.role,
      status: users.status,
      isVerified: users.isVerified,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(eq(users.id, customerId))
    .limit(1);

  if (!customer) {
    throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Pelanggan tidak ditemukan');
  }

  const orderStats = await db
    .select({
      totalOrders: count(),
      totalSpent: sql<string>`coalesce(sum(case when ${orders.status} in ('paid','completed') then ${orders.totalAmount} else 0 end), 0)::text`,
    })
    .from(orders)
    .where(eq(orders.userId, customerId));

  const recentOrders = await db
    .select({
      id: orders.id,
      orderCode: orders.orderCode,
      status: orders.status,
      totalAmount: orders.totalAmount,
      itemName: orders.itemName,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .where(eq(orders.userId, customerId))
    .orderBy(desc(orders.createdAt))
    .limit(10);

  return {
    ...customer,
    stats: {
      totalOrders: Number(orderStats[0]?.totalOrders ?? 0),
      totalSpent: orderStats[0]?.totalSpent ?? '0',
    },
    recentOrders,
  };
}

/** Admin tidak boleh menonaktifkan akunnya sendiri (mencegah lockout). */
export async function updateCustomerStatus(
  actor: { id: string; email: string },
  customerId: string,
  rawInput: unknown,
  ipAddress?: string,
) {
  const input = updateCustomerStatusSchema.parse(rawInput);

  if (actor.id === customerId && input.status !== 'active') {
    throw new AppError(
      409,
      'CANNOT_MODIFY_SELF',
      'Anda tidak dapat menonaktifkan akun Anda sendiri',
    );
  }

  const [before] = await db.select().from(users).where(eq(users.id, customerId)).limit(1);
  if (!before) {
    throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Pelanggan tidak ditemukan');
  }

  const [updated] = await db
    .update(users)
    .set({ status: input.status, updatedAt: new Date() })
    .where(eq(users.id, customerId))
    .returning({ id: users.id, status: users.status });

  await recordAuditLog(db, {
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'customer.status_update',
    entity: 'users',
    entityId: customerId,
    metadata: { before: before.status, after: input.status, reason: input.reason ?? null },
    ipAddress,
  });

  await createNotification(db, {
    userId: customerId,
    type: 'system',
    title: 'Status akun diperbarui',
    body:
      input.status === 'active'
        ? 'Akun Anda sudah aktif kembali.'
        : `Akun Anda dinonaktifkan${input.reason ? `: ${input.reason}` : ''}.`,
  });

  return updated;
}

/* -------------------------------------------------------------------------- */
/*                        Daftar order & payment                              */
/* -------------------------------------------------------------------------- */

export async function listAllOrders(
  query: PaginationQuery & {
    status?: string;
    userId?: string;
    from?: string;
    to?: string;
    needsRefund?: boolean;
  },
) {
  const conditions: (SQL | undefined)[] = [];

  if (query.status) conditions.push(eq(orders.status, query.status as 'paid'));
  if (query.userId) conditions.push(eq(orders.userId, query.userId));
  if (query.needsRefund) conditions.push(eq(orders.needsRefund, true));
  if (query.from) conditions.push(gte(orders.createdAt, new Date(query.from)));
  if (query.to) conditions.push(lte(orders.createdAt, new Date(query.to)));
  if (query.search) {
    const pattern = `%${query.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(
      or(ilike(orders.orderCode, pattern), ilike(orders.itemName, pattern), ilike(users.email, pattern)),
    );
  }

  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [items, totalRows] = await Promise.all([
    db
      .select({
        id: orders.id,
        orderCode: orders.orderCode,
        status: orders.status,
        itemKind: orders.itemKind,
        itemName: orders.itemName,
        quantity: orders.quantity,
        totalAmount: orders.totalAmount,
        needsRefund: orders.needsRefund,
        visitDate: orders.visitDate,
        createdAt: orders.createdAt,
        expiresAt: orders.expiresAt,
        userEmail: users.email,
        userName: users.name,
        paymentStatus: payments.status,
        paymentMethod: payments.method,
      })
      .from(orders)
      .innerJoin(users, eq(users.id, orders.userId))
      .leftJoin(payments, eq(payments.orderRef, orders.id))
      .where(where)
      .orderBy(desc(orders.createdAt))
      .limit(query.limit)
      .offset(query.offset),
    db
      .select({ value: count() })
      .from(orders)
      .innerJoin(users, eq(users.id, orders.userId))
      .where(where),
  ]);

  return { items, total: Number(totalRows[0]?.value ?? 0) };
}

export async function listPayments(
  query: PaginationQuery & { status?: string; from?: string; to?: string },
) {
  const conditions: (SQL | undefined)[] = [];
  if (query.status) conditions.push(eq(payments.status, query.status as 'paid'));
  if (query.from) conditions.push(gte(payments.createdAt, new Date(query.from)));
  if (query.to) conditions.push(lte(payments.createdAt, new Date(query.to)));

  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [items, totalRows] = await Promise.all([
    db
      .select({
        id: payments.id,
        orderRef: payments.orderRef,
        status: payments.status,
        method: payments.method,
        amount: payments.amount,
        providerRef: payments.providerRef,
        paidAt: payments.paidAt,
        createdAt: payments.createdAt,
        orderCode: orders.orderCode,
        userEmail: users.email,
      })
      .from(payments)
      .leftJoin(orders, eq(orders.id, payments.orderRef))
      .leftJoin(ticketBookings, eq(ticketBookings.id, payments.bookingId))
      .leftJoin(users, eq(users.id, ticketBookings.userId))
      .where(where)
      .orderBy(desc(payments.createdAt))
      .limit(query.limit)
      .offset(query.offset),
    db.select({ value: count() }).from(payments).where(where),
  ]);

  return { items, total: Number(totalRows[0]?.value ?? 0) };
}

/* -------------------------------------------------------------------------- */
/*                          Dashboard & laporan                               */
/* -------------------------------------------------------------------------- */

const REVENUE_STATUSES = ['paid', 'completed'] as const;
void REVENUE_STATUSES;

export async function getDashboardStats(executor: DbExecutor = db) {
  const todayKey = localDateKey(new Date());
  const startOfToday = dateAtLocalTime(todayKey, '00:00');
  const startOfMonth = dateAtLocalTime(`${todayKey.slice(0, 7)}-01`, '00:00');

  const revenueExpr = sql<string>`coalesce(sum(${payments.amount}), 0)::text`;

  const [todayRevenue] = await executor
    .select({ value: revenueExpr })
    .from(payments)
    .where(and(eq(payments.status, 'paid'), gte(payments.paidAt, startOfToday)));

  const [monthRevenue] = await executor
    .select({ value: revenueExpr })
    .from(payments)
    .where(and(eq(payments.status, 'paid'), gte(payments.paidAt, startOfMonth)));

  const [orderCounts] = await executor
    .select({
      total: count(),
      pending: sql<number>`count(*) filter (where ${orders.status} = 'pending_payment')::int`,
      paid: sql<number>`count(*) filter (where ${orders.status} = 'paid')::int`,
      completed: sql<number>`count(*) filter (where ${orders.status} = 'completed')::int`,
      cancelled: sql<number>`count(*) filter (where ${orders.status} in ('cancelled','expired'))::int`,
      needsRefund: sql<number>`count(*) filter (where ${orders.needsRefund} = true)::int`,
    })
    .from(orders);

  const [ticketCounts] = await executor
    .select({
      total: count(),
      used: sql<number>`count(*) filter (where ${issuedTickets.status} = 'checked_in')::int`,
      unused: sql<number>`count(*) filter (where ${issuedTickets.status} = 'unused')::int`,
      expired: sql<number>`count(*) filter (where ${issuedTickets.status} = 'expired')::int`,
    })
    .from(issuedTickets);

  const [customerCount] = await executor
    .select({ value: count() })
    .from(users)
    .where(eq(users.role, 'customer'));

  const [poolStats] = await executor
    .select({
      capacity: sql<number>`coalesce(sum(${poolSchedules.capacity}), 0)::int`,
      booked: sql<number>`coalesce(sum(${poolSchedules.bookedCapacity}), 0)::int`,
      sessions: count(),
    })
    .from(poolSchedules)
    .where(and(eq(poolSchedules.isActive, true), gte(poolSchedules.scheduleDate, todayKey)));

  const [poolRequests] = await executor
    .select({
      pending: sql<number>`count(*) filter (where ${poolBookings.status} = 'requested')::int`,
      approved: sql<number>`count(*) filter (where ${poolBookings.status} = 'approved')::int`,
    })
    .from(poolBookings);

  const capacity = Number(poolStats?.capacity ?? 0);
  const booked = Number(poolStats?.booked ?? 0);

  return {
    revenue: {
      today: todayRevenue?.value ?? '0',
      thisMonth: monthRevenue?.value ?? '0',
    },
    orders: {
      total: Number(orderCounts?.total ?? 0),
      pendingPayment: Number(orderCounts?.pending ?? 0),
      paid: Number(orderCounts?.paid ?? 0),
      completed: Number(orderCounts?.completed ?? 0),
      cancelled: Number(orderCounts?.cancelled ?? 0),
      needsRefund: Number(orderCounts?.needsRefund ?? 0),
    },
    tickets: {
      total: Number(ticketCounts?.total ?? 0),
      used: Number(ticketCounts?.used ?? 0),
      unused: Number(ticketCounts?.unused ?? 0),
      expired: Number(ticketCounts?.expired ?? 0),
    },
    customers: { total: Number(customerCount?.value ?? 0) },
    poolOccupancy: {
      upcomingSessions: Number(poolStats?.sessions ?? 0),
      capacity,
      booked,
      percent: capacity > 0 ? Math.round((booked / capacity) * 100) : 0,
    },
    poolBookings: {
      pendingApproval: Number(poolRequests?.pending ?? 0),
      approved: Number(poolRequests?.approved ?? 0),
    },
  };
}

export interface RevenueReportRow {
  period: string;
  orders: number;
  grossRevenue: string;
}

/**
 * Laporan pendapatan per hari (atau per bulan bila granularity=month).
 * Memakai `paid_at` agar pendapatan dihitung saat uang masuk.
 */
export async function getRevenueReport(params: {
  from: string;
  to: string;
  granularity: 'day' | 'month';
}): Promise<RevenueReportRow[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(params.from) || !/^\d{4}-\d{2}-\d{2}$/.test(params.to)) {
    throw new AppError(400, 'INVALID_DATE_RANGE', 'Format tanggal harus YYYY-MM-DD');
  }

  const from = dateAtLocalTime(params.from, '00:00');
  const to = new Date(dateAtLocalTime(params.to, '23:59').getTime() + 59_000);

  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new AppError(400, 'INVALID_DATE_RANGE', 'Format tanggal laporan tidak valid');
  }
  if (from > to) {
    throw new AppError(400, 'INVALID_DATE_RANGE', 'Tanggal awal tidak boleh setelah tanggal akhir');
  }

  const periodExpr =
    params.granularity === 'month'
      ? sql<string>`to_char(date_trunc('month', ${payments.paidAt}), 'YYYY-MM')`
      : sql<string>`to_char(date_trunc('day', ${payments.paidAt}), 'YYYY-MM-DD')`;

  const rows = await db
    .select({
      period: periodExpr,
      orders: sql<number>`count(distinct ${payments.orderRef})::int`,
      grossRevenue: sql<string>`coalesce(sum(${payments.amount}), 0)::text`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.status, 'paid'),
        gte(payments.paidAt, from),
        lte(payments.paidAt, to),
      ),
    )
    .groupBy(periodExpr)
    .orderBy(asc(periodExpr));

  return rows;
}

/** CSV siap unduh; nilai dikutip agar aman untuk koma dan kutip. */
export function revenueReportToCsv(rows: RevenueReportRow[]): string {
  const escape = csvTextCell;
  const header = ['periode', 'jumlah_order', 'pendapatan'].join(',');
  const body = rows.map((row) =>
    [escape(row.period), row.orders, escape(row.grossRevenue)].join(','),
  );
  const total = rows.reduce((sum, row) => sum + Number(row.grossRevenue), 0);
  return [header, ...body, ['TOTAL', '', escape(total.toFixed(2))].join(',')].join('\r\n');
}

/* -------------------------------------------------------------------------- */
/*                          Pembatalan & refund                               */
/* -------------------------------------------------------------------------- */

export async function adminCancelOrder(
  actor: { id: string; email: string },
  orderId: string,
  reason: string | undefined,
  ipAddress?: string,
) {
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!order) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Pesanan tidak ditemukan');
    }

    const cancellable = ['pending_payment', 'paid'];
    if (!cancellable.includes(order.status)) {
      throw new AppError(
        409,
        'ORDER_NOT_CANCELLABLE',
        `Pesanan berstatus ${order.status} tidak dapat dibatalkan`,
      );
    }

    const wasPaid = order.status === 'paid';

    // Lepas reservasi kuota bila masih dipegang.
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
      .set({
        status: wasPaid ? 'refunded' : 'cancelled',
        inventoryReserved: false,
        needsRefund: wasPaid,
        refundReason: wasPaid ? (reason ?? 'Dibatalkan oleh admin') : order.refundReason,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));

    await tx
      .update(orderItems)
      .set({ status: 'cancelled' })
      .where(eq(orderItems.orderId, order.id));

    const bookingIds = await tx
      .select({ id: ticketBookings.id })
      .from(ticketBookings)
      .where(eq(ticketBookings.orderId, order.id));

    if (bookingIds.length > 0) {
      const ids = bookingIds.map((row) => row.id);
      await tx
        .update(issuedTickets)
        .set({ status: 'cancelled' })
        .where(and(inArray(issuedTickets.bookingId, ids), eq(issuedTickets.status, 'unused')));
      await tx
        .update(ticketBookings)
        .set({ status: 'cancelled', inventoryDeducted: false })
        .where(inArray(ticketBookings.id, ids));
    }

    await tx
      .update(payments)
      .set({ status: wasPaid ? 'refunded' : 'failed', updatedAt: new Date() })
      .where(eq(payments.orderRef, order.id));

    await recordAuditLog(tx, {
      actorId: actor.id,
      actorEmail: actor.email,
      action: wasPaid ? 'order.refund' : 'order.cancel',
      entity: 'orders',
      entityId: order.id,
      metadata: { before: order.status, reason: reason ?? null },
      ipAddress,
    });

    await createNotification(tx, {
      userId: order.userId,
      type: 'order',
      title: wasPaid ? 'Pesanan direfund' : 'Pesanan dibatalkan',
      body: `Pesanan ${order.orderCode} ${wasPaid ? 'dibatalkan dan akan direfund' : 'dibatalkan'}${reason ? `: ${reason}` : '.'}`,
      referenceId: order.orderCode,
    });

    return { id: order.id, status: wasPaid ? 'refunded' : 'cancelled' };
  });
}

export async function markOrderNeedsRefund(
  actor: { id: string; email: string },
  orderId: string,
  needsRefund: boolean,
  reason?: string,
  ipAddress?: string,
) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Pesanan tidak ditemukan');
  }

  await db
    .update(orders)
    .set({ needsRefund, refundReason: reason ?? order.refundReason, updatedAt: new Date() })
    .where(eq(orders.id, orderId));

  await recordAuditLog(db, {
    actorId: actor.id,
    actorEmail: actor.email,
    action: needsRefund ? 'order.flag_refund' : 'order.unflag_refund',
    entity: 'orders',
    entityId: orderId,
    metadata: { reason: reason ?? null },
    ipAddress,
  });

  return { id: orderId, needsRefund };
}