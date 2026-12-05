/**
 * AUDIT READ-ONLY untuk persiapan reset data testing.
 *
 * Skrip ini TIDAK menghapus / mengubah apa pun. Ia hanya membaca:
 *  - daftar tabel di schema `public` beserta jumlah barisnya;
 *  - foreign key yang ada (untuk menentukan urutan hapus yang aman);
 *  - ringkasan akun (jumlah admin vs customer) dan data master.
 *
 * Jalankan: npx tsx scripts/audit-reset.ts
 */
import 'dotenv/config';
import { pool } from '../src/config/db';

type CountRow = { table_name: string; row_count: string };

async function main(): Promise<void> {
  const client = await pool.connect();
  try {
    console.log('=== DATABASE ===');
    const dbInfo = await client.query<{ current_database: string; schema: string }>(
      `select current_database() as current_database, current_schema() as schema`,
    );
    console.log(`database = ${dbInfo.rows[0]?.current_database} | schema = ${dbInfo.rows[0]?.schema}`);

    console.log('\n=== TABEL & JUMLAH BARIS ===');
    const tables = await client.query<CountRow>(
      `select c.relname as table_name,
              coalesce((select n_live_tup from pg_stat_user_tables s where s.relid = c.oid), 0)::text as row_count
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where c.relkind = 'r' and n.nspname = 'public'
        order by c.relname`,
    );
    for (const t of tables.rows) {
      const exact = await client.query<{ n: string }>(
        `select count(*)::text as n from "${t.table_name}"`,
      );
      console.log(`${t.table_name.padEnd(22)} ${exact.rows[0]?.n}`);
    }

    console.log('\n=== FOREIGN KEY ===');
    const fks = await client.query<{
      table_name: string;
      constraint_name: string;
      column_name: string;
      ref_table: string;
      ref_column: string;
      on_delete: string;
    }>(
      `select tc.table_name,
              tc.constraint_name,
              kcu.column_name,
              ccu.table_name as ref_table,
              ccu.column_name as ref_column,
              rc.delete_rule as on_delete
         from information_schema.table_constraints tc
         join information_schema.key_column_usage kcu
           on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
         join information_schema.constraint_column_usage ccu
           on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
         join information_schema.referential_constraints rc
           on rc.constraint_name = tc.constraint_name and rc.constraint_schema = tc.table_schema
        where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public'
        order by tc.table_name, kcu.column_name`,
    );
    for (const fk of fks.rows) {
      console.log(
        `${fk.table_name}.${fk.column_name} -> ${fk.ref_table}.${fk.ref_column} (on delete: ${fk.on_delete})`,
      );
    }

    console.log('\n=== AKUN ===');
    const usersByRole = await client.query<{ role: string; status: string; n: string }>(
      `select role, status, count(*)::text as n from users group by role, status order by role, status`,
    );
    for (const r of usersByRole.rows) console.log(`${r.role.padEnd(10)} ${r.status.padEnd(10)} ${r.n}`);

    const admins = await client.query<{ email: string; name: string; status: string }>(
      `select email, name, status from users where role = 'admin' order by email`,
    );
    console.log('Akun admin (akan DIPERTAHANKAN):');
    for (const a of admins.rows) console.log(`  - ${a.email} (${a.name}, ${a.status})`);

    const customerIds = await client.query<{ id: string }>(
      `select id from users where role <> 'admin'`,
    );
    console.log(`Total customer yang akan dihapus: ${customerIds.rows.length}`);

    console.log('\n=== DATA MASTER (dipertahankan) ===');
    for (const table of ['categories', 'tickets', 'pool_schedules', 'products', 'rentals']) {
      const reg = await client.query<{ reg: string | null }>(
        `select to_regclass('public.${table}')::text as reg`,
      );
      const exists = Boolean(reg.rows[0]?.reg);
      if (!exists) {
        console.log(`${table.padEnd(18)} (tabel tidak ada)`);
        continue;
      }
      const n = await client.query<{ n: string }>(`select count(*)::text as n from "${table}"`);
      console.log(`${table.padEnd(18)} ${n.rows[0]?.n}`);
    }

    console.log('\n=== DATA TRANSAKSI (akan dihapus) ===');
    for (const table of [
      'orders',
      'order_items',
      'payments',
      'ticket_bookings',
      'issued_tickets',
      'pool_bookings',
      'notifications',
      'audit_logs',
    ]) {
      const reg = await client.query<{ reg: string | null }>(`select to_regclass('public.${table}')::text as reg`);
      if (!reg.rows[0]?.reg) {
        console.log(`${table.padEnd(18)} (tabel tidak ada)`);
        continue;
      }
      const n = await client.query<{ n: string }>(`select count(*)::text as n from "${table}"`);
      console.log(`${table.padEnd(18)} ${n.rows[0]?.n}`);
    }

    console.log('\n=== SEQUENCE (dipakai ticket_bookings / order_items) ===');
    const seqs = await client.query<{ sequence_name: string }>(
      `select sequence_name::text as sequence_name
         from information_schema.sequences
        where sequence_schema = 'public' order by sequence_name`,
    );
    for (const s of seqs.rows) console.log(`  - ${s.sequence_name}`);

    console.log('\nAUDIT SELESAI — tidak ada data yang diubah/dihapus.');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('Audit gagal:', error);
  process.exitCode = 1;
});
