# Keputusan Teknis SwimEase Backend

Dokumen ini mencatat keputusan yang saya ambil sendiri saat spesifikasi ambigu,
beserta alasannya. Silakan koreksi bila ada yang tidak sesuai keinginan bisnis.

---

## Lingkup

### 1. `products` dan `rentals` tidak di-drop

**Keputusan:** tabel tetap ada di database dan datanya utuh, tetapi tidak lagi
didefinisikan di schema Drizzle, tidak diekspos di catalog resource, dan tidak
bisa dipesan.
**Alasan:** aturan proyek melarang penghapusan data permanen. Menonaktifkan di
lapisan aplikasi cukup untuk memenuhi lingkup baru dan bisa dibalik kapan saja.

### 2. `ticketBookings` dipertahankan sebagai buku besar tiket

**Keputusan:** order baru (`orders`) menjadi sumber kebenaran transaksi, sementara
`ticket_bookings` tetap mencatat pembelian tiket dan menjadi induk `issued_tickets`.
Keduanya dihubungkan lewat `ticket_bookings.order_id`.
**Alasan:** mekanisme penerbitan tiket idempoten sudah teruji; mengganti seluruh
jalur tiket berisiko merusak data lama. Pendekatan ini menjaga kompatibilitas.

---

## Data & skema

### 3. `users.id` adalah `uuid`

**Keputusan:** schema diselaraskan dengan database nyata (`uuid`, plus kolom `phone`).
**Catatan:** sebelumnya schema memakai `serial`, sehingga `drizzle-kit generate`
akan menghasilkan migrasi yang salah.

### 4. `payments.order_id` bertipe varchar, relasi uuid lewat `order_ref`

**Temuan:** di database lama, `payments.order_id` sudah berupa `varchar(64)` dan
berisi order code Midtrans — bukan uuid. Schema sempat salah menganggapnya `uuid`
dan menambah kolom kedua dengan nama yang sama, yang membuat semua join gagal.
**Keputusan:** `order_id` (varchar) = order code untuk Midtrans; `order_ref` (uuid)
= foreign key ke `orders.id`. Migrasi `0004` menambahkan dan mem-backfill kolom itu.

### 5. `ticket_bookings.schedule_id` dibiarkan `null` untuk order baru

**Temuan:** hasil inspeksi database aktual menunjukkan kolom ini bertipe `uuid`
(bukan `integer` seperti catatan lama), tetapi tetap tidak dipakai untuk order baru.
**Keputusan:** jadwal resmi disimpan di `orders.schedule_id`; `ticket_bookings.schedule_id`
dibiarkan `null` agar tidak ada dua sumber kebenaran. Untuk sewa kolam, `orderId`
menjadi penghubung ke jadwal melalui `orders.schedule_id`.

### 6. Migrasi ditulis manual, idempotent

**Keputusan:** semua migrasi (`0002`–`0006`) memakai `IF NOT EXISTS` / blok `DO`,
dan diverifikasi dengan `npm run db:dry-run` (dijalankan 2× dalam transaksi lalu
ROLLBACK) sebelum `npm run db:apply`. `0005` menambah `pool_bookings.notes`;
`0006` menambah nilai `pool_rental` ke enum `order_type`.
**Alasan:** `drizzle-kit generate` butuh konfirmasi interaktif untuk perubahan
enum (rename vs drop), sehingga tidak dapat dijalankan non-interaktif.

---

## Reservasi & pembayaran

### 7. Kuota dipesan saat checkout, bukan saat webhook

**Keputusan:** `POST /api/orders` langsung mengurangi `tickets.stock` dan menaikkan
`pool_schedules.booked_capacity` secara atomik, dengan `expires_at` =
sekarang + `ORDER_EXPIRY_MINUTES`.
**Alasan:** mencegah pembelian melebihi kapasitas — persis keluhan pada audit.
Dilepas kembali oleh `expireStaleOrders` (job tiap menit) atau saat cancel/gagal.

