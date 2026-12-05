import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import {
  approvePoolBooking,
  cancelPoolBooking,
  listMyPoolBookings,
  listPoolBookings,
  rejectPoolBooking,
  requestPoolBooking,
} from '../services/pool-booking.service';
import { getPagination } from '../utils/query.helper';
import { sendCreated, sendSuccess } from '../utils/response';
import { getAuthUser } from './transaction.controller';

const uuidParam = z.string().uuid('ID harus UUID');

function paginated(pagination: ReturnType<typeof getPagination>, total: number) {
  return {
    page: pagination.page,
    limit: pagination.limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / pagination.limit)),
  };
}

function queryString(req: Request, key: string): string | undefined {
  const raw = req.query[key];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/* ----------------------------- Pelanggan -------------------------------- */

export async function requestPoolBookingController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const user = getAuthUser(req);
    sendCreated(
      res,
      await requestPoolBooking(user.id, req.body),
      'Pengajuan sewa kolam berhasil dikirim',
    );
  } catch (error) {
    next(error);
  }
}

export async function myPoolBookingsController(req: Request, res: Response, next: NextFunction) {
  try {
    const user = getAuthUser(req);
    const pagination = getPagination(req.query);
    const { items, total } = await listMyPoolBookings(user.id, pagination);
    sendSuccess(res, { items, pagination: paginated(pagination, total) });
  } catch (error) {
    next(error);
  }
}

export async function cancelMyPoolBookingController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const user = getAuthUser(req);
    const id = uuidParam.parse(req.params.poolBookingId);
    sendSuccess(res, await cancelPoolBooking(user.id, id), 'Pengajuan dibatalkan');
  } catch (error) {
    next(error);
  }
}

/* -------------------------------- Admin --------------------------------- */

export async function adminListPoolBookingsController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const pagination = getPagination(req.query);
    const { items, total } = await listPoolBookings(pagination, queryString(req, 'status'));
    sendSuccess(res, { items, pagination: paginated(pagination, total) });
  } catch (error) {
    next(error);
  }
}

export async function approvePoolBookingController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const user = getAuthUser(req);
    const id = uuidParam.parse(req.params.poolBookingId);
    sendSuccess(
      res,
      await approvePoolBooking({ id: user.id, email: user.email }, id, req.ip),
      'Pengajuan disetujui, pelanggan dapat melanjutkan pembayaran',
    );
  } catch (error) {
    next(error);
  }
}

export async function rejectPoolBookingController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const user = getAuthUser(req);
    const id = uuidParam.parse(req.params.poolBookingId);
    sendSuccess(
      res,
      await rejectPoolBooking({ id: user.id, email: user.email }, id, req.body, req.ip),
      'Pengajuan ditolak',
    );
  } catch (error) {
    next(error);
  }
}
