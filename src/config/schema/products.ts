import {
  boolean,
  date,
  index,
  integer,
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
  bookingStatusEnum,
  categoryTypeEnum,
  issuedTicketStatusEnum,
  orderTypeEnum,
  paymentMethodEnum,
  paymentStatusEnum,
  scheduleStatusEnum,
  ticketStatusEnum,
} from './enums';
import { users } from './users';

/**
 * CATATAN LINGKUP
 * Tabel `products` dan `rentals` masih ada di database (data lama tidak di-drop),
 * tetapi tidak lagi didefinisikan di sini, tidak diekspos API, dan tidak bisa
 * dipesan. Kalau nanti dibutuhkan lagi, definisinya bisa dikembalikan.
 */

export const categories = pgTable(
  'categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    name: varchar('name', { length: 100 }).notNull(),
    slug: varchar('slug', { length: 120 }).notNull(),

    /** `ticket` untuk tiket masuk, `schedule` untuk sewa kolam penuh. */
    type: categoryTypeEnum('type').default('ticket').notNull(),

    description: text('description'),

    isActive: boolean('is_active').default(true).notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('categories_slug_unique').on(table.slug),
    index('categories_active_idx').on(table.isActive),
  ],
);

export const tickets = pgTable(
  'tickets',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    categoryId: uuid('category_id')
      .references(() => categories.id, { onDelete: 'restrict', onUpdate: 'cascade' })
      .notNull(),

    name: varchar('name', { length: 150 }).notNull(),
    description: text('description'),

    price: numeric('price', { precision: 12, scale: 2 }).notNull(),
    stock: integer('stock').default(0).notNull(),

    imageUrl: text('image_url'),

    status: ticketStatusEnum('status').default('active').notNull(),
    isActive: boolean('is_active').default(true).notNull(),

    validFrom: date('valid_from').notNull(),
    validUntil: date('valid_until').notNull(),

    deletedAt: timestamp('deleted_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('tickets_category_idx').on(table.categoryId),
    index('tickets_status_idx').on(table.status),
    index('tickets_active_idx').on(table.isActive),
    index('tickets_valid_date_idx').on(table.validFrom, table.validUntil),
  ],
);

/**
 * Buku besar tiket: satu baris = satu pembelian (bisa berisi `quantity` tiket).
 * Setelah Fase 3 tiket WAJIB terikat ke jadwal/sesi kolam (`schedule_id`).
 */
export const ticketBookings = pgTable(
  'ticket_bookings',
  {
    id: serial('id').primaryKey(),

    bookingCode: varchar('booking_code', { length: 40 }).notNull(),

    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'restrict', onUpdate: 'cascade' })
      .notNull(),

    /** Hanya `ticket` dan `pool_rental` yang didukung. */
    orderType: orderTypeEnum('order_type').notNull(),

    ticketId: uuid('ticket_id').references(() => tickets.id, {
      onDelete: 'restrict',
      onUpdate: 'cascade',
    }),

    /** FK diperbaiki: dulu dideklarasikan `serial` padahal kolomnya integer. */
    scheduleId: integer('schedule_id'),

    /** Order induk (fase v2). Null untuk data lama. */
    orderId: uuid('order_id'),

    visitDate: timestamp('visit_date', { withTimezone: true }).notNull(),
    quantity: integer('quantity').notNull(),

    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull(),
    totalAmount: numeric('total_amount', { precision: 12, scale: 2 }).notNull(),

    inventoryDeducted: boolean('inventory_deducted').default(false).notNull(),

    status: bookingStatusEnum('status').default('pending').notNull(),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('ticket_bookings_code_unique').on(table.bookingCode),
    index('ticket_bookings_user_idx').on(table.userId),
    index('ticket_bookings_ticket_idx').on(table.ticketId),
    index('ticket_bookings_status_idx').on(table.status),
  ],
);

