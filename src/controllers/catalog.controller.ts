import { and, asc, desc, eq, gte, ilike, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import type { NextFunction, Request, Response } from 'express';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { db } from '../config/db';
import { categories, poolSchedules, tickets } from '../config/schema/products';
import {
  catalogIdParamSchema,
  catalogListQuerySchema,
  isCatalogResource,
  parseCatalogBody,
  validateCatalogCrossFields,
  type CatalogResource,
} from '../validations/catalog.schema';
import { parseOrThrow } from '../services/order.service';
import { AppError } from '../utils/app-error';
import { getAuthUser } from './transaction.controller';
import { getPagination } from '../utils/query.helper';
import { sendCreated, sendSuccess } from '../utils/response';
import { recordAuditLog } from '../services/activity.service';

interface CatalogTable {
  id: PgColumn;
  isActive: PgColumn;
  updatedAt: PgColumn;
  createdAt: PgColumn;
}

const CATALOG_TABLES = {
  categories,
  tickets,
  schedules: poolSchedules,
} as const satisfies Record<CatalogResource, CatalogTable>;

/** `deletedAt` ada di semua tabel katalog aktif. */
const HAS_DELETED_AT: Record<CatalogResource, boolean> = {
  categories: true,
  tickets: true,
  schedules: true,
};

function deletedAtColumn(kind: CatalogResource): PgColumn | undefined {
  if (!HAS_DELETED_AT[kind]) return undefined;
  return (CATALOG_TABLES[kind] as unknown as { deletedAt: PgColumn }).deletedAt;
}

function resolveResource(rawResource: string | string[] | undefined): CatalogResource {
  const value = Array.isArray(rawResource) ? rawResource[0] : rawResource;
  if (!value || !isCatalogResource(value)) {
    throw new AppError(
      404,
      'RESOURCE_NOT_FOUND',
      'Resource katalog tidak dikenal. Gunakan: categories, tickets, atau schedules.',
    );
  }
  return value;
}

type CatalogQueryRunner = {
  select: (...args: unknown[]) => any;
  insert: (...args: unknown[]) => any;
  update: (...args: unknown[]) => any;
};

/** Escape wildcard LIKE agar "50%" tidak cocok dengan semua baris. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function canIncludeInactive(req: Request): boolean {
  const raw = req.query.includeInactive;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === 'true' && req.user?.role === 'admin';
}

function searchFilter(kind: CatalogResource, search: string): SQL | undefined {
  const pattern = `%${escapeLike(search)}%`;
  switch (kind) {
    case 'categories':
      return or(ilike(categories.name, pattern), ilike(categories.slug, pattern));
    case 'tickets':
      return ilike(tickets.name, pattern);
    case 'schedules':
      return ilike(poolSchedules.name, pattern);
  }
}

function sortColumn(kind: CatalogResource, sortInput: string | undefined) {
  const key = sortInput?.replace(/^-/, '') ?? 'createdAt';
  switch (kind) {
    case 'categories':
      return key === 'name' ? categories.name : categories.createdAt;
    case 'tickets':
      if (key === 'name') return tickets.name;
      if (key === 'price') return tickets.price;
      return tickets.createdAt;
    case 'schedules':
      if (key === 'name') return poolSchedules.name;
      if (key === 'scheduleDate') return poolSchedules.scheduleDate;
      if (key === 'startTime') return poolSchedules.startTime;
      return poolSchedules.createdAt;
  }
}

function stripUndefined(payload: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined));
}

/** `sessionName` di API -> kolom `pool_schedules.name`. */
function toColumnPatch(
  kind: CatalogResource,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const patch = { ...payload };
  if (kind === 'schedules' && 'sessionName' in patch) {
    patch.name = patch.sessionName;
    delete patch.sessionName;
  }
  return patch;
}

/* -------------------------------------------------------------------------- */
/*                                    List                                    */
/* -------------------------------------------------------------------------- */

export async function listCatalogController(req: Request, res: Response, next: NextFunction) {
  try {
    const kind = resolveResource(req.params.resource);
    const table = CATALOG_TABLES[kind];
    const pagination = getPagination(req.query);
    const filters = parseOrThrow(catalogListQuerySchema, req.query);
    const query = db as unknown as CatalogQueryRunner;
    const includeInactive = canIncludeInactive(req);
    const deletedAt = deletedAtColumn(kind);

    const conditions: (SQL | undefined)[] = [];

    if (!includeInactive) {
      conditions.push(eq(table.isActive, true));
      if (deletedAt) conditions.push(isNull(deletedAt));
    }

    if (pagination.search) conditions.push(searchFilter(kind, pagination.search));

    if (kind === 'categories' && filters.type) {
      conditions.push(eq(categories.type, filters.type));
    }

    if (kind === 'tickets') {
      if (filters.categoryId) conditions.push(eq(tickets.categoryId, filters.categoryId));
      if (filters.minPrice !== undefined) {
        conditions.push(gte(tickets.price, filters.minPrice.toFixed(2)));
      }
      if (filters.maxPrice !== undefined) {
        conditions.push(lte(tickets.price, filters.maxPrice.toFixed(2)));
      }
      if (filters.validOn) {
        conditions.push(lte(tickets.validFrom, filters.validOn));
        conditions.push(gte(tickets.validUntil, filters.validOn));
      }
    }

    if (kind === 'schedules') {
      if (filters.date) conditions.push(eq(poolSchedules.scheduleDate, filters.date));
      if (filters.dateFrom) conditions.push(gte(poolSchedules.scheduleDate, filters.dateFrom));
      if (filters.dateTo) conditions.push(lte(poolSchedules.scheduleDate, filters.dateTo));

      if (filters.available === 'true') {
        conditions.push(sql`${poolSchedules.bookedCapacity} < ${poolSchedules.capacity}`);
      }
    }

    const whereExpr = conditions.length > 0 ? and(...conditions) : undefined;
    const sort = sortColumn(kind, pagination.sort);
    const orderExpr = pagination.sort?.startsWith('-') ? desc(sort) : asc(sort);

    const [items, countRows]: [Record<string, unknown>[], { count: number }[]] = await Promise.all([
      query
        .select()
        .from(table)
        .where(whereExpr)
        .orderBy(orderExpr)
        .limit(pagination.limit)
        .offset(pagination.offset),
      query.select({ count: sql<number>`count(*)::int` }).from(table).where(whereExpr),
    ]);

    const enriched =
      kind === 'schedules'
        ? items.map((item) => ({
            ...item,
            availableCapacity:
              Number(item.capacity ?? 0) - Number(item.bookedCapacity ?? 0),
          }))
        : items;

    const total = Number(countRows[0]?.count ?? 0);

    return sendSuccess(res, {
      items: enriched,
      pagination: {
        page: pagination.page,
        limit: pagination.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / pagination.limit)),
      },
    });
  } catch (error) {
    next(error);
  }
}

