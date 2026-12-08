import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { isCloudinaryConfigured, uploadImageBuffer } from '../config/cloudinary';
import { db } from '../config/db';
import { recordAuditLog } from '../services/activity.service';
import { AppError } from '../utils/app-error';
import { sniffImageType } from '../utils/image-sniff';
import { sendCreated } from '../utils/response';
import { getAuthUser } from './transaction.controller';

const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Simpan di memori lalu stream ke Cloudinary; tidak ada file sementara di disk. */
export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      callback(new AppError(400, 'INVALID_FILE_TYPE', 'Format gambar harus JPG, PNG, atau WEBP'));
      return;
    }
    callback(null, true);
  },
}).single('image');

/** Bungkus multer agar error LIMIT_FILE_SIZE menjadi AppError 400 yang rapi. */
export function uploadMiddleware(req: Request, res: Response, next: NextFunction) {
  imageUpload(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        next(new AppError(400, 'FILE_TOO_LARGE', 'Ukuran gambar maksimal 2 MB'));
        return;
      }
      next(new AppError(400, 'UPLOAD_ERROR', `Upload gagal: ${error.message}`));
      return;
    }

    next(error);
  });
}

const ALLOWED_FOLDERS = new Set(['tickets', 'categories', 'hero', 'avatars']);

/** Folder yang boleh dipakai pelanggan (hanya foto profil). */
const CUSTOMER_FOLDERS = new Set(['avatars']);

export async function uploadImageController(req: Request, res: Response, next: NextFunction) {
  try {
    const admin = getAuthUser(req);

    if (!req.file) {
      throw new AppError(400, 'FILE_REQUIRED', 'File gambar wajib dikirim pada field "image"');
    }

    // Jangan percaya Content-Type dari klien: cek magic bytes file yang benar-benar dikirim.
    const sniffed = sniffImageType(req.file.buffer);
    if (!sniffed || sniffed !== req.file.mimetype) {
      throw new AppError(400, 'INVALID_FILE_TYPE', 'Format gambar harus JPG, PNG, atau WEBP');
    }

    if (!isCloudinaryConfigured()) {
      throw new AppError(
        503,
        'UPLOAD_NOT_CONFIGURED',
        'Fitur upload belum dikonfigurasi. Hubungi administrator.',
      );
    }

    const rawFolder = typeof req.body?.folder === 'string' ? req.body.folder : 'tickets';
    const folder = ALLOWED_FOLDERS.has(rawFolder) ? rawFolder : 'tickets';

    // Pelanggan hanya boleh mengunggah foto profil; folder lain khusus admin.
    if (admin.role !== 'admin' && !CUSTOMER_FOLDERS.has(folder)) {
      throw new AppError(
        403,
        'FORBIDDEN',
        'Pelanggan hanya dapat mengunggah foto profil (folder avatars)',
      );
    }

    const uploaded = await uploadImageBuffer(req.file.buffer, `swimease/${folder}`);

    await recordAuditLog(db, {
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'upload.image',
      entity: 'uploads',
      entityId: uploaded.publicId,
      metadata: { folder, size: req.file.size, mimetype: req.file.mimetype },
      ipAddress: req.ip,
    });

    sendCreated(
      res,
      { url: uploaded.url, publicId: uploaded.publicId, width: uploaded.width, height: uploaded.height },
      'Gambar berhasil diunggah',
    );
  } catch (error) {
    next(error);
  }
}
