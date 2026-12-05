/**
 * Helper untuk smoke test: setiap run memakai IP klien unik via `X-Forwarded-For`
 * agar rate limit login (20/15 menit) tidak menahan suite pengujian.
 *
 * Aktifkan `TRUST_PROXY=true` di .env agar Express membaca header ini.
 */
export function uniqueClientIp(): string {
  const octet = () => Math.floor(Math.random() * 250) + 1;
  return `10.${octet()}.${octet()}.${octet()}`;
}
