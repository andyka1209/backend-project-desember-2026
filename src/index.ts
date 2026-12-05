import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { closeDatabase } from './config/db';
import { corsOrigins, env, isProduction } from './config/env';
import { errorHandler, notFoundHandler } from './middlewares/error.middleware';
import apiRouter from './routes';
import { expireStaleOrders, expireStaleTickets } from './services/order.service';

const app = express();

app.disable('x-powered-by');
app.use(helmet());

/** Saat development, izinkan semua port localhost (Flutter Web memakai port acak). */
const localDevOrigin = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

app.use(
  cors({
    origin: (origin, callback) => {
      // Request tanpa header Origin (Postman, curl, server-ke-server) tidak dibatasi CORS.
      if (!origin) return callback(null, true);
      // Origin yang didaftarkan di CORS_ORIGINS (dipakai juga di production).
      if (corsOrigins.includes(origin)) return callback(null, true);
      // Hanya di luar production: semua port localhost / 127.0.0.1 diizinkan.
      if (!isProduction && localDevOrigin.test(origin)) return callback(null, true);
      return callback(null, false);
    },
  }),
);

/** Batas global: melindungi dari scraping katalog dan flood ringan. */
const globalLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Terlalu banyak permintaan', error: { code: 'RATE_LIMITED' } },
});

app.use(globalLimiter);

// Di belakang reverse proxy, aktifkan TRUST_PROXY agar IP klien terbaca benar.
if (env.TRUST_PROXY) {
  app.set('trust proxy', 1);
}

// `verify` menyimpan raw body; body asli dipakai untuk verifikasi signature webhook.
app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  }),
);

// Form-data (upload) tidak memakai JSON parser di atas.
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

app.get('/', (_req, res) => {
  res.json({ message: 'API is running' });
});

// Rate limit login/register dipasang per route di `auth.routes.ts`.
app.use('/api', apiRouter);

app.use(notFoundHandler);
app.use(errorHandler);

const server = app.listen(env.PORT, () => {
  console.log(`Server running on http://localhost:${env.PORT} (${env.NODE_ENV})`);
});

/* -------------------------------------------------------------------------- */
/*                       Job berkala: expiry order & tiket                    */
/* -------------------------------------------------------------------------- */

const JOB_INTERVAL_MS = 60_000;
let jobRunning = false;

async function runHousekeeping(): Promise<void> {
  if (jobRunning) return;
  jobRunning = true;
  try {
    const [orders, tickets] = await Promise.all([expireStaleOrders(), expireStaleTickets()]);
    if (orders > 0 || tickets > 0) {
      console.log(`[job] ${orders} pesanan kedaluwarsa, ${tickets} tiket kedaluwarsa`);
    }
  } catch (error) {
    console.error('[job] gagal menjalankan housekeeping:', error);
  } finally {
    jobRunning = false;
  }
}

// Tidak dijalankan saat test agar tidak mengacaukan data uji.
const housekeepingTimer =
  env.NODE_ENV === 'test' ? null : setInterval(() => void runHousekeeping(), JOB_INTERVAL_MS);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    console.log(`\n${signal} received, shutting down...`);
    if (housekeepingTimer) clearInterval(housekeepingTimer);
    server.close(() => {
      void closeDatabase().finally(() => process.exit(0));
    });
  });
}

export { runHousekeeping };
export default app;