import { Router } from 'express';
import { env } from '../config/env';
import { runHousekeeping } from '../services/housekeeping.service';
import adminRoutes from './admin.routes';
import authRoutes from './auth.routes';
import catalogRoutes from './catalog.routes';
import heroRoutes from './hero.routes';
import notificationRoutes from './notification.routes';
import poolBookingRoutes, { adminPoolBookingRoutes } from './pool-booking.routes';
import transactionRoutes from './transaction.routes';
import uploadRoutes from './upload.routes';

/**
 * Titik pendaftaran seluruh route API.
 *
 * Urutan penting: `/admin/pool-bookings` didaftarkan SEBELUM `/admin`
 * agar tidak tertangkap router admin yang generik.
 */
export const apiRouter = Router();

apiRouter.get('/health', (_req, res) => {
  res.json({ success: true, message: 'API is running', data: { uptime: process.uptime() } });
});

/** TEMP diagnostic: report DB connectivity. Remove after troubleshooting. */
apiRouter.get('/health/db', async (_req, res) => {
  try {
    const { db } = await import('../config/db.js');
    const result = await db.execute('select 1 as ok');
    const rows = (result as unknown as { rows?: unknown[] }).rows ?? [];
    res.json({ success: true, data: { connected: true, rows: rows.length } });
  } catch (error) {
    const e = error as { message?: string; code?: string; cause?: unknown };
    const cause = (e.cause as { message?: string; code?: string }) ?? {};
    res.status(500).json({
      success: false,
      message: e.message ?? 'db error',
      error: {
        code: e.code ?? cause.code ?? 'DB_ERROR',
        details: [{ causeMessage: cause.message ?? null }],
      },
    });
  }
});

/**
 * Housekeeping manual untuk cron eksternal / Vercel Cron (serverless tidak punya
 * proses yang hidup terus). Dilindungi `Authorization: Bearer <CRON_SECRET>
 * atau `?secret=`; tidak didaftarkan bila CRON_SECRET kosong.
 */
if (env.CRON_SECRET) {
  apiRouter.all('/internal/expire', async (req, res, next) => {
    const bearer = req.header('authorization')?.replace(/^Bearer\s+/i, '').trim();
    const provided = bearer || String(req.query.secret ?? '');

    if (provided !== env.CRON_SECRET) {
      res.status(401).json({ success: false, message: 'Unauthorized' });
      return;
    }

    try {
      const result = await runHousekeeping();
      res.json({ success: true, message: 'OK', data: result });
    } catch (error) {
      next(error);
    }
  });
}

apiRouter.use('/auth', authRoutes);
apiRouter.use('/catalog', catalogRoutes);
apiRouter.use('/hero', heroRoutes);
apiRouter.use('/uploads', uploadRoutes);
apiRouter.use('/notifications', notificationRoutes);
apiRouter.use('/pool-bookings', poolBookingRoutes);

// Admin (spesifik dulu, lalu yang generik)
apiRouter.use('/admin/pool-bookings', adminPoolBookingRoutes);
apiRouter.use('/admin', adminRoutes);

// Order, pembayaran, tiket (termasuk webhook Midtrans yang publik)
apiRouter.use('/', transactionRoutes);

export default apiRouter;
