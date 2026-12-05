/**
 * Tabel untuk fase lanjutan SwimEase.
 *
 * Lingkup final: tiket + jadwal kolam, sewa kolam penuh (pool rental),
 * order/payment, verifikasi kasir, admin, audit log, dan notifikasi.
 *
 * CATATAN: tabel `products` dan `rentals` di database TIDAK di-drop (data lama
 * dipertahankan), tetapi tidak lagi diekspos lewat API, booking, atau katalog.
 */
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  appOrderStatusEnum,
  notificationTypeEnum,
  orderItemKindEnum,
  orderItemStatusEnum,
  poolBookingStatusEnum,
} from './enums';
import { poolSchedules, tickets } from './products';
import { users } from './users';

/* -------------------------------------------------------------------------- */
/*                       Pesanan (satu jenis item per order)                  */
/* -------------------------------------------------------------------------- */

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderCode: varchar('order_code', { length: 40 }).notNull(),

    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'restrict' })
      .notNull(),

    status: appOrderStatusEnum('status').notNull().default('pending_payment'),

    /** `ticket` = pembelian tiket masuk, `pool_rental` = sewa kolam penuh. */
    itemKind: orderItemKindEnum('item_kind').notNull(),
    itemId: uuid('item_id').notNull(),
    /** Snapshot nama agar riwayat tidak berubah saat katalog diedit. */
    itemName: varchar('item_name', { length: 180 }).notNull(),

    quantity: integer('quantity').notNull(),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull(),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull(),

    /** Jadwal kolam yang dipakai (tiket: sesi kunjungan; sewa: sesi yang disewa). */
    scheduleId: uuid('schedule_id').references(() => poolSchedules.id, {
      onDelete: 'restrict',
    }),
    visitDate: date('visit_date'),
    startTime: time('start_time'),
    endTime: time('end_time'),

    notes: text('notes'),

    /** Penanda reservasi kuota sudah dilakukan (dilepas saat expired/cancel). */
    inventoryReserved: boolean('inventory_reserved').notNull().default(false),

    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),

    /** Diisi bila dana sudah masuk tapi pesanan tidak bisa dipenuhi (perlu refund). */
    needsRefund: boolean('needs_refund').notNull().default(false),
    refundReason: text('refund_reason'),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('orders_code_unique').on(table.orderCode),
    index('orders_user_idx').on(table.userId),
    index('orders_status_idx').on(table.status),
    index('orders_expires_idx').on(table.expiresAt),
    index('orders_schedule_idx').on(table.scheduleId),
  ],
);

/**
 * Baris faktur (1 item per order saat ini, tetapi tabelnya tetap multi-baris
 * supaya struk dan detail per item konsisten). `ticketBookingId` menautkan ke
 * buku besar tiket lama agar penerbitan tiket tetap memakai mekanisme idempoten.
 */
export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .references(() => orders.id, { onDelete: 'cascade' })
      .notNull(),

    itemKind: orderItemKindEnum('item_kind').notNull(),
    itemId: uuid('item_id').notNull(),
    itemName: varchar('item_name', { length: 180 }).notNull(),

    quantity: integer('quantity').notNull(),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull(),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),

    status: orderItemStatusEnum('status').notNull().default('pending'),

    ticketBookingId: serial('ticket_booking_id'),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('order_items_order_idx').on(table.orderId),
    index('order_items_kind_idx').on(table.itemKind),
  ],
);

/* -------------------------------------------------------------------------- */
/*                 Sewa kolam penuh (butuh persetujuan admin)                  */
/* -------------------------------------------------------------------------- */

export const poolBookings = pgTable(
  'pool_bookings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    requestCode: varchar('request_code', { length: 40 }).notNull(),

    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'restrict' })
      .notNull(),
    scheduleId: uuid('schedule_id')
      .references(() => poolSchedules.id, { onDelete: 'restrict' })
      .notNull(),

    bookingDate: date('booking_date').notNull(),
    startTime: time('start_time').notNull(),
    endTime: time('end_time').notNull(),
    durationHours: integer('duration_hours').notNull().default(1),

    participantCount: integer('participant_count').notNull(),
    price: numeric('price', { precision: 12, scale: 2 }).notNull().default('0'),

    status: poolBookingStatusEnum('status').notNull().default('requested'),

    rejectionReason: text('rejection_reason'),
    notes: text('notes'),
    approvedBy: uuid('approved_by').references(() => users.id, { onDelete: 'set null' }),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),

    /** Kapasitas jadwal sudah dipesan (di-set saat approved). */
    inventoryDeducted: boolean('inventory_deducted').notNull().default(false),

    orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('pool_bookings_code_unique').on(table.requestCode),
    index('pool_bookings_user_idx').on(table.userId),
    index('pool_bookings_schedule_idx').on(table.scheduleId),
    index('pool_bookings_status_idx').on(table.status),
    index('pool_bookings_date_idx').on(table.bookingDate),
  ],
);

/* -------------------------------------------------------------------------- */
/*                        Notifikasi & audit log admin                        */
/* -------------------------------------------------------------------------- */

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),

    type: notificationTypeEnum('type').notNull().default('system'),
    title: varchar('title', { length: 180 }).notNull(),
    body: text('body'),

    referenceId: varchar('reference_id', { length: 64 }),
    data: jsonb('data'),

    readAt: timestamp('read_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('notifications_user_idx').on(table.userId),
    index('notifications_read_idx').on(table.readAt),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    actorEmail: varchar('actor_email', { length: 255 }),

    action: varchar('action', { length: 80 }).notNull(),
    entity: varchar('entity', { length: 80 }).notNull(),
    entityId: varchar('entity_id', { length: 64 }),

    /** Ringkasan sebelum/sesudah (jangan simpan data sensitif seperti password). */
    metadata: jsonb('metadata'),
    ipAddress: varchar('ip_address', { length: 64 }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_actor_idx').on(table.actorId),
    index('audit_logs_entity_idx').on(table.entity, table.entityId),
    index('audit_logs_created_idx').on(table.createdAt),
  ],
);

/* -------------------------------------------------------------------------- */
/*                                  Tipe hasil                                */
/* -------------------------------------------------------------------------- */

export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
export type PoolBooking = typeof poolBookings.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type AuditLog = typeof auditLogs.$inferSelect;

/** Jenis item yang masih didukung setelah pembersihan lingkup. */
export const ORDER_ITEM_KINDS = ['ticket', 'pool_rental'] as const;
export type OrderItemKind = (typeof ORDER_ITEM_KINDS)[number];

export { tickets, poolSchedules };