### 8. Settlement setelah order tidak aktif tidak dibalas 409

**Keputusan:** bila dana masuk setelah order kedaluwarsa/dibatalkan, atau kuota sudah
tidak tersedia, order ditandai `needs_refund` + `refund_reason`, payment menjadi
`paid_unfulfilled`, dan webhook tetap dibalas **2xx**. Order tidak diaktifkan kembali
hanya karena settlement telat.
**Alasan:** Midtrans akan mengulang notifikasi selamanya bila menerima non-2xx,
dan uang sudah masuk tanpa jalur tindak lanjut. Tanda `needs_refund` memberi admin
daftar kerja yang jelas.

### 9. Verifikasi ulang via Midtrans Status API belum dipanggil otomatis

**Keputusan:** signature SHA-512 + pencocokan nominal dianggap cukup. Sudah ditinjau
ulang pada Fase 3/6 dan tetap tidak diaktifkan.
**Alasan:** memanggil Status API menambah ketergantungan jaringan pada jalur webhook
dan butuh server key valid. Titik integrasinya mudah ditambahkan di
`handleMidtransWebhook` bila diinginkan. Webhook yang gagal signature tetap ditolak;
idempotensi dijaga oleh status payment/order di database.

### 10. Token Snap punya TTL 15 menit

**Keputusan:** token lama tidak dipakai ulang bila `snap_token_expires_at` sudah lewat;
token baru diminta ke Midtrans.
**Alasan:** menutup temuan audit "token Snap lama dipakai ulang tanpa cek usia".

### 11. Sesi kolam tanpa `rental_price` tidak bisa disewa penuh

**Keputusan:** sewa kolam penuh memerlukan `rental_price > 0`; order bertotal Rp0
ditolak dengan `POOL_NOT_RENTABLE` / `ORDER_NOT_PAYABLE`.
**Alasan:** Midtrans menolak `gross_amount: 0`; lebih baik ditolak sejak awal
dengan pesan jelas daripada menggantung sebagai `pending`.

---

## Status & tampilan

### 12. Pemetaan status tiket ke istilah dokumen

| Dokumen   | Kolom DB (`issued_tickets.status`)   |
| --------- | ------------------------------------ |
| Pending   | (belum ada tiket; order belum lunas) |
| Paid      | `unused`                             |
| Used      | `checked_in`                         |
| Expired   | `expired`                            |
| Cancelled | `cancelled`                          |

Status dokumen diturunkan saat dibaca (`toDocumentStatus`) agar enum DB tetap
sempit dan tidak ada dua sumber kebenaran.

### 13. Verifikasi kasir dua langkah

`POST /api/admin/tickets/check` hanya memeriksa; `POST /api/admin/tickets/confirm`
mengonsumsi tiket secara atomik. Endpoint lama `/api/tickets/check` dan
`/api/tickets/verify` dipertahankan sebagai alias agar klien lama tidak rusak.

### 14. Pengecekan tanggal kunjungan memakai `APP_TIMEZONE`

Kunjungan `2026-12-01T00:30+07:00` dihitung sebagai `2026-12-01` (bukan `2026-11-30`).
Tiket hanya boleh dipakai pada tanggal kunjungannya.

---

## Keamanan

### 15. Pencabutan token lewat `users.token_version`

Logout dan ganti password menaikkan `token_version`; token lama otomatis ditolak
(`401 TOKEN_REVOKED`). `requireAuth` mengambil status, role, dan versi token dari
DB setiap request sehingga suspend akun berlaku seketika.

### 16. Rate limit

Global 300 req/menit, login/register 20 per 15 menit (hanya `POST /api/auth/login`
dan `POST /api/auth/register` — `GET /auth/me` dan endpoint auth lain tidak dibatasi
ketat karena dipanggil saat startup aplikasi Flutter), webhook 120 req/menit
(webhook harus longgar karena Midtrans mengulang notifikasi).

### 17. Error handler tidak membocorkan detail Postgres

