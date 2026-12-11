# SwimEase — Swimming Pool Management System (Backend)

Backend API untuk manajemen kolam renang **SwimEase**: pembelian tiket masuk,
sewa kolam penuh dengan persetujuan admin, pembayaran Midtrans, verifikasi tiket
di pintu masuk, serta panel admin (pelanggan, order, laporan, audit log).

## Lingkup

**Dipertahankan:**
auth & role, kategori, tiket, jadwal & kapasitas kolam, pembelian tiket dengan kode
unik, sewa kolam penuh, pembayaran Midtrans + webhook, verifikasi kasir,
admin (pelanggan, pesanan, laporan), audit log, notifikasi.

**Sengaja tidak termasuk:**
instruktur / kelas les renang, pemesanan makanan & minuman, penyewaan perlengkapan,
keranjang multi-item, voucher & membership.

> Tabel `products` dan `rentals` lama **tidak di-drop** (data aman) tetapi tidak
> diekspos di API mana pun.

## Teknologi

| Komponen   | Teknologi                                                             |
| ---------- | --------------------------------------------------------------------- |
| Runtime    | Node.js ≥ 20 LTS                                                      |
| Bahasa     | TypeScript (strict)                                                   |
| Framework  | Express 5                                                             |
| Database   | PostgreSQL                                                            |
| ORM        | Drizzle ORM (schema di `src/config/schema/`)                          |
| Validasi   | Zod 4                                                                 |
| Auth       | JWT (jsonwebtoken) + bcryptjs, `token_version` untuk pencabutan token |
| Keamanan   | helmet, cors, express-rate-limit                                      |
| Pembayaran | Midtrans Snap (via fetch)                                             |
| Upload     | multer + Cloudinary (lazy config)                                     |

## Memulai

```powershell
cd back-end
npm install
Copy-Item .env.example .env     # lalu isi nilai di .env
npm run db:seed                 # admin + katalog contoh
npm run dev
```

### Migrasi

Migrasi ditulis manual dan **idempotent** di `drizzle/`:

```powershell
npm run db:dry-run -- drizzle/0006_order_type_pool_rental.sql # uji 2x di transaksi lalu rollback
npm run db:apply -- drizzle/0006_order_type_pool_rental.sql   # terapkan
npm run db:check                                             # bandingkan kolom dengan kode
npm run db:check-enums                                       # bandingkan nilai enum
```

`0002` → status enum tambahan. `0003` → tabel order/tiket/sewa-kolam + constraint.
`0004` → `payments.order_ref` (relasi uuid ke `orders`). `0005` → `pool_bookings.notes`.
`0006` → nilai `pool_rental` pada enum `order_type`. Semua migrasi wajib di-dry-run
dulu sebelum diterapkan; tidak ada tabel `products`/`rentals` yang dihapus.

### Script npm

| Script                                             | Fungsi                                    |
| -------------------------------------------------- | ----------------------------------------- |
| `npm run dev`                                      | Server development (hot reload)           |
| `npm run build` / `npm start`                      | Build & jalankan hasil build              |
| `npm run typecheck`                                | `tsc --noEmit`                            |
| `npm run db:seed`                                  | Seed admin + katalog contoh (idempotent)  |
| `npm run bookings:expire`                          | Sapu order pending yang lewat batas bayar |
| `npm run smoke`                                    | Semua smoke test (butuh server berjalan)  |
| `npm run smoke:flow` / `smoke:race` / `smoke:pool` | Per-skenario                              |

### Variabel environment

Wajib: `DATABASE_URL`, `JWT_SECRET` (min 32 karakter). Daftar lengkap ada di
`.env.example` dan divalidasi oleh `src/config/env.ts` (variabel di luar daftar itu diabaikan).

| Variabel                         | Default               | Keterangan                            |
| -------------------------------- | --------------------- | ------------------------------------- |
| `PORT`                           | 8000                  | Port server                           |
| `NODE_ENV`                       | development           | development / test / production       |
| `APP_TIMEZONE`                   | Asia/Jakarta          | Zona waktu semua perbandingan tanggal |
| `APP_FRONTEND_URL`               | http://localhost:3000 | `finish_url` Midtrans                 |
| `TRUST_PROXY`                    | false                 | Aktifkan di belakang reverse proxy    |
| `ORDER_EXPIRY_MINUTES`           | 30                    | Batas waktu bayar order pending       |
| `CORS_ORIGINS`                   | http://localhost:3000 | Dipisah koma                          |
| `BCRYPT_ROUNDS`                  | 12                    | Cost hashing password                 |
| `JWT_EXPIRES_IN_SECONDS`         | 86400                 | Umur access token (detik)             |
| `DATABASE_SSL`                   | false                 | `true` untuk Postgres dengan SSL      |
| `DATABASE_CA_PATH`               | certs/ca.pem          | Path CA Aiven (dipakai saat SSL aktif) |
| `MIDTRANS_SERVER_KEY`            | —                     | Server key Midtrans                   |
| `MIDTRANS_SIGNATURE_SECRET_KEY`  | —                     | Kunci signature webhook (fallback ke server key) |
| `MIDTRANS_IS_PRODUCTION`         | false                 | Sandbox / production                  |
| `CLOUDINARY_*`                   | —                     | Opsional; upload nonaktif bila kosong |

