import { Router } from 'express';
import type { RequestHandler } from 'express';
import {
  adminListPoolBookingsController,
  approvePoolBookingController,
  cancelMyPoolBookingController,
  myPoolBookingsController,
  rejectPoolBookingController,
  requestPoolBookingController,
} from '../controllers/pool-booking.controller';
import { requireAuth, requireRole } from '../middlewares/auth.middleware';

const asyncHandler =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };

/**
 * Rute pelanggan di-mount pada `/api/pool-bookings`,
 * rute admin pada `/api/admin/pool-bookings` (lihat routes/index.ts).
 */
export const poolBookingRoutes = Router();

poolBookingRoutes.post('/', requireAuth, asyncHandler(requestPoolBookingController));
poolBookingRoutes.get('/', requireAuth, asyncHandler(myPoolBookingsController));
poolBookingRoutes.post(
  '/:poolBookingId/cancel',
  requireAuth,
  asyncHandler(cancelMyPoolBookingController),
);

export const adminPoolBookingRoutes = Router();

adminPoolBookingRoutes.use(requireAuth, requireRole('admin'));
adminPoolBookingRoutes.get('/', asyncHandler(adminListPoolBookingsController));
adminPoolBookingRoutes.post('/:poolBookingId/approve', asyncHandler(approvePoolBookingController));
adminPoolBookingRoutes.post('/:poolBookingId/reject', asyncHandler(rejectPoolBookingController));

export default poolBookingRoutes;
