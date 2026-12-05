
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
      // Request tanpa Origin (Postman, curl, server-to-server).
      if (!origin) return callback(null, true);

      // Origin yang terdaftar di CORS_ORIGINS.
      if (corsOrigins.includes(origin)) return callback(null, true);

      // Izinkan localhost hanya saat development.
      if (!isProduction && localDevOrigin.test(origin)) {
        return callback(null, true);
      }

      return callback(null, false);
    },
  }),
);

/** Batas global request API. */
const globalLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Terlalu banyak permintaan',
    error: { code: 'RATE_LIMITED' },
  },
});

app.use(globalLimiter);

// Konfigurasi reverse proxy.
if (env.TRUST_PROXY) {
  app.set('trust proxy', 1);
}

// JSON parser dan penyimpanan raw body untuk verifikasi webhook.
app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  }),
);

// Parser form-urlencoded.
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Health check.
app.get('/', (_req, res) => {
  res.json({ message: 'API is running' });
});

// API routes.
app.use('/api', apiRouter);

// Error handlers.
app.use(notFoundHandler);
app.use(errorHandler);

// Jalankan server SATU KALI.
const server = app.listen(env.PORT, () => {
  console.log(`Server running on http://localhost:${env.PORT} (${env.NODE_ENV})`);
});

/* -------------------------------------------------------------------------- */
/*                       Job expiry order & tiket                             */
/* -------------------------------------------------------------------------- */

const JOB_INTERVAL_MS = 60_000;
let jobRunning = false;

async function runHousekeeping(): Promise<void> {
  if (jobRunning) return;

  jobRunning = true;

  try {
    const [orders, tickets] = await Promise.all([
      expireStaleOrders(),
      expireStaleTickets(),
    ]);

    if (orders > 0 || tickets > 0) {
      console.log(
        `[job] ${orders} pesanan kedaluwarsa, ${tickets} tiket kedaluwarsa`,
      );
    }
  } catch (error) {
    console.error('[job] gagal menjalankan housekeeping:', error);
  } finally {
    jobRunning = false;
  }
}

// Tidak dijalankan saat test.
const housekeepingTimer =
  env.NODE_ENV === 'test'
    ? null
    : setInterval(() => void runHousekeeping(), JOB_INTERVAL_MS);

/* -------------------------------------------------------------------------- */
/*                            Graceful shutdown                               */
/* -------------------------------------------------------------------------- */

let isShuttingDown = false;

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (isShuttingDown) return;
    isShuttingDown = true;

    console.log(`\n${signal} received, shutting down...`);

    if (housekeepingTimer) {
      clearInterval(housekeepingTimer);
    }

    server.close(() => {
      void closeDatabase()
        .then(() => {
          process.exit(0);
        })
        .catch((error) => {
          console.error('Gagal menutup database:', error);
          process.exit(1);
        });
    });
  });
}

export { runHousekeeping };
export default app;
