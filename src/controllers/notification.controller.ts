import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import {
  countUnreadNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/activity.service';
import { AppError } from '../utils/app-error';
import { getPagination } from '../utils/query.helper';
import { sendSuccess } from '../utils/response';
import { getAuthUser } from './transaction.controller';

const uuidParam = z.string().uuid('ID notifikasi harus UUID');

export async function listNotificationsController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const user = getAuthUser(req);
    const pagination = getPagination(req.query);
    const { items, total, unread } = await listNotifications(user.id, pagination);

    sendSuccess(res, {
      items,
      unread,
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / pagination.limit)),
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function unreadCountController(req: Request, res: Response, next: NextFunction) {
  try {
    const user = getAuthUser(req);
    sendSuccess(res, { unread: await countUnreadNotifications(user.id) });
  } catch (error) {
    next(error);
  }
}

export async function readNotificationController(req: Request, res: Response, next: NextFunction) {
  try {
    const user = getAuthUser(req);
    const id = uuidParam.parse(req.params.notificationId);
    const updated = await markNotificationRead(user.id, id);

    if (!updated) {
      throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notifikasi tidak ditemukan atau sudah dibaca');
    }

    sendSuccess(res, { id, read: true }, 'Notifikasi ditandai sudah dibaca');
  } catch (error) {
    next(error);
  }
}

export async function readAllNotificationsController(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const user = getAuthUser(req);
    const updated = await markAllNotificationsRead(user.id);
    sendSuccess(res, { updated }, 'Semua notifikasi ditandai sudah dibaca');
  } catch (error) {
    next(error);
  }
}
