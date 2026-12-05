
import { eq } from 'drizzle-orm';

import { db } from '../config/db';
import { users } from '../config/schema/users';

import type {
  LoginInput,
  RegisterInput,
} from '../validations/auth.schema';

import { AppError } from '../utils/app-error';
import { signAccessToken } from '../utils/jwt';
import { comparePassword, hashPassword } from '../utils/password';

function publicUser(user: typeof users.$inferSelect) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    isVerified: user.isVerified,
  };
}

export async function registerUser(input: RegisterInput) {
  const email = input.email.trim().toLowerCase();

  // Check whether the email is already registered.
  const [existing] = await db
    .select({
      id: users.id,
    })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existing) {
    throw new AppError(
      409,
      'EMAIL_EXISTS',
      'Email is already registered',
    );
  }

  // Hash the password before saving it.
  const passwordHash = await hashPassword(input.password);

  // Create a new customer account.
  const [user] = await db
    .insert(users)
    .values({
      name: input.name.trim(),
      email,
      passwordHash,
      role: 'customer',
      status: 'active',
    })
    .returning();

  if (!user) {
    throw new AppError(
      500,
      'USER_CREATE_FAILED',
      'Could not create user',
    );
  }

  // Generate access token with tokenVersion.
  const accessToken = signAccessToken({
    sub: String(user.id),
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion,
  });

  return {
    user: publicUser(user),
    accessToken,
  };
}

export async function loginUser(input: LoginInput) {
  const email = input.email.trim().toLowerCase();

  // Find user by email.
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  // Check email and password.
  if (
    !user ||
    !(await comparePassword(input.password, user.passwordHash))
  ) {
    throw new AppError(
      401,
      'INVALID_CREDENTIALS',
      'Invalid email or password',
    );
  }

  // Check account status.
  if (user.status !== 'active') {
    throw new AppError(
      403,
      'ACCOUNT_INACTIVE',
      'This account is not active',
    );
  }

  // Generate access token with tokenVersion.
  const accessToken = signAccessToken({
    sub: String(user.id),
    email: user.email,
    role: user.role,
    tokenVersion: user.tokenVersion,
  });

  return {
    user: publicUser(user),
    accessToken,
  };
}
