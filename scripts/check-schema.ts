import 'dotenv/config';
import { pool } from '../src/config/db';

const EXPECTED: Record<string, string[]> = {
  categories: ['id', 'name', 'slug', 'description', 'is_active', 'deleted_at'],
  tickets: [
    'id',
    'category_id',
    'name',
    'price',
    'stock',
    'status',
    'is_active',
    'valid_from',
    'valid_until',
  ],
  products: ['id', 'category_id', 'name', 'slug', 'price', 'stock', 'status', 'is_active'],
  rentals: ['id', 'category_id', 'name', 'price', 'stock', 'status', 'is_active', 'deleted_at'],
  pool_schedules: [
    'id',
    'name',
    'schedule_date',
    'start_time',
    'end_time',
    'capacity',
    'booked_capacity',
    'status',
    'is_active',
  ],
  ticket_bookings: [
    'id',
    'booking_code',
    'user_id',
    'order_type',
    'ticket_id',
    'product_id',
    'rental_id',
    'schedule_id',
    'visit_date',
    'quantity',
    'duration_hours',
    'unit_price',
    'total_amount',
    'inventory_deducted',
    'status',
  ],
  payments: [
    'id',
    'booking_id',
    'order_id',
    'amount',
    'method',
    'status',
    'snap_token',
    'redirect_url',
    'provider_ref',
    'paid_at',
  ],
  issued_tickets: ['id', 'booking_id', 'ticket_code', 'status', 'used_at', 'verified_by'],
  users: ['id', 'name', 'email', 'password_hash', 'role', 'status', 'is_verified'],
};

async function main() {
  const tables = await pool.query<{ table_schema: string; table_name: string }>(
    `select table_schema, table_name from information_schema.tables
     where table_schema not in ('pg_catalog', 'information_schema')
     order by 1, 2`,
  );
  console.log('Tables in database:');
  for (const row of tables.rows) console.log(`  ${row.table_schema}.${row.table_name}`);
  console.log('');

  const { rows } = await pool.query<{ table_name: string; column_name: string }>(
    `select table_name, column_name from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position`,
  );

  const byTable = new Map<string, string[]>();
  for (const row of rows) {
    byTable.set(row.table_name, [...(byTable.get(row.table_name) ?? []), row.column_name]);
  }

  let problems = 0;
  for (const [table, columns] of Object.entries(EXPECTED)) {
    const actual = byTable.get(table);
    if (!actual) {
      console.log(`MISSING TABLE: ${table}`);
      problems++;
      continue;
    }
    const missing = columns.filter((c) => !actual.includes(c));
    const extra = actual.filter((c) => !columns.includes(c));
    if (missing.length) {
      console.log(`MISSING COLUMNS ${table}: ${missing.join(', ')}`);
      problems++;
    }
    if (extra.length) console.log(`  (info) extra columns ${table}: ${extra.join(', ')}`);
    if (!missing.length) console.log(`OK ${table}`);
  }

  const enums = await pool.query(
    `select t.typname, array_agg(e.enumlabel order by e.enumsortorder) as values from pg_type t join pg_enum e on e.enumtypid = t.oid group by t.typname`,
  );
  const usersCols = await pool.query<{
    column_name: string;
    data_type: string;
    is_nullable: string;
    column_default: string | null;
  }>(
    "select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name = 'users' order by ordinal_position",
  );
  console.log('\nusers columns:');
  for (const c of usersCols.rows) {
    console.log(
      `  ${c.column_name.padEnd(16)} ${c.data_type.padEnd(28)} null=${c.is_nullable} default=${c.column_default ?? '-'}`,
    );
  }

  console.log('\nEnums:');
  for (const row of enums.rows) {
    const values = Array.isArray(row.values) ? row.values : String(row.values);
    console.log(`  ${row.typname}: ${Array.isArray(values) ? values.join(' | ') : values}`);
  }

  const applied = await pool
    .query<{ n: number }>('select count(*)::int as n from drizzle.__drizzle_migrations')
    .catch(() => ({ rows: [{ n: -1 }] }));
  console.log('\nApplied migrations:', applied.rows[0].n);

  console.log(problems === 0 ? '\nSCHEMA OK' : `\n${problems} PROBLEM(S) FOUND`);
  await pool.end();
  process.exit(problems === 0 ? 0 : 1);
}

main();
