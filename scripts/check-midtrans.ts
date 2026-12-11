/**
 * Cek apakah MIDTRANS_SERVER_KEY di .env valid.
 * Jalankan: npx tsx scripts/check-midtrans.ts
 * (Tidak memerlukan backend menyala.)
 */
import 'dotenv/config';

(async () => {
  const key = process.env.MIDTRANS_SERVER_KEY ?? '';
  const prod = process.env.MIDTRANS_IS_PRODUCTION === 'true';

  if (!key.trim()) {
    console.log('MIDTRANS_SERVER_KEY kosong di .env. Isi dulu dengan Server Key Midtrans.');
    process.exit(1);
  }
  console.log(`Key terdeteksi (mode ${prod ? 'PRODUCTION' : 'SANDBOX'}): ${key.slice(0, 14)}...`);

  const base = prod ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com';
  const auth = Buffer.from(`${key}:`).toString('base64');

  try {
    const res = await fetch(`${base}/snap/v1/transactions`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Basic ${auth}`,
      },
      body: JSON.stringify({
        transaction_details: { order_id: `CHECK-${Date.now()}`, gross_amount: 10000 },
      }),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    if (res.ok && text.includes('token')) {
      console.log('OK: Server Key VALID. Midtrans menerima permintaan (token dibuat).');
      process.exit(0);
    }
    if (res.status === 401 || res.status === 403) {
      console.log('GAGAL: Server Key ditolak Midtrans (HTTP ' + res.status + '). Pastikan key benar & mode cocok.');
      process.exit(1);
    }
    console.log(`GAGAL: HTTP ${res.status} -> ${text.slice(0, 200)}`);
    process.exit(1);
  } catch (e) {
    console.log('GAGAL koneksi ke Midtrans:', e instanceof Error ? e.message : e);
    process.exit(1);
  }
})();
