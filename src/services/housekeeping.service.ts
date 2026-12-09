import { expireStaleOrders, expireStaleTickets } from './order.service';

/**
 * Housekeeping: tandai order & tiket yang kedaluwarsa dan kembalikan kuota.
 *
 * Dijalankan dari dua tempat:
 * - setInterval tiap menit saat server long-running (lokal/Docker/Render/Railway)
 * - endpoint `/api/internal/expire` yang dipanggil cron eksternal/Vercel Cron,
 *   karena di serverless tidak ada proses yang hidup terus.
 *
 * Aman dipanggil berulang (idempotent) dan dijaga agar tidak tumpang tindih.
 */
let jobRunning = false;

export interface HousekeepingResult {
  orders: number;
  tickets: number;
}

export async function runHousekeeping(): Promise<HousekeepingResult> {
  if (jobRunning) return { orders: 0, tickets: 0 };

  jobRunning = true;

  try {
    const [orders, tickets] = await Promise.all([
      expireStaleOrders(),
      expireStaleTickets(),
    ]);

    if (orders > 0 || tickets > 0) {
      console.log(
        `[job] ${orders} pesanan kedaluwarsa, ${tickets} tiket kedaluwarsa`,
      );
    }

    return { orders, tickets };
  } finally {
    jobRunning = false;
  }
}
