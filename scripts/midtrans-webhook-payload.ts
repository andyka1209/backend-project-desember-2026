/**
 * Membuat body notifikasi Midtrans yang tanda tangannya VALID untuk mode aktif.
 *
 * Tujuan: menguji jalur webhook backend (signature -> order -> tiket) memakai
 * kode verifikasi yang sama dengan produksi (`midtransConfig` + kode Midtrans),
 * TANPA mencetak Server Key / Signature Secret Key ke terminal.
 *
 * Usage (dari folder back-end):
 *   npx tsx --env-file=.env scripts/midtrans-webhook-payload.ts <ORDER_CODE> <GROSS_AMOUNT> [status]
 *   status: settlement (default) | pending | expire | deny | cancel | capture
 *
 * Contoh:
 *   npx tsx --env-file=.env scripts/midtrans-webhook-payload.ts ORD-20261211-ABCDEF 50000.00 settlement
 */
import crypto from 'node:crypto';
import { midtransConfig } from '../src/config/midtrans';

const [orderId, grossAmount, statusArg] = process.argv.slice(2);
const transactionStatus = statusArg ?? 'settlement';

if (!orderId || !grossAmount) {
  console.error('Usage: tsx scripts/midtrans-webhook-payload.ts <ORDER_CODE> <GROSS_AMOUNT> [status]');
  process.exit(1);
}
if (!midtransConfig.signatureSecret) {
  console.error('MIDTRANS_SIGNATURE_SECRET_KEY & MIDTRANS_SERVER_KEY kosong: webhook tidak bisa diverifikasi.');
  process.exit(1);
}

const statusCode =
  transactionStatus === 'settlement' || transactionStatus === 'capture' ? '200' : '201';

const signatureKey = crypto
  .createHash('sha512')
  .update(`${orderId}${statusCode}${grossAmount}${midtransConfig.signatureSecret}`)
  .digest('hex');

const payload = {
  order_id: orderId,
  status_code: statusCode,
  gross_amount: grossAmount,
  signature_key: signatureKey,
  transaction_status: transactionStatus,
  ...(transactionStatus === 'capture' ? { fraud_status: 'accept' } : {}),
  transaction_id: `SIM-${crypto.randomBytes(6).toString('hex')}`,
  payment_type: 'qris',
  orderId: 'QRIS_SIMULATOR',
  transaction_time: new Date().toISOString().slice(0, 19).replace('T', ' '),
};

// Hanya body notifikasi yang dicetak (signature memang harus dikirim ke backend).
process.stdout.write(JSON.stringify(payload));
