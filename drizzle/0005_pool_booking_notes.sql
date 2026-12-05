-- 0005: simpan catatan pengajuan sewa kolam
--
-- `createPoolBookingSchema` menerima `notes`, tetapi tabel `pool_bookings`
-- belum punya kolomnya. Tambahan ini idempotent dan tidak mengubah data lama.

ALTER TABLE "pool_bookings" ADD COLUMN IF NOT EXISTS "notes" text;
