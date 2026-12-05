# API Reference — SwimEase Backend

Base URL lokal: `http://localhost:8000`

## Konvensi respons

Sukses:

```json
{ "success": true, "message": "OK", "data": {} }
```

Gagal:

```json
{
  "success": false,
  "message": "Pesan dalam bahasa Indonesia",
  "error": { "code": "KODE_ERROR", "details": [] }
}
```

Autentikasi: header `Authorization: Bearer <accessToken>`.

## Kode error

| Code                                  | HTTP    | Arti                                              |
| ------------------------------------- | ------- | ------------------------------------------------- |
| `VALIDATION_ERROR`                    | 400     | Body/query tidak valid (pesan menyebut field-nya) |
| `UNAUTHORIZED`                        | 401     | Token tidak ada / tidak valid                     |
| `TOKEN_REVOKED`                       | 401     | Token dicabut (logout / ganti password)           |
| `INVALID_SIGNATURE`                   | 401     | Signature webhook Midtrans salah                  |
| `INVALID_PASSWORD`                    | 401     | Password lama tidak sesuai                        |
| `ACCOUNT_INACTIVE`                    | 403     | Akun tidak aktif / disuspend                      |
| `FORBIDDEN`                           | 403     | Role tidak berhak                                 |
| `RESOURCE_NOT_FOUND`                  | 404     | Item katalog tidak ditemukan                      |
| `ROUTE_NOT_FOUND`                     | 404     | Route tidak ditemukan                             |
| `ORDER_NOT_FOUND`                     | 404     | Order tidak ditemukan / bukan milik user          |
| `TICKET_NOT_FOUND`                    | 404     | Kode tiket tidak ada                              |
| `SCHEDULE_FULL`                       | 409     | Kuota jadwal habis                                |
| `INSUFFICIENT_STOCK`                  | 409     | Stok tiket tidak cukup                            |
| `SCHEDULE_DATE_MISMATCH`              | 409     | Tanggal kunjungan ≠ tanggal jadwal                |
| `SCHEDULE_IN_PAST`                    | 409     | Jadwal sudah lewat (tidak bisa dibeli/disewa)     |
| `SCHEDULE_PARTIALLY_BOOKED`           | 409     | Sesi sudah terjual sebagian, tidak bisa disewa penuh |
| `TICKET_OUT_OF_VALIDITY`              | 409     | Tanggal di luar masa berlaku tiket                |
| `TICKET_ALREADY_USED`                 | 409     | Tiket sudah dipakai                               |
| `TICKET_WRONG_DATE`                   | 409     | Tiket dipakai bukan pada tanggal kunjungan        |
| `TICKET_EXPIRED` / `TICKET_CANCELLED` | 409     | Tiket kedaluwarsa / dibatalkan                    |
| `TICKET_NOT_PAID`                     | 409     | Tiket belum dibayar                               |
| `ORDER_EXPIRED`                       | 409     | Batas waktu bayar habis                           |
| `ORDER_NOT_PAYABLE`                   | 400/409 | Total Rp0 atau status tidak bisa dibayar          |
| `ORDER_ALREADY_PAID`                  | 409     | Order sudah lunas                                 |
| `ORDER_NOT_CANCELLABLE`               | 409     | Status order tidak bisa dibatalkan                |
| `POOL_BOOKING_NOT_FOUND`              | 404     | Pengajuan sewa kolam tidak ditemukan              |
| `POOL_BOOKING_NOT_CANCELLABLE`        | 409     | Pengajuan sewa sudah diproses                     |
| `POOL_NOT_RENTABLE`                   | 409     | Sesi tidak punya harga sewa                       |
| `SCHEDULE_ALREADY_REQUESTED`          | 409     | Sesi sudah diajukan pelanggan lain                |
| `POOL_BOOKING_NOT_PENDING`            | 409     | Pengajuan bukan status `requested`                |
| `CANNOT_MODIFY_SELF`                  | 409     | Admin tidak boleh menonaktifkan diri sendiri      |
| `CATEGORY_TYPE_MISMATCH`              | 409     | Kategori tidak sesuai tipe item                   |
| `PAYMENT_AMOUNT_MISMATCH`             | 409     | Nominal webhook ≠ nominal order                   |
| `RATE_LIMITED`                        | 429     | Terlalu banyak permintaan                         |
| `MIDTRANS_CONFIG_MISSING`             | 500     | Server key Midtrans belum diisi                   |
| `MIDTRANS_ERROR`                      | 502     | Midtrans menolak permintaan                       |
| `UPLOAD_NOT_CONFIGURED`               | 503     | Cloudinary belum dikonfigurasi                    |
| `DATABASE_*`                          | 400/409 | Pelanggaran aturan/kunci unik database            |

