/**
 * Uji alur sewa kolam penuh: pengajuan ? approve ? bayar ? complete/reject.
 *   npm run smoke:pool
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

function today(offsetDays = 1): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

async function main(): Promise<void> {
  const run = Date.now().toString(36);
  const adminToken = (await api('POST', '/api/auth/login', ADMIN)).json?.data?.accessToken;

  const reg = await api('POST', '/api/auth/register', {
    name: 'Pool Tester',
    email: `pool_${run}@swimease.local`,
    password: 'Pool12345',
  });
  const token = reg.json?.data?.accessToken;
  check('customer siap', Boolean(token));

  // Sesi tanpa rentalPrice: tidak bisa disewa penuh.
  const freeSchedule = await api('POST', '/api/catalog/schedules', {
    sessionName: `Sesi Gratis ${run}`,
    scheduleDate: today(),
    startTime: '08:00',
    endTime: '10:00',
    capacity: 30,
  }, adminToken);

  const notRentable = await api('POST', '/api/pool-bookings', {
    scheduleId: freeSchedule.json?.data?.id,
    participantCount: 20,
  }, token);
  check('sesi tanpa rentalPrice ditolak 409', notRentable.status === 409, {
    status: notRentable.status,
    code: notRentable.json?.error?.code,
  });

  // Sesi dengan rentalPrice.
  const schedule = await api('POST', '/api/catalog/schedules', {
    sessionName: `Sesi Sewa ${run}`,
    scheduleDate: today(),
    startTime: '13:00',
    endTime: '15:00',
    capacity: 30,
    rentalPrice: 300000,
  }, adminToken);
  check('sesi sewa dibuat', schedule.status === 201, schedule.json?.message);
  const scheduleId = schedule.json?.data?.id;

  const request = await api('POST', '/api/pool-bookings', {
    scheduleId,
    participantCount: 20,
  }, token);
  check('pengajuan sewa 201', request.status === 201, request.json?.message);
  check('status requested', request.json?.data?.status === 'requested', request.json?.data?.status);
  check('harga = harga sewa sesi (bukan x peserta)', request.json?.data?.price === '300000.00', request.json?.data?.price);
  const poolBookingId = request.json?.data?.id;

  const duplicate = await api('POST', '/api/pool-bookings', {
    scheduleId,
    participantCount: 5,
  }, token);
  check('pengajuan ganda pada sesi sama ditolak 409', duplicate.status === 409, duplicate.json?.error?.code);

  const customerApprove = await api('POST', `/api/admin/pool-bookings/${poolBookingId}/approve`, {}, token);
  check('customer tidak bisa approve (403)', customerApprove.status === 403, customerApprove.status);

  const approve = await api('POST', `/api/admin/pool-bookings/${poolBookingId}/approve`, {}, adminToken);
  check('admin approve 200', approve.status === 200, approve.json?.message);
  check('order pending dibuat setelah approve', typeof approve.json?.data?.orderId === 'string', approve.json?.data);

  const cap = await pool.query('select booked_capacity, capacity from pool_schedules where id = $1', [scheduleId]);
  check(
    'approve mengunci seluruh kolam (booked = capacity = 30)',
    cap.rows[0]?.booked_capacity === 30 && cap.rows[0]?.capacity === 30,
    cap.rows[0],
  );

  const myRequests = await api('GET', '/api/pool-bookings', undefined, token);
  check('riwayat pengajuan 200', myRequests.status === 200, myRequests.status);
  check('pengajuan tampil dengan status approved', myRequests.json?.data?.items?.[0]?.status === 'approved', myRequests.json?.data?.items?.[0]?.status);

  const orderId = approve.json?.data?.orderId;
  const receipt = await api('GET', `/api/orders/${orderId}`, undefined, token);
  check('struk order sewa kolam 200', receipt.status === 200, receipt.status);
  check('total sewa = harga sewa sesi', receipt.json?.data?.receipt?.totalAmount === '300000.00', receipt.json?.data?.receipt?.totalAmount);

  // Sesi kedua untuk uji reject.
  const schedule2 = await api('POST', '/api/catalog/schedules', {
    sessionName: `Sesi Tolak ${run}`,
    scheduleDate: today(),
    startTime: '16:00',
    endTime: '18:00',
    capacity: 20,
    rentalPrice: 100000,
  }, adminToken);
  const request2 = await api('POST', '/api/pool-bookings', {
    scheduleId: schedule2.json?.data?.id,
    participantCount: 10,
  }, token);
  const reject = await api('POST', `/api/admin/pool-bookings/${request2.json?.data?.id}/reject`, {
    reason: 'Kolam sedang maintenance',
  }, adminToken);
  check('admin reject 200', reject.status === 200, reject.json?.message);

  const rejectNoReason = await api('POST', `/api/admin/pool-bookings/${request2.json?.data?.id}/reject`, {}, adminToken);
  check('reject kedua ditolak (409 validasi status)', rejectNoReason.status === 409 || rejectNoReason.status === 400, rejectNoReason.status);

  const notified = await api('GET', '/api/notifications?limit=20', undefined, token);
  const poolNotifs = (notified.json?.data?.items ?? []).filter((n: any) => n.type === 'pool_booking');
  check('notifikasi sewa kolam terkirim', poolNotifs.length >= 2, poolNotifs.length);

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
