import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import {
  adminCancelOrder,
  getCustomerDetail,
  getDashboardStats,
  getRevenueReport,
  listAllOrders,
  listCustomers,
  listPayments,
  markOrderNeedsRefund,
  revenueReportToCsv,
  updateCustomerStatus,
} from '../services/admin.service';
import {
  adminAuditLogQuerySchema,
  adminCancelOrderSchema,
  adminCustomerListQuerySchema,
  adminOrderListQuerySchema,
  adminPaymentListQuerySchema,
  adminRefundFlagSchema,
  adminRevenueReportQuerySchema,
} from '../validations/admin.schema';
import { listAuditLogs } from '../services/activity.service';
import { parseOrThrow } from '../services/order.service';
import { getOrderReceipt } from '../services/ticket.service';
import { getPagination } from '../utils/query.helper';
import { sendSuccess } from '../utils/response';
import { getAuthUser } from './transaction.controller';

const uuidParam = z.string().uuid('ID harus UUID');

function actor(req: Request) {
  const user = getAuthUser(req);
  return { id: user.id, email: user.email, ipAddress: req.ip };
}

function paginated(pagination: ReturnType<typeof getPagination>, total: number) {
  return {
    page: pagination.page,
    limit: pagination.limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / pagination.limit)),
  };
}

/* ------------------------------ Pelanggan ------------------------------- */

export async function listCustomersController(req: Request, res: Response, next: NextFunction) {
  try {
    const pagination = getPagination(req.query);
    const filters = parseOrThrow(adminCustomerListQuerySchema, req.query);
    const { items, total } = await listCustomers({
      ...pagination,
      status: filters.status,
    });
    sendSuccess(res, { items, pagination: paginated(pagination, total) });
  } catch (error) {
    next(error);
  }
}

export async function getCustomerController(req: Request, res: Response, next: NextFunction) {
  try {
    const id = uuidParam.parse(req.params.customerId);
    sendSuccess(res, await getCustomerDetail(id));
  } catch (error) {
    next(error);
  }
}

export async function updateCustomerStatusController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const id = uuidParam.parse(req.params.customerId);
    const a = actor(req);
    sendSuccess(res, await updateCustomerStatus(a, id, req.body, a.ipAddress), 'Status diperbarui');
  } catch (error) {
    next(error);
  }
}

/* -------------------------------- Orders -------------------------------- */

export async function listOrdersController(req: Request, res: Response, next: NextFunction) {
  try {
    const pagination = getPagination(req.query);
    const filters = parseOrThrow(adminOrderListQuerySchema, req.query);
    const { items, total } = await listAllOrders({ ...pagination, ...filters });
    sendSuccess(res, { items, pagination: paginated(pagination, total) });
  } catch (error) {
    next(error);
  }
}

export async function getOrderController(req: Request, res: Response, next: NextFunction) {
  try {
    const id = uuidParam.parse(req.params.orderId);
    const user = getAuthUser(req);
    sendSuccess(res, await getOrderReceipt(user.id, id, true));
  } catch (error) {
    next(error);
  }
}

export async function cancelOrderController(req: Request, res: Response, next: NextFunction) {
  try {
    const id = uuidParam.parse(req.params.orderId);
    const { reason } = parseOrThrow(adminCancelOrderSchema, req.body ?? {});
    const a = actor(req);
    sendSuccess(res, await adminCancelOrder(a, id, reason, a.ipAddress), 'Pesanan dibatalkan');
  } catch (error) {
    next(error);
  }
}

export async function flagRefundController(req: Request, res: Response, next: NextFunction) {
  try {
    const id = uuidParam.parse(req.params.orderId);
    const { needsRefund, reason } = parseOrThrow(adminRefundFlagSchema, req.body ?? {});
    const a = actor(req);
    sendSuccess(
      res,
      await markOrderNeedsRefund(a, id, needsRefund, reason, a.ipAddress),
      needsRefund ? 'Ditandai perlu refund' : 'Penanda refund dihapus',
    );
  } catch (error) {
    next(error);
  }
}

export async function listPaymentsController(req: Request, res: Response, next: NextFunction) {
  try {
    const pagination = getPagination(req.query);
    const filters = parseOrThrow(adminPaymentListQuerySchema, req.query);
    const { items, total } = await listPayments({ ...pagination, ...filters });
    sendSuccess(res, { items, pagination: paginated(pagination, total) });
  } catch (error) {
    next(error);
  }
}

/* ------------------------------ Dashboard ------------------------------- */

export async function dashboardController(_req: Request, res: Response, next: NextFunction) {
  try {
    sendSuccess(res, await getDashboardStats());
  } catch (error) {
    next(error);
  }
}

export async function revenueReportController(req: Request, res: Response, next: NextFunction) {
  try {
    const { from, to, granularity, format } = parseOrThrow(
      adminRevenueReportQuerySchema,
      req.query,
    );
    const rows = await getRevenueReport({ from, to, granularity });

    if (format === 'csv') {
      res
        .status(200)
        .setHeader('Content-Type', 'text/csv; charset=utf-8')
        .setHeader('Content-Disposition', `attachment; filename="laporan-${from}_${to}.csv"`)
        .send(revenueReportToCsv(rows));
      return;
    }

    sendSuccess(res, { from, to, granularity, rows });
  } catch (error) {
    next(error);
  }
}

/* ------------------------------- Audit log ------------------------------ */

export async function auditLogsController(req: Request, res: Response, next: NextFunction) {
  try {
    const pagination = getPagination(req.query);
    const filters = parseOrThrow(adminAuditLogQuerySchema, req.query);
    const { items, total } = await listAuditLogs({
      page: pagination.page,
      limit: pagination.limit,
      offset: pagination.offset,
      actorId: filters.actorId,
      entity: filters.entity,
      action: filters.action,
      from: filters.from ? new Date(filters.from) : undefined,
      to: filters.to ? new Date(filters.to) : undefined,
    });
    sendSuccess(res, { items, pagination: paginated(pagination, total) });
  } catch (error) {
    next(error);
  }
}
