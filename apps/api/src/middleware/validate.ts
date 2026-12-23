import type { RequestHandler } from 'express';
import type { z } from 'zod';
import { AppError } from '../lib/errors';

/**
 * Validates and replaces `req.body` with the parsed (trimmed, normalised)
 * value. Handlers can then trust the body shape completely.
 */
export function validateBody<T extends z.ZodType>(schema: T): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) {
      const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      next(new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', details));
      return;
    }
    req.body = result.data;
    next();
  };
}
