import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { env } from './env';
import * as schema from './schema';

const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  ssl: env.DATABASE_SSL ? { rejectUnauthorized: false } : undefined,
});

export const db = drizzle({ client: pool, schema });
export { pool };

export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Transaksi atau koneksi biasa — dipakai helper yang bisa berjalan di keduanya. */
export type DbExecutor = DbTx | typeof db;

export async function closeDatabase(): Promise<void> {
  await pool.end();
}
