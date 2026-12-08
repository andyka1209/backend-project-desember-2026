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
  MIDTRANS_SERVER_KEY: z.string().default(''),
  MIDTRANS_SIGNATURE_SECRET_KEY: z.string().default(''),
  MIDTRANS_IS_PRODUCTION: z.enum(['true', 'false']).default('false'),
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
  console.error('Variabel lingkungan tidak valid:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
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