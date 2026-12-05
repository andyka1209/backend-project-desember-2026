import type { MidtransConfig } from '../services/order.service';
import { env } from './env';

/**
 * Konfigurasi Midtrans (sebelumnya file ini kosong 0 byte).
 *
 * Signature webhook Midtrans memakai Server Key; `MIDTRANS_SIGNATURE_SECRET_KEY`
 * bisa diisi terpisah bila ingin memakai nilai berbeda.
 */
export const midtransConfig: MidtransConfig = {
  serverKey: env.MIDTRANS_SERVER_KEY,
  signatureSecret: env.MIDTRANS_SIGNATURE_SECRET_KEY || env.MIDTRANS_SERVER_KEY,
  isProduction: env.MIDTRANS_IS_PRODUCTION === 'true',
};

export const isMidtransConfigured = Boolean(
  midtransConfig.serverKey && midtransConfig.signatureSecret,
);
