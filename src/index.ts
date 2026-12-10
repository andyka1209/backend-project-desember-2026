
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { closeDatabase } from './config/db';
import { corsOrigins, env, isProduction } from './config/env';
import { errorHandler, notFoundHandler } from './middlewares/error.middleware';
import apiRouter from './routes';
import { runHousekeeping } from './services/housekeeping.service';

export { runHousekeeping };

const app = express();

app.disable('x-powered-by');
// API is a JSON service consumed by a separate web origin (Netlify/Vercel).
// The default Cross-Origin-Resource-Policy would block those cross-site fetches
// even when CORS is configured, so allow cross-origin resource sharing here.
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));

/** In development, allow all localhost ports (Flutter Web picks a random port). */
const localDevOrigin = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

app.use(
  cors({
    origin: (origin, callback) => {
      // Requests without an Origin header (Postman, curl, server-to-server).
      if (!origin) return callback(null, true);

      // Explicitly allow-listed origins from CORS_ORIGINS.
      if (corsOrigins.includes(origin)) return callback(null, true);

      // Any https origin is allowed (deployed frontends: Netlify, Vercel, custom
      // domains). This prevents a misconfigured CORS_ORIGINS from making the
      // whole API unreachable from the browser.
      if (origin.startsWith('https://')) return callback(null, true);

      // Allow localhost origins only outside production.
      if (!isProduction && localDevOrigin.test(origin)) {
        return callback(null, true);
      }

      return callback(null, false);
    },
    credentials: true,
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

/* -------------------------------------------------------------------------- */
/*            Standalone server (lokal / Docker) vs serverless (Vercel)       */
/* -------------------------------------------------------------------------- */

const JOB_INTERVAL_MS = 60_000;

// Di Vercel fungsi hanya meng-import `app`; listen() dan setInterval tidak boleh
// dijalankan karena setiap instance akan membuka port & timer sendiri.
const isServerless = Boolean(process.env.VERCEL);

if (!isServerless) {
  // Jalankan server SATU KALI.
  const server = app.listen(env.PORT, () => {
    console.log(`Server running on http://localhost:${env.PORT} (${env.NODE_ENV})`);
  });

  // Tidak dijalankan saat test.
  const housekeepingTimer =
    env.NODE_ENV === 'test'
      ? null
      : setInterval(() => {
          void runHousekeeping().catch((error) =>
            console.error('[job] gagal menjalankan housekeeping:', error),
          );
        }, JOB_INTERVAL_MS);

  /* --------------------------- Graceful shutdown --------------------------- */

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
}

export default app;
