/**
 * RESET DATA TESTING SwimEase.
 *
 * Menghapus seluruh data transaksi + akun customer, TETAPI:
 *  - akun admin (role = 'admin') dipertahankan;
 *  - `audit_logs` DIPERTAHANKAN (sesuai permintaan);
 *  - data master (categories, tickets, pool_schedules, products, rentals) tidak disentuh;
 *  - struktur tabel / kolom / relasi / migration tidak diubah.
 *
 * Semua penghapusan berjalan dalam SATU transaksi: kalau ada langkah gagal,
 * seluruh perubahan di-rollback.
 *
 * Pemakaian:
 *   npx tsx scripts/reset-testing-data.ts           # dry-run (tidak menghapus apa pun)
 *   npx tsx scripts/reset-testing-data.ts --apply   # eksekusi reset sebenarnya
 *   npx tsx scripts/reset-testing-data.ts --apply --keep-capacity
 *       # --keep-capacity: jangan set pool_schedules.booked_capacity = 0
 */
import 'dotenv/config';
import { pool } from '../src/config/db';

const APPLY = process.argv.includes('--apply');
const KEEP_CAPACITY = process.argv.includes('--keep-capacity');

/** Tabel yang dihapus penuh (anak -> induk). audit_logs sengaja TIDAK ada di sini. */
const DELETE_ORDER = [
  'issued_tickets',
  'payments',
  'order_items',
  'pool_bookings',
  'ticket_bookings',
  'orders',
  'notifications',
] as const;

async function tableExists(client: import('pg').PoolClient, table: string): Promise<boolean> {
  const res = await client.query<{ reg: string | null }>(
    `select to_regclass($1)::text as reg`,
    [`public.${table}`],
  );
  return Boolean(res.rows[0]?.reg);
}

async function count(client: import('pg').PoolClient, table: string): Promise<number> {
  if (!(await tableExists(client, table))) return -1;
  const res = await client.query<{ n: string }>(`select count(*)::text as n from "${table}"`);
  return Number(res.rows[0]?.n ?? 0);
}

async function snapshot(client: import('pg').PoolClient) {
  const data: Record<string, number> = {};
  for (const t of [...DELETE_ORDER, 'users', 'audit_logs', 'categories', 'tickets', 'pool_schedules']) {
    data[t] = await count(client, t);
  }
  const admin = await client.query<{ n: string }>(
    `select count(*)::text as n from users where role = 'admin'`,
  );
  const customer = await client.query<{ n: string }>(
    `select count(*)::text as n from users where role <> 'admin'`,
  );
  data.admin = Number(admin.rows[0]?.n ?? 0);
  data.customer = Number(customer.rows[0]?.n ?? 0);
  return data;
}

function printSnapshot(label: string, data: Record<string, number>) {
  console.log(`\n--- ${label} ---`);
  for (const [k, v] of Object.entries(data)) console.log(`  ${k.padEnd(18)} ${v < 0 ? '(n/a)' : v}`);
}

async function main(): Promise<void> {
  const client = await pool.connect();
  try {
    console.log(`MODE: ${APPLY ? 'APPLY (menghapus data)' : 'DRY-RUN (tidak menghapus apa pun)'}`);
    if (KEEP_CAPACITY) console.log('pool_schedules.booked_capacity: TIDAK diubah');

    printSnapshot('SEBELUM', await snapshot(client));

    if (!APPLY) {
      const dry = await client.query<{ admin_ids: string | null }>(
        `select string_agg(id::text, ',') as admin_ids from users where role = 'admin'`,
      );
      console.log(`\nAdmin yang dipertahankan: ${dry.rows[0]?.admin_ids ?? '(tidak ada)'}`);
      console.log('Dry-run selesai. Jalankan ulang dengan --apply untuk benar-benar reset.');
      return;
    }

    let adminCount = 0;
    await client.query('begin');
    try {
      for (const table of DELETE_ORDER) {
        if (!(await tableExists(client, table))) {
          console.log(`skip ${table} (tabel tidak ada)`);
          continue;
        }
        const res = await client.query(`delete from "${table}"`);
        console.log(`hapus ${table}: ${res.rowCount ?? 0} baris`);
      }

      const delUsers = await client.query(`delete from users where role <> 'admin'`);
      console.log(`hapus users (role <> 'admin'): ${delUsers.rowCount ?? 0} baris`);

      const admins = await client.query<{ n: string }>(
        `select count(*)::text as n from users where role = 'admin'`,
      );
      adminCount = Number(admins.rows[0]?.n ?? 0);
      if (adminCount === 0) {
        throw new Error('Tidak ada akun admin tersisa — membatalkan transaksi (rollback).');
      }

      if (!KEEP_CAPACITY) {
        const res = await client.query(`update pool_schedules set booked_capacity = 0`);
        console.log(`reset pool_schedules.booked_capacity: ${res.rowCount ?? 0} baris`);
      }

      // Sequence ticket_bookings di-reset agar kode ledger testing mulai dari 1.
      if (await tableExists(client, 'ticket_bookings')) {
        await client.query(`alter sequence if exists ticket_bookings_id_seq restart with 1`);
        console.log('reset sequence ticket_bookings_id_seq -> 1');
      }

      await client.query('commit');
      console.log('\nCOMMIT berhasil.');
    } catch (error) {
      await client.query('rollback');
      console.error('\nROLLBACK: transaksi dibatalkan, tidak ada data yang berubah.', error);
      throw error;
    }

    printSnapshot('SESUDAH', await snapshot(client));
    console.log(`\nAkun admin tersisa: ${adminCount}`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('Reset gagal:', error);
  process.exitCode = 1;
});
