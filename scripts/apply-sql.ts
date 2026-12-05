/** Jalankan satu file SQL migrasi dalam transaksi. */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pool } from '../src/config/db';

const file = process.argv[2];

async function main(): Promise<void> {
  if (!file) {
    console.error('Pemakaian: npx tsx scripts/apply-sql.ts drizzle/0001_app_schema.sql');
    process.exitCode = 1;
    return;
  }

  const sqlText = readFileSync(path.resolve(process.cwd(), file), 'utf8');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(sqlText);
    await client.query('COMMIT');
    console.log(`OK: ${file} diterapkan.`);
  } catch (error) {
    await client.query('ROLLBACK');
    console.error(`GAGAL (rollback): ${file}`);
    console.error(error instanceof Error ? error.message : 'kesalahan tidak diketahui');
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

main();
