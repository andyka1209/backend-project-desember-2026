import { z } from 'zod';
import { appOrderStatusEnum, paymentStatusEnum } from '../config/schema/enums';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal harus YYYY-MM-DD');

const isoDateTime = z.string().datetime({ offset: true, message: 'Format waktu tidak valid' });

const booleanQuery = z.enum(['true', 'false']).transform((value) => value === 'true');

export const adminOrderListQuerySchema = z.object({
  status: z.enum(appOrderStatusEnum.enumValues).optional(),
  userId: z.uuid('userId harus UUID').optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  needsRefund: booleanQuery.optional(),
});

export const adminPaymentListQuerySchema = z.object({
  status: z.enum(paymentStatusEnum.enumValues).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export const adminCustomerListQuerySchema = z.object({
  status: z.enum(['active', 'inactive', 'suspended']).optional(),
});

export const adminAuditLogQuerySchema = z
  .object({
    actorId: z.uuid('actorId harus UUID').optional(),
    entity: z.string().trim().max(100).optional(),
    action: z.string().trim().max(100).optional(),
    from: isoDateTime.optional(),
    to: isoDateTime.optional(),
  })
  .refine(
    (value) =>
      !value.from || !value.to || new Date(value.to) >= new Date(value.from),
    { message: 'to tidak boleh lebih awal dari from', path: ['to'] },
  );

export const adminCancelOrderSchema = z.object({
  reason: z.string().trim().max(300, 'Alasan maksimal 300 karakter').optional(),
});

export const adminRefundFlagSchema = z.object({
  needsRefund: z.boolean().default(true),
  reason: z.string().trim().max(300, 'Alasan maksimal 300 karakter').optional(),
});

export const adminRevenueReportQuerySchema = z
  .object({
    from: isoDate,
    to: isoDate,
    granularity: z.enum(['day', 'month']).default('day'),
    format: z.enum(['json', 'csv']).default('json'),
  })
  .refine((value) => value.to >= value.from, {
    message: 'to tidak boleh lebih awal dari from',
    path: ['to'],
  });
