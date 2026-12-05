import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * Enum milik aplikasi baru. Karena database yang dipakai bersama sudah memiliki
 * `user_role`, `ticket_status` dan `payment_status` dengan nilai berbeda, semua enum
 * baru memakai nama terpisah (prefix `app_`/`catalog_`) agar tidak bentrok.
 */
export const userRoleEnum = pgEnum('user_role', ['customer', 'admin']);

export const categoryTypeEnum = pgEnum('category_type', ['ticket', 'schedule']);

export const accountStatusEnum = pgEnum('app_user_status', ['active', 'inactive', 'suspended']);

export const productStatusEnum = pgEnum('product_status', ['active', 'inactive', 'deleted']);

export const ticketStatusEnum = pgEnum('catalog_ticket_status', ['active', 'inactive', 'deleted']);

/**
 * Jenis pesanan yang masih didukung. Tabel `products`/`rentals` tetap ada di DB
 * (data lama), tetapi tidak lagi bisa dipesan.
 */
export const orderTypeEnum = pgEnum('order_type', ['ticket', 'pool_rental']);

export const issuedTicketStatusEnum = pgEnum('issued_ticket_status', [
  'unused',
  'checked_in',
  'expired',
  'cancelled',
]);

export const bookingStatusEnum = pgEnum('booking_status', [
  'pending',
  'confirmed',
  'cancelled',
  'expired',
  'completed',
]);

export const rentalStatusEnum = pgEnum('rental_status', ['available', 'unavailable', 'deleted']);

export const scheduleStatusEnum = pgEnum('schedule_status', ['active', 'inactive', 'deleted']);

export const paymentStatusEnum = pgEnum('app_payment_status', [
  'pending',
  'paid',
  'failed',
  'expired',
  'refunded',
  'paid_unfulfilled',
]);

export const paymentMethodEnum = pgEnum('payment_method', [
  'cash',
  'bank_transfer',
  'e_wallet',
  'card',
]);

/* -------------------------------------------------------------------------- */
/*                     Enum untuk fase lanjutan (v2)                          */
/* -------------------------------------------------------------------------- */

/**
 * Siklus hidup pesanan (satu jenis item per order).
 * Mapping status dokumen: Pending -> pending_payment, Paid -> paid,
 * Used -> completed, Expired -> expired, Cancelled -> cancelled.
 */
export const appOrderStatusEnum = pgEnum('app_order_status', [
  'pending_payment',
  'paid',
  'completed',
  'cancelled',
  'expired',
  'refunded',
]);

/** Status satu baris item di dalam pesanan. */
export const orderItemStatusEnum = pgEnum('order_item_status', [
  'pending',
  'paid',
  'used',
  'cancelled',
  'expired',
]);

/** Jenis item yang masih didukung setelah pembersihan lingkup. */
export const orderItemKindEnum = pgEnum('order_item_kind', ['ticket', 'pool_rental']);

/** Reservasi kolam penuh butuh persetujuan admin. */
export const poolBookingStatusEnum = pgEnum('app_pool_booking_status', [
  'requested',
  'approved',
  'rejected',
  'cancelled',
  'completed',
]);

/** Notifikasi in-app. */
export const notificationTypeEnum = pgEnum('notification_type', [
  'order',
  'payment',
  'ticket',
  'pool_booking',
  'system',
]);