Kode `23505/23514/23503/22P02/22007/22008` dipetakan ke pesan generik. Detail lengkap
hanya masuk log server. Di mode non-production, `constraint` dan pesan error
disertakan agar debugging mudah.

### 18. Sewa kolam tidak bisa checkout langsung

**Keputusan:** `POST /api/orders` hanya menerima `itemKind: 'ticket'`. Sewa kolam penuh
wajib melalui `POST /api/pool-bookings` dan persetujuan admin. Enum `order_type` di DB
tetap memiliki nilai lama (`product`, `rental`, `schedule`) untuk data historis, tetapi
aplikasi hanya menulis `ticket` dan `pool_rental`.
**Alasan:** alur sewa kolam memerlukan persetujuan kapasitas; checkout langsung akan
memotong jalur tersebut.

### 19. `notes` pengajuan sewa disimpan di kolom khusus

**Keputusan:** `POST /api/pool-bookings` menerima `notes` dan migrasi `0005` menambah
`pool_bookings.notes`. Input tidak lagi dibuang setelah validasi Zod.
**Alasan:** catatan pelanggan dibutuhkan admin saat menyetujui atau menolak pengajuan.

### 20. Filter admin divalidasi di controller

**Keputusan:** seluruh query/body admin melewati skema di `src/schemas/admin.schema.ts`
sebelum masuk service. Format tanggal laporan dan audit memakai `APP_TIMEZONE`.
**Alasan:** mencegah nilai seperti `status=tidak-ada` atau `from=2026-13-01`
menghasilkan error database 500, dan mencegah perhitungan pendapatan bergeser sehari.

---

## Yang belum dikerjakan

- **Rotasi kunci `.env`** (Cloudinary, Midtrans, JWT, password DB/admin) — hanya
  pemilik proyek yang bisa melakukannya.
- **Test otomatis Vitest/Supertest** — saat ini memakai smoke test HTTP
  (`npm run smoke`), belum framework test dengan mock.
- **Notifikasi email/WhatsApp** — hanya in-app.
- **Refund otomatis via API Midtrans** — saat ini ditandai untuk diproses manual.

### 21. Harga sewa kolam penuh = harga per sesi, bukan per peserta

**Keputusan:** `pool_schedules.rental_price` adalah harga sewa SELURUH kolam per
sesi. Total penagihan = `rental_price`, dan order sewa dibuat dengan `quantity = 1`
dan `unit_price = total_amount`. `pool_bookings.participant_count` tetap disimpan
sebagai informasi jumlah peserta untuk admin, tetapi tidak memengaruhi harga.
**Alasan:** sebelumnya total dihitung `rental_price × participant_count`, sehingga
sesi seharga Rp1.500.000 dengan 20 peserta menjadi Rp30.000.000. Bila bisnis
ternyata memakai tarif per orang, ubah nama field menjadi tarif per peserta dan
perbarui dokumentasi.

### 22. Sewa kolam penuh mengunci seluruh kapasitas sesi

**Keputusan:** pengajuan sewa ditolak (`409 SCHEDULE_PARTIALLY_BOOKED`) bila
`booked_capacity > 0`, dan saat approve seluruh `capacity` sesi direservasi
(`booked_capacity = capacity`) sehingga sisa kuota tidak bisa dibeli sebagai tiket.
Pelepasan kuota saat order batal/kedaluwarsa/refund juga memakai kapasitas penuh.
**Alasan:** aturan "cegah bentrok dengan sesi tiket yang sudah terjual" tidak
terpenuhi bila sesi yang sudah setengah terjual masih bisa disewa penuh.

### 23. Tiket untuk jadwal lampau ditolak

**Keputusan:** `lockAndPriceOrderItem` menolak `409 SCHEDULE_IN_PAST` bila
`schedule_date < localDateKey(now)` (zona `APP_TIMEZONE`), sama seperti pengajuan
sewa kolam.
**Alasan:** sebelumnya tiket untuk sesi kemarin masih bisa dibeli dan dibayar.
