import type { z } from 'zod';
import { AppError } from './errors';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Malformed ids would make PostgreSQL throw on the uuid cast; treat them as "not found" instead. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** Returns the id or throws a 404 with the given code. */
export function idParam(value: unknown, code = 'NOT_FOUND', message = 'Not found'): string {
  if (!isUuid(value)) throw new AppError(404, code, message);
  return value;
}

/**
 * Express 5 makes req.query a read-only getter, so query strings are parsed
 * inside the handler rather than replaced by middleware.
 */
export function parseQuery<T extends z.ZodType>(schema: T, query: unknown): z.infer<T> {
  const result = schema.safeParse(query ?? {});
  if (!result.success) {
    const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid query parameters', details);
  }
  return result.data;
}

/** Prisma unique-constraint violation. */
export function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'P2002';
}
