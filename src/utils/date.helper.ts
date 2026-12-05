import { appTimeZone } from '../config/env';

/**
 * Tanggal lokal (YYYY-MM-DD) di zona waktu aplikasi.
 *
 * `toISOString()` selalu UTC, sehingga kunjungan 2026-12-01T00:30+07:00 terbaca
 * sebagai 2026-11-30 dan gagal divalidasi terhadap masa berlaku tiket.
 */
export function localDateKey(date: Date, timeZone = appTimeZone): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** true bila `day` (YYYY-MM-DD) berada di antara `from` dan `until` (inklusif). */
export function isDateWithin(day: string, from: string, until: string): boolean {
  // Format ISO YYYY-MM-DD aman dibandingkan secara leksikografis.
  return day >= from && day <= until;
}

/** Bangun Date dari (YYYY-MM-DD, HH:mm) pada zona waktu aplikasi. */
export function dateAtLocalTime(dateKey: string, time: string, timeZone = appTimeZone): Date {
  const [year, month, day] = dateKey.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);

  // Cari offset zona waktu pada tanggal tersebut, lalu susun waktu UTC-nya.
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  const offsetMinutes = timeZoneOffsetMinutes(new Date(asUtc), timeZone);
  return new Date(asUtc - offsetMinutes * 60_000);
}

function timeZoneOffsetMinutes(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);

  const read = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);

  const asUtc = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour'),
    read('minute'),
    read('second'),
  );

  return (asUtc - date.getTime()) / 60_000;
}

/** Apakah `date` jatuh pada tanggal lokal yang sama dengan `dateKey`. */
export function isSameLocalDate(date: Date, dateKey: string, timeZone = appTimeZone): boolean {
  return localDateKey(date, timeZone) === dateKey;
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}
