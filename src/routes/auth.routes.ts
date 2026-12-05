import { Router } from 'express';
import * as authController from '../controllers/auth.controller';
import { requireAuth } from '../middlewares/auth.middleware';
import { authLimiter } from '../middlewares/rate-limit.middleware';
import { validate } from '../middlewares/validate.middleware';
import { loginSchema, registerSchema } from '../validations/auth.schema';
import { changePasswordSchema, updateProfileSchema } from '../services/profile.service';

export const authRoutes = Router();

// Rate limit ketat hanya untuk endpoint kredensial (lihat rate-limit.middleware.ts).
authRoutes.post('/register', authLimiter, validate(registerSchema), authController.register);
authRoutes.post('/login', authLimiter, validate(loginSchema), authController.login);

authRoutes.get('/me', requireAuth, authController.me);
authRoutes.patch('/me', requireAuth, validate(updateProfileSchema), authController.patchMe);
authRoutes.post(
  '/change-password',
  requireAuth,
  validate(changePasswordSchema),
  authController.postChangePassword,
);
authRoutes.post('/logout', requireAuth, authController.postLogout);

export default authRoutes;
