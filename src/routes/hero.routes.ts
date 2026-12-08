import { Router } from 'express';
import type { RequestHandler } from 'express';
import { getHeroImagesController } from '../controllers/hero.controller';

const asyncHandler =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };

/** Konten beranda publik (tanpa login). Di-mount pada `/api/hero`. */
export const heroRoutes = Router();

heroRoutes.get('/images', asyncHandler(getHeroImagesController));

export default heroRoutes;
