-- 0002: status yang dibutuhkan alur pembayaran & tiket.
--
-- Latar belakang:
--   * `expire` dari Midtrans sebelumnya dipetakan ke `failed`, sehingga status
--     "kedaluwarsa" tidak bisa dibedakan dari "gagal bayar".
--   * `refunded` ada di enum tetapi tidak pernah dipakai.
--   * Pembayaran sukses yang stoknya sudah habis sebelumnya menggantung
--     `pending` selamanya (tanpa penanda untuk refund manual).
--
-- Sifat: aditif dan idempotent. Aman dijalankan berulang.
-- Catatan: ADD VALUE tidak bisa dipakai lalu langsung dirujuk di transaksi yang
-- sama pada PostgreSQL < 12; jalankan file ini dengan apply-sql.ts (satu
-- transaksi khusus DDL, tanpa DML yang memakai nilai baru).

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'booking_status' AND e.enumlabel = 'expired'
  ) THEN
    ALTER TYPE "booking_status" ADD VALUE 'expired';
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'app_payment_status' AND e.enumlabel = 'expired'
  ) THEN
    ALTER TYPE "app_payment_status" ADD VALUE 'expired';
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'app_payment_status' AND e.enumlabel = 'paid_unfulfilled'
  ) THEN
    ALTER TYPE "app_payment_status" ADD VALUE 'paid_unfulfilled';
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'issued_ticket_status' AND e.enumlabel = 'expired'
  ) THEN
    ALTER TYPE "issued_ticket_status" ADD VALUE 'expired';
  END IF;
END $$;

-- Stok tidak boleh negatif dan kapasitas jadwal tidak boleh terlampaui.
-- NOT VALID: tidak memblokir migrasi bila data lama sudah melanggar; tetap
-- dicek untuk baris baru.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tickets_stock_non_negative') THEN
    ALTER TABLE "tickets" ADD CONSTRAINT "tickets_stock_non_negative" CHECK ("stock" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_stock_non_negative') THEN
    ALTER TABLE "products" ADD CONSTRAINT "products_stock_non_negative" CHECK ("stock" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rentals_stock_non_negative') THEN
    ALTER TABLE "rentals" ADD CONSTRAINT "rentals_stock_non_negative" CHECK ("stock" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tickets_price_non_negative') THEN
    ALTER TABLE "tickets" ADD CONSTRAINT "tickets_price_non_negative" CHECK ("price" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'products_price_non_negative') THEN
    ALTER TABLE "products" ADD CONSTRAINT "products_price_non_negative" CHECK ("price" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pool_schedules_capacity_bounds') THEN
    ALTER TABLE "pool_schedules"
      ADD CONSTRAINT "pool_schedules_capacity_bounds"
      CHECK ("capacity" >= 0 AND "booked_capacity" >= 0 AND "booked_capacity" <= "capacity") NOT VALID;
  END IF;
END $$;
