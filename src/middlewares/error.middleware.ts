import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { isProduction } from '../config/env';
import { AppError } from '../utils/app-error';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, 'ROUTE_NOT_FOUND', 'Route tidak ditemukan'));
};

/**
 * Error database dipetakan ke kode aplikasi. Pesan `detail` Postgres
 * (berisi nilai baris, nama constraint, dsb.) TIDAK pernah dikirim ke klien:
 * sebelumnya detail itu bocor lewat response dan bisa mengungkap data.
 */
const DATABASE_ERRORS: Record<string, { status: number; code: string; message: string }> = {
  '23505': {
    status: 409,
    code: 'DATABASE_CONFLICT',
    message: 'Data dengan nilai unik tersebut sudah ada',
  },
  '23514': {
    status: 400,
    code: 'DATABASE_CHECK_VIOLATION',
    message: 'Data tidak memenuhi aturan database',
  },
  '23503': {
    status: 400,
    code: 'DATABASE_REFERENCE_ERROR',
    message: 'Data yang dirujuk tidak ditemukan atau masih dipakai',
  },
  '22P02': {
    status: 400,
    code: 'DATABASE_INVALID_INPUT',
    message: 'Salah satu nilai tidak sesuai format yang diharapkan',
  },
  '22007': {
    status: 400,
    code: 'DATABASE_INVALID_DATE',
    message: 'Format tanggal atau waktu tidak valid',
  },
  '22008': {
    status: 400,
    code: 'DATABASE_INVALID_DATE',
    message: 'Nilai tanggal atau waktu di luar jangkauan yang didukung',
  },
};

/** Error dari body-parser (express.json / urlencoded) dipetakan ke respons yang rapi. */
const BODY_PARSER_ERRORS: Record<string, { status: number; code: string; message: string }> = {
  'entity.parse.failed': { status: 400, code: 'INVALID_JSON', message: 'Format JSON pada body permintaan tidak valid' },
  'entity.too.large': { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Ukuran permintaan terlalu besar' },
  'encoding.unsupported': { status: 415, code: 'UNSUPPORTED_ENCODING', message: 'Encoding permintaan tidak didukung' },
  'charset.unsupported': { status: 415, code: 'UNSUPPORTED_CHARSET', message: 'Charset permintaan tidak didukung' },
};

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ZodError) {
    res.status(400).json({
      success: false,
      message: 'Validasi gagal',
      error: {
        code: 'VALIDATION_ERROR',
        details: error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
    return;
  }

  if (error instanceof AppError) {
    res.status(error.statusCode).json({
      success: false,
      message: error.message,
      error: {
        code: error.code,
        details: error.details ?? [],
      },
    });
    return;
  }

  const bodyParserError = BODY_PARSER_ERRORS[(error as { type?: string })?.type ?? ''];
  if (bodyParserError) {
    res.status(bodyParserError.status).json({
      success: false,
      message: bodyParserError.message,
      error: { code: bodyParserError.code, details: [] },
    });
    return;
  }

  const databaseError = error as { code?: string; detail?: string; constraint?: string };
  const mapped = databaseError.code ? DATABASE_ERRORS[databaseError.code] : undefined;

  if (mapped) {
    // Detail lengkap hanya masuk log server, tidak ke klien.
    console.error(`[DB ${databaseError.code}]`, databaseError.detail ?? error);

    res.status(mapped.status).json({
      success: false,
      message: mapped.message,
      error: {
        code: mapped.code,
        details: isProduction ? [] : [{ constraint: databaseError.constraint ?? null }],
      },
    });
    return;
  }

  console.error(error);
  res.status(500).json({
    success: false,
    message: 'Terjadi kesalahan pada server',
    error: {
      code: 'INTERNAL_ERROR',
      details: isProduction ? [] : [error instanceof Error ? error.message : String(error)],
    },
  });
};