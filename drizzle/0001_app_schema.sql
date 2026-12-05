-- Migration yang belum pernah dijalankan di database `swimease_db`.
--
-- Database sudah berisi tabel `users` (dibuat di luar repo ini) dengan:
--   id uuid, role user_role, phone, is_verified, created_at, updated_at — tanpa kolom `status`.
-- Karena itu di sini `users` hanya ditambah kolom yang belum ada, bukan dibuat ulang.
-- Enum baru memakai nama terpisah (`app_user_status`, `catalog_ticket_status`, `app_payment_status`)
-- agar tidak bertabrakan dengan enum lama `ticket_status` / `payment_status`.
--
-- Aman dijalankan berulang (idempotent).

DO $$
BEGIN
  CREATE TYPE "public"."category_type" AS ENUM('ticket', 'product', 'rental', 'schedule');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE TYPE "public"."order_type" AS ENUM('ticket', 'product', 'rental', 'schedule');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE TYPE "public"."issued_ticket_status" AS ENUM('unused', 'checked_in', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE TYPE "public"."booking_status" AS ENUM('pending', 'confirmed', 'cancelled', 'completed');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE TYPE "public"."rental_status" AS ENUM('available', 'unavailable', 'deleted');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE TYPE "public"."schedule_status" AS ENUM('active', 'inactive', 'deleted');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE TYPE "public"."product_status" AS ENUM('active', 'inactive', 'deleted');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE TYPE "public"."catalog_ticket_status" AS ENUM('active', 'inactive', 'deleted');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE TYPE "public"."app_user_status" AS ENUM('active', 'inactive', 'suspended');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE TYPE "public"."app_payment_status" AS ENUM('pending', 'paid', 'failed', 'refunded');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$
BEGIN
  CREATE TYPE "public"."payment_method" AS ENUM('cash', 'bank_transfer', 'e_wallet', 'card');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- users (aditif)
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "status" "app_user_status" NOT NULL DEFAULT 'active';

CREATE TABLE IF NOT EXISTS "categories" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" varchar(100) NOT NULL,
  "slug" varchar(120) NOT NULL,
  "type" "category_type" DEFAULT 'ticket' NOT NULL,
  "description" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "categories_slug_unique" ON "categories" ("slug");
CREATE INDEX IF NOT EXISTS "categories_active_idx" ON "categories" ("is_active");

CREATE TABLE IF NOT EXISTS "products" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "category_id" uuid NOT NULL REFERENCES "categories"("id") ON DELETE restrict ON UPDATE cascade,
  "name" varchar(150) NOT NULL,
  "slug" varchar(180) NOT NULL,
  "description" text,
  "price" numeric(12, 2) NOT NULL,
  "stock" integer DEFAULT 0 NOT NULL,
  "status" "product_status" DEFAULT 'active' NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "image_url" text,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "products_slug_unique" ON "products" ("slug");
CREATE INDEX IF NOT EXISTS "products_category_idx" ON "products" ("category_id");
CREATE INDEX IF NOT EXISTS "products_status_idx" ON "products" ("status");
CREATE INDEX IF NOT EXISTS "products_active_idx" ON "products" ("is_active");

CREATE TABLE IF NOT EXISTS "tickets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "category_id" uuid NOT NULL REFERENCES "categories"("id") ON DELETE restrict ON UPDATE cascade,
  "name" varchar(150) NOT NULL,
  "description" text,
  "price" numeric(12, 2) NOT NULL,
  "stock" integer DEFAULT 0 NOT NULL,
  "status" "catalog_ticket_status" DEFAULT 'active' NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "valid_from" date NOT NULL,
  "valid_until" date NOT NULL,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "tickets_category_idx" ON "tickets" ("category_id");
CREATE INDEX IF NOT EXISTS "tickets_status_idx" ON "tickets" ("status");
CREATE INDEX IF NOT EXISTS "tickets_active_idx" ON "tickets" ("is_active");
CREATE INDEX IF NOT EXISTS "tickets_valid_date_idx" ON "tickets" ("valid_from", "valid_until");

CREATE TABLE IF NOT EXISTS "rentals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "category_id" uuid REFERENCES "categories"("id") ON DELETE restrict ON UPDATE cascade,
  "name" varchar(150) NOT NULL,
  "description" text,
  "price" numeric(12, 2) NOT NULL,
  "stock" integer DEFAULT 0 NOT NULL,
  "status" "rental_status" DEFAULT 'available' NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "deleted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "rentals_status_idx" ON "rentals" ("status");
CREATE INDEX IF NOT EXISTS "rentals_active_idx" ON "rentals" ("is_active");

CREATE TABLE IF NOT EXISTS "pool_schedules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" varchar(120) NOT NULL,
  "schedule_date" date NOT NULL,
  "start_time" time NOT NULL,
  "end_time" time NOT NULL,
  "capacity" integer NOT NULL,
  "booked_capacity" integer DEFAULT 0 NOT NULL,
  "status" "schedule_status" DEFAULT 'active' NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "pool_schedules_date_idx" ON "pool_schedules" ("schedule_date");
CREATE INDEX IF NOT EXISTS "pool_schedules_status_idx" ON "pool_schedules" ("status");
CREATE INDEX IF NOT EXISTS "pool_schedules_active_idx" ON "pool_schedules" ("is_active");

CREATE TABLE IF NOT EXISTS "ticket_bookings" (
  "id" serial PRIMARY KEY NOT NULL,
  "booking_code" varchar(40) NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE restrict ON UPDATE cascade,
  "order_type" "order_type" NOT NULL,
  "ticket_id" uuid REFERENCES "tickets"("id") ON DELETE restrict ON UPDATE cascade,
  "product_id" uuid REFERENCES "products"("id") ON DELETE restrict ON UPDATE cascade,
  "rental_id" uuid REFERENCES "rentals"("id") ON DELETE restrict ON UPDATE cascade,
  "schedule_id" uuid,
  "visit_date" timestamp with time zone NOT NULL,
  "quantity" integer NOT NULL,
  "duration_hours" integer,
  "unit_price" numeric(12, 2) NOT NULL,
  "total_amount" numeric(12, 2) NOT NULL,
  "inventory_deducted" boolean DEFAULT false NOT NULL,
  "status" "booking_status" DEFAULT 'pending' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "ticket_bookings_code_unique" ON "ticket_bookings" ("booking_code");
CREATE INDEX IF NOT EXISTS "ticket_bookings_user_idx" ON "ticket_bookings" ("user_id");
CREATE INDEX IF NOT EXISTS "ticket_bookings_ticket_idx" ON "ticket_bookings" ("ticket_id");
CREATE INDEX IF NOT EXISTS "ticket_bookings_status_idx" ON "ticket_bookings" ("status");

CREATE TABLE IF NOT EXISTS "issued_tickets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" integer NOT NULL REFERENCES "ticket_bookings"("id") ON DELETE restrict ON UPDATE cascade,
  "ticket_code" varchar(80) NOT NULL,
  "status" "issued_ticket_status" DEFAULT 'unused' NOT NULL,
  "used_at" timestamp with time zone,
  "verified_by" uuid REFERENCES "users"("id") ON DELETE set null ON UPDATE cascade,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "issued_tickets_code_unique" ON "issued_tickets" ("ticket_code");
CREATE INDEX IF NOT EXISTS "issued_tickets_booking_idx" ON "issued_tickets" ("booking_id");
CREATE INDEX IF NOT EXISTS "issued_tickets_status_idx" ON "issued_tickets" ("status");

CREATE TABLE IF NOT EXISTS "payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" integer NOT NULL REFERENCES "ticket_bookings"("id") ON DELETE restrict ON UPDATE cascade,
  "order_id" varchar(64) NOT NULL,
  "amount" numeric(12, 2) NOT NULL,
  "method" "payment_method" DEFAULT 'e_wallet',
  "status" "app_payment_status" DEFAULT 'pending' NOT NULL,
  "snap_token" text,
  "redirect_url" text,
  "provider_ref" varchar(150),
  "paid_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "payments_booking_idx" ON "payments" ("booking_id");
CREATE UNIQUE INDEX IF NOT EXISTS "payments_order_id_unique" ON "payments" ("order_id");
CREATE UNIQUE INDEX IF NOT EXISTS "payments_provider_ref_unique" ON "payments" ("provider_ref");
