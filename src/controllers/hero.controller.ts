import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { sendSuccess } from '../utils/response';

/**
 * Foto kartu beranda aplikasi pelanggan.
 *
 * Sumbernya `HERO_IMAGE_URLS` (dipisah koma di .env) sehingga admin bisa
 * mengganti foto tanpa mengubah kode/redeploy Flutter. Bila kosong, aplikasi
 * menampilkan gradasi biru bawaan (tidak error).
 */
const MAX_HERO_IMAGES = 8;

export function parseHeroImageUrls(raw: string): string[] {
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter((value) => /^https?:\/\/\S+$/i.test(value))
    .slice(0, MAX_HERO_IMAGES);
}

export async function getHeroImagesController(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const images = parseHeroImageUrls(env.HERO_IMAGE_URLS);
    sendSuccess(res, { images }, images.length > 0 ? 'OK' : 'Foto beranda belum diatur');
  } catch (error) {
    next(error);
  }
}
