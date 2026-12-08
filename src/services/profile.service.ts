import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../config/db';
import { users } from '../config/schema/users';
import { AppError } from '../utils/app-error';
import { signAccessToken } from '../utils/jwt';
import { comparePassword, hashPassword } from '../utils/password';

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(120).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^[+]?[0-9\s-]{8,20}$/, 'Nomor telepon tidak valid')
    .nullable()
    .optional(),
  address: z.string().trim().max(500, 'Alamat maksimal 500 karakter').nullable().optional(),
  /** URL foto profil dari endpoint upload (Cloudinary). Kirim null untuk menghapus foto. */
  avatarUrl: z
    .string()
    .trim()
    .url('URL foto tidak valid')
    .refine((value) => value.startsWith('https://'), 'URL foto harus https')
    .max(500, 'URL foto terlalu panjang')
    .nullable()
    .optional(),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Password lama wajib diisi').max(72),
    newPassword: z
      .string()
      .min(8, 'Password baru minimal 8 karakter')
      .max(72, 'Password maksimal 72 karakter')
      .regex(/[A-Za-z]/, 'Password harus mengandung huruf')
      .regex(/[0-9]/, 'Password harus mengandung angka'),
    confirmPassword: z.string().min(1, 'Konfirmasi password wajib diisi'),
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    message: 'Konfirmasi password tidak cocok',
    path: ['confirmPassword'],
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    message: 'Password baru harus berbeda dari password lama',
    path: ['newPassword'],
  });

function publicProfile(user: typeof users.$inferSelect) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    address: user.address,
    avatarUrl: user.avatarUrl,
    role: user.role,
    status: user.status,
    isVerified: user.isVerified,
    createdAt: user.createdAt,
  };
}

export async function getProfile(userId: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'Akun tidak ditemukan');
  }
  return publicProfile(user);
}

export async function updateProfile(userId: string, rawInput: unknown) {
  const input = updateProfileSchema.parse(rawInput);
  const patch = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  );

  if (Object.keys(patch).length === 0) {
    throw new AppError(400, 'EMPTY_UPDATE', 'Tidak ada perubahan yang dikirim');
  }

  const [updated] = await db
    .update(users)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning();

  if (!updated) {
    throw new AppError(404, 'USER_NOT_FOUND', 'Akun tidak ditemukan');
  }

  return publicProfile(updated);
}

/**
 * Ganti password + naikkan `token_version` sehingga semua token lama (di
 * perangkat lain) otomatis tidak berlaku. Token baru dikembalikan agar
 * pengguna tetap login di sesi ini.
 */
export async function changePassword(userId: string, rawInput: unknown) {
  const input = changePasswordSchema.parse(rawInput);

  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'Akun tidak ditemukan');
  }

  const matches = await comparePassword(input.currentPassword, user.passwordHash);
  if (!matches) {
    throw new AppError(401, 'INVALID_PASSWORD', 'Password lama tidak sesuai');
  }

  const [updated] = await db
    .update(users)
    .set({
      passwordHash: await hashPassword(input.newPassword),
      tokenVersion: user.tokenVersion + 1,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning();

  if (!updated) {
    throw new AppError(500, 'PASSWORD_UPDATE_FAILED', 'Gagal menyimpan password baru');
  }

  return {
    accessToken: signAccessToken({
      sub: String(updated.id),
      email: updated.email,
      role: updated.role,
      tokenVersion: updated.tokenVersion,
    }),
    message: 'Password berhasil diubah. Sesi lain telah dikeluarkan.',
  };
}

/** Logout: naikkan versi token agar token yang beredar tidak bisa dipakai lagi. */
export async function revokeTokens(userId: string) {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) {
    throw new AppError(404, 'USER_NOT_FOUND', 'Akun tidak ditemukan');
  }

  await db
    .update(users)
    .set({ tokenVersion: user.tokenVersion + 1, updatedAt: new Date() })
    .where(eq(users.id, userId));
}