## Arsitektur

```
src/
├── index.ts                 # Entrypoint: helmet, CORS, rate limit, job berkala, listen
├── config/
│   ├── env.ts               # Validasi env (Zod)
│   ├── db.ts                # Pool Postgres + Drizzle
│   ├── midtrans.ts          # Konfigurasi Midtrans
│   ├── cloudinary.ts        # Cloudinary lazy (tidak gagal saat env kosong)
│   └── schema/              # enums, users, products (tiket/jadwal), commerce (order dll)
├── routes/                  # index.ts = wiring pusat
├── controllers/             # Ambil input, panggil service, kirim respons
├── services/                # Logika bisnis
├── schemas/                 # Validasi Zod katalog & auth
├── middlewares/             # auth (requireAuth/requireRole/optionalAuth), validate, rate limit, error
└── utils/                   # jwt, password, response, query, date, transaction helper
```

Pola per modul: `routes → controller → service → schema`.

### Service

| File                      | Isi                                                     |
| ------------------------- | ------------------------------------------------------- |
| `order.service.ts`        | Checkout (reservasi kuota), Snap token, webhook, expiry |
| `ticket.service.ts`       | Tiket Saya, struk, verifikasi dua langkah               |
| `pool-booking.service.ts` | Pengajuan, approve/reject sewa kolam                    |
| `admin.service.ts`        | Pelanggan, order, dashboard, laporan, cancel/refund     |
| `activity.service.ts`     | Notifikasi & audit log                                  |
| `profile.service.ts`      | Profil, ganti password, logout                          |

## Alur inti

1. **Checkout** (`POST /api/orders`) — stok tiket & kuota jadwal dipesan **atomik saat
   itu juga**, order berstatus `pending_payment` dengan `expires_at`.
2. **Bayar** — token Snap dibuat; webhook settlement memverifikasi signature SHA-512,
   mencocokkan nominal, memotong stok final, lalu menerbitkan kode tiket unik (idempotent).
3. **Kedaluwarsa** — job tiap menit melepas reservasi order yang lewat batas waktu.
   Dana yang masuk setelah kedaluwarsa ditandai `needs_refund` (webhook tetap 2xx).
4. **Verifikasi kasir** — `/api/admin/tickets/check` (periksa) lalu
   `/api/admin/tickets/confirm` (konsumsi sekali pakai, cek tanggal kunjungan).

## Dokumentasi lanjutan

- [`docs/API.md`](docs/API.md) — semua endpoint & kode error
- [`docs/DECISIONS.md`](docs/DECISIONS.md) — keputusan teknis & hal yang belum dikerjakan

## Status pengujian

`npm run smoke` mencakup: auth/RBAC, katalog, checkout + reservasi kuota,
webhook (signature/replay/nominal), race condition kuota & verifikasi ganda,
expiry, sewa kolam, notifikasi, audit, dan ekspor CSV.

Hasil terakhir: **200 pemeriksaan lolos, 0 gagal** (rincian: `smoke-test` 130,
`smoke-flow` 38, `smoke-race` 14, `smoke-pool` 18). Sebelum menjalankan smoke,
pastikan server berjalan dan `npm run db:check` + `npm run db:check-enums` OK.

## Deploy (Vercel + Netlify)

Backend ini **API-only**, jadi cukup di-deploy ke Vercel; frontend Flutter Web
(customer & admin) ke Netlify.

### Backend — Vercel

1. Root directory project: `back-end`. `vercel.json` sudah mengarahkan fungsi ke
   `src/index.ts` (default export `app`); `app.listen()`/job interval otomatis
   dilewati saat `VERCEL` terdeteksi.
