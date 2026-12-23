import { rateLimit, ipKeyGenerator, type Options } from 'express-rate-limit';
import type { RequestHandler } from 'express';

/**
 * Brute-force protection for authentication endpoints.
 * Uses the default in-memory store: correct for the single Render instance this
 * project deploys. A multi-instance deployment would need a shared store
 * (e.g. a PostgreSQL-backed store) — documented as a known limitation.
 */
export function authRateLimit(opts: { windowMs: number; limit: number; enabled: boolean; keyByEmail?: boolean }): RequestHandler {
  if (!opts.enabled) return (_req, _res, next) => next();
  const config: Partial<Options> = {
    windowMs: opts.windowMs,
    limit: opts.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please try again later.' } });
    },
  };
  if (opts.keyByEmail) {
    // Limit per IP *and* per target account, so one IP cannot spray many
    // accounts and many IPs cannot hammer one account as fast.
    config.keyGenerator = (req) => {
      const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase().trim() : '';
      return `${ipKeyGenerator(req.ip ?? '')}|${email}`;
    };
  }
  return rateLimit(config);
}
