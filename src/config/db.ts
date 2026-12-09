
import 'dotenv/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { poolConfig } from './database-options';
import * as schema from './schema';

/** Satu-satunya Pool aplikasi (jangan membuat Pool baru di tempat lain). */
const pool = new Pool(poolConfig);

export const db = drizzle({ client: pool, schema });
export { pool, poolConfig };

export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type DbExecutor = DbTx | typeof db;

export async function closeDatabase(): Promise<void> {
  await pool.end();
}