---

## Auth

| Method | Path                        | Akses  | Keterangan                                                       |
| ------ | --------------------------- | ------ | ---------------------------------------------------------------- |
| POST   | `/api/auth/register`        | publik | `{ name, email, password }` → token                              |
| POST   | `/api/auth/login`           | publik | `{ email, password }` → token                                    |
| GET    | `/api/auth/me`              | user   | Profil akun sendiri                                              |
| PATCH  | `/api/auth/me`              | user   | `{ name?, phone?, address? }`                                    |
| POST   | `/api/auth/change-password` | user   | `{ currentPassword, newPassword, confirmPassword }` → token baru |
| POST   | `/api/auth/logout`          | user   | Mencabut semua token akun                                        |

Rate limit login/register: 20 percobaan / 15 menit / IP. Endpoint auth lain
(`/auth/me`, `logout`, `change-password`) hanya terkena batas global 300 req/menit.

---

## Katalog

Resource: `categories`, `tickets`, `schedules` (products & rentals sudah dihapus).

| Method | Path                                 | Akses               |
| ------ | ------------------------------------ | ------------------- |
| GET    | `/api/catalog/:resource`             | publik              |
| GET    | `/api/catalog/:resource/:id`         | publik              |
| POST   | `/api/catalog/:resource`             | admin               |
| PATCH  | `/api/catalog/:resource/:id`         | admin               |
| DELETE | `/api/catalog/:resource/:id`         | admin (soft delete) |
| POST   | `/api/catalog/:resource/:id/restore` | admin               |

Query list: `page`, `limit`, `search`, `sort` (mis. `-price`), `includeInactive=true` (admin).

Filter tambahan:

- `categories`: `type=ticket|schedule`
- `tickets`: `categoryId`, `minPrice`, `maxPrice`, `validOn=YYYY-MM-DD`
- `schedules`: `date`, `dateFrom`, `dateTo`, `available=true` → respons memuat `availableCapacity`

Contoh payload:

```json
POST /api/catalog/categories
{ "name": "Tiket Kolam", "slug": "tiket-kolam", "type": "ticket" }

POST /api/catalog/tickets
{ "categoryId": "<uuid>", "name": "Tiket Dewasa", "price": 25000, "stock": 100,
  "validFrom": "2026-01-01", "validUntil": "2026-12-31" }

POST /api/catalog/schedules
{ "sessionName": "Sesi Pagi", "scheduleDate": "2026-12-01",
  "startTime": "06:00", "endTime": "10:00", "capacity": 50, "rentalPrice": 1500000 }
```

Upload gambar: `POST /api/uploads/image` (admin, multipart field `image`, maks 2 MB, JPG/PNG/WEBP, `folder=tickets|categories`).

---

## Order & pembayaran

| Method | Path                                 | Akses      | Keterangan                              |
| ------ | ------------------------------------ | ---------- | --------------------------------------- |
| POST   | `/api/orders`                        | user       | Buat order tiket; kuota dipesan saat ini |
| GET    | `/api/orders/:orderId`               | user/admin | Detail + struk digital                  |
| POST   | `/api/orders/:orderId/cancel`        | user       | Batalkan order sebelum dibayar          |
| POST   | `/api/orders/:orderId/payment-token` | user       | Buat token Snap                         |
| POST   | `/api/payments/midtrans/snap`        | user       | Alias lama pembuatan token Snap         |
| POST   | `/api/payments/midtrans/webhook`     | Midtrans   | Notifikasi pembayaran                   |

```json
POST /api/orders
{
  "itemKind": "ticket",          // sewa kolam wajib lewat /api/pool-bookings
  "itemId": "<uuid tiket>",
  "scheduleId": "<uuid jadwal>",  // wajib
  "visitDate": "2026-12-01T09:00:00+07:00",
  "quantity": 2,
  "notes": "opsional"
}
```

`visitDate` wajib ISO-8601 **dengan offset atau `Z`** (contoh di atas). Jadwal
bertanggal lampau ditolak `409 SCHEDULE_IN_PAST`. Di Flutter kirim
`DateTime.toUtc().toIso8601String()`, karena `DateTime.now().toIso8601String()`
(waktu lokal) tidak memuat offset dan akan ditolak `400 VALIDATION_ERROR`.

Order kedaluwarsa setelah `ORDER_EXPIRY_MINUTES` (default 30) — kuota dilepas otomatis.
Pembatalan oleh pelanggan juga melepas kuota, membatalkan `pool_bookings`, dan
mencatat audit + notifikasi. Webhook Midtrans yang diterima setelah order dibatalkan
atau kuota habis akan menandai `needsRefund: true`, payment `paid_unfulfilled`, dan
tetap membalas 2xx.

