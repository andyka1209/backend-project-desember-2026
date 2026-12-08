-- 0007: foto profil (avatar) untuk pelanggan
--
-- Aplikasi pelanggan boleh mengunggah foto profil. Gambar disimpan di Cloudinary
-- (folder `swimease/avatars`) dan database hanya menyimpan URL https-nya.
--
-- Idempotent: aman dijalankan berulang.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "avatar_url" text;
