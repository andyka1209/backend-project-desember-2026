/**
 * Uji regresi: pembatalan order sewa kolam harus mengembalikan kuota jadwal
 * DAN menutup pengajuan `pool_bookings`.
 *
 *   npx tsx scripts/smoke-pool-cancel.ts
 */
import 'dotenv/config';
import { pool } from '../src/config/db';
import { uniqueClientIp } from './smoke-helper';

const BASE = process.env.BASE_URL ?? 'http://localhost:8000';
const ADMIN = {
  email: process.env.ADMIN_EMAIL ?? 'admin@swimease.local',
  password: process.env.ADMIN_PASSWORD ?? 'Admin12345',
};
const CLIENT_IP = uniqueClientIp();

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, extra?: unknown): void {
  if (ok) {
    pass++;
    console.log(`PASS  ${name}`);
  } else {
    fail++;
    console.log(`FAIL  ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 240));
  }
}

async function api(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': CLIENT_IP,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

function today(offset = 2): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + offset * 86_400_000));
}

async function main(): Promise<void> {
  const run = Date.now().toString(36);
  const adminToken = (await api('POST', '/api/auth/login', ADMIN)).json?.data?.accessToken;

  const token = (await api('POST', '/api/auth/register', {
    name: 'Pool Cancel',
    email: `poolcancel_${run}@swimease.local`,
    password: 'Cancel12345',
  })).json?.data?.accessToken;
  check('customer siap', Boolean(token));

  const schedule = await api('POST', '/api/catalog/schedules', {
    sessionName: `Sesi Batal Sewa ${run}`,
    scheduleDate: today(),
    startTime: '09:00',
    endTime: '11:00',
    capacity: 25,
    rentalPrice: 200000,
  }, adminToken);
  const scheduleId = schedule.json?.data?.id;

  const request = await api('POST', '/api/pool-bookings', {
    scheduleId,
    participantCount: 15,
  }, token);
  check('pengajuan dibuat', request.status === 201, request.json?.message);
  const poolBookingId = request.json?.data?.id;

  const approve = await api('POST', `/api/admin/pool-bookings/${poolBookingId}/approve`, {}, adminToken);
  check('approve 200', approve.status === 200, approve.json?.message);
  const orderId = approve.json?.data?.orderId;

  const capAfterApprove = await pool.query(
    'select booked_capacity, capacity from pool_schedules where id = $1',
    [scheduleId],
  );
  check(
    'approve mengunci seluruh kolam (booked = capacity = 25)',
    capAfterApprove.rows[0]?.booked_capacity === 25 && capAfterApprove.rows[0]?.capacity === 25,
    capAfterApprove.rows[0],
  );

  // Batalkan order pending → kuota kembali + pengajuan ditutup.
  const cancel = await api('POST', `/api/admin/orders/${orderId}/cancel`, {
    reason: 'Uji regresi pembatalan sewa',
  }, adminToken);
  check('batal order sewa 200', cancel.status === 200, cancel.json?.message);

  const capAfterCancel = await pool.query(
    'select booked_capacity from pool_schedules where id = $1',
    [scheduleId],
  );
  check('kuota kembali ke 0', capAfterCancel.rows[0]?.booked_capacity === 0, capAfterCancel.rows[0]);

  const bookingRow = await pool.query(
    'select status, inventory_deducted from pool_bookings where id = $1',
    [poolBookingId],
  );
  check(
    'pengajuan sewa menjadi cancelled',
    bookingRow.rows[0]?.status === 'cancelled',
    bookingRow.rows[0],
  );
  check(
    'penanda inventory_deducted dilepas',
    bookingRow.rows[0]?.inventory_deducted === false,
    bookingRow.rows[0],
  );

  // Sesi sama bisa diajukan lagi karena sudah dibatalkan.
  const retry = await api('POST', '/api/pool-bookings', { scheduleId, participantCount: 5 }, token);
  check('sesi bisa diajukan ulang setelah batal', retry.status === 201, {
    status: retry.status,
    code: retry.json?.error?.code,
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exitCode = fail === 0 ? 0 : 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
