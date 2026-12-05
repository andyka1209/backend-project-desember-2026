import { z } from 'zod';

/** Resources katalog setelah pembersihan lingkup (products & rentals dihapus). */
export const CATALOG_RESOURCES = ['categories', 'tickets', 'schedules'] as const;

export type CatalogResource = (typeof CATALOG_RESOURCES)[number];

/**
 * Harga disimpan `numeric(12,2)` → Drizzle membacanya string.
 * Input boleh angka (rupiah) atau string desimal; output selalu "1234.00".
 */
const priceSchema = z
  .union([z.number(), z.string()])
  .transform((value, ctx) => {
    const amount = typeof value === 'number' ? value : Number(String(value).trim());
    if (!Number.isFinite(amount) || amount < 0) {
      ctx.addIssue({ code: 'custom', message: 'Harga tidak boleh negatif' });
      return z.NEVER;
    }
    if (amount > 99_999_999_999.99) {
      ctx.addIssue({ code: 'custom', message: 'Harga melebihi batas kolom (numeric 12,2)' });
      return z.NEVER;
    }
    return amount.toFixed(2);
  });

/** Tanggal kalender sungguhan; '2026-13-45' ditolak sebelum sampai ke Postgres. */
const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal harus YYYY-MM-DD')
  .refine((value) => {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }, 'Tanggal tidak valid');

/** Jam 24-an; '99:99' ditolak. */
const timeSchema = z
  .string()
  .regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Format jam harus HH:mm atau HH:mm:ss')
  .refine((value) => {
    const [hour, minute, second] = value.split(':').map(Number);
    return hour <= 23 && minute <= 59 && (second === undefined || second <= 59);
  }, 'Jam tidak valid');

const slugSchema = (max: number) =>
  z
    .string()
    .trim()
    .min(2, 'Slug minimal 2 karakter')
    .max(max)
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      'Slug hanya boleh huruf kecil, angka, dan tanda hubung',
    );

/** `type` menentukan kategori untuk tiket atau untuk sewa jadwal kolam. */
export const CATEGORY_TYPES = ['ticket', 'schedule'] as const;

export const categorySchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(100),
  slug: slugSchema(120),
  type: z.enum(CATEGORY_TYPES).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
});

export const ticketBaseSchema = z.object({
  categoryId: z.uuid('categoryId harus UUID'),
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(150),
  description: z.string().trim().max(2000).nullable().optional(),
  price: priceSchema,
  stock: z.coerce.number().int().min(0, 'Stok tidak boleh negatif'),
  imageUrl: z.string().url('imageUrl harus URL valid').nullable().optional(),
  validFrom: isoDateSchema,
  validUntil: isoDateSchema,
  isActive: z.boolean().optional(),
});

export const ticketSchema = ticketBaseSchema.refine(
  (value) => value.validUntil >= value.validFrom,
  {
    message: 'validUntil tidak boleh lebih awal dari validFrom',
    path: ['validUntil'],
  },
);

/** `sessionName` di API dipetakan ke kolom `pool_schedules.name`. */
export const scheduleBaseSchema = z.object({
  sessionName: z.string().trim().min(2, 'Nama sesi minimal 2 karakter').max(120),
  scheduleDate: isoDateSchema,
  startTime: timeSchema,
  endTime: timeSchema,
  capacity: z.coerce.number().int().min(0, 'Kapasitas tidak boleh negatif'),
  /** Harga sewa kolam penuh per sesi; 0 berarti tidak dapat disewa penuh. */
  rentalPrice: priceSchema.optional(),
  isActive: z.boolean().optional(),
});

export const scheduleSchema = scheduleBaseSchema.refine(
  (value) => value.endTime > value.startTime,
  {
    message: 'Jam selesai harus lebih besar dari jam mulai',
    path: ['endTime'],
  },
);

export const catalogIdParamSchema = z.object({
  id: z.uuid('ID harus UUID'),
});

/**
 * Filter query katalog. Divalidasi di controller supaya nilai buruk
 * (mis. minPrice=abc atau validOn=2026-13-01) ditolak sebelum menyentuh DB.
 */
