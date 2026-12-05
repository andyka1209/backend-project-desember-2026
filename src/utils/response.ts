import type { Response } from 'express';

export function sendSuccess(res: Response, data: unknown, message = 'OK'): void {
  res.status(200).json({ success: true, message, data });
}

export function sendCreated(res: Response, data: unknown, message = 'Berhasil dibuat'): void {
  res.status(201).json({ success: true, message, data });
}
