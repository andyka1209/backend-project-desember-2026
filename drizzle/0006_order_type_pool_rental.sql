-- 0006: tambah nilai `pool_rental` ke enum `order_type`
--
-- Schema Drizzle sudah memakai `pool_rental`, tetapi enum di database masih
-- berisi nilai lama (ticket, product, rental, schedule). Nilai lama tetap
-- dipertahankan untuk data historis; aplikasi tidak menulisnya lagi.
--
-- Idempotent: nilai hanya ditambah bila belum ada.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'order_type' AND e.enumlabel = 'pool_rental'
  ) THEN
    ALTER TYPE "order_type" ADD VALUE 'pool_rental';
  END IF;
END $$;
