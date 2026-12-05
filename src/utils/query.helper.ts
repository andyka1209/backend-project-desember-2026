export const DEFAULT_PAGE = 1;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;

export interface PaginationQuery {
  page: number;
  limit: number;
  offset: number;
  search?: string;
  sort?: string;
  categoryId?: string;
}

export type PaginationInput =
  Record<string, unknown> | { query?: Record<string, unknown> } | undefined;

function readQuery(input: PaginationInput): Record<string, unknown> {
  if (!input) return {};
  if ('query' in input && input.query && typeof input.query === 'object') {
    return input.query as Record<string, unknown>;
  }
  return input as Record<string, unknown>;
}

function firstString(value: unknown): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function firstPositiveInt(value: unknown, fallback: number, max?: number): number {
  const raw = firstString(value);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return max ? Math.min(parsed, max) : parsed;
}

/** Normalisasi query `?page=&limit=&search=&sort=&categoryId=` menjadi angka siap pakai. */
export function getPagination(input: PaginationInput): PaginationQuery {
  const query = readQuery(input);
  const page = firstPositiveInt(query.page, DEFAULT_PAGE);
  const limit = firstPositiveInt(query.limit, DEFAULT_LIMIT, MAX_LIMIT);

  return {
    page,
    limit,
    offset: (page - 1) * limit,
    search: firstString(query.search),
    sort: firstString(query.sort),
    categoryId: firstString(query.categoryId),
  };
}