export const issuedTickets = pgTable(
  'issued_tickets',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    /** FK diperbaiki: dulu dideklarasikan `serial` padahal kolomnya integer. */
    bookingId: integer('booking_id')
      .references(() => ticketBookings.id, { onDelete: 'restrict', onUpdate: 'cascade' })
      .notNull(),

    ticketCode: varchar('ticket_code', { length: 80 }).notNull(),

    /**
     * `unused`        -> belum dipakai (status dokumen: Paid)
     * `checked_in`    -> sudah dipakai (status dokumen: Used)
     * `expired`       -> lewat tanggal kunjungan (status dokumen: Expired)
     * `cancelled`     -> order batal/refund (status dokumen: Cancelled)
     */
    status: issuedTicketStatusEnum('status').default('unused').notNull(),

    usedAt: timestamp('used_at', { withTimezone: true }),
    verifiedBy: uuid('verified_by').references(() => users.id, { onDelete: 'set null' }),

    /** Salinan tanggal kunjungan agar job expire tidak perlu join. */
    visitDate: date('visit_date'),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('issued_tickets_code_unique').on(table.ticketCode),
    index('issued_tickets_booking_idx').on(table.bookingId),
    index('issued_tickets_status_idx').on(table.status),
    index('issued_tickets_visit_idx').on(table.visitDate),
  ],
);

export const poolSchedules = pgTable(
  'pool_schedules',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    name: varchar('name', { length: 120 }).notNull(),

    scheduleDate: date('schedule_date').notNull(),
    startTime: time('start_time').notNull(),
    endTime: time('end_time').notNull(),

    capacity: integer('capacity').notNull(),
    bookedCapacity: integer('booked_capacity').default(0).notNull(),

    status: scheduleStatusEnum('status').default('active').notNull(),
    isActive: boolean('is_active').default(true).notNull(),

    deletedAt: timestamp('deleted_at', { withTimezone: true }),

    /** Harga sewa kolam penuh per sesi. 0 = tidak dapat disewa penuh. */
    rentalPrice: numeric('rental_price', { precision: 12, scale: 2 }).default('0').notNull(),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('pool_schedules_date_idx').on(table.scheduleDate),
    index('pool_schedules_status_idx').on(table.status),
    index('pool_schedules_active_idx').on(table.isActive),
  ],
);

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),

    /** FK diperbaiki: dulu dideklarasikan `serial` padahal kolomnya integer. */
    bookingId: integer('booking_id')
      .references(() => ticketBookings.id, { onDelete: 'restrict', onUpdate: 'cascade' })
      .notNull(),

    /**
     * Order induk. Kolom ini bertipe varchar di database (berisi order code)
     * dan dipakai juga sebagai `order_id` untuk Midtrans.
     */
    orderId: varchar('order_id', { length: 64 }).notNull(),

    /** Referensi uuid ke `orders.id` (kolom terpisah di fase v2). */
    orderRef: uuid('order_ref'),

    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),

    method: paymentMethodEnum('method').default('e_wallet'),

    status: paymentStatusEnum('status').default('pending').notNull(),

    snapToken: text('snap_token'),
    /** Token Snap punya masa berlaku; simpan agar tidak dipakai ulang setelah kedaluwarsa. */
    snapTokenExpiresAt: timestamp('snap_token_expires_at', { withTimezone: true }),

    redirectUrl: text('redirect_url'),

    providerRef: varchar('provider_ref', { length: 150 }),

    paidAt: timestamp('paid_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('payments_booking_idx').on(table.bookingId),
    uniqueIndex('payments_order_id_unique').on(table.orderId),
    index('payments_order_ref_idx').on(table.orderRef),
    index('payments_provider_idx').on(table.providerRef),
  ],
);

export type Category = typeof categories.$inferSelect;
export type Ticket = typeof tickets.$inferSelect;
export type PoolSchedule = typeof poolSchedules.$inferSelect;
export type TicketBooking = typeof ticketBookings.$inferSelect;
export type NewTicketBooking = typeof ticketBookings.$inferInsert;
export type IssuedTicket = typeof issuedTickets.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type NewPayment = typeof payments.$inferInsert;
