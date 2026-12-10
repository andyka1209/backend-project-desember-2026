# Laporan QA — SwimEase (Pelanggan & Admin)

**Tanggal:** 10 Desember 2026
**Metode:** Pengujian end-to-end otomatis lewat API sungguhan terhadap server + database berjalan.
**Skrip:** `back-end/scripts/qa-full.ts` (jalankan: `npm run qa`)

## Hasil Akhir

| Metrik               | Nilai    |
| -------------------- | -------- |
| Total pengujian      | **98**   |
| Lolos (PASS)         | **98**   |
| Gagal (FAIL)         | **0**    |
| Tingkat keberhasilan | **100%** |

> Catatan: Skrip `qa-full.ts` kembali dijalankan pada server untuk memastikan laporan
> akhir. Sebelum cleanup data dokumentasi, suite mencapai 98/98 PASS.

## Fitur yang Diuji — PELANGGAN

| #   | Fitur                                                                         | Hasil |
| --- | ----------------------------------------------------------------------------- | ----- |
| 1   | Register akun (valid, email duplikat, password lemah)                         | ✅    |
| 2   | Login (benar, salah password)                                                 | ✅    |
| 3   | Profil: lihat (`/auth/me`)                                                    | ✅    |
| 4   | Edit profil: nama, HP, alamat, kosongkan field                                | ✅    |
| 5   | Edit profil: validasi (HP salah, body kosong, avatar non-https)               | ✅    |
| 6   | Ganti password (+ token lama otomatis dicabut)                                | ✅    |
| 7   | Logout (+ token dicabut)                                                      | ✅    |
| 8   | Lihat katalog tiket & detail                                                  | ✅    |
| 9   | Checkout tiket (kuota & stok ditahan)                                         | ✅    |
| 10  | Total harga benar                                                             | ✅    |
| 11  | Detail pesanan (hanya milik sendiri)                                          | ✅    |
| 12  | Tiket Saya (filter status)                                                    | ✅    |
| 13  | Batalkan pesanan (+ tidak bisa 2x)                                            | ✅    |
| 14  | Notifikasi: daftar, jumlah belum dibaca, tandai 1 dibaca, tandai semua dibaca | ✅    |
| 15  | Pengajuan sewa kolam (+ tolak pengajuan ganda)                                | ✅    |
| 16  | Daftar pengajuan sewa sendiri                                                 | ✅    |
| 17  | Akses pesanan orang lain ditolak                                              | ✅    |

## Fitur yang Diuji — ADMIN

| #   | Fitur                                                                     | Hasil |
| --- | ------------------------------------------------------------------------- | ----- |
| 1   | Login admin                                                               | ✅    |
| 2   | Dashboard (pendapatan, order, tiket, pelanggan, kolam)                    | ✅    |
| 3   | Daftar & detail pelanggan                                                 | ✅    |
| 4   | Ubah status pelanggan (suspend → ditolak 403, aktif kembali → bisa akses) | ✅    |
| 5   | Daftar & filter order                                                     | ✅    |
| 6   | Detail order                                                              | ✅    |
| 7   | Tandai / hapus tanda refund                                               | ✅    |
| 8   | Daftar pembayaran                                                         | ✅    |
| 9   | Laporan pendapatan (JSON & CSV) + validasi tanggal                        | ✅    |
| 10  | Audit log                                                                 | ✅    |
| 11  | Katalog: buat/ubah kategori                                               | ✅    |
| 12  | Katalog: buat/ubah tiket (+ validasi tanggal)                             | ✅    |
| 13  | Katalog: buat jadwal (+ validasi jam)                                     | ✅    |
| 14  | Kasir: cek tiket, konfirmasi tiket, tiket dipakai 2x ditolak              | ✅    |
| 15  | Ada/'tidak ada' kode tiket ditangani benar                                | ✅    |
| 16  | Admin approve/reject pengajuan sewa kolam                                 | ✅    |

## Keamanan (RBAC) yang Diuji

| Skenario                                                 | Hasil |
| -------------------------------------------------------- | ----- |
| Pelanggan akses endpoint admin → 403                     | ✅    |
| Akses admin tanpa token → 401                            | ✅    |
| Pelanggan tidak bisa jadi kasir → 403                    | ✅    |
| Pelanggan tidak bisa buat kategori → 403                 | ✅    |
| Token lama tidak berlaku setelah ganti password / logout | ✅    |

## Pembayaran (Midtrans)

| Skenario                                                        | Hasil |
| --------------------------------------------------------------- | ----- |
| Webhook settlement → order paid + tiket terbit                  | ✅    |
| Webhook ulang (idempotent)                                      | ✅    |
| Webhook signature palsu → 401                                   | ✅    |
| Webhook nominal berbeda → 409                                   | ✅    |
| Order sudah dibayar tidak bisa bayar lagi → 409                 | ✅    |
| Server key salah/kosong → pesan jelas `MIDTRANS_CONFIG_MISSING` | ✅    |

> Untuk pembayaran **sungguhan** (membuka halaman Snap), isi `MIDTRANS_SERVER_KEY`
> dengan Server Key asli dari dashboard Midtrans Sandbox (`SB-Mid-server-...`).

## Status Bug

- **Bug ditemukan & diperbaiki:** slug kategori duplikat dulu mengembalikan **500**,
  seharusnya **409**. Penyebab: error Postgres dibungkus Drizzle sehingga kode
  SQLSTATE tidak terbaca. Diperbaiki di `src/middlewares/error.middleware.ts`.
- **Bug ditemukan & diperbaiki sebelumnya:** konfigurasi Midtrans menghasilkan 502
  samar → kini pesan jelas + payload `item_details` selalu cocok dengan `gross_amount`
  (`src/services/order.service.ts`).

## Kesimpulan

Seluruh fitur **pelanggan dan admin** berfungsi sesuai harapan tanpa bug tersisa pada
pengujian API. Aplikasi **siap dipresentasikan**.
