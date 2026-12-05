import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { db, type DbExecutor } from '../config/db';
import { auditLogs, notifications } from '../config/schema/commerce';
import type { PaginationQuery } from '../utils/query.helper';

/* -------------------------------------------------------------------------- */
/*                                 Notifikasi                                 */
/* -------------------------------------------------------------------------- */

export type NotificationType =
  | 'order'
  | 'payment'
  | 'ticket'
  | 'pool_booking'
  | 'system';

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  title: string;
  body?: string | null;
  referenceId?: string | null;
  data?: Record<string, unknown> | null;
}

/**
 * Notifikasi tidak boleh menggagalkan alur bisnis: kalau insert gagal,
 * cukup dicatat di log. Menerima `tx` agar ikut transaksi pemanggil.
 */
export async function createNotification(
  executor: DbExecutor,
  input: CreateNotificationInput,
): Promise<void> {
  try {
    await executor.insert(notifications).values({
      userId: input.userId,
      type: input.type,
      title: input.title,
      body: input.body ?? null,
      referenceId: input.referenceId ?? null,
      data: input.data ?? null,
    });
  } catch (error) {
    console.error('[notification] gagal menyimpan notifikasi:', error);
  }
}

export async function listNotifications(userId: string, pagination: PaginationQuery) {
  const where = eq(notifications.userId, userId);

  const [items, countRows, unreadRows] = await Promise.all([
    db
      .select()
      .from(notifications)
      .where(where)
      .orderBy(desc(notifications.createdAt))
      .limit(pagination.limit)
      .offset(pagination.offset),
    db.select({ count: sql<number>`count(*)::int` }).from(notifications).where(where),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(where, isNull(notifications.readAt))),
  ]);

  return {
    items,
    total: Number(countRows[0]?.count ?? 0),
    unread: Number(unreadRows[0]?.count ?? 0),
  };
}

export async function countUnreadNotifications(userId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return Number(row?.count ?? 0);
}

export async function markNotificationRead(userId: string, id: string): Promise<boolean> {
  const updated = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        eq(notifications.id, id),
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
      ),
    )
    .returning({ id: notifications.id });

  return updated.length > 0;
}

export async function markAllNotificationsRead(userId: string): Promise<number> {
  const updated = await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
    .returning({ id: notifications.id });

  return updated.length;
}

/* -------------------------------------------------------------------------- */
/*                                 Audit log                                  */
/* -------------------------------------------------------------------------- */

export interface AuditLogInput {
  actorId?: string | null;
  actorEmail?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  metadata?: Record<string, unknown> | null;
  ipAddress?: string | null;
}

/**
 * Catat aksi admin. Juga tidak boleh menggagalkan aksi utamanya.
 * Jangan pernah memasukkan password/hash ke `metadata`.
 */
export async function recordAuditLog(
  executor: DbExecutor,
  input: AuditLogInput,
): Promise<void> {
  try {
    await executor.insert(auditLogs).values({
      actorId: input.actorId ?? null,
      actorEmail: input.actorEmail ?? null,
      action: input.action,
      entity: input.entity,
      entityId: input.entityId ?? null,
      metadata: sanitizeMetadata(input.metadata),
      ipAddress: input.ipAddress ?? null,
    });
  } catch (error) {
    console.error('[audit] gagal menyimpan audit log:', error);
  }
}

const SENSITIVE_KEYS = /password|hash|token|secret|api_key/i;

function sanitizeMetadata(
  metadata: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!metadata) return null;

  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (SENSITIVE_KEYS.test(key)) continue;
    clean[key] = value;
  }
  return clean;
}

export async function listAuditLogs(query: {
  page: number;
  limit: number;
  offset: number;
  actorId?: string;
  entity?: string;
  action?: string;
  from?: Date;
  to?: Date;
}) {
  const conditions = [];
  if (query.actorId) conditions.push(eq(auditLogs.actorId, query.actorId));
  if (query.entity) conditions.push(eq(auditLogs.entity, query.entity));
  if (query.action) conditions.push(eq(auditLogs.action, query.action));
  if (query.from) conditions.push(sql`${auditLogs.createdAt} >= ${query.from}`);
  if (query.to) conditions.push(sql`${auditLogs.createdAt} <= ${query.to}`);

  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const [items, countRows] = await Promise.all([
    db
      .select()
      .from(auditLogs)
      .where(where)
      .orderBy(desc(auditLogs.createdAt))
      .limit(query.limit)
      .offset(query.offset),
    db.select({ count: sql<number>`count(*)::int` }).from(auditLogs).where(where),
  ]);

  return { items, total: Number(countRows[0]?.count ?? 0) };
}
