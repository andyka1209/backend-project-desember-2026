/**
 * Sapu order pending yang melewati masa bayar (ORDER_EXPIRY_MINUTES).
 *
 * Jalankan manual atau via scheduler (cron/Task Scheduler):
 *   npx tsx scripts/expire-bookings.ts
 */
import 'dotenv/config';
import { closeDatabase } from '../src/config/db';
import { env } from '../src/config/env';
import { expireStaleOrders } from '../src/services/order.service';

async function main(): Promise<void> {
  console.log(`Mencari order pending lebih tua dari ${env.ORDER_EXPIRY_MINUTES} menit...`);
  const expired = await expireStaleOrders();
  console.log(`Selesai: ${expired} order ditandai kedaluwarsa.`);
}

main()
  .catch((error) => {
    console.error('Gagal menjalankan expiry order:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
