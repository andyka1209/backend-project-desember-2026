/**
 * Bandingkan nilai enum yang dipakai kode (src/config/schema/enums.ts) dengan
 * yang benar-benar ada di database. Dipakai sebelum/sesudah migrasi.
 */
import 'dotenv/config';
import { pool } from '../src/config/db';
import {
  accountStatusEnum,
  appOrderStatusEnum,
  bookingStatusEnum,
  categoryTypeEnum,
  issuedTicketStatusEnum,
  notificationTypeEnum,
  orderItemKindEnum,
  orderItemStatusEnum,
  orderTypeEnum,
  paymentMethodEnum,
  paymentStatusEnum,
  poolBookingStatusEnum,
  scheduleStatusEnum,
  ticketStatusEnum,
  userRoleEnum,
} from '../src/config/schema/enums';

const EXPECTED: Record<string, readonly string[]> = {
  user_role: userRoleEnum.enumValues,
  category_type: categoryTypeEnum.enumValues,
  app_user_status: accountStatusEnum.enumValues,
  catalog_ticket_status: ticketStatusEnum.enumValues,
  order_type: orderTypeEnum.enumValues,
  issued_ticket_status: issuedTicketStatusEnum.enumValues,
  booking_status: bookingStatusEnum.enumValues,
  schedule_status: scheduleStatusEnum.enumValues,
  app_payment_status: paymentStatusEnum.enumValues,
  payment_method: paymentMethodEnum.enumValues,
  app_order_status: appOrderStatusEnum.enumValues,
  order_item_status: orderItemStatusEnum.enumValues,
  order_item_kind: orderItemKindEnum.enumValues,
  app_pool_booking_status: poolBookingStatusEnum.enumValues,
  notification_type: notificationTypeEnum.enumValues,
};

async function main(): Promise<void> {
  const { rows } = await pool.query<{ typname: string; vals: unknown }>(
    `select t.typname, array_agg(e.enumlabel order by e.enumsortorder) as vals
     from pg_type t join pg_enum e on e.enumtypid = t.oid
     where t.typname = any($1::text[])
     group by t.typname`,
    [Object.keys(EXPECTED)],
  );

  // pg mengembalikan array Postgres sebagai string '{a,b}' bila tipenya tidak dikenali.
  const toArray = (value: unknown): string[] => {
    if (Array.isArray(value)) return value.map(String);
    if (typeof value === 'string') {
      return value.replace(/^\{/, '').replace(/\}$/, '').split(',').filter(Boolean);
    }
    return [];
  };

  const actual = new Map(rows.map((row) => [row.typname, toArray(row.vals)]));
  let problems = 0;

  for (const [type, expected] of Object.entries(EXPECTED)) {
    const dbValues = actual.get(type) ?? [];
    const missing = expected.filter((value) => !dbValues.includes(value));
    console.log(`${type}: db=[${dbValues.join(', ')}]`);
    if (missing.length) {
      console.log(`  MISSING IN DB: ${missing.join(', ')}`);
      problems++;
    }
  }

  await pool.end();
  console.log(problems === 0 ? '\nENUMS OK' : `\n${problems} ENUM MISMATCH(ES)`);
  process.exitCode = problems === 0 ? 0 : 1;
}

main().catch(async (error) => {
  console.error(error);
  await pool.end();
  process.exitCode = 1;
});
