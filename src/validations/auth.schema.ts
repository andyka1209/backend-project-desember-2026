import { z } from 'zod';

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(120),
  email: z.string().trim().toLowerCase().email('Format email tidak valid').max(255),
  password: z.string().min(8, 'Password minimal 8 karakter').max(72),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Format email tidak valid').max(255),
  password: z.string().min(1, 'Password wajib diisi').max(72),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