/* -------------------------------------------------------------------------- */
/*                                   Detail                                   */
/* -------------------------------------------------------------------------- */

export async function getCatalogController(req: Request, res: Response, next: NextFunction) {
  try {
    const kind = resolveResource(req.params.resource);
    const table = CATALOG_TABLES[kind];
    const query = db as unknown as CatalogQueryRunner;
    const { id } = catalogIdParamSchema.parse(req.params);

    const conditions: (SQL | undefined)[] = [eq(table.id, id)];
    const deletedAt = deletedAtColumn(kind);
    if (!canIncludeInactive(req)) {
      conditions.push(eq(table.isActive, true));
      if (deletedAt) conditions.push(isNull(deletedAt));
    }

    const [item]: Record<string, unknown>[] = await query
      .select()
      .from(table)
      .where(and(...conditions))
      .limit(1);

    if (!item) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Item katalog tidak ditemukan');
    }

    return sendSuccess(res, item);
  } catch (error) {
    next(error);
  }
}

/* -------------------------------------------------------------------------- */
/*                                   Create                                   */
/* -------------------------------------------------------------------------- */

export async function createCatalogController(req: Request, res: Response, next: NextFunction) {
  try {
    const kind = resolveResource(req.params.resource);
    const table = CATALOG_TABLES[kind];
    const query = db as unknown as CatalogQueryRunner;
    const values = toColumnPatch(kind, stripUndefined(parseCatalogBody(kind, req.body, false)));

    if (Object.keys(values).length === 0) {
      throw new AppError(400, 'EMPTY_PAYLOAD', 'Data yang dikirim kosong');
    }

    // Kategori tiket wajib bertipe `ticket`; tiket hanya boleh memakai kategori itu.
    if (kind === 'categories' && values.type === undefined) {
      values.type = 'ticket';
    }

    if (kind === 'tickets') {
      await assertCategoryOfType(values.categoryId as string, 'ticket');
    }

    const [created]: Record<string, unknown>[] = await query
      .insert(table)
      .values(values)
      .returning();

    const admin = getAuthUser(req);
    await recordAuditLog(db, {
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'catalog.create',
      entity: kind,
      entityId: String(created?.id ?? ''),
      metadata: { after: values },
      ipAddress: req.ip,
    });

    return sendCreated(res, created, 'Item katalog berhasil dibuat');
  } catch (error) {
    next(error);
  }
}

