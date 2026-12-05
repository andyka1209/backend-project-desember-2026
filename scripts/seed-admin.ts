import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { closeDatabase, db } from '../src/config/db';
import { users } from '../src/config/schema/users';
import { comparePassword, hashPassword } from '../src/utils/password';

const seedEnvSchema = z.object({
  ADMIN_NAME: z.string().trim().min(2).default('Admin SwimEase'),
  ADMIN_EMAIL: z.string().trim().toLowerCase().email(),
  ADMIN_PASSWORD: z.string().min(8).max(72),
});

async function seedAdmin(): Promise<void> {
  const { ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD } = seedEnvSchema.parse(process.env);

  const [existing] = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, ADMIN_EMAIL))
    .limit(1);

  if (existing) {
    // Jangan promosikan akun yang mungkin didaftarkan orang lain lebih dulu dengan email ini.
    if (!(await comparePassword(ADMIN_PASSWORD, existing.passwordHash))) {
      throw new Error(
        `Email ${ADMIN_EMAIL} sudah terdaftar dengan password berbeda. Periksa manual, atau pakai email lain.`,
      );
    }
    await db
      .update(users)
      .set({ role: 'admin', status: 'active', updatedAt: new Date() })
      .where(eq(users.id, existing.id));
    console.log(`User ${ADMIN_EMAIL} sudah ada, role diubah menjadi admin.`);
    return;
  }

  await db.insert(users).values({
    name: ADMIN_NAME,
    email: ADMIN_EMAIL,
    passwordHash: await hashPassword(ADMIN_PASSWORD),
    role: 'admin',
    status: 'active',
    isVerified: true,
  });
  console.log(`Admin ${ADMIN_EMAIL} berhasil dibuat.`);
}

seedAdmin()
  .catch((error: unknown) => {
    console.error('Seed admin gagal:', error);
    process.exitCode = 1;
  })
  .finally(() => closeDatabase());
