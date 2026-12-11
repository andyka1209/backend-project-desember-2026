import type { NextFunction, Request, Response } from 'express';
import { midtransConfig } from '../config/midtrans';
import {
  cancelMyOrder,
  createOrder,
  createSnapToken,
  createSnapTokenSchema,
  handleMidtransWebhook,
  parseOrThrow,
  syncOrderPaymentStatus,
} from '../services/order.service';
import { checkTicket, confirmTicket, getOrderReceipt, listMyTickets, verifyTicketSchema } from '../services/ticket.service';
import type { DocumentTicketStatus } from '../services/ticket.service';
import { AppError } from '../utils/app-error';
import { getPagination } from '../utils/query.helper';
import { sendCreated, sendSuccess } from '../utils/response';

export function getAuthUser(req: Request): { id: string; email: string; role: string } {
  const id = req.user?.sub;
  if (!req.user || !id) {
    throw new AppError(401, 'UNAUTHORIZED', 'Silakan login terlebih dahulu');
  }
  return { id, email: req.user.email, role: req.user.role };
}

function paginationResponse(pagination: ReturnType<typeof getPagination>, total: number) {
  return {
    page: pagination.page,
    limit: pagination.limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / pagination.limit)),
  };
}

/* ------------------------------- Order ---------------------------------- */

export async function createOrderController(req: Request, res: Response, next: NextFunction) {
  try {
    const user = getAuthUser(req);
    const result = await createOrder(user.id, req.body);
    sendCreated(
      res,
      {
        order: result.order,
        payment: result.payment,
        checkoutUrl: `/api/orders/${result.order.id}/payment-token`,
      },
      'Pesanan berhasil dibuat',
    );
  } catch (error) {
    next(error);
  }
}

export async function createSnapTokenController(req: Request, res: Response, next: NextFunction) {
  try {
    const user = getAuthUser(req);
    // ID order boleh dikirim di path (`/orders/:orderId/payment-token`) maupun body.
    const rawParam = req.params.orderId;
    const pathOrderId = Array.isArray(rawParam) ? rawParam[0] : rawParam;
    const bodyOrderId =
      typeof (req.body as { orderId?: unknown } | undefined)?.orderId === 'string'
        ? ((req.body as { orderId: string }).orderId)
        : undefined;

    const { orderId } = parseOrThrow(createSnapTokenSchema, {
      orderId: pathOrderId ?? bodyOrderId,
    });

    sendSuccess(
      res,
      await createSnapToken(user.id, user.email, orderId, midtransConfig),
      'Token pembayaran dibuat',
    );
  } catch (error) {
    next(error);
  }
}

export async function orderReceiptController(req: Request, res: Response, next: NextFunction) {
  try {
    const user = getAuthUser(req);
    const rawId = req.params.orderId;
    const orderId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!orderId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'orderId wajib diisi');
    }
    sendSuccess(res, await getOrderReceipt(user.id, orderId, user.role === 'admin'));
  } catch (error) {
    next(error);
  }
}

/**
 * Tombol "Check status": backend bertanya langsung ke Midtrans (Status API),
 * memperbarui database lewat handler webhook yang sama, lalu mengembalikan
 * struk terbaru dengan bentuk identik dengan GET /orders/:orderId.
 */
export async function syncOrderStatusController(req: Request, res: Response, next: NextFunction) {
  try {
    const user = getAuthUser(req);
    const rawId = req.params.orderId;
    const orderId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!orderId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'orderId wajib diisi');
    }
    const isAdmin = user.role === 'admin';
    await syncOrderPaymentStatus(user.id, orderId, midtransConfig, isAdmin);
    sendSuccess(res, await getOrderReceipt(user.id, orderId, isAdmin), 'Status diperbarui');
  } catch (error) {
    next(error);
  }
}

export async function cancelMyOrderController(req: Request, res: Response, next: NextFunction) {
  try {
    const user = getAuthUser(req);
    const rawId = req.params.orderId;
    const orderId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!orderId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'orderId wajib diisi');
    }
    sendSuccess(res, await cancelMyOrder(user.id, orderId, req.body), 'Pesanan dibatalkan');
  } catch (error) {
    next(error);
  }
}

export async function midtransWebhookController(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await handleMidtransWebhook(req.body, midtransConfig);
    sendSuccess(res, result, 'Notifikasi diproses');
  } catch (error) {
    next(error);
  }
}

/* ------------------------------- Tiket ---------------------------------- */

export async function checkTicketController(req: Request, res: Response, next: NextFunction) {
  try {
    const { ticketCode } = parseOrThrow(verifyTicketSchema, req.body);
    sendSuccess(res, await checkTicket(ticketCode), 'Tiket valid');
  } catch (error) {
    next(error);
  }
}

export async function confirmTicketController(req: Request, res: Response, next: NextFunction) {
  try {
    const admin = getAuthUser(req);
    const { ticketCode } = parseOrThrow(verifyTicketSchema, req.body);
    sendSuccess(res, await confirmTicket(ticketCode, admin.id), 'Tiket berhasil digunakan');
  } catch (error) {
    next(error);
  }
}

const TICKET_STATUSES = ['pending', 'paid', 'used', 'expired', 'cancelled'] as const;

export async function myTicketsController(req: Request, res: Response, next: NextFunction) {
  try {
    const user = getAuthUser(req);
    const pagination = getPagination(req.query);
    const statusRaw = typeof req.query.status === 'string' ? req.query.status : undefined;
    const status = TICKET_STATUSES.includes(statusRaw as DocumentTicketStatus)
      ? (statusRaw as DocumentTicketStatus)
      : undefined;

    const { items, total } = await listMyTickets(user.id, pagination, status);
    sendSuccess(res, { items, pagination: paginationResponse(pagination, total) });
  } catch (error) {
    next(error);
  }
}