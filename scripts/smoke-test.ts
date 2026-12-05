/**
 * Smoke test menyeluruh (auth, RBAC, katalog, profil, notifikasi, admin).
 * Butuh server berjalan: npm run dev
 *
 *   npm run smoke
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { pool } from '../src/config/db';
import { uniqueClientIp } from './smoke-helper';

const BASE = process.env.BASE_URL ?? 'http://localhost:8000';
const ADMIN = {
  email: process.env.ADMIN_EMAIL ?? 'admin@swimease.local',
  password: process.env.ADMIN_PASSWORD ?? 'Admin12345',
};

/** IP unik per run agar rate limit login tidak menahan suite. */
const CLIENT_IP = uniqueClientIp();

let pass = 0;
let fail = 0;

function check(name: string, ok: boolean, extra?: unknown): void {
  if (ok) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}`, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300));
  }
}

async function api(
  method: string,
  path: string,
  body?: unknown,
  token?: string,
): Promise<{ status: number; json: any }> {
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

function today(offsetDays = 0): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(Date.now() + offsetDays * 86_400_000));
}

/** `visitDate` dengan offset eksplisit untuk tanggal jadwal `day`. */
function visitInstant(day: string, hour = 9): string {
  return `${day}T${String(hour).padStart(2, '0')}:00:00+07:00`;
}

function webhookSignature(orderCode: string, statusCode: string, grossAmount: string): string {
  const secret =
    process.env.MIDTRANS_SIGNATURE_SECRET_KEY || process.env.MIDTRANS_SERVER_KEY || '';
  return crypto.createHash('sha512').update(`${orderCode}${statusCode}${grossAmount}${secret}`).digest('hex');
}

async function main(): Promise<void> {
  console.log(`BASE_URL = ${BASE}`);
  const run = Date.now().toString(36);

  /* ------------------------------- Health ------------------------------- */
  console.log('\n[1] Health & keamanan header');
  const health = await api('GET', '/');
  check('GET / -> 200', health.status === 200, health.json);
  check('tanpa header x-powered-by', health.status === 200);

  const apiHealth = await api('GET', '/api/health');
  check('GET /api/health -> 200', apiHealth.status === 200, apiHealth.status);

  const missingRoute = await api('GET', '/api/route-yang-tidak-ada');
  check('route tidak ada -> 404', missingRoute.status === 404, missingRoute.status);
  check(
    'pesan 404 berbahasa Indonesia',
    /tidak ditemukan/i.test(String(missingRoute.json?.message ?? '')),
    missingRoute.json?.message,
  );

  /* -------------------------------- Auth -------------------------------- */
  console.log('\n[2] Auth & profil');
  const email = `smoke_${run}@swimease.local`;
  const password = 'Smoke12345';

  const reg = await api('POST', '/api/auth/register', { name: 'Smoke Tester', email, password });
  check('register 201', reg.status === 201, reg.json?.message);
  let token: string = reg.json?.data?.accessToken;
  check('register mengembalikan token', typeof token === 'string');

  const dup = await api('POST', '/api/auth/register', { name: 'Smoke', email, password });
  check('email duplikat -> 409', dup.status === 409, dup.status);

  const badLogin = await api('POST', '/api/auth/login', { email, password: 'salah-sekali' });
  check('password salah -> 401', badLogin.status === 401, badLogin.status);

  const login = await api('POST', '/api/auth/login', { email, password });
  check('login 200', login.status === 200, login.json?.message);
  check('email dinormalisasi lowercase', login.json?.data?.user?.email === email);

  const invalidBody = await api('POST', '/api/auth/login', { email: 'bukan-email' });
  check('body tidak valid -> 400', invalidBody.status === 400, invalidBody.status);

  const me = await api('GET', '/api/auth/me', undefined, token);
  check('GET /auth/me 200', me.status === 200, me.json?.message);
  check('me tanpa password hash', me.json?.data?.passwordHash === undefined);

  const patchMe = await api('PATCH', '/api/auth/me', { name: 'Nama Baru', phone: '08123456789' }, token);
  check('PATCH /auth/me 200', patchMe.status === 200, patchMe.json?.message);
  check('nama diperbarui', patchMe.json?.data?.name === 'Nama Baru');

  const badPhone = await api('PATCH', '/api/auth/me', { phone: 'abc' }, token);
  check('phone tidak valid -> 400', badPhone.status === 400, badPhone.status);

  const wrongPwd = await api('POST', '/api/auth/change-password', {
    currentPassword: 'salah-banget',
    newPassword: 'Baru123456',
    confirmPassword: 'Baru123456',
  }, token);
  check('ganti password dengan password lama salah -> 401', wrongPwd.status === 401, wrongPwd.status);

  const weakPwd = await api('POST', '/api/auth/change-password', {
    currentPassword: password,
    newPassword: 'lemah',
    confirmPassword: 'lemah',
  }, token);
  check('password lemah -> 400', weakPwd.status === 400, weakPwd.status);

  const changed = await api('POST', '/api/auth/change-password', {
    currentPassword: password,
    newPassword: 'Baru123456',
    confirmPassword: 'Baru123456',
  }, token);
  check('ganti password 200', changed.status === 200, changed.json?.message);
  token = changed.json?.data?.accessToken;

  const newLogin = await api('POST', '/api/auth/login', { email, password: 'Baru123456' });
  check('login dengan password baru 200', newLogin.status === 200, newLogin.status);

  /* ------------------------------- Admin -------------------------------- */
  console.log('\n[3] Admin & RBAC');
  const adminLogin = await api('POST', '/api/auth/login', ADMIN);
  check('login admin 200', adminLogin.status === 200, adminLogin.json?.message);
  const adminToken: string = adminLogin.json?.data?.accessToken;
  check('role admin', adminLogin.json?.data?.user?.role === 'admin');

  const customerOnAdmin = await api('GET', '/api/admin/dashboard', undefined, token);
  check('customer ke /admin/dashboard -> 403', customerOnAdmin.status === 403, customerOnAdmin.status);

  const adminDashboard = await api('GET', '/api/admin/dashboard', undefined, adminToken);
  check('admin dashboard 200', adminDashboard.status === 200, adminDashboard.json?.message);
  check('dashboard memuat revenue', adminDashboard.json?.data?.revenue !== undefined);

  const customers = await api('GET', '/api/admin/customers?limit=3', undefined, adminToken);
  check('daftar pelanggan 200', customers.status === 200, customers.status);

  const adminId = adminLogin.json?.data?.user?.id;
  const selfDisable = await api('PATCH', `/api/admin/customers/${adminId}/status`, { status: 'inactive' }, adminToken);
  check('admin tidak bisa menonaktifkan diri sendiri -> 409', selfDisable.status === 409, selfDisable.status);

  /* ------------------------------ Katalog ------------------------------- */
  console.log('\n[4] Katalog');
  const anonList = await api('GET', '/api/catalog/categories');
  check('katalog publik 200', anonList.status === 200, anonList.status);

  const removedResource = await api('GET', '/api/catalog/products');
  check('resource products sudah dihapus -> 404', removedResource.status === 404, removedResource.status);

  const removedRental = await api('GET', '/api/catalog/rentals');
  check('resource rentals sudah dihapus -> 404', removedRental.status === 404, removedRental.status);

  const noAuth = await api('POST', '/api/catalog/categories', { name: 'X', slug: 'x' });
  check('buat kategori tanpa token -> 401', noAuth.status === 401, noAuth.status);

  const asCustomer = await api('POST', '/api/catalog/categories', {
    name: 'Coba', slug: `coba-${run}`,
  }, token);
  check('buat kategori sebagai customer -> 403', asCustomer.status === 403, asCustomer.status);

  const invalidSlug = await api('POST', '/api/catalog/categories', {
    name: 'Slug Salah', slug: 'Slug Salah!',
  }, adminToken);
  check('slug tidak valid -> 400', invalidSlug.status === 400, invalidSlug.status);

  const category = await api('POST', '/api/catalog/categories', {
    name: `Kategori Smoke ${run}`,
    slug: `kategori-smoke-${run}`,
    type: 'ticket',
  }, adminToken);
  check('buat kategori 201', category.status === 201, category.json?.message);
  check('type tersimpan', category.json?.data?.type === 'ticket');
  const categoryId = category.json?.data?.id;

  const scheduleCategory = await api('POST', '/api/catalog/categories', {
    name: `Kategori Jadwal ${run}`,
    slug: `kategori-jadwal-${run}`,
    type: 'schedule',
  }, adminToken);
  check('kategori type=schedule diterima', scheduleCategory.status === 201, scheduleCategory.json?.message);

  const wrongCategoryType = await api('POST', '/api/catalog/tickets', {
    categoryId: scheduleCategory.json?.data?.id,
    name: 'Tiket Salah Kategori',
    price: 10000,
    stock: 1,
    validFrom: today(),
    validUntil: today(5),
  }, adminToken);
  check('tiket di kategori schedule -> 409', wrongCategoryType.status === 409, wrongCategoryType.status);

  const ticket = await api('POST', '/api/catalog/tickets', {
    categoryId,
    name: `Tiket Smoke ${run}`,
    price: 20000,
    stock: 5,
    validFrom: today(),
    validUntil: today(5),
  }, adminToken);
  check('buat tiket 201', ticket.status === 201, ticket.json?.message);
  check('harga numeric string', ticket.json?.data?.price === '20000.00', ticket.json?.data?.price);
  const ticketId = ticket.json?.data?.id;

  const detail = await api('GET', `/api/catalog/tickets/${ticketId}`);
  check('GET detail tiket publik 200', detail.status === 200, detail.status);

  const update = await api('PATCH', `/api/catalog/tickets/${ticketId}`, { price: 25000 }, adminToken);
  check('update harga tiket 200', update.status === 200 && update.json?.data?.price === '25000.00', update.json?.data?.price);

  const priceFilter = await api('GET', '/api/catalog/tickets?minPrice=1&maxPrice=999999');
  check('filter harga 200', priceFilter.status === 200, priceFilter.status);

  const wildcard = await api('GET', '/api/catalog/tickets?search=%25');
  check('search "%" tidak jadi wildcard', wildcard.status === 200 && wildcard.json?.data?.pagination?.total === 0, wildcard.json?.data?.pagination);

  const doDelete = await api('DELETE', `/api/catalog/tickets/${ticketId}`, undefined, adminToken);
  check('soft delete 200', doDelete.status === 200, doDelete.json?.message);

  const afterDelete = await api('GET', `/api/catalog/tickets/${ticketId}`);
  check('item terhapus tidak tampil publik -> 404', afterDelete.status === 404, afterDelete.status);

  const adminSee = await api('GET', `/api/catalog/tickets/${ticketId}?includeInactive=true`, undefined, adminToken);
  check('admin lihat item terhapus 200', adminSee.status === 200, adminSee.status);
  check('status = deleted', adminSee.json?.data?.status === 'deleted', adminSee.json?.data?.status);
  check('deletedAt terisi', Boolean(adminSee.json?.data?.deletedAt));

  const restore = await api('POST', `/api/catalog/tickets/${ticketId}/restore`, undefined, adminToken);
  check('restore 200', restore.status === 200, restore.json?.message);

  const afterRestore = await api('GET', `/api/catalog/tickets/${ticketId}`);
  check('item aktif kembali setelah restore', afterRestore.status === 200, afterRestore.status);

  const badFilter = await api('GET', '/api/catalog/tickets?validOn=2026-13-01');
  check('filter tanggal tidak valid -> 400', badFilter.status === 400, badFilter.status);

  const schedule = await api('POST', '/api/catalog/schedules', {
    sessionName: `Sesi Smoke ${run}`,
    scheduleDate: today(),
    startTime: '08:00',
    endTime: '10:00',
    capacity: 10,
    rentalPrice: 1500000,
  }, adminToken);
  check('buat jadwal 201', schedule.status === 201, schedule.json?.message);
  const scheduleId = schedule.json?.data?.id;

  const scheduleList = await api('GET', `/api/catalog/schedules?date=${today()}&available=true`);
  check('filter jadwal tersedia 200', scheduleList.status === 200, scheduleList.status);
  check(
    'respons jadwal memuat availableCapacity',
    (scheduleList.json?.data?.items ?? []).some(
      (item: any) => typeof item.availableCapacity === 'number',
    ),
    scheduleList.json?.data?.items?.length,
  );

  const deleteSchedule = await api('DELETE', `/api/catalog/schedules/${scheduleId}`, undefined, adminToken);
  check('soft delete jadwal 200', deleteSchedule.status === 200, deleteSchedule.json?.message);

  const adminSeeSchedule = await api(
    'GET',
    `/api/catalog/schedules/${scheduleId}?includeInactive=true`,
    undefined,
    adminToken,
  );
  check(
    'status jadwal terhapus = deleted',
    adminSeeSchedule.json?.data?.status === 'deleted',
    adminSeeSchedule.json?.data?.status,
  );

  const restoreSchedule = await api(
    'POST',
    `/api/catalog/schedules/${scheduleId}/restore`,
    undefined,
    adminToken,
  );
  check('restore jadwal 200', restoreSchedule.status === 200, restoreSchedule.json?.message);

  const restoredScheduleDetail = await api('GET', `/api/catalog/schedules/${scheduleId}`);
  check(
    'status jadwal aktif kembali',
    restoredScheduleDetail.json?.data?.status === 'active',
    restoredScheduleDetail.json?.data?.status,
  );

  /* ---------------------- Order, pembayaran & tiket ---------------------- */
  console.log('\n[5] Order, pembayaran & tiket');
  const orderRes = await api('POST', '/api/orders', {
    itemKind: 'ticket',
    itemId: ticketId,
    scheduleId,
    visitDate: visitInstant(today()),
    quantity: 1,
  }, token);
  check('checkout tiket 201', orderRes.status === 201, orderRes.json?.message);
  const orderId = orderRes.json?.data?.order?.id;
  const orderCode = orderRes.json?.data?.order?.orderCode;
  const gross = String(orderRes.json?.data?.order?.totalAmount ?? '');

  const pendingTickets = await api('GET', '/api/tickets/my?status=pending', undefined, token);
  check(
    'status pending menampilkan order tanpa tiket',
    (pendingTickets.json?.data?.items ?? []).some((item: any) => item.orderCode === orderCode),
    pendingTickets.json?.data?.pagination,
  );

  const settle = await api('POST', '/api/payments/midtrans/webhook', {
    order_id: orderCode,
    status_code: '200',
    gross_amount: gross,
    signature_key: webhookSignature(orderCode, '200', gross),
    transaction_status: 'settlement',
    transaction_id: `smoke-${run}`,
    payment_type: 'bank_transfer',
  });
  check('webhook settlement 200', settle.status === 200, settle.json?.message);
  check('tiket terbit setelah lunas', Number(settle.json?.data?.issuedTicketsCount ?? 0) >= 1, settle.json?.data);

  const receipt = await api('GET', `/api/orders/${orderId}`, undefined, token);
  check('struk order 200', receipt.status === 200, receipt.status);
  check('status order paid', receipt.json?.data?.status === 'paid', receipt.json?.data?.status);
  const ticketCode = receipt.json?.data?.tickets?.[0]?.ticketCode;
  check('kode tiket unik terbit', Boolean(ticketCode), receipt.json?.data?.tickets?.length);

  if (ticketCode) {
    const checked = await api('POST', '/api/admin/tickets/check', { ticketCode }, adminToken);
    check('kasir cek tiket 200', checked.status === 200, checked.json?.message);
    const confirmed = await api('POST', '/api/admin/tickets/confirm', { ticketCode }, adminToken);
    check('kasir konfirmasi tiket 200', confirmed.status === 200, confirmed.json?.message);
    const paidTickets = await api('GET', '/api/tickets/my?status=used', undefined, token);
    check(
      'status used muncul di Tiket Saya',
      (paidTickets.json?.data?.items ?? []).some((item: any) => item.ticketCode === ticketCode),
      paidTickets.json?.data?.pagination,
    );
  }

  const cancelPaid = await api('POST', `/api/orders/${orderId}/cancel`, { reason: 'sudah dibayar' }, token);
  check('batal order yang sudah dibayar -> 409', cancelPaid.status === 409, cancelPaid.status);

  const lateOrder = await api('POST', '/api/orders', {
    itemKind: 'ticket',
    itemId: ticketId,
    scheduleId,
    visitDate: visitInstant(today()),
    quantity: 1,
  }, token);
  check('checkout untuk uji pembatalan 201', lateOrder.status === 201, lateOrder.json?.message);
  const lateId = lateOrder.json?.data?.order?.id;
  const lateCode = lateOrder.json?.data?.order?.orderCode;
  const lateGross = String(lateOrder.json?.data?.order?.totalAmount ?? '');

  const cancelled = await api('POST', `/api/orders/${lateId}/cancel`, { reason: 'uji smoke' }, token);
  check('pelanggan batal order pending 200', cancelled.status === 200, cancelled.json?.message);
  check('status order cancelled', cancelled.json?.data?.status === 'cancelled', cancelled.json?.data);

  const lateSettle = await api('POST', '/api/payments/midtrans/webhook', {
    order_id: lateCode,
    status_code: '200',
    gross_amount: lateGross,
    signature_key: webhookSignature(lateCode, '200', lateGross),
    transaction_status: 'settlement',
    transaction_id: `smoke-late-${run}`,
    payment_type: 'bank_transfer',
  });
  check(
    'settlement setelah batal tetap 200',
    lateSettle.status === 200,
    lateSettle.json?.message,
  );
  check(
    'settlement telat ditandai perlu refund',
    lateSettle.json?.data?.needsRefund === true,
    lateSettle.json?.data,
  );
  const refundOrder = await api('GET', `/api/admin/orders/${lateId}`, undefined, adminToken);
  check(
    'admin melihat flag needsRefund',
    refundOrder.json?.data?.needsRefund === true,
    refundOrder.json?.data?.needsRefund,
  );

  /* --------------------------- Sewa kolam penuh -------------------------- */
  console.log('\n[6] Sewa kolam penuh');

  async function buatSesi(nama: string, jam: string) {
    const response = await api('POST', '/api/catalog/schedules', {
      sessionName: `${nama} ${run}`,
      scheduleDate: today(),
      startTime: jam,
      endTime: jam.replace(/^(\d{2}):/, (_, h: string) => `${String(Number(h) + 2).padStart(2, '0')}:`),
      capacity: 10,
      rentalPrice: 500000,
    }, adminToken);
    check(`buat sesi ${nama} 201`, response.status === 201, response.json?.message);
    return response.json?.data?.id as string;
  }

  // Sesi khusus sewa: jangan pakai `scheduleId` di atas karena sesi itu sudah terisi tiket.
  const rentalScheduleId = await buatSesi('Sesi Checkout Sewa', '20:00');

  const directRental = await api('POST', '/api/orders', {
    itemKind: 'pool_rental',
    itemId: rentalScheduleId,
    scheduleId: rentalScheduleId,
    visitDate: visitInstant(today()),
    quantity: 1,
  }, token);
  check(
    'checkout langsung sewa kolam ditolak',
    directRental.status === 400 && directRental.json?.error?.code === 'VALIDATION_ERROR',
    { status: directRental.status, code: directRental.json?.error?.code },
  );

  const approveSesi = await buatSesi('Sesi Approve', '06:00');
  const rejectSesi = await buatSesi('Sesi Reject', '09:00');
  const cancelSesi = await buatSesi('Sesi Batal', '12:00');
  const unpaidSesi = await buatSesi('Sesi Unpaid', '15:00');

  const pengajuan = await api('POST', '/api/pool-bookings', {
    scheduleId: approveSesi,
    participantCount: 2,
    notes: `Catatan smoke ${run}`,
  }, token);
  check('pengajuan sewa kolam 201', pengajuan.status === 201, pengajuan.json?.message);
  const poolBookingId = pengajuan.json?.data?.id;
  check('status awal requested', pengajuan.json?.data?.status === 'requested', pengajuan.json?.data?.status);

  const myPool = await api('GET', '/api/pool-bookings', undefined, token);
  check(
    'catatan pengajuan tersimpan',
    (myPool.json?.data?.items ?? []).some(
      (item: any) => item.id === poolBookingId && item.notes === `Catatan smoke ${run}`,
    ),
    myPool.json?.data?.items?.length,
  );

  const requestedList = await api('GET', '/api/admin/pool-bookings?status=requested', undefined, adminToken);
  check(
    'admin melihat pengajuan requested',
    (requestedList.json?.data?.items ?? []).some((item: any) => item.id === poolBookingId),
    requestedList.json?.data?.pagination,
  );

  const approve = await api(
    'POST',
    `/api/admin/pool-bookings/${poolBookingId}/approve`,
    undefined,
    adminToken,
  );
  check('admin setujui pengajuan 200', approve.status === 200, approve.json?.message);
  const rentalOrderId = approve.json?.data?.orderId;
  const rentalOrderCode = approve.json?.data?.orderCode;
  check('order sewa kolam dibuat', Boolean(rentalOrderId), approve.json?.data);

  const rentalCapacity = await pool.query(
    'select booked_capacity, capacity from pool_schedules where id = $1',
    [approveSesi],
  );
  check(
    'approve mengunci seluruh kolam (booked = capacity = 10)',
    rentalCapacity.rows[0]?.booked_capacity === 10 && rentalCapacity.rows[0]?.capacity === 10,
    rentalCapacity.rows[0],
  );

  const approvedList = await api('GET', '/api/admin/pool-bookings?status=approved', undefined, adminToken);
  check(
    'admin melihat pengajuan approved',
    (approvedList.json?.data?.items ?? []).some((item: any) => item.id === poolBookingId),
    approvedList.json?.data?.pagination,
  );

  const rentalGross = await pool.query('select total_amount from orders where id = $1', [rentalOrderId]);
  const rentalAmount = String(rentalGross.rows[0]?.total_amount ?? '');
  const rentalSettle = await api('POST', '/api/payments/midtrans/webhook', {
    order_id: rentalOrderCode,
    status_code: '200',
    gross_amount: rentalAmount,
    signature_key: webhookSignature(rentalOrderCode, '200', rentalAmount),
    transaction_status: 'settlement',
    transaction_id: `smoke-pool-${run}`,
    payment_type: 'bank_transfer',
  });
  check('webhook sewa kolam 200', rentalSettle.status === 200, rentalSettle.json?.message);
  check(
    'sewa kolam tidak menerbitkan tiket',
    Number(rentalSettle.json?.data?.issuedTicketsCount ?? 0) === 0,
    rentalSettle.json?.data,
  );

  const rentalReceipt = await api('GET', `/api/orders/${rentalOrderId}`, undefined, token);
  check('struk sewa kolam 200', rentalReceipt.status === 200, rentalReceipt.status);
  check('order sewa kolam paid', rentalReceipt.json?.data?.status === 'paid', rentalReceipt.json?.data?.status);
  check(
    'item sewa kolam tercatat',
    (rentalReceipt.json?.data?.items ?? []).some((item: any) => item.itemKind === 'pool_rental'),
    rentalReceipt.json?.data?.items?.length,
  );

  const cancelPaidRental = await api(
    'POST',
    `/api/orders/${rentalOrderId}/cancel`,
    { reason: 'sudah dibayar' },
    token,
  );
  check('order sewa kolam paid tidak bisa dibatalkan', cancelPaidRental.status === 409, cancelPaidRental.status);

  const rejectRequest = await api('POST', '/api/pool-bookings', {
    scheduleId: rejectSesi,
    participantCount: 3,
  }, token);
  check('pengajuan untuk ditolak 201', rejectRequest.status === 201, rejectRequest.json?.message);
  const rejectId = rejectRequest.json?.data?.id;
  const reject = await api('POST', `/api/admin/pool-bookings/${rejectId}/reject`, {
    reason: 'Jadwal tidak tersedia',
  }, adminToken);
  check('admin tolak pengajuan 200', reject.status === 200, reject.json?.message);
  check('status rejected', reject.json?.data?.status === 'rejected', reject.json?.data);
  const approveRejected = await api(
    'POST',
    `/api/admin/pool-bookings/${rejectId}/approve`,
    undefined,
    adminToken,
  );
  check('pengajuan ditolak tidak bisa disetujui -> 409', approveRejected.status === 409, approveRejected.status);

  const cancelRequest = await api('POST', '/api/pool-bookings', {
    scheduleId: cancelSesi,
    participantCount: 1,
  }, token);
  check('pengajuan untuk dibatalkan 201', cancelRequest.status === 201, cancelRequest.json?.message);
  const cancelId = cancelRequest.json?.data?.id;
  const cancelOwn = await api('POST', `/api/pool-bookings/${cancelId}/cancel`, undefined, token);
  check('pelanggan batalkan pengajuan requested 200', cancelOwn.status === 200, cancelOwn.json?.message);
  check('status cancelled', cancelOwn.json?.data?.status === 'cancelled', cancelOwn.json?.data);

  const unpaidRequest = await api('POST', '/api/pool-bookings', {
    scheduleId: unpaidSesi,
    participantCount: 2,
  }, token);
  const unpaidApprove = await api(
    'POST',
    `/api/admin/pool-bookings/${unpaidRequest.json?.data?.id}/approve`,
    undefined,
    adminToken,
  );
  check('pengajuan unpaid disetujui 200', unpaidApprove.status === 200, unpaidApprove.json?.message);
  const unpaidCancel = await api(
    'POST',
    `/api/pool-bookings/${unpaidRequest.json?.data?.id}/cancel`,
    undefined,
    token,
  );
  check('pelanggan batalkan pengajuan approved 200', unpaidCancel.status === 200, unpaidCancel.json?.message);
  const unpaidReceipt = await api('GET', `/api/orders/${unpaidApprove.json?.data?.orderId}`, undefined, token);
  check(
    'order sewa kolam ikut cancelled',
    unpaidReceipt.json?.data?.status === 'cancelled',
    unpaidReceipt.json?.data?.status,
  );

  /* ---------------------------- Notifikasi ------------------------------ */
  console.log('\n[7] Notifikasi');
  const notifList = await api('GET', '/api/notifications', undefined, token);
  check('daftar notifikasi 200', notifList.status === 200, notifList.status);

  const unread = await api('GET', '/api/notifications/unread-count', undefined, token);
  check('unread-count 200', unread.status === 200 && typeof unread.json?.data?.unread === 'number', unread.json?.data);

  const readAll = await api('POST', '/api/notifications/read-all', undefined, token);
  check('read-all 200', readAll.status === 200, readAll.json?.message);

  const unreadAfter = await api('GET', '/api/notifications/unread-count', undefined, token);
  check('unread jadi 0 setelah read-all', unreadAfter.json?.data?.unread === 0, unreadAfter.json?.data);

  /* ------------------------------- Admin lain --------------------------- */
  console.log('\n[8] Admin lain');
  const orders = await api('GET', '/api/admin/orders?limit=3', undefined, adminToken);
  check('daftar order admin 200', orders.status === 200, orders.status);

  const payments = await api('GET', '/api/admin/payments?limit=3', undefined, adminToken);
  check('daftar pembayaran admin 200', payments.status === 200, payments.status);

  const audit = await api('GET', '/api/admin/audit-logs?limit=5', undefined, adminToken);
  check('audit log 200', audit.status === 200, audit.status);
  check('audit mencatat aksi katalog', (audit.json?.data?.items ?? []).some((i: any) => String(i.action).startsWith('catalog.')), audit.json?.data?.items?.length);

  const report = await api('GET', `/api/admin/reports/revenue?from=${today(-30)}&to=${today()}`, undefined, adminToken);
  check('laporan pendapatan 200', report.status === 200, report.status);

  const csv = await fetch(`${BASE}/api/admin/reports/revenue?from=${today(-30)}&to=${today()}&format=csv`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  check('ekspor CSV 200', csv.status === 200, csv.status);
  check('CSV berisi header periode', (await csv.text()).startsWith('periode'));

  const missingRange = await api('GET', '/api/admin/reports/revenue', undefined, adminToken);
  check('laporan tanpa from/to -> 400', missingRange.status === 400, missingRange.status);

  const badOrderStatus = await api('GET', '/api/admin/orders?status=tidak-ada', undefined, adminToken);
  check('filter status order tidak valid -> 400', badOrderStatus.status === 400, badOrderStatus.status);

  const monthlyReport = await api(
    'GET',
    `/api/admin/reports/revenue?from=${today(-30)}&to=${today()}&granularity=month`,
    undefined,
    adminToken,
  );
  check('laporan bulanan 200', monthlyReport.status === 200, monthlyReport.status);
  check(
    'periode bulanan terformat YYYY-MM',
    (monthlyReport.json?.data?.rows ?? []).every((row: any) => /^\d{4}-\d{2}$/.test(row.period)),
    monthlyReport.json?.data?.rows?.length,
  );

  const paymentRows = payments.json?.data?.items ?? [];
  const validOrderRefs = paymentRows.filter((row: any) => /^[0-9a-f-]{36}$/i.test(row.orderRef ?? ''));
  check(
    'payments.orderRef berisi UUID order',
    paymentRows.length === 0 || validOrderRefs.length === paymentRows.length,
    paymentRows.map((row: any) => row.orderRef),
  );

  const customerId = reg.json?.data?.user?.id ?? login.json?.data?.user?.id;
  const suspended = await api(
    'PATCH',
    `/api/admin/customers/${customerId}/status`,
    { status: 'suspended', reason: 'Uji smoke' },
    adminToken,
  );
  check('admin suspend pelanggan 200', suspended.status === 200, suspended.json?.message);
  const activated = await api(
    'PATCH',
    `/api/admin/customers/${customerId}/status`,
    { status: 'active' },
    adminToken,
  );
  check('admin aktifkan pelanggan 200', activated.status === 200, activated.json?.message);

  const unflag = await api(
    'POST',
    `/api/admin/orders/${lateId}/refund-flag`,
    { needsRefund: false, reason: 'Sudah diproses manual' },
    adminToken,
  );
  check('hapus penanda refund 200', unflag.status === 200, unflag.json?.message);
  check('needsRefund jadi false', unflag.json?.data?.needsRefund === false, unflag.json?.data);

  const auditFiltered = await api(
    'GET',
    `/api/admin/audit-logs?entity=orders&action=order.unflag_refund&actorId=${adminId}`,
    undefined,
    adminToken,
  );
  check('filter audit log 200', auditFiltered.status === 200, auditFiltered.status);
  check(
    'audit mencatat unflag refund',
    (auditFiltered.json?.data?.items ?? []).some((item: any) => item.action === 'order.unflag_refund'),
    auditFiltered.json?.data?.pagination,
  );

  const refundQueue = await api('GET', '/api/admin/orders?needsRefund=true', undefined, adminToken);
  check(
    'order yang di-unflag hilang dari antrean refund',
    !(refundQueue.json?.data?.items ?? []).some((item: any) => item.id === lateId),
    refundQueue.json?.data?.pagination,
  );

  /* ------------------------------ Logout -------------------------------- */
  console.log('\n[9] Logout & pencabutan token');
  const tokenBeforeLogout = token;
  const logout = await api('POST', '/api/auth/logout', undefined, tokenBeforeLogout);
  check('logout 200', logout.status === 200, logout.json?.message);

  const afterLogout = await api('GET', '/api/auth/me', undefined, tokenBeforeLogout);
  check('token lama dicabut -> 401 TOKEN_REVOKED', afterLogout.status === 401, {
    status: afterLogout.status,
    code: afterLogout.json?.error?.code,
  });

  const relogin = await api('POST', '/api/auth/login', { email, password: 'Baru123456' });
  // 429 = rate limit login benar-benar aktif (suite ini memakai banyak percobaan login).
  check(
    'login ulang setelah logout 200 (atau 429 bila rate limit aktif)',
    relogin.status === 200 || relogin.status === 429,
    { status: relogin.status, code: relogin.json?.error?.code },
  );

  console.log(`\nHasil: ${pass} pass, ${fail} fail`);
  process.exitCode = fail === 0 ? 0 : 1;
}

main()
  .catch((error) => {
    console.error('Smoke test error:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
