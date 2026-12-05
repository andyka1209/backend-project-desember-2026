import { ipKeyGenerator } from 'express-rate-limit';
import rateLimit from 'express-rate-limit';

/**
 * Login/register: batas ketat untuk menahan brute force kredensial.
 *
 * Dipasang PER ROUTE (POST /api/auth/login dan /api/auth/register), bukan pada
 * seluruh prefix `/api/auth`, agar `GET/PATCH /auth/me`, logout, dan
 * change-password tidak ikut terkena kuota 20 request/15 menit.
 *
 * Bila `TRUST_PROXY` aktif, IP diambil dari header proxy (X-Forwarded-For);
 * selain itu memakai IP socket dan dinormalisasi ke /64 (IPv6) sesuai rekomendasi
 * express-rate-limit agar tidak bisa diakali dengan banyak alamat dalam satu subnet.
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? 'unknown'),
  message: {
    success: false,
    message: 'Terlalu banyak percobaan login. Coba lagi nanti.',
    error: { code: 'RATE_LIMITED' },
  },
});
