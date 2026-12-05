/**
 * Uji alur inti: katalog ? checkout (reservasi kuota) ? webhook ? tiket ? verifikasi 2 langkah.
 * Butuh server berjalan.
 *
 *   npm run smoke:flow
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { closeDatabase, pool } from '../src/config/db';
import { uniqueClientIp } from './smoke-helper';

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
    console.log(`FAIL  ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300));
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

function isoDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Date di zona Asia/Jakarta untuk (dateKey, jam) — agar visitDate padan dengan tanggal jadwal. */
function jakartaDateTime(dateKey: string, hour = 9): string {
  return `${dateKey}T${String(hour).padStart(2, '0')}:00:00+07:00`;
}

async function main(): Promise<void> {
  const run = Date.now().toString(36);
  const today = isoDate(new Date());

  const adminLogin = await api('POST', '/api/auth/login', ADMIN);
  check('login admin', adminLogin.status === 200, adminLogin.json?.message);
  const adminToken = adminLogin.json?.data?.accessToken;

  const email = `flow_${run}@swimease.local`;
  const reg = await api('POST', '/api/auth/register', {
    name: 'Flow Tester',
    email,
    password: 'Flow12345',
  });
  check('register customer', reg.status === 201, reg.json?.message);
  const token = reg.json?.data?.accessToken;

  // --- Kategori & tiket ---
  const category = await api('POST', '/api/catalog/categories', {
    name: `Tiket Harian ${run}`,
    slug: `tiket-harian-${run}`,
    type: 'ticket',
  }, adminToken);
  check('buat kategori ticket', category.status === 201, category.json?.message);
  const categoryId = category.json?.data?.id;

  const badDate = await api('POST', '/api/catalog/tickets', {
    categoryId,
    name: 'Tanggal Salah',
    price: 10000,
    stock: 5,
    validFrom: '2026-13-45',
    validUntil: '2026-12-31',
  }, adminToken);
  check('tanggal 2026-13-45 ditolak 400', badDate.status === 400, badDate.status);
  check(
    'format error validasi seragam (path string, pesan Indonesia)',
    badDate.json?.message === 'Validasi gagal' &&
      Array.isArray(badDate.json?.error?.details) &&
      typeof badDate.json?.error?.details?.[0]?.path === 'string',
    badDate.json,
  );

  const rangeBad = await api('POST', '/api/catalog/tickets', {
    categoryId,
    name: 'Range Salah',
    price: 10000,
    stock: 5,
    validFrom: '2026-12-31',
    validUntil: '2026-12-01',
  }, adminToken);
  check('validUntil < validFrom ditolak 400', rangeBad.status === 400, rangeBad.status);

  const ticket = await api('POST', '/api/catalog/tickets', {
    categoryId,
    name: `Tiket Masuk ${run}`,
    price: 25000,
    stock: 2,
    validFrom: today,
    validUntil: today,
  }, adminToken);
  check('buat tiket', ticket.status === 201, ticket.json?.message);
  const ticketId = ticket.json?.data?.id;

  // --- Jadwal ---
  const startTime = '08:00';
  const endTime = '18:00';
  const invalidTime = await api('POST', '/api/catalog/schedules', {
    sessionName: 'Sesi Salah',
    scheduleDate: today,
    startTime: '99:99',
    endTime,
    capacity: 20,
  }, adminToken);
  check('jam 99:99 ditolak 400', invalidTime.status === 400, invalidTime.status);

  const reversed = await api('POST', '/api/catalog/schedules', {
    sessionName: 'Sesi Terbalik',
    scheduleDate: today,
    startTime: '18:00',
    endTime: '08:00',
    capacity: 20,
  }, adminToken);
  check('endTime < startTime ditolak 400', reversed.status === 400, reversed.status);

  const schedule = await api('POST', '/api/catalog/schedules', {
    sessionName: `Sesi ${run}`,
    scheduleDate: today,
    startTime,
    endTime,
    capacity: 2,
    rentalPrice: 500000,
  }, adminToken);
  check('buat jadwal kuota 2', schedule.status === 201, schedule.json?.message);
  const scheduleId = schedule.json?.data?.id;

  // --- Checkout: reservasi kuota saat checkout ---
  const orderBody = {
    itemKind: 'ticket',
    itemId: ticketId,
    scheduleId,
    visitDate: jakartaDateTime(today),
    quantity: 2,
  };
  const order = await api('POST', '/api/orders', orderBody, token);
  check('checkout 201', order.status === 201, order.json?.message);
  const orderId = order.json?.data?.order?.id;
  const orderCode = order.json?.data?.order?.orderCode;
  check('total = 2 x 25000', order.json?.data?.order?.totalAmount === '50000.00', order.json?.data?.order?.totalAmount);

  const capacityAfter = await pool.query(
    'select booked_capacity, capacity from pool_schedules where id = $1',
    [scheduleId],
  );
  check(
    'kuota terpesan saat checkout (booked 2/2)',
    capacityAfter.rows[0]?.booked_capacity === 2,
    capacityAfter.rows[0],
  );

  const stockAfter = await pool.query('select stock from tickets where id = $1', [ticketId]);
  check('stok tiket terpotong saat checkout (0)', stockAfter.rows[0]?.stock === 0, stockAfter.rows[0]);

  const overbook = await api('POST', '/api/orders', orderBody, token);
  check('checkout melebihi kuota ditolak 409', overbook.status === 409, {
    status: overbook.status,
    code: overbook.json?.error?.code,
  });

  // --- Webhook settlement ---
  const gross = '50000.00';
  const badSig = await api('POST', '/api/payments/midtrans/webhook', {
    order_id: orderCode,
    status_code: '200',
    gross_amount: gross,
    signature_key: 'a'.repeat(128),
    transaction_status: 'settlement',
  });
  check('signature palsu ditolak 401', badSig.status === 401, badSig.status);

  const mismatch = await api('POST', '/api/payments/midtrans/webhook', {
    order_id: orderCode,
    status_code: '200',
    gross_amount: '1.00',
    signature_key: sign(orderCode, '200', '1.00'),
    transaction_status: 'settlement',
  });
  check('nominal tidak cocok ditolak 409', mismatch.status === 409, mismatch.status);

  const settle = await api('POST', '/api/payments/midtrans/webhook', {
    order_id: orderCode,
    status_code: '200',
    gross_amount: gross,
    signature_key: sign(orderCode, '200', gross),
    transaction_status: 'settlement',
    transaction_id: `trx-${run}`,
    payment_type: 'qris',
  });
  check('settlement 200', settle.status === 200, settle.json?.message);
  check('2 tiket terbit', settle.json?.data?.issuedTicketsCount === 2, settle.json?.data);

  const replay = await api('POST', '/api/payments/midtrans/webhook', {
    order_id: orderCode,
    status_code: '200',
    gross_amount: gross,
    signature_key: sign(orderCode, '200', gross),
    transaction_status: 'settlement',
    transaction_id: `trx-${run}`,
  });
  check('webhook ulang idempotent', replay.json?.data?.idempotent === true, replay.json?.data);

  // --- Struk & Tiket Saya ---
  const receipt = await api('GET', `/api/orders/${orderId}`, undefined, token);
  check('struk 200', receipt.status === 200, receipt.status);
  check('struk memuat total', receipt.json?.data?.receipt?.totalAmount === '50000.00', receipt.json?.data?.receipt);
  check('struk memuat 2 tiket', receipt.json?.data?.tickets?.length === 2, receipt.json?.data?.tickets?.length);

  const myTickets = await api('GET', '/api/tickets/my', undefined, token);
  check('Tiket Saya 200', myTickets.status === 200, myTickets.status);
  const codes: string[] = (myTickets.json?.data?.items ?? []).map((i: any) => i.ticketCode);
  check('Tiket Saya memuat 2 tiket', codes.length >= 2, codes.length);
  check('status tiket = paid', myTickets.json?.data?.items?.[0]?.status === 'paid', myTickets.json?.data?.items?.[0]);

  // --- Verifikasi dua langkah ---
  const code = codes[0];
  const lower = code.toLowerCase();

  const customerCheck = await api('POST', '/api/admin/tickets/check', { ticketCode: lower }, token);
  check('customer tidak boleh cek tiket (403)', customerCheck.status === 403, customerCheck.status);

  const checkOnly = await api('POST', '/api/admin/tickets/check', { ticketCode: lower }, adminToken);
  check('check dengan kode huruf kecil 200', checkOnly.status === 200, checkOnly.json?.message);
  check('check tidak mengonsumsi tiket', checkOnly.json?.data?.status === 'paid', checkOnly.json?.data);

  const dbAfterCheck = await pool.query(
    "select status from issued_tickets where ticket_code = $1",
    [code],
  );
  check('status DB masih unused setelah check', dbAfterCheck.rows[0]?.status === 'unused', dbAfterCheck.rows[0]);

  const confirm = await api('POST', '/api/admin/tickets/confirm', { ticketCode: lower }, adminToken);
  check('confirm 200', confirm.status === 200, confirm.json?.message);
  check('status menjadi used', confirm.json?.data?.status === 'used', confirm.json?.data);

  const confirmAgain = await api('POST', '/api/admin/tickets/confirm', { ticketCode: code }, adminToken);
  check('tiket tidak bisa dipakai 2x (409)', confirmAgain.status === 409, confirmAgain.json?.error?.code);

  // --- Cancel pada order pending baru ---
  const ticket2 = await api('POST', '/api/catalog/tickets', {
    categoryId,
    name: `Tiket Batal ${run}`,
    price: 10000,
    stock: 1,
    validFrom: today,
    validUntil: today,
  }, adminToken);
  const schedule2 = await api('POST', '/api/catalog/schedules', {
    sessionName: `Sesi Batal ${run}`,
    scheduleDate: today,
    startTime,
    endTime,
    capacity: 4,
  }, adminToken);

  const order2 = await api('POST', '/api/orders', {
    itemKind: 'ticket',
    itemId: ticket2.json?.data?.id,
    scheduleId: schedule2.json?.data?.id,
    visitDate: jakartaDateTime(today),
    quantity: 1,
  }, token);
  check('checkout kedua 201', order2.status === 201, order2.json?.message);

  const cancelled = await api('POST', `/api/admin/orders/${order2.json?.data?.order?.id}/cancel`, {
    reason: 'Uji pembatalan',
  }, adminToken);
  check('admin batalkan order 200', cancelled.status === 200, cancelled.json?.message);

  const stockBack = await pool.query('select stock from tickets where id = $1', [
    ticket2.json?.data?.id,
  ]);
  check('stok kembali setelah batal', stockBack.rows[0]?.stock === 1, stockBack.rows[0]);

  const capBack = await pool.query(
    'select booked_capacity from pool_schedules where id = $1',
    [schedule2.json?.data?.id],
  );
  check('kuota kembali setelah batal', capBack.rows[0]?.booked_capacity === 0, capBack.rows[0]);

  // --- Notifikasi & audit ---
  const notif = await api('GET', '/api/notifications', undefined, token);
  check('notifikasi pelanggan ada', (notif.json?.data?.items ?? []).length > 0, notif.json?.data?.pagination);

  const audit = await api('GET', '/api/admin/audit-logs?limit=5', undefined, adminToken);
  check('audit log tercatat', (audit.json?.data?.items ?? []).length > 0, audit.json?.data?.pagination);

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
