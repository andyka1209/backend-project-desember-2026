-- 0004: perbaikan kolom referensi order pada `payments`
--
-- Latar belakang: `payments.order_id` di database lama bertipe varchar dan
-- berisi order code Midtrans (dipakai juga sebagai `order_id` provider).
-- Schema sempat salah menganggap kolom itu uuid, sehingga join gagal.
--
-- Perbaikan: tambah `order_ref` (uuid) untuk relasi ke `orders.id`.
-- `order_id` (varchar) dipertahankan sebagai order code.
--
-- Idempotent.

ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "order_ref" uuid;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_order_ref_fk') THEN
    ALTER TABLE "payments"
      ADD CONSTRAINT "payments_order_ref_fk"
      FOREIGN KEY ("order_ref") REFERENCES "orders"("id") ON DELETE set null;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "payments_order_ref_idx" ON "payments" ("order_ref");

-- Backfill: tautkan pembayaran lama yang order code-nya cocok dengan orders.
UPDATE "payments" p
SET "order_ref" = o."id"
FROM "orders" o
WHERE p."order_ref" IS NULL AND p."order_id" = o."order_code";
