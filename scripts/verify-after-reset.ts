/**
 * Verifikasi pasca-reset: login admin + cek endpoint admin mengembalikan data kosong.
 * Hanya membaca (GET) dan satu POST /auth/login. Tidak mengubah data.
 *
 * Jalankan: npx tsx scripts/verify-after-reset.ts
 */
import 'dotenv/config';

const BASE = process.env.API_BASE_URL ?? 'http://localhost:5000/api';

async function req(path: string, init?: RequestInit) {
  const res = await fetch(`${BASE}${path}`, init);
  const text = await res.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* biarkan teks */
  }
  return { status: res.status, body };
}

async function main(): Promise<void> {
  const health = await req('/health');
  console.log(`GET /health -> ${health.status}`, JSON.stringify(health.body));

  const email = process.env.ADMIN_EMAIL ?? '';
  const password = process.env.ADMIN_PASSWORD ?? '';
  if (!email || !password) throw new Error('ADMIN_EMAIL / ADMIN_PASSWORD tidak ada di .env');

  const login = await req('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const loginBody = login.body as { data?: { accessToken?: string; user?: { role?: string } } };
  const token = loginBody.data?.accessToken;
  console.log(`POST /auth/login -> ${login.status} | role = ${loginBody.data?.user?.role ?? '?'} | token = ${token ? 'ADA' : 'TIDAK ADA'}`);
  if (login.status !== 200 || !token) {
    console.log('Body:', JSON.stringify(loginBody));
    throw new Error('Login admin gagal');
  }

  const auth = { headers: { authorization: `Bearer ${token}` } };

  const me = await req('/auth/me', auth);
  console.log(`GET /auth/me -> ${me.status}`, JSON.stringify(me.body));

  const orders = await req('/admin/orders', auth);
  const ordersBody = orders.body as { data?: unknown; meta?: unknown };
  console.log(`GET /admin/orders -> ${orders.status}`, JSON.stringify({ meta: ordersBody.meta, data: ordersBody.data }));

  const customers = await req('/admin/customers', auth);
  const custBody = customers.body as { meta?: unknown; data?: unknown };
  console.log(`GET /admin/customers -> ${customers.status}`, JSON.stringify({ meta: custBody.meta, data: custBody.data }));

  const payments = await req('/admin/payments', auth);
  console.log(`GET /admin/payments -> ${payments.status}`, JSON.stringify((payments.body as { data?: unknown }).data));

  const dashboard = await req('/admin/dashboard', auth);
  console.log(`GET /admin/dashboard -> ${dashboard.status}`, JSON.stringify(dashboard.body));

  const catalog = await req('/catalog/tickets');
  const catBody = catalog.body as { data?: unknown[]; meta?: unknown };
  const catLen = Array.isArray(catBody.data) ? catBody.data.length : 'n/a';
  console.log(`GET /catalog/tickets (publik) -> ${catalog.status} | jumlah tiket = ${catLen}`);
}

main().catch((error: unknown) => {
  console.error('Verifikasi gagal:', error);
  process.exitCode = 1;
});
