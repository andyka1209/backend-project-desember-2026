import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { AppError } from '../utils/app-error';
import { env } from './env';

/**
 * Cloudinary dibuat LAZY: modul ini tidak melempar error saat env kosong,
 * sehingga server tetap bisa berjalan tanpa konfigurasi upload.
 * Error baru muncul ketika fitur upload benar-benar dipakai.
 */
let configured = false;

export function isCloudinaryConfigured(): boolean {
  return Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
}

function cloudinaryInstance() {
  if (!isCloudinaryConfigured()) {
    throw new Error(
      'Konfigurasi Cloudinary belum lengkap. Isi CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, dan CLOUDINARY_API_SECRET.',
    );
  }

  if (!configured) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    configured = true;
  }

  return cloudinary;
}

/**
 * Cloudinary melempar objek biasa ({ message, http_code, ... }), bukan `Error`.
 * Fungsi ini mengubahnya menjadi teks yang bisa dibaca tanpa membocorkan kredensial.
 */
export function describeCloudinaryError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'object' && error !== null) {
    const e = error as {
      message?: string;
      http_code?: number;
      error?: { message?: string; code?: string };
    };
    const message = e.message ?? e.error?.message ?? 'tidak ada pesan';
    const parts = [message];
    if (e.http_code !== undefined) parts.push(`http_code=${e.http_code}`);
    if (e.error?.code) parts.push(`code=${e.error.code}`);
    return parts.join(' | ');
  }
  return String(error);
}

/** Cek koneksi ke Cloudinary tanpa membocorkan kredensial. */
export async function pingCloudinary(): Promise<string> {
  const client = cloudinaryInstance();
  try {
    const result = await client.api.ping();
    return result.status;
  } catch (error) {
    // Dibungkus agar pemanggil (mis. scripts/check-cloudinary.ts) menerima `Error` dengan pesan jelas.
    throw new Error(describeCloudinaryError(error));
  }
}

/** Upload buffer gambar ke folder tertentu; mengembalikan URL aman (https). */
export async function uploadImageBuffer(
  buffer: Buffer,
  folder = 'swimease/catalog',
): Promise<{ url: string; publicId: string; width?: number; height?: number }> {
  const client = cloudinaryInstance();

  try {
    const result = await new Promise<UploadApiResponse>((resolve, reject) => {
      const stream = client.uploader.upload_stream(
        { folder, resource_type: 'image', allowed_formats: ['jpg', 'jpeg', 'png', 'webp'] },
        (error, uploaded) => {
          if (error || !uploaded) {
            reject(error ?? new Error('Upload ke Cloudinary gagal'));
            return;
          }
          resolve(uploaded);
        },
      );
      stream.end(buffer);
    });

    return {
      url: result.secure_url,
      publicId: result.public_id,
      width: result.width,
      height: result.height,
    };
  } catch (error) {
    // Detail teknis hanya dicetak di terminal server; klien menerima pesan aman.
    console.error(
      '[cloudinary] upload gagal:',
      describeCloudinaryError(error),
      `| ukuran=${buffer.length} bytes`,
    );
    throw new AppError(
      502,
      'UPLOAD_FAILED',
      'Gagal mengunggah gambar ke penyimpanan. Coba lagi atau hubungi administrator.',
    );
  }
}