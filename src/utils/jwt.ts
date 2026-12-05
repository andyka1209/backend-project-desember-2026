import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import type { UserRole } from './app-error';

export interface AccessTokenClaims {
  sub: string;
  email: string;
  role: UserRole;
  /** Harus sama dengan `users.token_version`; naik saat logout/ganti password. */
  tokenVersion?: number;
}

export type AccessTokenPayload = AccessTokenClaims;

export function signAccessToken(claims: AccessTokenClaims): string {
  return jwt.sign(
    {
      email: claims.email,
      role: claims.role,
      tv: claims.tokenVersion ?? 0,
    },
    env.JWT_SECRET,
    { subject: String(claims.sub), expiresIn: env.JWT_EXPIRES_IN_SECONDS },
  );
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const payload = jwt.verify(token, env.JWT_SECRET);
  if (typeof payload === 'string' || !payload.sub) {
    throw new jwt.JsonWebTokenError('Token tidak valid');
  }

  return {
    sub: String(payload.sub),
    email: typeof payload.email === 'string' ? payload.email : '',
    role: payload.role as UserRole,
    tokenVersion: typeof payload.tv === 'number' ? payload.tv : 0,
  };
}
