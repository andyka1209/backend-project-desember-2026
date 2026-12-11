/**
 * Cek konfigurasi Midtrans (mode + validitas Server Key) dan apakah ada
 * payment channel yang aktif untuk merchant tersebut.
 *
 * Jalankan: npx tsx --env-file=.env scripts/check-midtrans-channels.ts
 * (dijalankan dari folder back-end)
 */
import { createHash } from 'node:crypto';

async function main() {
  const key = (process.env.MIDTRANS_SERVER_KEY ?? '').trim();
  const prod = (process.env.MIDTRANS_IS_PRODUCTION ?? 'false').trim() === 'true';

  if (!key) {
    console.log('MIDTRANS_SERVER_KEY kosong di .env');
    process.exit(1);
  }

  const base = prod ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com';
  const auth = Buffer.from(`${key}:`).toString('base64');
  const orderId = `CHECK-${Date.now()}`;
  const gross = '10000';

  console.log(`Mode      : ${prod ? 'PRODUCTION' : 'SANDBOX'}`);
  console.log(`Prefix key: ${key.split('-').slice(0, 2).join('-')}-***`);
  console.log(`Endpoint  : ${base}`);
  console.log(
    `Signature : ${createHash('sha512').update(`${orderId}200${gross}${key}`).digest('hex').slice(0, 16)}...`,
  );
  console.log('');

  const res = await fetch(`${base}/snap/v1/transactions`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Basic ${auth}`,
    },
    body: JSON.stringify({
      transaction_details: { order_id: orderId, gross_amount: Number(gross) },
    }),
  });

  const text = await res.text();
  console.log(`HTTP ${res.status}`);
  console.log(text);

  if (res.ok) {
    const body = JSON.parse(text) as { token?: string; redirect_url?: string };
    console.log('');
    console.log('Snap token :', body.token);
    console.log('Redirect   :', body.redirect_url);
    console.log('');
    console.log('Buka redirect URL di atas lalu pilih "Details" untuk melihat channel list.');
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
