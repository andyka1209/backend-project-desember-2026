/**
 * Peta endpoint untuk pengujian manual Postman: memanggil setiap route dengan
 * input minimal dan melaporkan status. Tujuan: mendeteksi route yang 404/500
 * sebelum dipakai manual.
 *
 *   npx tsx scripts/postman-check.ts
 */
import 'dotenv/config';
import { pool } from '../src/config/db';

const BASE = process.env.BASE_URL ?? 'http://localhost:8000';
const ADMIN = {
  email: process.env.ADMIN_EMAIL ?? 'admin@swimease.local',
  password: process.env.ADMIN_PASSWORD ?? 'Admin12345',
};

const IP = `10.${Math.floor(Math.random() * 200) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

interface Row {
  method: string;
  path: string;
  role: 'publik' | 'user' | 'admin';
  expected: number[];
  note: string;
}

let ok = 0;
let bad = 0;
const failures: string[] = [];

async function call(
  method: string,
  path: string,
  body: unknown,
  token?: string,
): Promise<{ status: number; json: any }> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': IP,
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

function today(offset = 0): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + offset * 86_400_000));
}

function visitInstant(day: string, hour = 9): string {
  return `${day}T${String(hour).padStart(2, '0')}:00:00+07:00`;
}

async function main(): Promise<void> {
  const adminToken = (await call('POST', '/api/auth/login', ADMIN)).json?.data?.accessToken;
  if (!adminToken) {
    console.error('Login admin gagal. Periksa ADMIN_EMAIL/ADMIN_PASSWORD di .env');
    process.exitCode = 1;
    return;
  }

  const run = Date.now().toString(36);
  const email = `postman_${run}@swimease.local`;
  const userToken = (
    await call('POST', '/api/auth/register', { name: 'Postman', email, password: 'Postman123' })
  ).json?.data?.accessToken;

  // ---- Siapkan data ----
  const category = await call(
    'POST',
    '/api/catalog/categories',
    { name: `Kategori Postman ${run}`, slug: `kategori-postman-${run}`, type: 'ticket' },
    adminToken,
  );
  const categoryId = category.json?.data?.id;

  const ticket = await call(
    'POST',
    '/api/catalog/tickets',
    {
      categoryId,
      name: `Tiket Postman ${run}`,
      price: 20000,
      stock: 5,
      validFrom: today(),
      validUntil: today(7),
    },
    adminToken,
  );
  const ticketId = ticket.json?.data?.id;

  const schedule = await call(
    'POST',
    '/api/catalog/schedules',
    {
      sessionName: `Sesi Postman ${run}`,
      scheduleDate: today(),
      startTime: '08:00',
      endTime: '12:00',
      capacity: 10,
      rentalPrice: 250000,
    },
    adminToken,
  );
  const scheduleId = schedule.json?.data?.id;
  const visitDate = visitInstant(today());

  const order = await call(
    'POST',
    '/api/orders',
    { itemKind: 'ticket', itemId: ticketId, scheduleId, visitDate, quantity: 1 },
    userToken,
  );
  const orderId = order.json?.data?.order?.id;

  // Sesi terpisah: sesi `scheduleId` di atas sudah terisi tiket sehingga tidak bisa disewa penuh.
  const poolSchedule = await call(
    'POST',
    '/api/catalog/schedules',
    {
      sessionName: `Sesi Sewa Postman ${run}`,
      scheduleDate: today(),
      startTime: '20:00',
      endTime: '22:00',
      capacity: 10,
      rentalPrice: 250000,
    },
    adminToken,
  );

  const request = await call(
    'POST',
    '/api/pool-bookings',
    { scheduleId: poolSchedule.json?.data?.id, participantCount: 4 },
    userToken,
  );
  const poolBookingId = request.json?.data?.id;
  const poolOrderId = (
    await call('POST', `/api/admin/pool-bookings/${poolBookingId}/approve`, {}, adminToken)
  ).json?.data?.orderId;

  const notifId = (await call('GET', '/api/notifications?limit=1', undefined, userToken)).json
    ?.data?.items?.[0]?.id;

  const customerId = (await call('GET', '/api/admin/customers?limit=1', undefined, adminToken)).json
    ?.data?.items?.[0]?.id;

  const rows: Row[] = [
    // Health & auth
    { method: 'GET', path: '/api/health', role: 'publik', expected: [200], note: 'health' },
    { method: 'GET', path: '/', role: 'publik', expected: [200], note: 'root' },
    { method: 'POST', path: '/api/auth/register', role: 'publik', expected: [201, 409], note: 'register (email sama -> 409)' },
    { method: 'POST', path: '/api/auth/login', role: 'publik', expected: [200], note: 'login admin' },
    { method: 'GET', path: '/api/auth/me', role: 'user', expected: [200], note: 'profil' },
    { method: 'PATCH', path: '/api/auth/me', role: 'user', expected: [200], note: 'update profil' },
    { method: 'POST', path: '/api/auth/change-password', role: 'user', expected: [400], note: 'password lemah -> 400' },

    // Katalog
    { method: 'GET', path: '/api/catalog/categories', role: 'publik', expected: [200], note: 'list kategori' },
    { method: 'GET', path: `/api/catalog/categories/${categoryId}`, role: 'publik', expected: [200], note: 'detail kategori' },
    { method: 'GET', path: '/api/catalog/tickets?search=Postman&sort=-price', role: 'publik', expected: [200], note: 'list tiket + filter' },
    { method: 'GET', path: `/api/catalog/tickets/${ticketId}`, role: 'publik', expected: [200], note: 'detail tiket' },
    { method: 'GET', path: `/api/catalog/schedules?available=true&dateFrom=${today()}`, role: 'publik', expected: [200], note: 'jadwal tersedia' },
    { method: 'GET', path: '/api/catalog/products', role: 'publik', expected: [404], note: 'products dihapus' },
    { method: 'GET', path: '/api/catalog/rentals', role: 'publik', expected: [404], note: 'rentals dihapus' },
    { method: 'POST', path: '/api/catalog/categories', role: 'admin', expected: [201], note: 'buat kategori' },
    { method: 'PATCH', path: `/api/catalog/tickets/${ticketId}`, role: 'admin', expected: [200], note: 'update tiket' },
    { method: 'DELETE', path: `/api/catalog/tickets/${ticketId}`, role: 'admin', expected: [200], note: 'soft delete' },
    { method: 'POST', path: `/api/catalog/tickets/${ticketId}/restore`, role: 'admin', expected: [200], note: 'restore' },
    { method: 'GET', path: `/api/catalog/tickets/${ticketId}?includeInactive=true`, role: 'admin', expected: [200], note: 'admin lihat nonaktif' },
    { method: 'POST', path: '/api/catalog/tickets', role: 'user', expected: [403], note: 'RBAC customer -> 403' },

    // Order
    { method: 'POST', path: '/api/orders', role: 'user', expected: [201], note: 'checkout' },
    { method: 'GET', path: `/api/orders/${orderId}`, role: 'user', expected: [200], note: 'detail + struk' },
    { method: 'POST', path: `/api/orders/${orderId}/payment-token`, role: 'user', expected: [200, 502], note: 'snap token (502 jika key dummy)' },
    { method: 'POST', path: '/api/payments/midtrans/snap', role: 'user', expected: [200, 502, 400], note: 'alias snap lama' },
    { method: 'POST', path: '/api/orders/00000000-0000-0000-0000-000000000000/cancel', role: 'user', expected: [404], note: 'cancel order tak ada' },
    { method: 'POST', path: '/api/orders', role: 'user', expected: [409], note: 'checkout lewat kuota -> 409' },

    // Tiket
    { method: 'GET', path: '/api/tickets/my', role: 'user', expected: [200], note: 'Tiket Saya' },
    { method: 'POST', path: '/api/admin/tickets/check', role: 'admin', expected: [404, 409], note: 'cek tiket (kode uji)' },
    { method: 'POST', path: '/api/admin/tickets/confirm', role: 'admin', expected: [404, 409], note: 'konfirmasi tiket' },
    { method: 'POST', path: '/api/admin/tickets/check', role: 'user', expected: [403], note: 'customer cek tiket -> 403' },

    // Sewa kolam
    { method: 'POST', path: '/api/pool-bookings', role: 'user', expected: [201, 409], note: 'pengajuan sewa (409 bila sesi sudah diajukan)' },
    { method: 'GET', path: '/api/pool-bookings', role: 'user', expected: [200], note: 'pengajuan saya' },
    { method: 'GET', path: '/api/admin/pool-bookings', role: 'admin', expected: [200], note: 'semua pengajuan' },
    { method: 'POST', path: `/api/admin/pool-bookings/${poolBookingId}/approve`, role: 'admin', expected: [409], note: 'approve ulang -> 409' },
    { method: 'POST', path: `/api/admin/pool-bookings/${poolBookingId}/reject`, role: 'admin', expected: [409], note: 'reject yg sudah approved' },

    // Notifikasi
    { method: 'GET', path: '/api/notifications', role: 'user', expected: [200], note: 'daftar notifikasi' },
    { method: 'GET', path: '/api/notifications/unread-count', role: 'user', expected: [200], note: 'unread' },
    { method: 'POST', path: `/api/notifications/${notifId}/read`, role: 'user', expected: [200, 404], note: 'baca satu' },
    { method: 'POST', path: '/api/notifications/read-all', role: 'user', expected: [200], note: 'baca semua' },

    // Admin
    { method: 'GET', path: '/api/admin/dashboard', role: 'admin', expected: [200], note: 'dashboard' },
    { method: 'GET', path: '/api/admin/customers', role: 'admin', expected: [200], note: 'pelanggan' },
    { method: 'GET', path: `/api/admin/customers/${customerId}`, role: 'admin', expected: [200], note: 'detail pelanggan' },
    { method: 'PATCH', path: `/api/admin/customers/${customerId}/status`, role: 'admin', expected: [200], note: 'ubah status' },
    { method: 'GET', path: '/api/admin/orders?limit=5', role: 'admin', expected: [200], note: 'semua order' },
    { method: 'GET', path: `/api/admin/orders/${orderId}`, role: 'admin', expected: [200], note: 'detail order admin' },
    { method: 'POST', path: `/api/admin/orders/${orderId}/refund-flag`, role: 'admin', expected: [200], note: 'tandai refund' },
    { method: 'POST', path: `/api/admin/orders/${poolOrderId}/cancel`, role: 'admin', expected: [200], note: 'batal order sewa' },
    { method: 'GET', path: '/api/admin/payments', role: 'admin', expected: [200], note: 'pembayaran' },
    { method: 'GET', path: `/api/admin/reports/revenue?from=${today(-30)}&to=${today()}`, role: 'admin', expected: [200], note: 'laporan' },
    { method: 'GET', path: `/api/admin/reports/revenue?from=${today(-30)}&to=${today()}&granularity=month`, role: 'admin', expected: [200], note: 'laporan bulanan' },
    { method: 'GET', path: '/api/admin/reports/revenue', role: 'admin', expected: [400], note: 'tanpa from/to -> 400' },
    { method: 'GET', path: '/api/admin/audit-logs', role: 'admin', expected: [200], note: 'audit log' },
    { method: 'GET', path: '/api/admin/dashboard', role: 'user', expected: [403], note: 'RBAC -> 403' },

    // Webhook
    { method: 'POST', path: '/api/payments/midtrans/webhook', role: 'publik', expected: [400, 401], note: 'signature salah -> 401' },

    // Upload (tanpa file -> 400)
    { method: 'POST', path: '/api/uploads/image', role: 'admin', expected: [400, 503], note: 'upload tanpa file -> 400' },

    // Logout harus TERAKHIR: ia mencabut token user untuk sisa proses.
    { method: 'POST', path: '/api/auth/logout', role: 'user', expected: [200], note: 'logout' },
    { method: 'GET', path: '/api/auth/me', role: 'user', expected: [401], note: 'token setelah logout -> 401' },
  ];

  console.log(`BASE ${BASE} | IP ${IP}\n`);
  for (const row of rows) {
    const token = row.role === 'admin' ? adminToken : row.role === 'user' ? userToken : undefined;
    let body: unknown = {};

    if (row.path.endsWith('/register')) body = { name: 'Dup', email, password: 'Postman123' };
    if (row.path === '/api/auth/login')
      body = row.note.includes('admin') ? ADMIN : { email, password: 'Postman123' };
    if (row.path === '/api/auth/change-password')
      body = { currentPassword: 'x', newPassword: 'lemah', confirmPassword: 'lemah' };
    if (row.path === '/api/catalog/categories' && row.method === 'POST')
      body = { name: `Kategori Cek ${run}`, slug: `kategori-cek-${run}`, type: 'ticket' };
    if (row.path.includes('/tickets/' + ticketId) && row.method === 'PATCH') body = { price: 21000 };
    if (row.path === '/api/orders' && row.method === 'POST')
      body =
        row.expected.includes(409)
          ? { itemKind: 'ticket', itemId: ticketId, scheduleId, visitDate, quantity: 99 }
          : { itemKind: 'ticket', itemId: ticketId, scheduleId, visitDate, quantity: 1 };
    if (row.path === '/api/admin/tickets/check' || row.path === '/api/admin/tickets/confirm')
      body = { ticketCode: 'TIX-000000000000000000' };
    if (row.path === '/api/pool-bookings' && row.method === 'POST')
      body = { scheduleId: poolSchedule.json?.data?.id, participantCount: 3 };
    if (row.path === '/api/admin/customers/' + customerId + '/status') body = { status: 'active' };
    if (row.path.includes('/refund-flag')) body = { needsRefund: true, reason: 'uji postman' };
    if (row.path.includes('/cancel')) body = { reason: 'uji postman' };
    if (row.path.includes('/reject')) body = { reason: 'uji postman' };
    if (row.path === '/api/auth/me' && row.method === 'PATCH') body = { name: 'Nama Postman' };

    const isBodyless = row.method === 'GET' || row.method === 'HEAD';
    const result = await call(row.method, row.path, isBodyless ? undefined : body, token);
    const good = row.expected.includes(result.status);

    if (good) {
      ok++;
      console.log(`OK   ${String(result.status).padEnd(3)} ${row.method.padEnd(6)} ${row.path}  — ${row.note}`);
    } else {
      bad++;
      const msg = `${row.method} ${row.path} -> ${result.status} (harap ${row.expected.join('/')}) ${JSON.stringify(result.json?.error?.code ?? result.json?.message ?? '').slice(0, 120)}`;
      failures.push(msg);
      console.log(`BAD  ${String(result.status).padEnd(3)} ${row.method.padEnd(6)} ${row.path}  — ${row.note}`);
    }
  }

  console.log(`\n${ok} OK, ${bad} perlu diperiksa`);
  if (failures.length) {
    console.log('\nRincian:');
    for (const f of failures) console.log(`  - ${f}`);
  }
  process.exitCode = bad === 0 ? 0 : 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
