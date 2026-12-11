import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  cancelMyOrderController,
  checkTicketController,
  confirmTicketController,
  createOrderController,
  createSnapTokenController,
  midtransWebhookController,
  myTicketsController,
  orderReceiptController,
  syncOrderStatusController,
} from '../controllers/transaction.controller';
import { requireAuth, requireRole } from '../middlewares/auth.middleware';

/** Di-mount pada `/api`. JWT dipasang per route sehingga webhook tetap publik. */
export const transactionRoutes = Router();

/** Midtrans mengulang notifikasi saat tidak menerima 2xx, jadi limit dibuat longgar. */
const webhookLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { success: false, message: 'Terlalu banyak notifikasi', error: { code: 'RATE_LIMITED' } },
});

/* --------------------------------- Order -------------------------------- */
transactionRoutes.post('/orders', requireAuth, createOrderController);
transactionRoutes.get('/orders/:orderId', requireAuth, orderReceiptController);
transactionRoutes.post('/orders/:orderId/payment-token', requireAuth, createSnapTokenController);
/** Tanya status ke Midtrans lalu update database (tombol Check status). */
transactionRoutes.post('/orders/:orderId/sync-status', requireAuth, syncOrderStatusController);
/** Pelanggan membatalkan order miliknya sendiri yang masih pending. */
transactionRoutes.post('/orders/:orderId/cancel', requireAuth, cancelMyOrderController);

// Alias lama: /api/payments/midtrans/snap { orderId } (dipertahankan untuk kompatibilitas).
transactionRoutes.post('/payments/midtrans/snap', requireAuth, createSnapTokenController);
transactionRoutes.post('/payments/midtrans/webhook', webhookLimiter, midtransWebhookController);

/* --------------------------------- Tiket -------------------------------- */
transactionRoutes.get('/tickets/my', requireAuth, myTicketsController);

/** Verifikasi kasir, wajib admin. */
transactionRoutes.post('/admin/tickets/check', requireAuth, requireRole('admin'), checkTicketController);
transactionRoutes.post('/admin/tickets/confirm', requireAuth, requireRole('admin'), confirmTicketController);

// Alias lama (dipertahankan agar klien yang sudah ada tidak rusak).
transactionRoutes.post('/tickets/check', requireAuth, requireRole('admin'), checkTicketController);
transactionRoutes.post('/tickets/verify', requireAuth, requireRole('admin'), confirmTicketController);

export default transactionRoutes;