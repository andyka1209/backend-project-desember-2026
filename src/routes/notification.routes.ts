import { Router } from 'express';
import type { RequestHandler } from 'express';
import {
  listNotificationsController,
  readAllNotificationsController,
  readNotificationController,
  unreadCountController,
} from '../controllers/notification.controller';
import { requireAuth } from '../middlewares/auth.middleware';

const asyncHandler =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };

/** Notifikasi milik user yang sedang login. Di-mount pada `/api/notifications`. */
export const notificationRoutes = Router();

notificationRoutes.use(requireAuth);

notificationRoutes.get('/', asyncHandler(listNotificationsController));
notificationRoutes.get('/unread-count', asyncHandler(unreadCountController));
notificationRoutes.post('/read-all', asyncHandler(readAllNotificationsController));
notificationRoutes.post('/:notificationId/read', asyncHandler(readNotificationController));

export default notificationRoutes;
