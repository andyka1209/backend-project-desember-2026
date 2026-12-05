/**
 * Seed katalog contoh (kategori, tiket, jadwal) untuk pengembangan.
 * Idempotent: aman dijalankan berulang.
 *
 *   npm run db:seed
 */
import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { closeDatabase, db } from '../src/config/db';
import { categories, poolSchedules, tickets } from '../src/config/schema/products';
import { localDateKey } from '../src/utils/date.helper';

function dateOffset(days: number): string {
  return localDateKey(new Date(Date.now() + days * 86_400_000));
}

async function seedCategory(name: string, slug: string, type: 'ticket' | 'schedule') {
  const [existing] = await db
    .select()
    .from(categories)
    .where(eq(categories.slug, slug))
    .limit(1);

  if (existing) {
    console.log(`Kategori "${slug}" sudah ada.`);
    return existing;
  }

  const [created] = await db
    .insert(categories)
    .values({ name, slug, type, description: `Kategori contoh ${name}` })
    .returning();

  console.log(`Kategori "${slug}" dibuat.`);
  return created!;
}

async function seedTicket(categoryId: string, name: string, price: string, stock: number) {
  const [existing] = await db.select().from(tickets).where(eq(tickets.name, name)).limit(1);
  if (existing) {
    console.log(`Tiket "${name}" sudah ada.`);
    return existing;
  }

  const [created] = await db
    .insert(tickets)
    .values({
      categoryId,
      name,
      description: `Tiket contoh ${name}`,
      price,
      stock,
      validFrom: dateOffset(-30),
      validUntil: dateOffset(180),
    })
    .returning();

  console.log(`Tiket "${name}" dibuat.`);
  return created!;
}

async function seedSchedule(name: string, date: string, start: string, end: string) {
  const [existing] = await db
    .select()
    .from(poolSchedules)
    .where(eq(poolSchedules.name, name))
    .limit(1);

  if (existing) {
    console.log(`Jadwal "${name}" sudah ada.`);
    return existing;
  }

  const [created] = await db
    .insert(poolSchedules)
    .values({
      name,
      scheduleDate: date,
      startTime: start,
      endTime: end,
      capacity: 50,
      rentalPrice: '1500000.00',
    })
    .returning();

  console.log(`Jadwal "${name}" dibuat.`);
  return created!;
}

async function main(): Promise<void> {
  const ticketCategory = await seedCategory('Tiket Kolam', 'tiket-kolam', 'ticket');
  await seedCategory('Sewa Kolam', 'sewa-kolam', 'schedule');

  await seedTicket(ticketCategory.id, 'Tiket Dewasa', '25000.00', 100);
  await seedTicket(ticketCategory.id, 'Tiket Anak', '15000.00', 100);

  await seedSchedule('Sesi Pagi', dateOffset(1), '06:00', '10:00');
  await seedSchedule('Sesi Siang', dateOffset(1), '10:00', '14:00');
  await seedSchedule('Sesi Sore', dateOffset(1), '14:00', '18:00');

  console.log('\nSeed katalog selesai.');
}

main()
  .catch((error) => {
    console.error('Seed katalog gagal:', error);
    process.exitCode = 1;
  })
  .finally(() => closeDatabase());
