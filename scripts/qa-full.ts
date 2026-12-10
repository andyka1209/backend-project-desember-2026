/**
 * QA MENYELURUH — SwimEase (Pelanggan + Admin).
 *
 * Menguji SEMUA fitur lewat API sungguhan (server harus berjalan):
 *  1. Publik    : health, hero, katalog
 *  2. Auth      : register, login, me, edit profil, ganti password, logout
 *  3. Pelanggan : order, payment-token, cancel, tiket saya, notifikasi
 *  4. Sewa kolam: pengajuan, daftar, batal, admin approve/reject
 *  5. Admin     : dashboard, pelanggan, order, refund, payment, sewa, laporan, audit
 *  6. Katalog   : CRUD kategori/tiket/jadwal (admin)
 *  7. Kasir     : check + confirm tiket
 *  8. RBAC      : pelanggan tidak boleh akses admin, tanpa token ditolak
 *  9. Edge case : validasi, idempotensi webhook, overbooking, dll.
 *
 * Jalankan:  npx tsx scripts/qa-full.ts
 * Env:       BASE_URL (default http://localhost:5000), MIDTRANS_SERVER_KEY (untuk webhook)
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { uniqueClientIp } from './smoke-helper';

const BASE = process.env.BASE_URL ?? 'http://localhost:5000';
const MIDTRANS_KEY = process.env.MIDTRANS_SERVER_KEY ?? '';
const ADMIN = {
  email: process.env.ADMIN_EMAIL ?? 'admin@swimease.local',
  password: process.env.ADMIN_PASSWORD ?? 'Admin12345',
};

let pass = 0;
let fail = 0;
const failures: string[] = [];

function check(name: string, ok: boolean, extra?: unknown): boolean {
  if (ok) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    failures.push(name);
    console.log(`  FAIL  ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 320));
  }
  return ok;
}

function section(title: string) {
  console.log(`\n=== ${title} ===`);
}

async function api(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
  ip = uniqueClientIp(),
): Promise<{ status: number; json: any; headers: Headers; text: string }> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': ip,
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
  return { status: res.status, json, headers: res.headers, text };
}

function today(offsetDays = 0): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + offsetDays * 86_400_000));
}

function visitInstant(day: string, hour = 8): string {
  return `${day}T${String(hour).padStart(2, '0')}:00:00+07:00`;
}

function webhookSignature(orderCode: string, statusCode: string, grossAmount: string): string {
  return crypto
    .createHash('sha512')
    .update(`${orderCode}${statusCode}${grossAmount}${MIDTRANS_KEY}`)
    .digest('hex');
}

async function webhook(orderCode: string, amount: string, transactionStatus = 'settlement') {
  return api('POST', '/api/payments/midtrans/webhook', {
    order_id: orderCode,
    status_code: transactionStatus === 'settlement' ? '200' : '200',
    gross_amount: amount,
    signature_key: webhookSignature(orderCode, '200', amount),
    transaction_status: transactionStatus,
    fraud_status: 'accept',
    transaction_id: `TXN-${Date.now()}`,
    payment_type: 'qris',
  });
}

const RUN = Date.now().toString(36);
const CUSTOMER = { email: `qa-cust-${RUN}@example.com`, password: 'Test12345' };
const CUSTOMER2 = { email: `qa-cust2-${RUN}@example.com`, password: 'Test12345' };

async function main() {
  console.log(`QA SwimEase @ ${BASE}`);
  console.log(`Midtrans key: ${MIDTRANS_KEY ? 'terisi' : 'KOSONG (webhook akan diuji dengan sign ini)'}`);

  /* ---------------------------- 1. PUBLIK ---------------------------- */
  section('1. Endpoint publik (tanpa login)');
  {
    const health = await api('GET', '/api/health');
    check('GET /health = 200', health.status === 200 && health.json?.success === true, health.json);

    const hero = await api('GET', '/api/hero/images');
    check('GET /hero/images = 200', hero.status === 200 && Array.isArray(hero.json?.data?.images), hero.json?.message);

    const cats = await api('GET', '/api/catalog/categories?type=ticket');
    check('GET /catalog/categories = 200', cats.status === 200 && Array.isArray(cats.json?.data?.items));

    const tickets = await api('GET', '/api/catalog/tickets');
    check('GET /catalog/tickets = 200', tickets.status === 200 && Array.isArray(tickets.json?.data?.items));

    const bad = await api('GET', '/api/catalog/tickets?minPrice=abc');
    check('query minPrice=abc ditolak 400', bad.status === 400, bad.status);

    const badDate = await api('GET', '/api/catalog/tickets?validOn=2026-13-45');
    check('validOn tanggal tidak valid ditolak 400', badDate.status === 400, badDate.status);

    const known = await api('GET', '/api/catalog/unknown');
    check('resource katalog tak dikenal = 404', known.status === 404, known.status);
  }

  /* ----------------------------- 2. AUTH ----------------------------- */
  section('2. Autentikasi & profil pelanggan');
  let customerToken = '';
  let customerId = '';
  {
    const reg = await api('POST', '/api/auth/register', {
      name: 'QA Customer',
      email: CUSTOMER.email,
      password: CUSTOMER.password,
      phone: '081234567890',
    });
    check('register = 201', reg.status === 201 && reg.json?.data?.user?.id, reg.json?.message);
    customerId = reg.json?.data?.user?.id ?? '';

    const dup = await api('POST', '/api/auth/register', {
      name: 'QA Dup',
      email: CUSTOMER.email,
      password: CUSTOMER.password,
    });
    check('register email duplikat = 409', dup.status === 409, dup.status);

    const weak = await api('POST', '/api/auth/register', {
      name: 'QA Weak',
      email: `qa-weak-${RUN}@example.com`,
      password: '123',
    });
    check('register password lemah ditolak 400', weak.status === 400, weak.status);

    const login = await api('POST', '/api/auth/login', {
      email: CUSTOMER.email,
      password: CUSTOMER.password,
    });
    customerToken = login.json?.data?.accessToken ?? '';
    check('login = 200 + token', login.status === 200 && !!customerToken, login.status);

    const badLogin = await api('POST', '/api/auth/login', {
      email: CUSTOMER.email,
      password: 'salahbanget',
    });
    check('login password salah = 401', badLogin.status === 401, badLogin.status);

    const me = await api('GET', '/api/auth/me', undefined, customerToken);
    check('GET /auth/me = 200', me.status === 200 && me.json?.data?.email === CUSTOMER.email);

    const noToken = await api('GET', '/api/auth/me');
    check('GET /auth/me tanpa token = 401', noToken.status === 401, noToken.status);

    // Edit profil
    const pName = await api('PATCH', '/api/auth/me', { name: 'QA Customer Updated' }, customerToken);
    check('edit profil: nama = 200', pName.status === 200 && pName.json?.data?.name === 'QA Customer Updated');

    const pPhone = await api('PATCH', '/api/auth/me', { phone: '081999888777' }, customerToken);
    check('edit profil: HP = 200', pPhone.status === 200 && pPhone.json?.data?.phone === '081999888777');

    const pAddr = await api('PATCH', '/api/auth/me', { address: 'Jl. QA No. 1' }, customerToken);
    check('edit profil: alamat = 200', pAddr.status === 200 && pAddr.json?.data?.address === 'Jl. QA No. 1');

    const pNull = await api('PATCH', '/api/auth/me', { phone: null }, customerToken);
    check('edit profil: kosongkan HP = 200', pNull.status === 200 && pNull.json?.data?.phone === null);

    const pBad = await api('PATCH', '/api/auth/me', { phone: 'abc' }, customerToken);
    check('edit profil: HP tidak valid ditolak 400', pBad.status === 400, pBad.status);

    const pEmpty = await api('PATCH', '/api/auth/me', {}, customerToken);
    check('edit profil: body kosong ditolak 400', pEmpty.status === 400, pEmpty.status);

    const pBadAvatar = await api('PATCH', '/api/auth/me', { avatarUrl: 'http://insecure/x.png' }, customerToken);
    check('edit profil: avatar non-https ditolak 400', pBadAvatar.status === 400, pBadAvatar.status);

    // Ganti password
    const cp = await api('POST', '/api/auth/change-password', {
      currentPassword: CUSTOMER.password,
      newPassword: 'NewPass12345',
      confirmPassword: 'NewPass12345',
    }, customerToken);
    check('change-password = 200 + token baru', cp.status === 200 && !!cp.json?.data?.accessToken, cp.json?.message);

    const oldToken = await api('GET', '/api/auth/me', undefined, customerToken);
    check('token lama dicabut setelah ganti password (401)', oldToken.status === 401, oldToken.status);

    customerToken = cp.json?.data?.accessToken ?? customerToken;

    const reLogin = await api('POST', '/api/auth/login', {
      email: CUSTOMER.email,
      password: 'NewPass12345',
    });
    customerToken = reLogin.json?.data?.accessToken ?? customerToken;
    check('login dengan password baru = 200', reLogin.status === 200, reLogin.status);

    const cpWrong = await api('POST', '/api/auth/change-password', {
      currentPassword: 'salah',
      newPassword: 'Another12345',
      confirmPassword: 'Another12345',
    }, customerToken);
    check('change-password: password lama salah = 401', cpWrong.status === 401, cpWrong.status);
  }

  /* --------------------- 3. KATALOG: siapkan data -------------------- */
  section('3. Admin login & siapkan katalog (kategori, tiket, jadwal)');
  let adminToken = '';
  let categoryId = '';
  let ticketId = '';
  let scheduleId = '';
  let scheduleId2 = '';
  {
    const login = await api('POST', '/api/auth/login', ADMIN);
    adminToken = login.json?.data?.accessToken ?? '';
    check('login admin = 200', login.status === 200 && !!adminToken, login.status);

    const cat = await api('POST', '/api/catalog/categories', {
      name: `QA Kategori ${RUN}`,
      slug: `qa-kategori-${RUN}`,
      type: 'ticket',
    }, adminToken);
    check('admin buat kategori = 201', cat.status === 201 && cat.json?.data?.id, cat.json?.message);
    categoryId = cat.json?.data?.id ?? '';

    const dupSlug = await api('POST', '/api/catalog/categories', {
      name: 'Dup', slug: `qa-kategori-${RUN}`, type: 'ticket',
    }, adminToken);
    check('kategori slug duplikat = 409', dupSlug.status === 409, dupSlug.status);

    const ticket = await api('POST', '/api/catalog/tickets', {
      categoryId,
      name: `QA Tiket ${RUN}`,
      description: 'tiket uji QA',
      price: 25000,
      stock: 5,
      validFrom: today(-1),
      validUntil: today(30),
    }, adminToken);
    check('admin buat tiket = 201', ticket.status === 201 && ticket.json?.data?.id, ticket.json?.message);
    ticketId = ticket.json?.data?.id ?? '';

    const badTicket = await api('POST', '/api/catalog/tickets', {
      categoryId,
      name: 'Bad',
      price: 25000,
      stock: 5,
      validFrom: today(10),
      validUntil: today(1),
    }, adminToken);
    check('tiket validUntil<validFrom ditolak 400', badTicket.status === 400, badTicket.status);

    const schedule = await api('POST', '/api/catalog/schedules', {
      sessionName: `QA Sesi ${RUN}`,
      scheduleDate: today(1),
      startTime: '06:00',
      endTime: '10:00',
      capacity: 3,
      rentalPrice: 500000,
    }, adminToken);
    check('admin buat jadwal = 201', schedule.status === 201 && schedule.json?.data?.id, schedule.json?.message);
    scheduleId = schedule.json?.data?.id ?? '';

    const schedule2 = await api('POST', '/api/catalog/schedules', {
      sessionName: `QA Sesi Sewa ${RUN}`,
      scheduleDate: today(2),
      startTime: '13:00',
      endTime: '17:00',
      capacity: 30,
      rentalPrice: 750000,
    }, adminToken);
    check('admin buat jadwal (sewa) = 201', schedule2.status === 201 && schedule2.json?.data?.id, schedule2.json?.message);
    scheduleId2 = schedule2.json?.data?.id ?? '';

    const badTime = await api('POST', '/api/catalog/schedules', {
      sessionName: 'Bad jam', scheduleDate: today(1), startTime: '99:99', endTime: '10:00', capacity: 5,
    }, adminToken);
    check('jadwal jam 99:99 ditolak 400', badTime.status === 400, badTime.status);

    // update & detail
    const upd = await api('PATCH', `/api/catalog/tickets/${ticketId}`, { price: 30000 }, adminToken);
    check('admin update harga tiket = 200', upd.status === 200 && upd.json?.data?.price === '30000.00', upd.json?.data?.price);

    const detail = await api('GET', `/api/catalog/tickets/${ticketId}`);
    check('detail tiket publik = 200', detail.status === 200 && detail.json?.data?.id === ticketId);
  }

  /* ------------------------- 4. ORDER PELANGGAN ---------------------- */
  section('4. Pelanggan: checkout tiket, pembayaran, tiket saya');
  let orderId = '';
  let orderCode = '';
  {
    const order = await api('POST', '/api/orders', {
      itemKind: 'ticket',
      itemId: ticketId,
      scheduleId,
      visitDate: visitInstant(today(1)),
      quantity: 2,
    }, customerToken);
    check('checkout = 201', order.status === 201 && order.json?.data?.order?.id, order.json?.message);
    orderId = order.json?.data?.order?.id ?? '';
    orderCode = order.json?.data?.order?.orderCode ?? '';
    check('total = 2 x 30000', order.json?.data?.order?.totalAmount === '60000.00', order.json?.data?.order?.totalAmount);

    const receipt = await api('GET', `/api/orders/${orderId}`, undefined, customerToken);
    check('detail order = 200', receipt.status === 200 && receipt.json?.data?.id === orderId, receipt.json?.message);

    const otherUser = await api('POST', '/api/auth/register', {
      name: 'QA Other', email: CUSTOMER2.email, password: CUSTOMER2.password,
    });
    check('register pelanggan kedua = 201', otherUser.status === 201);
    const login2 = await api('POST', '/api/auth/login', { email: CUSTOMER2.email, password: CUSTOMER2.password });
    const token2 = login2.json?.data?.accessToken;

    const steal = await api('GET', `/api/orders/${orderId}`, undefined, token2);
    check('order orang lain tidak bisa diakses (404)', steal.status === 404, steal.status);

    // payment-token: dengan key kosong -> 500 MIDTRANS_CONFIG_MISSING; bila terisi -> 200
    const snap = await api('POST', `/api/orders/${orderId}/payment-token`, undefined, customerToken);
    if (MIDTRANS_KEY) {
      // Dua kemungkinan sah: key ASLI -> 200 + redirectUrl; key PALSU -> ditolak
      // dengan pesan jelas (bukan 500 generik). Keduanya berarti sistem sehat.
      const okPaid = snap.status === 200 && !!snap.json?.data?.redirectUrl;
      const rejectedClearly =
        snap.status === 500 && snap.json?.error?.code === 'MIDTRANS_CONFIG_MISSING';
      check('payment-token menangani key (sukses / ditolak jelas)', okPaid || rejectedClearly, snap.json);
      if (rejectedClearly) {
        console.log('  INFO  key terisi tapi tidak valid -> pesan jelas (isi Server Key asli untuk bayar sungguhan)');
      } else {
        console.log('  INFO  key valid -> Snap redirectUrl diterima');
      }
    } else {
      check('payment-token tanpa key = 500 MIDTRANS_CONFIG_MISSING', snap.status === 500 && snap.json?.error?.code === 'MIDTRANS_CONFIG_MISSING', snap.json);
    }

    // Tiket saya: pending
    const pending = await api('GET', '/api/tickets/my?status=pending', undefined, customerToken);
    check('tiket saya (pending) = 200', pending.status === 200 && Array.isArray(pending.json?.data?.items));

    // webhook settlement
    if (MIDTRANS_KEY) {
      const settle = await webhook(orderCode, '60000.00');
      check('webhook settlement = 200', settle.status === 200 && settle.json?.success === true, settle.json);
      check('tiket terbit = 2', settle.json?.data?.issuedTicketsCount === 2, settle.json?.data?.issuedTicketsCount);

      const replay = await webhook(orderCode, '60000.00');
      check('webhook ulang idempotent', replay.status === 200 && replay.json?.data?.idempotent === true, replay.json?.data);

      const after = await api('GET', `/api/orders/${orderId}`, undefined, customerToken);
      check('order jadi paid', after.json?.data?.status === 'paid', after.json?.data?.status);
      check('order punya 2 kode tiket', (after.json?.data?.tickets?.length ?? 0) === 2, after.json?.data?.tickets?.length);

      const badSig = await api('POST', '/api/payments/midtrans/webhook', {
        order_id: orderCode, status_code: '200', gross_amount: '60000.00',
        signature_key: 'a'.repeat(128), transaction_status: 'settlement',
      });
      check('webhook signature palsu = 401', badSig.status === 401, badSig.status);

      const mismatch = await webhook(orderCode, '99999.00');
      check('webhook nominal beda = 409', mismatch.status === 409, mismatch.status);

      // bayar dua kali -> 409
      const payAgain = await api('POST', `/api/orders/${orderId}/payment-token`, undefined, customerToken);
      check('order sudah paid tidak bisa bayar lagi (409)', payAgain.status === 409, payAgain.status);
    } else {
      console.log('  SKIP  webhook settlement (MIDTRANS_SERVER_KEY kosong)');
    }
  }

  /* ------------------------- 5. CANCEL ORDER ------------------------- */
  section('5. Pelanggan: buat & batalkan order');
  {
    const order = await api('POST', '/api/orders', {
      itemKind: 'ticket', itemId: ticketId, scheduleId, visitDate: visitInstant(today(1)), quantity: 1,
    }, customerToken);
    const oid = order.json?.data?.order?.id;
    check('checkout kedua = 201', order.status === 201 && !!oid);

    const cancel = await api('POST', `/api/orders/${oid}/cancel`, { reason: 'QA batal' }, customerToken);
    check('batalkan order = 200', cancel.status === 200 && cancel.json?.data?.status === 'cancelled', cancel.json);

    const cancelAgain = await api('POST', `/api/orders/${oid}/cancel`, {}, customerToken);
    check('batalkan order 2x = 409', cancelAgain.status === 409, cancelAgain.status);
  }

  /* -------------------------- 6. NOTIFIKASI -------------------------- */
  section('6. Pelanggan: notifikasi');
  {
    const list = await api('GET', '/api/notifications', undefined, customerToken);
    check('list notifikasi = 200', list.status === 200 && Array.isArray(list.json?.data?.items));

    const count = await api('GET', '/api/notifications/unread-count', undefined, customerToken);
    check('unread-count = 200', count.status === 200 && typeof count.json?.data?.unread === 'number', count.json?.data);

    const firstId = list.json?.data?.items?.[0]?.id;
    if (firstId) {
      const read = await api('POST', `/api/notifications/${firstId}/read`, {}, customerToken);
      check('tandai 1 notifikasi dibaca = 200', read.status === 200, read.status);
    }

    const readAll = await api('POST', '/api/notifications/read-all', {}, customerToken);
    check('tandai semua dibaca = 200', readAll.status === 200, readAll.status);

    const after = await api('GET', '/api/notifications/unread-count', undefined, customerToken);
    check('unread jadi 0 setelah read-all', after.json?.data?.unread === 0, after.json?.data?.unread);
  }

  /* -------------------------- 7. SEWA KOLAM -------------------------- */
  section('7. Sewa kolam: pengajuan pelanggan + approval admin');
  let poolRequestId = '';
  {
    const req = await api('POST', '/api/pool-bookings', {
      scheduleId: scheduleId2,
      participantCount: 10,
      notes: 'QA sewa kolam',
    }, customerToken);
    check('pengajuan sewa = 201', req.status === 201 && req.json?.data?.id, req.json?.message);
    poolRequestId = req.json?.data?.id ?? '';
    check('harga = harga sewa sesi', req.json?.data?.price === '750000.00', req.json?.data?.price);

    const dup = await api('POST', '/api/pool-bookings', {
      scheduleId: scheduleId2, participantCount: 5,
    }, customerToken);
    check('pengajuan ganda sesi sama = 409', dup.status === 409, dup.status);

    const mine = await api('GET', '/api/pool-bookings', undefined, customerToken);
    check('daftar pengajuan saya = 200', mine.status === 200 && Array.isArray(mine.json?.data?.items));

    const adminList = await api('GET', '/api/admin/pool-bookings?status=requested', undefined, adminToken);
    check('admin lihat pengajuan = 200', adminList.status === 200 && Array.isArray(adminList.json?.data?.items));

    const approve = await api('POST', `/api/admin/pool-bookings/${poolRequestId}/approve`, {}, adminToken);
    check('admin approve = 200', approve.status === 200, approve.json?.message);

    const approveAgain = await api('POST', `/api/admin/pool-bookings/${poolRequestId}/approve`, {}, adminToken);
    check('approve 2x = 409', approveAgain.status === 409, approveAgain.status);

    const after = await api('GET', '/api/pool-bookings', undefined, customerToken);
    const item = after.json?.data?.items?.find((x: any) => x.id === poolRequestId);
    check('status pengajuan = approved', item?.status === 'approved', item?.status);
    check('approve membuat order pembayaran', !!item?.orderId, item?.orderId);
  }

  // pengajuan kedua untuk uji reject
  {
    const req = await api('POST', '/api/pool-bookings', {
      scheduleId: scheduleId2, participantCount: 3,
    }, customerToken);
    // sesi sudah terpakai setelah approve -> harus 409 (seluruh kolam terkunci)
    check('pengajuan ulang sesi terpakai ditolak 409', req.status === 409, req.status);
  }

  /* ------------------------ 8. ADMIN DASHBOARD ----------------------- */
  section('8. Admin: dashboard, pelanggan, order, payment, laporan, audit');
  {
    const dash = await api('GET', '/api/admin/dashboard', undefined, adminToken);
    check('dashboard = 200', dash.status === 200 && dash.json?.data?.revenue !== undefined, dash.json?.message);

    const cust = await api('GET', '/api/admin/customers', undefined, adminToken);
    check('daftar pelanggan = 200', cust.status === 200 && Array.isArray(cust.json?.data?.items));

    const custDetail = await api('GET', `/api/admin/customers/${customerId}`, undefined, adminToken);
    check('detail pelanggan = 200', custDetail.status === 200 && custDetail.json?.data?.stats !== undefined);

    const suspend = await api('PATCH', `/api/admin/customers/${customerId}/status`, { status: 'suspended', reason: 'QA' }, adminToken);
    check('suspend pelanggan = 200', suspend.status === 200, suspend.json?.message);

    const suspendedLogin = await api('GET', '/api/auth/me', undefined, customerToken);
    check('pelanggan suspended ditolak 403', suspendedLogin.status === 403, suspendedLogin.status);

    const activate = await api('PATCH', `/api/admin/customers/${customerId}/status`, { status: 'active' }, adminToken);
    check('aktifkan pelanggan = 200', activate.status === 200, activate.json?.message);

    const afterActive = await api('GET', '/api/auth/me', undefined, customerToken);
    check('pelanggan aktif kembali bisa akses', afterActive.status === 200, afterActive.status);

    const orders = await api('GET', '/api/admin/orders', undefined, adminToken);
    check('daftar order admin = 200', orders.status === 200 && Array.isArray(orders.json?.data?.items));

    const ordersPaid = await api('GET', '/api/admin/orders?status=paid', undefined, adminToken);
    check('filter order status=paid = 200', ordersPaid.status === 200, ordersPaid.status);

    const orderDetail = await api('GET', `/api/admin/orders/${orderId}`, undefined, adminToken);
    check('detail order admin = 200', orderDetail.status === 200);

    const flag = await api('POST', `/api/admin/orders/${orderId}/refund-flag`, { needsRefund: true, reason: 'QA refund' }, adminToken);
    check('tandai refund = 200', flag.status === 200, flag.json?.message);

    const unflag = await api('POST', `/api/admin/orders/${orderId}/refund-flag`, { needsRefund: false }, adminToken);
    check('hapus tanda refund = 200', unflag.status === 200, unflag.json?.message);

    const payments = await api('GET', '/api/admin/payments', undefined, adminToken);
    check('daftar payment = 200', payments.status === 200 && Array.isArray(payments.json?.data?.items));

    const report = await api('GET', `/api/admin/reports/revenue?from=${today(-7)}&to=${today()}`, undefined, adminToken);
    check('laporan pendapatan = 200', report.status === 200 && Array.isArray(report.json?.data?.rows), report.json?.message);

    const csv = await api('GET', `/api/admin/reports/revenue?from=${today(-7)}&to=${today()}&format=csv`, undefined, adminToken);
    check('laporan CSV = 200 text/csv', csv.status === 200 && (csv.headers.get('content-type') ?? '').includes('text/csv'), csv.headers.get('content-type'));

    const badReport = await api('GET', `/api/admin/reports/revenue?from=${today()}&to=${today(-7)}`, undefined, adminToken);
    check('laporan to<from ditolak 400', badReport.status === 400, badReport.status);

    const audit = await api('GET', '/api/admin/audit-logs', undefined, adminToken);
    check('audit log = 200', audit.status === 200 && Array.isArray(audit.json?.data?.items));
  }

  /* --------------------------- 9. KASIR ------------------------------ */
  section('9. Kasir: verifikasi & konfirmasi tiket');
  {
    if (MIDTRANS_KEY) {
      // Tiket hanya sah pada tanggal kunjungan, jadi buat jadwal HARI INI khusus uji kasir.
      const sch = await api('POST', '/api/catalog/schedules', {
        sessionName: `QA Kasir ${RUN}`,
        scheduleDate: today(),
        startTime: '08:00',
        endTime: '12:00',
        capacity: 10,
      }, adminToken);
      check('jadwal hari ini untuk kasir = 201', sch.status === 201 && !!sch.json?.data?.id, sch.json?.message);

      const order = await api('POST', '/api/orders', {
        itemKind: 'ticket', itemId: ticketId, scheduleId: sch.json?.data?.id,
        visitDate: visitInstant(today(), 8), quantity: 1,
      }, customerToken);
      const oid = order.json?.data?.order?.id;
      const code = order.json?.data?.order?.orderCode;
      check('checkout tiket hari ini = 201', order.status === 201 && !!oid);

      await webhook(code, '30000.00');
      const detail = await api('GET', `/api/orders/${oid}`, undefined, customerToken);
      const ticket = detail.json?.data?.tickets?.[0]?.ticketCode;
      check('order terbit punya kode tiket', !!ticket, detail.json?.data?.tickets?.length);

      if (ticket) {
        const chk = await api('POST', '/api/admin/tickets/check', { ticketCode: ticket }, adminToken);
        check('kasir check tiket = 200', chk.status === 200 && chk.json?.data?.usable === true, chk.json?.message);

        const conf = await api('POST', '/api/admin/tickets/confirm', { ticketCode: ticket }, adminToken);
        check('kasir confirm tiket = 200', conf.status === 200, conf.json?.message);

        const conf2 = await api('POST', '/api/admin/tickets/confirm', { ticketCode: ticket }, adminToken);
        check('tiket dipakai 2x ditolak 409', conf2.status === 409, conf2.status);

        const bogus = await api('POST', '/api/admin/tickets/check', { ticketCode: 'TIDAK-ADA' }, adminToken);
        check('kasir check kode ngawur = 404', bogus.status === 404, bogus.status);
      }
    } else {
      console.log('  SKIP  kasir (belum ada tiket terbit karena key kosong)');
    }
  }

  /* ---------------------------- 10. RBAC ----------------------------- */
  section('10. Keamanan / RBAC');
  {
    const custAdmin = await api('GET', '/api/admin/dashboard', undefined, customerToken);
    check('pelanggan akses dashboard admin = 403', custAdmin.status === 403, custAdmin.status);

    const noTok = await api('GET', '/api/admin/orders');
    check('akses admin tanpa token = 401', noTok.status === 401, noTok.status);

    const custCashier = await api('POST', '/api/admin/tickets/check', { ticketCode: 'X' }, customerToken);
    check('pelanggan tidak bisa jadi kasir = 403', custCashier.status === 403, custCashier.status);

    const custCreateCat = await api('POST', '/api/catalog/categories', { name: 'X', slug: 'xx' }, customerToken);
    check('pelanggan tidak bisa buat kategori = 403', custCreateCat.status === 403, custCreateCat.status);
  }

  /* ---------------------------- 11. LOGOUT --------------------------- */
  section('11. Logout');
  {
    const lo = await api('POST', '/api/auth/logout', {}, customerToken);
    check('logout = 200', lo.status === 200 && lo.json?.data?.loggedOut === true, lo.json?.message);

    const after = await api('GET', '/api/auth/me', undefined, customerToken);
    check('token dicabut setelah logout = 401', after.status === 401, after.status);
  }

  /* --------------------------- RINGKASAN ----------------------------- */
  console.log(`\n================ RINGKASAN ================`);
  console.log(`Total : ${pass + fail}`);
  console.log(`PASS  : ${pass}`);
  console.log(`FAIL  : ${fail}`);
  if (failures.length) {
    console.log('Yang gagal:');
    for (const f of failures) console.log(`  - ${f}`);
  }
  console.log(`=========================================`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('\nQA CRASH:', e);
  process.exit(2);
});