2. Environment Variables yang **wajib** diisi di dashboard Vercel:

   | Key | Nilai |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | connection string Aiven (tanpa `sslmode`) |
   | `DATABASE_SSL` | `true` |
   | `DATABASE_CA_CERT` | isi seluruh `certs/ca.pem` (folder `certs/` tidak ikut ke serverless) |
   | `JWT_SECRET` | string acak ≥ 32 karakter |
   | `CRON_SECRET` | string acak; mengaktifkan `/api/internal/expire` |
   | `CORS_ORIGINS` | `https://<customer>.netlify.app,https://<admin>.netlify.app` |
   | `TRUST_PROXY` | `true` |
   | `MIDTRANS_SERVER_KEY`, `CLOUDINARY_*` | opsional |

3. **Akun admin tidak dibuat otomatis saat deploy.** Seed dijalankan sekali dari
   mesin lokal (lokal & Vercel memakai database yang sama, cukup jalankan sekali):

   ```powershell
   npm run db:seed                 # membuat admin bila belum ada
   npm run admin:reset-password    # bila sudah ada tapi password tidak cocok
   ```

   Kredensial diambil dari `ADMIN_EMAIL` / `ADMIN_PASSWORD` di `.env`.

4. `DATABASE_URL` boleh berakhiran `?sslmode=require`; parameter SSL dibuang
   otomatis oleh `src/config/database-options.ts` agar CA di kode tidak ditimpa.

### Job per-menit di Vercel

Fungsi Vercel hanya hidup saat ada request, jadi order/tiket yang lewat batas
bayar tidak akan disapu sendiri. Isi `CRON_SECRET` (string acak) lalu jadwalkan
pemanggilan `GET /api/internal/expire` tiap menit dari cron eksternal
(cron-job.org, UptimeRobot, GitHub Actions), contoh:

```
https://<backend>.vercel.app/api/internal/expire?secret=<CRON_SECRET>
```

Endpoint itu tidak didaftarkan bila `CRON_SECRET` kosong. Di host long-running
(Render/Railway/Docker) job per-menit tetap jalan otomatis dari `src/index.ts`,
jadi `CRON_SECRET` tidak diperlukan.

### Frontend — Netlify

Build Flutter Web dengan base URL backend yang sudah di-deploy:

```powershell
flutter build web --release --dart-define=API_BASE_URL=https://<backend>.vercel.app/api
```

Tanpa `--dart-define`, aplikasi tetap memakai `http://localhost:5000/api` dan
login akan selalu gagal di domain Netlify.

Tergantung bagian aplikasimu. Karena SwimEase kelihatannya Flutter dengan backend Node.js, ini tempatnya.

## Kalau dolar hanya untuk tampilan harga (paling umum)

Taruh di **Flutter**, bukan di backend.

1. Buat file baru `lib/utils/currency.dart`:
```dart
import 'package:intl/intl.dart';

const double usdRate = 16000; // 1 USD = Rp16.000, ganti sesuai kurs

String idrToUsdText(num idr) {
  final usd = idr / usdRate;
  return NumberFormat.currency(locale: 'en_US', symbol: '\$').format(usd);
}
```
2. Jalankan `flutter pub add intl` kalau belum ada.
3. Di halaman yang menampilkan harga, import filenya lalu pakai:
```dart
import '../utils/currency.dart';

Text(idrToUsdText(order.totalPrice)) // tadinya Text('Rp${order.totalPrice}')
```
Cari semua tempat yang menampilkan `Rp...` (halaman daftar kelas, detail, keranjang, riwayat order), lalu ganti satu per satu.

## Kalau mau konversi di backend (Node.js)

1. Buat file `back-end/src/utils/currency.ts` (atau `.js` kalau project JavaScript) dan isi dengan fungsi `idrToUsd` dan `formatUsd` dari jawaban sebelumnya.
2. Tambahkan di `.env`:
```env
USD_RATE=16000
```
3. Pakai di route yang mengirim data harga ke aplikasi:
```js
const { idrToUsd, formatUsd } = require("./utils/currency");

res.json({ ...order, harga_usd: formatUsd(idrToUsd(order.total)) });
```
Restart server setelah mengubah `.env`.

## Yang jangan diubah

Bagian yang membuat transaksi Midtrans (`gross_amount`) **tetap pakai rupiah**. Jangan taruh konversi dolar di situ, karena Midtrans hanya menerima IDR dan transaksinya akan gagal atau nominalnya salah.

Kalau kamu kirim potongan kode halaman yang menampilkan harga (Flutter) atau route-nya (backend), aku tunjukkan baris persisnya yang diganti.