---

## Tiket

| Method | Path                         | Akses | Keterangan                    |
| ------ | ---------------------------- | ----- | ----------------------------- |
| GET    | `/api/tickets/my`            | user  | Tiket Saya (lihat filter below) |
| POST   | `/api/admin/tickets/check`   | admin | Periksa tiket tanpa mengonsumsi |
| POST   | `/api/admin/tickets/confirm` | admin | Konsumsi tiket (sekali pakai)   |

Filter `?status=` menerima `pending`, `paid`, `used`, `expired`, `cancelled`.
`pending` mencakup order yang belum lunas dan belum memiliki tiket terbit.

`{ "ticketCode": "tix-abc..." }` — huruf kecil otomatis dinormalisasi ke uppercase.

Alias lama: `POST /api/tickets/check`, `POST /api/tickets/verify`.

---

## Sewa kolam penuh

| Method | Path                                              | Akses              |
| ------ | ------------------------------------------------- | ------------------ |
| POST   | `/api/pool-bookings`                              | user               |
| GET    | `/api/pool-bookings`                              | user               |
| POST   | `/api/pool-bookings/:poolBookingId/cancel`        | user               |
| GET    | `/api/admin/pool-bookings`                        | admin (`?status=`) |
| POST   | `/api/admin/pool-bookings/:poolBookingId/approve` | admin              |
| POST   | `/api/admin/pool-bookings/:poolBookingId/reject`  | admin `{ reason }` |

```json
POST /api/pool-bookings
{ "scheduleId": "<uuid>", "participantCount": 20, "notes": "opsional" }
```

`rentalPrice` pada jadwal adalah harga sewa **seluruh kolam per sesi**, bukan per
orang: total tagihan = `rentalPrice`, berapa pun `participantCount`-nya
(`participantCount` hanya informasi jumlah peserta untuk admin). Sesi yang sudah
memiliki tiket terjual sebagian tidak dapat disewa penuh (`SCHEDULE_PARTIALLY_BOOKED`),
dan saat disetujui seluruh kapasitas sesi dikunci.

Alur: `requested` → admin `approve` (membuat order `pending_payment`) → pelanggan bayar
→ `approved`. Admin `reject` bila tidak tersedia. Pembatalan pelanggan pada pengajuan
`requested` cukup menandai `cancelled`; pada pengajuan `approved` order terkait ikut
dibatalkan dan kuota dikembalikan. `notes` ikut tersimpan pada pengajuan.

---

## Notifikasi

| Method | Path                                      | Akses |
| ------ | ----------------------------------------- | ----- |
| GET    | `/api/notifications`                      | user  |
| GET    | `/api/notifications/unread-count`         | user  |
| POST   | `/api/notifications/:notificationId/read` | user  |
| POST   | `/api/notifications/read-all`             | user  |

---

## Admin

Semua endpoint di bawah wajib role `admin`.

| Method | Path                                      | Keterangan                                            |
| ------ | ----------------------------------------- | ----------------------------------------------------- |
| GET    | `/api/admin/customers`                    | `?search=&status=&page=&limit=`                       |
| GET    | `/api/admin/customers/:customerId`        | Detail + statistik order                              |
| PATCH  | `/api/admin/customers/:customerId/status` | `{ status, reason? }`                                 |
| GET    | `/api/admin/orders`                       | `?status=&userId=&from=&to=&needsRefund=true&search=` |
| GET    | `/api/admin/orders/:orderId`              | Detail order + struk                                  |
| POST   | `/api/admin/orders/:orderId/cancel`       | `{ reason? }` → cancelled/refunded                    |
| POST   | `/api/admin/orders/:orderId/refund-flag`  | `{ needsRefund, reason? }`                            |
| GET    | `/api/admin/payments`                     | `?status=&from=&to=`                                  |
| GET    | `/api/admin/dashboard`                    | Statistik ringkas                                     |
| GET    | `/api/admin/reports/revenue`              | `?from=YYYY-MM-DD&to=YYYY-MM-DD&granularity=day\|month&format=csv` |
| GET    | `/api/admin/audit-logs`                   | `?actorId=&entity=&action=&from=&to=`                 |

Semua filter di atas divalidasi; nilai buruk (status tidak dikenal, UUID salah,
tanggal bukan `YYYY-MM-DD`) ditolak dengan `400 VALIDATION_ERROR`. `payments.orderRef`
adalah UUID `orders.id` (bukan order code Midtrans).

---

## Health

`GET /api/health` → `{ success, data: { uptime } }`
