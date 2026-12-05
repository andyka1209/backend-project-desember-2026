import type { NextFunction, Request, Response } from 'express';
import { loginSchema, registerSchema } from '../validations/auth.schema';
import { loginUser, registerUser } from '../services/auth.service';
import {
  changePassword,
  getProfile,
  revokeTokens,
  updateProfile,
} from '../services/profile.service';
import { AppError } from '../utils/app-error';
import { sendCreated, sendSuccess } from '../utils/response';

function currentUserId(req: Request): string {
  const id = req.user?.sub;
  if (!id) {
    throw new AppError(401, 'UNAUTHORIZED', 'Silakan login terlebih dahulu');
  }
  return id;
}

export async function register(req: Request, res: Response, next: NextFunction) {
  try {
    sendCreated(res, await registerUser(registerSchema.parse(req.body)), 'Registrasi berhasil');
  } catch (error) {
    next(error);
  }
}

export async function login(req: Request, res: Response, next: NextFunction) {
  try {
    sendSuccess(res, await loginUser(loginSchema.parse(req.body)), 'Login berhasil');
  } catch (error) {
    next(error);
  }
}

/** Profil akun yang sedang login. */
export async function me(req: Request, res: Response, next: NextFunction) {
  try {
    sendSuccess(res, await getProfile(currentUserId(req)));
  } catch (error) {
    next(error);
  }
}

export async function patchMe(req: Request, res: Response, next: NextFunction) {
  try {
    sendSuccess(res, await updateProfile(currentUserId(req), req.body), 'Profil diperbarui');
  } catch (error) {
    next(error);
  }
}

export async function postChangePassword(req: Request, res: Response, next: NextFunction) {
  try {
    sendSuccess(res, await changePassword(currentUserId(req), req.body), 'Password diubah');
  } catch (error) {
    next(error);
  }
}

/**
 * Logout stateless: token yang beredar dicabut lewat `token_version`,
 * jadi tidak perlu menyimpan daftar token di server.
 */
export async function postLogout(req: Request, res: Response, next: NextFunction) {
  try {
    await revokeTokens(currentUserId(req));
    sendSuccess(res, { loggedOut: true }, 'Logout berhasil');
  } catch (error) {
    next(error);
  }
}
