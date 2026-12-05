import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodType } from 'zod';
import { AppError } from '../utils/app-error';

type ValidationTarget = 'body' | 'query' | 'params';

export function validate<T = unknown>(
  schema: ZodType<T>,
  target: ValidationTarget = 'body',
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req[target]);
    if (!result.success) {
      // Samakan bentuk details dengan penanganan ZodError di error handler
      // (path berupa string, bukan array) agar klien tidak salah parse.
      next(
        new AppError(
          400,
          'VALIDATION_ERROR',
          'Validasi gagal',
          result.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        ),
      );
      return;
    }

    if (target === 'body') {
      req.body = result.data;
    } else {
      // Express 5: req.query/req.params hanya getter, tulis hasil parse ke res.locals.
      res.locals[target] = result.data;
    }

    next();
  };
}
