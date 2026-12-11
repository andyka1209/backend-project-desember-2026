import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(8000),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN_SECONDS: z.coerce.number().int().positive().default(86400),
  BCRYPT_ROUNDS: z.coerce.number().int().positive().default(12),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  APP_TIMEZONE: z.string().default('Asia/Jakarta'),
  ORDER_EXPIRY_MINUTES: z.coerce.number().int().positive().default(30),
  DATABASE_SSL: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** Path CA Aiven (relatif terhadap cwd), dipakai saat DATABASE_SSL=true. */
  DATABASE_CA_PATH: z.string().default('certs/ca.pem'),
  /**
   * Isi CA (PEM) langsung dari env. Dipakai di platform serverless (Vercel)
   * yang tidak membawa folder certs/ ke runtime. Utamakan ini di atas file.
   */
  DATABASE_CA_CERT: z.string().default(''),
  /**
   * Secret endpoint housekeeping `/api/internal/expire`.
   * Kosong = endpoint tidak didaftarkan (hanya cron internal yang jalan).
   */
  CRON_SECRET: z.string().default(''),
  MIDTRANS_SERVER_KEY: z.string().default(''),
  MIDTRANS_SIGNATURE_SECRET_KEY: z.string().default(''),
  MIDTRANS_IS_PRODUCTION: z.enum(['true', 'false']).default('false'),
  /**
   * Payment channel yang dikirim ke Snap (`enabled_payments`). Dipisah koma.
   * Kosong = pakai daftar bawaan. Tanpa daftar ini, merchant yang belum mengatur
   * "Payment Channels" di dashboard menghasilkan halaman Snap kosong
   * ("No payment channels available").
   */
  MIDTRANS_ENABLED_PAYMENTS: z
    .string()
    .default('other_qris,gopay,shopeepay,bank_transfer,echannel,cstore,credit_card'),
  CLOUDINARY_CLOUD_NAME: z.string().default(''),
  CLOUDINARY_API_KEY: z.string().default(''),
  CLOUDINARY_API_SECRET: z.string().default(''),
  APP_FRONTEND_URL: z.string().default('http://localhost:3000'),
  /** Foto kartu beranda pelanggan (URL dipisah koma, maksimal 8). */
  HERO_IMAGE_URLS: z.string().default(''),
  /** Aktifkan bila server berada di belakang reverse proxy (nginx, Railway, dsb). */
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
    .join('\n');
  console.error(`Invalid environment variables:\n${details}`);
  // Throw instead of process.exit(1): on serverless platforms (Vercel) exiting
  // kills the whole function with an opaque crash. Throwing surfaces a readable
  // error in logs so the missing/malformed variable can be identified quickly.
  throw new Error(`Invalid environment variables:\n${details}`);
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === 'production';

/** Zona waktu aplikasi; dipakai semua perbandingan tanggal lokal, bukan UTC. */
export const appTimeZone = env.APP_TIMEZONE;

/** Midtrans menghasilkan gross_amount minimal Rp1. */
export const MIN_PAYABLE_AMOUNT = 1;

/** Origin CORS yang diizinkan (dipisah koma di .env). */
export const corsOrigins = env.CORS_ORIGINS.split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);