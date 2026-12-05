-- ============================================================================
-- 0003: Fase 1-4 — pembersihan lingkup + tabel order/tiket/sewa-kolam
-- ============================================================================
-- Lingkup final: tiket + jadwal kolam, sewa kolam penuh, order/payment,
-- verifikasi kasir, admin, audit log, notifikasi.
--
-- ATURAN:
--  * Idempotent: aman dijalankan berulang (IF NOT EXISTS / DO blocks).
--  * TIDAK menghapus data. Tabel `products` dan `rentals` sengaja TIDAK di-drop;
--    hanya dinonaktifkan dari API.
--  * Semua DDL; jalankan dengan: npm run db:apply -- drizzle/0003_fase1_4_order_tiket.sql
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Enum baru
-- ---------------------------------------------------------------------------
DO $$ BEGIN
  CREATE TYPE "app_order_status" AS ENUM ('pending_payment','paid','completed','cancelled','expired','refunded');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "order_item_status" AS ENUM ('pending','paid','used','cancelled','expired');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "order_item_kind" AS ENUM ('ticket','pool_rental');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "app_pool_booking_status" AS ENUM ('requested','approved','rejected','cancelled','completed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "notification_type" AS ENUM ('order','payment','ticket','pool_booking','system');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------
-- 2. users: kolom baru untuk profil & pencabutan token
-- ---------------------------------------------------------------------------
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "token_version" integer NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "address" text;

-- ---------------------------------------------------------------------------
-- 3. categories: type hanya ticket | schedule
--    Enum kategori lama masih memuat 'product' & 'rental'. Nilai yang belum
--    dipakai data dinonaktifkan dari sisi aplikasi; data lama yang mungkin
--    masih bertipe product/rental tidak diubah.
-- ---------------------------------------------------------------------------
ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "type" "category_type" DEFAULT 'ticket';
UPDATE "categories" SET "type" = 'ticket' WHERE "type" IS NULL;

-- ---------------------------------------------------------------------------
-- 4. tickets: kolom gambar + CHECK constraint
-- ---------------------------------------------------------------------------
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "image_url" text;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tickets_stock_non_negative') THEN
    ALTER TABLE "tickets" ADD CONSTRAINT "tickets_stock_non_negative" CHECK ("stock" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tickets_price_non_negative') THEN
    ALTER TABLE "tickets" ADD CONSTRAINT "tickets_price_non_negative" CHECK ("price" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tickets_valid_range') THEN
    ALTER TABLE "tickets" ADD CONSTRAINT "tickets_valid_range" CHECK ("valid_until" >= "valid_from") NOT VALID;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 5. pool_schedules: harga sewa kolam penuh + deleted_at + CHECK
-- ---------------------------------------------------------------------------
ALTER TABLE "pool_schedules" ADD COLUMN IF NOT EXISTS "rental_price" numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "pool_schedules" ADD COLUMN IF NOT EXISTS "deleted_at" timestamp with time zone;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pool_schedules_capacity_non_negative') THEN
    ALTER TABLE "pool_schedules" ADD CONSTRAINT "pool_schedules_capacity_non_negative"
      CHECK ("capacity" >= 0 AND "booked_capacity" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pool_schedules_booked_within_capacity') THEN
    ALTER TABLE "pool_schedules" ADD CONSTRAINT "pool_schedules_booked_within_capacity"
      CHECK ("booked_capacity" <= "capacity") NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pool_schedules_rental_price_non_negative') THEN
    ALTER TABLE "pool_schedules" ADD CONSTRAINT "pool_schedules_rental_price_non_negative"
      CHECK ("rental_price" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pool_schedules_time_order') THEN
    ALTER TABLE "pool_schedules" ADD CONSTRAINT "pool_schedules_time_order"
      CHECK ("end_time" > "start_time") NOT VALID;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 6. ticket_bookings & issued_tickets: tautan ke order + tanggal kunjungan tiket
-- ---------------------------------------------------------------------------
ALTER TABLE "ticket_bookings" ADD COLUMN IF NOT EXISTS "order_id" uuid;
CREATE INDEX IF NOT EXISTS "ticket_bookings_order_idx" ON "ticket_bookings" ("order_id");

ALTER TABLE "issued_tickets" ADD COLUMN IF NOT EXISTS "visit_date" date;
CREATE INDEX IF NOT EXISTS "issued_tickets_visit_idx" ON "issued_tickets" ("visit_date");

-- Backfill tanggal kunjungan tiket lama dari booking-nya (aman untuk data lama).
UPDATE "issued_tickets" it
SET "visit_date" = (tb."visit_date" AT TIME ZONE 'Asia/Jakarta')::date
FROM "ticket_bookings" tb
WHERE it."booking_id" = tb."id" AND it."visit_date" IS NULL;

-- ---------------------------------------------------------------------------
-- 7. payments: tautan order + TTL token Snap
-- ---------------------------------------------------------------------------
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "order_id" uuid;
ALTER TABLE "payments" ADD COLUMN IF NOT EXISTS "snap_token_expires_at" timestamp with time zone;
CREATE INDEX IF NOT EXISTS "payments_order_idx" ON "payments" ("order_id");

-- ---------------------------------------------------------------------------
-- 8. orders & order_items
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "orders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_code" varchar(40) NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE restrict,
  "status" "app_order_status" DEFAULT 'pending_payment' NOT NULL,
  "item_kind" "order_item_kind" NOT NULL,
  "item_id" uuid NOT NULL,
  "item_name" varchar(180) NOT NULL,
  "quantity" integer NOT NULL,
  "unit_price" numeric(12,2) NOT NULL,
  "total_amount" numeric(12,2) NOT NULL,
  "schedule_id" uuid REFERENCES "pool_schedules"("id") ON DELETE restrict,
  "visit_date" date,
  "start_time" time,
  "end_time" time,
  "notes" text,
  "inventory_reserved" boolean DEFAULT false NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "needs_refund" boolean DEFAULT false NOT NULL,
  "refund_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "orders_code_unique" ON "orders" ("order_code");
CREATE INDEX IF NOT EXISTS "orders_user_idx" ON "orders" ("user_id");
CREATE INDEX IF NOT EXISTS "orders_status_idx" ON "orders" ("status");
CREATE INDEX IF NOT EXISTS "orders_expires_idx" ON "orders" ("expires_at");
CREATE INDEX IF NOT EXISTS "orders_schedule_idx" ON "orders" ("schedule_id");

ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_quantity_positive";
ALTER TABLE "orders" ADD CONSTRAINT "orders_quantity_positive" CHECK ("quantity" > 0) NOT VALID;
ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_amount_non_negative";
ALTER TABLE "orders" ADD CONSTRAINT "orders_amount_non_negative"
  CHECK ("unit_price" >= 0 AND "total_amount" >= 0) NOT VALID;

CREATE TABLE IF NOT EXISTS "order_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL REFERENCES "orders"("id") ON DELETE cascade,
  "item_kind" "order_item_kind" NOT NULL,
  "item_id" uuid NOT NULL,
  "item_name" varchar(180) NOT NULL,
  "quantity" integer NOT NULL,
  "unit_price" numeric(12,2) NOT NULL,
  "line_total" numeric(12,2) NOT NULL,
  "status" "order_item_status" DEFAULT 'pending' NOT NULL,
  "ticket_booking_id" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "order_items_order_idx" ON "order_items" ("order_id");
CREATE INDEX IF NOT EXISTS "order_items_kind_idx" ON "order_items" ("item_kind");

-- ---------------------------------------------------------------------------
-- 9. pool_bookings (sewa kolam penuh + alur persetujuan)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "pool_bookings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "request_code" varchar(40) NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE restrict,
  "schedule_id" uuid NOT NULL REFERENCES "pool_schedules"("id") ON DELETE restrict,
  "booking_date" date NOT NULL,
  "start_time" time NOT NULL,
  "end_time" time NOT NULL,
  "duration_hours" integer DEFAULT 1 NOT NULL,
  "participant_count" integer NOT NULL,
  "price" numeric(12,2) DEFAULT 0 NOT NULL,
  "status" "app_pool_booking_status" DEFAULT 'requested' NOT NULL,
  "rejection_reason" text,
  "approved_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "approved_at" timestamp with time zone,
  "cancelled_at" timestamp with time zone,
  "inventory_deducted" boolean DEFAULT false NOT NULL,
  "order_id" uuid REFERENCES "orders"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "pool_bookings_code_unique" ON "pool_bookings" ("request_code");
CREATE INDEX IF NOT EXISTS "pool_bookings_user_idx" ON "pool_bookings" ("user_id");
CREATE INDEX IF NOT EXISTS "pool_bookings_schedule_idx" ON "pool_bookings" ("schedule_id");
CREATE INDEX IF NOT EXISTS "pool_bookings_status_idx" ON "pool_bookings" ("status");
CREATE INDEX IF NOT EXISTS "pool_bookings_date_idx" ON "pool_bookings" ("booking_date");

ALTER TABLE "pool_bookings" DROP CONSTRAINT IF EXISTS "pool_bookings_participant_positive";
ALTER TABLE "pool_bookings" ADD CONSTRAINT "pool_bookings_participant_positive"
  CHECK ("participant_count" > 0) NOT VALID;
ALTER TABLE "pool_bookings" DROP CONSTRAINT IF EXISTS "pool_bookings_time_order";
ALTER TABLE "pool_bookings" ADD CONSTRAINT "pool_bookings_time_order"
  CHECK ("end_time" > "start_time") NOT VALID;

-- ---------------------------------------------------------------------------
-- 10. notifications & audit_logs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "notifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "type" "notification_type" DEFAULT 'system' NOT NULL,
  "title" varchar(180) NOT NULL,
  "body" text,
  "reference_id" varchar(64),
  "data" jsonb,
  "read_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "notifications_user_idx" ON "notifications" ("user_id");
CREATE INDEX IF NOT EXISTS "notifications_read_idx" ON "notifications" ("read_at");

CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "actor_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "actor_email" varchar(255),
  "action" varchar(80) NOT NULL,
  "entity" varchar(80) NOT NULL,
  "entity_id" varchar(64),
  "metadata" jsonb,
  "ip_address" varchar(64),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "audit_logs_actor_idx" ON "audit_logs" ("actor_id");
CREATE INDEX IF NOT EXISTS "audit_logs_entity_idx" ON "audit_logs" ("entity", "entity_id");
CREATE INDEX IF NOT EXISTS "audit_logs_created_idx" ON "audit_logs" ("created_at");
