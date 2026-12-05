import { Router } from 'express';
import type { RequestHandler } from 'express';
import {
  createCatalogController,
  deleteCatalogController,
  getCatalogController,
  listCatalogController,
  restoreCatalogController,
  updateCatalogController,
} from '../controllers/catalog.controller';
import { optionalAuth, requireAuth, requireRole } from '../middlewares/auth.middleware';

const asyncHandler =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };

/**
 * `optionalAuth` dipakai pada endpoint baca: pengunjung tetap bisa melihat
 * katalog, sedangkan admin yang mengirim token boleh memakai `?includeInactive=true`.
 */
export const catalogRoutes = Router();

catalogRoutes.get('/:resource', optionalAuth, asyncHandler(listCatalogController));
catalogRoutes.get('/:resource/:id', optionalAuth, asyncHandler(getCatalogController));

catalogRoutes.post('/:resource', requireAuth, requireRole('admin'), asyncHandler(createCatalogController));
catalogRoutes.patch('/:resource/:id', requireAuth, requireRole('admin'), asyncHandler(updateCatalogController));
catalogRoutes.delete('/:resource/:id', requireAuth, requireRole('admin'), asyncHandler(deleteCatalogController));
catalogRoutes.post('/:resource/:id/restore', requireAuth, requireRole('admin'), asyncHandler(restoreCatalogController));

export default catalogRoutes;
