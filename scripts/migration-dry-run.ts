/**
 * Dry-run migrasi: jalankan file SQL dalam transaksi lalu ROLLBACK.
 * Tidak mengubah database (kecuali DDL yang tidak transaksional, jadi tetap hati-hati).
 *
 *   npx tsx scripts/migration-dry-run.ts drizzle/0003_fase1_4_order_tiket.sql
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { closeDatabase, pool } from '../src/config/db';

async function main(): Promise<void> {
  const file = process.argv[2];
  if (!file) {
    console.error('Pemakaian: npx tsx scripts/migration-dry-run.ts drizzle/0003_*.sql');
    process.exitCode = 1;
    return;
  }

  const sqlText = readFileSync(path.resolve(process.cwd(), file), 'utf8');
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(sqlText);
    // Jalankan dua kali untuk membuktikan idempotensi.
    await client.query(sqlText);
    console.log(`DRY-RUN OK (idempotent, 2x): ${file}`);
  } catch (error) {
    console.error(`DRY-RUN GAGAL: ${file}`);
    console.error(error instanceof Error ? error.message : 'kesalahan tidak diketahui');
    process.exitCode = 1;
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await closeDatabase();
  }
}

void main();
