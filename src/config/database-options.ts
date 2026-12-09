/**
 * Satu sumber kebenaran konfigurasi koneksi PostgreSQL.
 *
 * Dipakai oleh aplikasi (src/config/db.ts) DAN tooling (drizzle.config.ts) agar
 * SSL/CA tidak pernah berbeda antar konsumen.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { PoolConfig } from 'pg';
import { env } from './env';

/** Path absolut CA Aiven (default <cwd>/certs/ca.pem). */
export const caPath = path.resolve(process.cwd(), env.DATABASE_CA_PATH);

/**
 * Ambil connection string tanpa parameter SSL.
 *
 * pg-connection-string MENIMPA opsi `ssl` yang kita berikan bila connection
 * string memuat `sslmode`/`sslrootcert` (menjadi object kosong `{}`). Akibatnya
 * CA dari certs/ca.pem dibuang diam-diam dan koneksi gagal dengan
 * SELF_SIGNED_CERT_IN_CHAIN karena pg memakai CA publik Node.js.
 *
 * Karena itu SSL dikelola di kode (bukan di URL) sebagai satu sumber kebenaran.
 */
export function stripSslParams(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    for (const key of [...url.searchParams.keys()]) {
      if (key.toLowerCase().startsWith('ssl')) url.searchParams.delete(key);
    }
    return url.toString();
  } catch {
    // Bukan URL standar (mis. format key-value Postgres): biarkan apa adanya.
    return connectionString;
  }
}

/**
 * Konfigurasi SSL terverifikasi penuh:
 * - CA Aiven (certs/ca.pem) memverifikasi rantai sertifikat server.
 * - Hostname tetap diverifikasi terhadap SAN sertifikat (perilaku default Node.js).
 *
 * rejectUnauthorized TIDAK PERNAH dimatikan. Bila CA tidak tersedia, fail-fast
 * dengan pesan jelas alih-alih diam-diam jatuh ke CA publik.
 */
export function buildSslConfig(): PoolConfig['ssl'] {
  if (!env.DATABASE_SSL) return undefined;

  // CA dari env (Vercel/serverless): newline sering ditulis sebagai \n.
  const caFromEnv = env.DATABASE_CA_CERT.trim().replace(/\\n/g, '\n');
  if (caFromEnv) {
    return { ca: caFromEnv, rejectUnauthorized: true };
  }

  if (!fs.existsSync(caPath)) {
    // Platform serverless (Vercel) tidak membawa folder certs/ ke runtime.
    // Di sana pakai DATABASE_CA_CERT; di host long-running sertifikat Aiven
    // sudah umum dipercaya sistem operasi, jadi verifikasi penuh tetap aktif.
    if (process.env.VERCEL) {
      console.warn(
        '[db] DATABASE_CA_CERT belum diisi. Memakai CA publik Node.js; ' +
          'isi DATABASE_CA_CERT dengan isi certs/ca.pem bila koneksi gagal ' +
          'SELF_SIGNED_CERT_IN_CHAIN.',
      );
      return { rejectUnauthorized: true };
    }

    throw new Error(
      `File CA tidak ditemukan di ${caPath}. Unduh CA resmi dari Aiven ` +
        '(Console > Service > CA Certificate) lalu simpan sebagai certs/ca.pem, ' +
        'atau set DATABASE_CA_CERT berisi isi file PEM tersebut.',
    );
  }

  return {
    ca: fs.readFileSync(caPath, 'utf8'),
    rejectUnauthorized: true,
  };
}

/** Opsi koneksi bersama untuk pg Pool dan drizzle-kit. */
export const poolConfig: PoolConfig = {
  connectionString: stripSslParams(env.DATABASE_URL),
  max: 10,
  ssl: buildSslConfig(),
};
