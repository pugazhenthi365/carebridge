import type { RequestHandler } from 'express';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence for cookie-authenticated requests.
 *
 * Layer 1: the session cookie is SameSite=Lax, so browsers do not attach it to
 *          cross-site POST/PUT/PATCH/DELETE requests.
 * Layer 2 (this middleware): state-changing requests that carry an Origin
 *          header must come from an allow-listed origin. Browsers always send
 *          Origin on cross-origin requests, so a forged request from another
 *          site is rejected even if the cookie were sent.
 * Layer 3: express.json() only parses application/json, and a cross-site form
 *          cannot send that content type without a CORS preflight, which our
 *          CORS policy refuses for unknown origins.
 *
 * Requests without an Origin header (curl, server-to-server, tests) are not
 * browser CSRF vectors and are allowed through.
 */
export function originCheck(allowed: string[]): RequestHandler {
  const allowSet = new Set(allowed);
  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.get('origin');
    if (origin && !allowSet.has(origin)) {
      res.status(403).json({ error: { code: 'BAD_ORIGIN', message: 'Request origin is not allowed' } });
      return;
    }
    next();
  };
}
