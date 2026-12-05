import { eq } from 'drizzle-orm';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { db } from '../config/db';
import { users } from '../config/schema/users';
import { AppError, type UserRole } from '../utils/app-error';
import { verifyAccessToken, type AccessTokenPayload } from '../utils/jwt';

declare global {
  namespace Express {
    interface Request {
      user?: AccessTokenPayload;
    }
  }
}

const UNAUTHORIZED = () => new AppError(401, 'UNAUTHORIZED', 'Silakan login terlebih dahulu');

/**
 * Autentikasi + cek status, role, dan versi token terbaru dari database.
 *
 * JWT bersifat stateless: tanpa cek DB, akun yang di-suspend tetap bisa memakai
 * token lama sampai kedaluwarsa. `tokenVersion` memungkinkan logout / ganti
 * password mencabut semua token yang beredar.
 */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const header = req.header('authorization');
  if (!header?.startsWith('Bearer ')) {
    next(UNAUTHORIZED());
    return;
  }

  const token = header.slice(7).trim();
  if (!token) {
    next(UNAUTHORIZED());
    return;
  }

  let claims: AccessTokenPayload;
  try {
    claims = verifyAccessToken(token);
  } catch {
    next(new AppError(401, 'UNAUTHORIZED', 'Token tidak valid atau sudah kedaluwarsa'));
    return;
  }

  try {
    const [account] = await db
      .select({
        id: users.id,
        email: users.email,
        role: users.role,
        status: users.status,
        tokenVersion: users.tokenVersion,
      })
      .from(users)
      .where(eq(users.id, claims.sub))
      .limit(1);

    if (!account) {
      next(new AppError(401, 'UNAUTHORIZED', 'Akun tidak ditemukan'));
      return;
    }
    if (account.status !== 'active') {
      next(new AppError(403, 'ACCOUNT_INACTIVE', 'Akun Anda tidak aktif. Hubungi admin.'));
      return;
    }
    if ((claims.tokenVersion ?? 0) !== account.tokenVersion) {
      next(
        new AppError(
          401,
          'TOKEN_REVOKED',
          'Sesi Anda sudah berakhir (logout atau ganti password). Silakan login kembali.',
        ),
      );
      return;
    }

    req.user = {
      sub: String(account.id),
      email: account.email,
      role: account.role,
      tokenVersion: account.tokenVersion,
    };
    next();
  } catch (error) {
    next(error);
  }
}

/** RBAC: hanya role yang diizinkan yang boleh lewat. */
export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      next(UNAUTHORIZED());
      return;
    }
    if (!roles.includes(req.user.role)) {
      next(new AppError(403, 'FORBIDDEN', 'Anda tidak memiliki akses ke aksi ini'));
      return;
    }
    next();
  };
}

/**
 * Auth opsional untuk endpoint publik: token yang valid mengisi `req.user`,
 * token tidak valid atau tidak ada diperlakukan sebagai pengunjung anonim.
 */
export async function optionalAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.header('authorization')) {
    next();
    return;
  }

  await requireAuth(req, res, (error?: unknown) => next(error ?? undefined));
}
