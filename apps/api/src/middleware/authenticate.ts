import type { RequestHandler } from 'express';
import type { AppContext } from '../context';
import { forbidden, unauthorized } from '../lib/errors';
import { SessionService } from '../modules/auth/session.service';

/**
 * Runs on every request. If a valid session cookie is present, attaches
 * `req.auth`; otherwise leaves it undefined (and clears a stale cookie).
 * It never rejects — use `requireAuth` on routes that need a user.
 */
export function authenticate(ctx: AppContext): RequestHandler {
  const sessions = new SessionService(ctx);
  return async (req, res, next) => {
    const token: unknown = req.cookies?.[ctx.env.SESSION_COOKIE_NAME];
    if (typeof token !== 'string' || token.length === 0) return next();

    const session = await sessions.validate(token);
    if (!session) {
      sessions.clearCookie(res);
      return next();
    }
    req.auth = { sessionId: session.id, user: session.user };
    // Sliding expiry: keep the browser cookie in step with the database row.
    sessions.setCookie(res, token, session.expiresAt);
    next();
  };
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.auth) return next(unauthorized());
  next();
};

/** For actions that need a confirmed email address (used from Phase 2 onward). */
export const requireVerifiedEmail: RequestHandler = (req, _res, next) => {
  if (!req.auth) return next(unauthorized());
  if (!req.auth.user.emailVerifiedAt) return next(forbidden('Please verify your email address first', 'EMAIL_NOT_VERIFIED'));
  next();
};
