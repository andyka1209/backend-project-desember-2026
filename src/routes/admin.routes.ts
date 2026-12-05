import { Router } from 'express';
import type { RequestHandler } from 'express';
import {
  auditLogsController,
  cancelOrderController,
  dashboardController,
  flagRefundController,
  getCustomerController,
  getOrderController,
  listCustomersController,
  listOrdersController,
  listPaymentsController,
  revenueReportController,
  updateCustomerStatusController,
} from '../controllers/admin.controller';
import { requireAuth, requireRole } from '../middlewares/auth.middleware';

const asyncHandler =
  (handler: RequestHandler): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };

/** Seluruh route di sini wajib admin. Di-mount pada `/api/admin`. */
export const adminRoutes = Router();

adminRoutes.use(requireAuth, requireRole('admin'));

// Pelanggan
adminRoutes.get('/customers', asyncHandler(listCustomersController));
adminRoutes.get('/customers/:customerId', asyncHandler(getCustomerController));
adminRoutes.patch('/customers/:customerId/status', asyncHandler(updateCustomerStatusController));

// Order & pembayaran
adminRoutes.get('/orders', asyncHandler(listOrdersController));
adminRoutes.get('/orders/:orderId', asyncHandler(getOrderController));
adminRoutes.post('/orders/:orderId/cancel', asyncHandler(cancelOrderController));
adminRoutes.post('/orders/:orderId/refund-flag', asyncHandler(flagRefundController));
adminRoutes.get('/payments', asyncHandler(listPaymentsController));

// Dashboard & laporan
adminRoutes.get('/dashboard', asyncHandler(dashboardController));
adminRoutes.get('/reports/revenue', asyncHandler(revenueReportController));

// Audit log
adminRoutes.get('/audit-logs', asyncHandler(auditLogsController));

export default adminRoutes;
