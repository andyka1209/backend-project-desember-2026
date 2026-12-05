/**
 * Uji race condition & expiry.
 *   npm run smoke:race
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { pool } from '../src/config/db';
import { uniqueClientIp } from './smoke-helper';
import { expireStaleOrders, expireStaleTickets } from '../src/services/order.service';

const BASE = process.env.BASE_URL ?? 'http://localhost:8000';
const SERVER_KEY = process.env.MIDTRANS_SERVER_KEY ?? '';
const CLIENT_IP = uniqueClientIp();
const ADMIN = {
  email: process.env.ADMIN_EMAIL ?? 'admin@swimease.local',
  password: process.env.ADMIN_PASSWORD ?? 'Admin12345',
};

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

function sign(orderId: string, code: string, gross: string): string {
  return crypto.createHash('sha512').update(`${orderId}${code}${gross}${SERVER_KEY}`).digest('hex');
}

function today(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function jakartaDateTime(dateKey: string): string {
  return `${dateKey}T09:00:00+07:00`;
}

async function main(): Promise<void> {
  const run = Date.now().toString(36);
  const day = today();

  const adminToken = (await api('POST', '/api/auth/login', ADMIN)).json?.data?.accessToken;

  const emails = [`race_a_${run}@swimease.local`, `race_b_${run}@swimease.local`];
  const tokens: string[] = [];
  for (const email of emails) {
    const reg = await api('POST', '/api/auth/register', {
      name: 'Race Tester',
      email,
      password: 'Race12345',
    });
    tokens.push(reg.json?.data?.accessToken);
  }
  check('dua customer siap', tokens.every(Boolean));

  const category = await api('POST', '/api/catalog/categories', {
    name: `Race ${run}`,
    slug: `race-${run}`,
    type: 'ticket',
  }, adminToken);

  // Kuota jadwal 1, stok tiket 10: hanya satu checkout yang boleh lolos.
  const ticket = await api('POST', '/api/catalog/tickets', {
    categoryId: category.json?.data?.id,
    name: `Tiket Race ${run}`,
    price: 10000,
    stock: 10,
    validFrom: day,
    validUntil: day,
  }, adminToken);

  const schedule = await api('POST', '/api/catalog/schedules', {
    sessionName: `Sesi Race ${run}`,
    scheduleDate: day,
    startTime: '08:00',
    endTime: '12:00',
    capacity: 1,
  }, adminToken);

  const body = {
    itemKind: 'ticket',
    itemId: ticket.json?.data?.id,
    scheduleId: schedule.json?.data?.id,
    visitDate: jakartaDateTime(day),
    quantity: 1,
  };

  // Dua checkout paralel untuk kuota terakhir.
  const [a, b] = await Promise.all([
    api('POST', '/api/orders', body, tokens[0]),
    api('POST', '/api/orders', body, tokens[1]),
  ]);

  const created = [a, b].filter((r) => r.status === 201);
  const rejected = [a, b].filter((r) => r.status === 409);
  check('hanya satu checkout yang berhasil', created.length === 1, [
    a.status,
    b.status,
  ]);
  check('yang kalah mendapat 409 SCHEDULE_FULL', rejected.length === 1, [
    a.json?.error?.code,
    b.json?.error?.code,
  ]);

  const cap = await pool.query('select booked_capacity from pool_schedules where id = $1', [
    schedule.json?.data?.id,
  ]);
  check('kuota tidak overbook (booked = 1)', cap.rows[0]?.booked_capacity === 1, cap.rows[0]);

  // Dua verifikasi paralel pada tiket yang sama.
  const winner = created[0];
  const orderCode = winner.json?.data?.order?.orderCode;
  const gross = String(winner.json?.data?.order?.totalAmount);
  await api('POST', '/api/payments/midtrans/webhook', {
    order_id: orderCode,
    status_code: '200',
    gross_amount: gross,
    signature_key: sign(orderCode, '200', gross),
    transaction_status: 'settlement',
    transaction_id: `race-${run}`,
  });

  const codes = await pool.query<{ ticket_code: string }>(
    `select it.ticket_code from issued_tickets it
     join ticket_bookings tb on tb.id = it.booking_id
     join orders o on o.id = tb.order_id
     where o.order_code = $1`,
    [orderCode],
  );
  const ticketCode = codes.rows[0]?.ticket_code;
  check('tiket terbit untuk order pemenang', Boolean(ticketCode), codes.rows.length);

  if (ticketCode) {
    const [v1, v2] = await Promise.all([
      api('POST', '/api/admin/tickets/confirm', { ticketCode }, adminToken),
      api('POST', '/api/admin/tickets/confirm', { ticketCode }, adminToken),
    ]);
    const okCount = [v1, v2].filter((r) => r.status === 200).length;
    const conflictCount = [v1, v2].filter((r) => r.status === 409).length;
    check('hanya satu konfirmasi yang sukses', okCount === 1, [v1.status, v2.status]);
    check('konfirmasi kedua ditolak 409', conflictCount === 1, [v1.status, v2.status]);
  }

  // --- Expiry: order pending lewat waktu dilepas ---
  const ticket2 = await api('POST', '/api/catalog/tickets', {
    categoryId: category.json?.data?.id,
    name: `Tiket Expiry ${run}`,
    price: 10000,
    stock: 3,
    validFrom: day,
    validUntil: day,
  }, adminToken);
  const schedule2 = await api('POST', '/api/catalog/schedules', {
    sessionName: `Sesi Expiry ${run}`,
    scheduleDate: day,
    startTime: '13:00',
    endTime: '17:00',
    capacity: 3,
  }, adminToken);

  const expOrder = await api('POST', '/api/orders', {
    itemKind: 'ticket',
    itemId: ticket2.json?.data?.id,
    scheduleId: schedule2.json?.data?.id,
    visitDate: jakartaDateTime(day),
    quantity: 2,
  }, tokens[0]);
  check('checkout untuk uji expiry', expOrder.status === 201, expOrder.status);

  const orderId = expOrder.json?.data?.order?.id;
  await pool.query("update orders set expires_at = now() - interval '1 minute' where id = $1", [
    orderId,
  ]);

  const stale = await api('POST', '/api/payments/midtrans/snap', { orderId }, tokens[0]);
  check('order kedaluwarsa tidak bisa bayar', stale.status === 409 || stale.status === 400, {
    status: stale.status,
    code: stale.json?.error?.code,
  });

  const expiredCount = await expireStaleOrders();
  check('job menandai order kedaluwarsa', expiredCount >= 1, expiredCount);

  const stockBack = await pool.query('select stock from tickets where id = $1', [
    ticket2.json?.data?.id,
  ]);
  check('stok kembali setelah order kedaluwarsa', stockBack.rows[0]?.stock === 3, stockBack.rows[0]);

  const capBack = await pool.query('select booked_capacity from pool_schedules where id = $1', [
    schedule2.json?.data?.id,
  ]);
  check('kuota kembali setelah order kedaluwarsa', capBack.rows[0]?.booked_capacity === 0, capBack.rows[0]);

  const expiredRow = await pool.query('select status from orders where id = $1', [orderId]);
  check('status order = expired', expiredRow.rows[0]?.status === 'expired', expiredRow.rows[0]);

  const expiredTickets = await expireStaleTickets();
  check('job expire tiket berjalan', expiredTickets >= 0, expiredTickets);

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