async function assertCategoryOfType(categoryId: string, expected: 'ticket' | 'schedule') {
  const [category] = await db
    .select()
    .from(categories)
    .where(eq(categories.id, categoryId))
    .limit(1);

  if (!category || category.deletedAt || !category.isActive) {
    throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Kategori tidak ditemukan atau sudah dihapus');
  }
  if (category.type !== expected) {
    throw new AppError(
      409,
      'CATEGORY_TYPE_MISMATCH',
      `Kategori "${category.name}" bertipe ${category.type}, bukan ${expected}`,
    );
  }
}

/* -------------------------------------------------------------------------- */
/*                                   Update                                   */
/* -------------------------------------------------------------------------- */

export async function updateCatalogController(req: Request, res: Response, next: NextFunction) {
  try {
    const kind = resolveResource(req.params.resource);
    const table = CATALOG_TABLES[kind];
    const query = db as unknown as CatalogQueryRunner;
    const { id } = catalogIdParamSchema.parse(req.params);
    const patch = toColumnPatch(kind, stripUndefined(parseCatalogBody(kind, req.body, true)));

    if (Object.keys(patch).length === 0) {
      throw new AppError(400, 'EMPTY_UPDATE', 'Tidak ada field yang diubah');
    }

    if (kind === 'tickets' && patch.categoryId) {
      await assertCategoryOfType(patch.categoryId as string, 'ticket');
    }

    const [current]: Record<string, unknown>[] = await query
      .select()
      .from(table)
      .where(eq(table.id, id))
      .limit(1);

    if (!current) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Item katalog tidak ditemukan');
    }

    const crossFieldError = validateCatalogCrossFields(kind, { ...current, ...patch });
    if (crossFieldError) {
      throw new AppError(409, 'CATALOG_CONSTRAINT_VIOLATION', crossFieldError);
    }

    const [updated]: Record<string, unknown>[] = await query
      .update(table)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(table.id, id))
      .returning();

    if (!updated) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Item katalog tidak ditemukan');
    }

    const admin = getAuthUser(req);
    await recordAuditLog(db, {
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'catalog.update',
      entity: kind,
      entityId: id,
      metadata: { before: current, after: patch },
      ipAddress: req.ip,
    });

    return sendSuccess(res, updated, 'Item katalog diperbarui');
  } catch (error) {
    next(error);
  }
}

/* -------------------------------------------------------------------------- */
/*                              Delete / Restore                              */
/* -------------------------------------------------------------------------- */

/** Soft delete konsisten: isActive=false + status='deleted' (bila ada) + deletedAt. */
export async function deleteCatalogController(req: Request, res: Response, next: NextFunction) {
  try {
    const kind = resolveResource(req.params.resource);
    const table = CATALOG_TABLES[kind];
    const query = db as unknown as CatalogQueryRunner;
    const { id } = catalogIdParamSchema.parse(req.params);
    const now = new Date();

    const patch: Record<string, unknown> = { isActive: false, updatedAt: now };
    if (HAS_DELETED_AT[kind]) patch.deletedAt = now;
    if (kind === 'tickets' || kind === 'schedules') patch.status = 'deleted';

    const [deleted]: { id: string }[] = await query
      .update(table)
      .set(patch)
      .where(and(eq(table.id, id), eq(table.isActive, true)))
      .returning({ id: table.id });

    if (!deleted) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Item aktif dengan ID tersebut tidak ditemukan');
    }

    const admin = getAuthUser(req);
    await recordAuditLog(db, {
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'catalog.soft_delete',
      entity: kind,
      entityId: id,
      metadata: { at: now.toISOString() },
      ipAddress: req.ip,
    });

    return sendSuccess(res, { id, deleted: true }, 'Item katalog dinonaktifkan');
  } catch (error) {
    next(error);
  }
}

export async function restoreCatalogController(req: Request, res: Response, next: NextFunction) {
  try {
    const kind = resolveResource(req.params.resource);
    const table = CATALOG_TABLES[kind];
    const query = db as unknown as CatalogQueryRunner;
    const { id } = catalogIdParamSchema.parse(req.params);

    const patch: Record<string, unknown> = {
      isActive: true,
      deletedAt: null,
      updatedAt: new Date(),
    };
    if (kind === 'tickets' || kind === 'schedules') patch.status = 'active';

    const [restored]: { id: string }[] = await query
      .update(table)
      .set(patch)
      .where(and(eq(table.id, id), ne(table.isActive, true)))
      .returning({ id: table.id });

    if (!restored) {
      throw new AppError(
        404,
        'RESOURCE_NOT_FOUND',
        'Tidak ada item nonaktif dengan ID tersebut',
      );
    }

    const admin = getAuthUser(req);
    await recordAuditLog(db, {
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'catalog.restore',
      entity: kind,
      entityId: id,
      ipAddress: req.ip,
    });

    return sendSuccess(res, { id, restored: true }, 'Item katalog diaktifkan kembali');
  } catch (error) {
    next(error);
  }
}