export const catalogListQuerySchema = z
  .object({
    type: z.enum(CATEGORY_TYPES).optional(),
    categoryId: z.uuid('categoryId harus UUID').optional(),
    minPrice: z.coerce.number().nonnegative('minPrice tidak boleh negatif').optional(),
    maxPrice: z.coerce.number().nonnegative('maxPrice tidak boleh negatif').optional(),
    validOn: isoDateSchema.optional(),
    date: isoDateSchema.optional(),
    dateFrom: isoDateSchema.optional(),
    dateTo: isoDateSchema.optional(),
    available: z.enum(['true', 'false']).optional(),
  })
  .refine(
    (value) =>
      value.minPrice === undefined ||
      value.maxPrice === undefined ||
      value.maxPrice >= value.minPrice,
    { message: 'maxPrice tidak boleh lebih kecil dari minPrice', path: ['maxPrice'] },
  )
  .refine(
    (value) =>
      value.dateFrom === undefined || value.dateTo === undefined || value.dateTo >= value.dateFrom,
    { message: 'dateTo tidak boleh lebih awal dari dateFrom', path: ['dateTo'] },
  );

const OBJECT_SCHEMAS = {
  categories: categorySchema,
  tickets: ticketSchema,
  schedules: scheduleSchema,
} as const;

/**
 * Skema update: objek dasar dipartialkan; aturan lintas-field (validUntil >= validFrom,
 * endTime > startTime) dicek ulang di `validateCatalogCrossFields` setelah merge dengan DB.
 */
const PARTIAL_SCHEMAS = {
  categories: categorySchema.partial(),
  tickets: ticketBaseSchema.partial(),
  schedules: scheduleBaseSchema.partial(),
} as const;

function normalizeTime(value: string): string {
  const [hour = '00', minute = '00', second = '00'] = value.split(':');
  return `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}:${second.padStart(2, '0')}`;
}

export function isCatalogResource(value: string): value is CatalogResource {
  return (CATALOG_RESOURCES as readonly string[]).includes(value);
}

export type CatalogPayload = z.infer<(typeof OBJECT_SCHEMAS)[CatalogResource]>;

export function parseCatalogBody(
  kind: CatalogResource,
  body: unknown,
  partial = false,
): Record<string, unknown> {
  const schema = partial ? PARTIAL_SCHEMAS[kind] : OBJECT_SCHEMAS[kind];
  return schema.parse(kind === 'schedules' ? withScheduleNameAlias(body) : body) as Record<string, unknown>;
}

/** Klien boleh mengirim `name`; di backend field-nya `sessionName`. */
function withScheduleNameAlias(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return body;
  const input = body as Record<string, unknown>;
  if (input.sessionName !== undefined || input.name === undefined) return body;
  const { name, ...rest } = input;
  return { ...rest, sessionName: name };
}

/**
 * Cek silang yang butuh nilai lama (dari DB) digabung dengan patch.
 * Mengembalikan pesan error atau null bila lolos.
 */
export function validateCatalogCrossFields(
  kind: CatalogResource,
  merged: Record<string, unknown>,
): string | null {
  if (kind === 'tickets') {
    const from = merged.validFrom;
    const until = merged.validUntil;
    if (typeof from === 'string' && typeof until === 'string' && until < from) {
      return 'validUntil tidak boleh lebih awal dari validFrom';
    }
  }

  if (kind === 'schedules') {
    const start = merged.startTime;
    const end = merged.endTime;
    // Kolom `time` Postgres bisa 'HH:mm' atau 'HH:mm:ss'; bandingkan setelah normalisasi.
    if (typeof start === 'string' && typeof end === 'string' && normalizeTime(end) <= normalizeTime(start)) {
      return 'Jam selesai harus lebih besar dari jam mulai';
    }

    const capacity = Number(merged.capacity);
    const booked = Number(merged.bookedCapacity ?? 0);
    if (Number.isFinite(capacity) && capacity < booked) {
      return `Kapasitas (${capacity}) tidak boleh lebih kecil dari terisi (${booked})`;
    }
  }

  return null;
}