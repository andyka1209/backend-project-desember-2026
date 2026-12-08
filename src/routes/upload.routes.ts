import { Router } from 'express';
import type { RequestHandler } from 'express';
import { uploadImageController, uploadMiddleware } from '../controllers/upload.controller';
import { requireAuth, requireRole } from '../middlewares/auth.middleware';

const asyncHandler =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };

/** Upload gambar katalog (admin) dan foto profil (customer, folder avatars). Di-mount pada `/api/uploads`. */
export const uploadRoutes = Router();

uploadRoutes.post(
  '/image',
  requireAuth,
  uploadMiddleware,
  asyncHandler(uploadImageController),
);

export default uploadRoutes;
