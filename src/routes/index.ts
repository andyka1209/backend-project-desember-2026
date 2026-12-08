import { Router } from 'express';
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
