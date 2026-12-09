
import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { closeDatabase, db } from '../src/config/db';
import { users } from '../src/config/schema/users';
import { hashPassword } from '../src/utils/password';

const schema = z.object({
  ADMIN_EMAIL: z.string().trim().toLowerCase().email(),
  ADMIN_PASSWORD: z.string().min(8).max(72),
});

async function resetAdminPassword(): Promise<void> {
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = schema.parse(process.env);

  const [admin] = await db
    .select({
      id: users.id,
      role: users.role,
    })
    .from(users)
    .where(eq(users.email, ADMIN_EMAIL))
    .limit(1);

  if (!admin) {
    throw new Error('Akun admin tidak ditemukan.');
  }

  if (admin.role !== 'admin') {
    throw new Error('Akun tersebut bukan akun admin.');
  }

  const passwordHash = await hashPassword(ADMIN_PASSWORD);

  await db
    .update(users)
    .set({
      passwordHash,
      updatedAt: new Date(),
    })
    .where(eq(users.id, admin.id));

  console.log('Password akun admin berhasil diperbarui.');
  console.log(`Email: ${ADMIN_EMAIL}`);
}

async function main(): Promise<void> {
  try {
    await resetAdminPassword();
  } catch (error) {
    console.error('Gagal memperbarui password:', error);
    process.exitCode = 1;
  } finally {
    await closeDatabase();
  }
}

void main();
