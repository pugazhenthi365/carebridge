import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from '@carebridge/shared';
import { Router, type Request } from 'express';
import type { AppContext } from '../../context';
import { requireAuth } from '../../middleware/authenticate';
import { authRateLimit } from '../../middleware/rate-limit';
import { validateBody } from '../../middleware/validate';
import { AuthService } from './auth.service';

const FIFTEEN_MIN = 15 * 60 * 1000;

function sessionMeta(req: Request) {
  return { ipAddress: req.ip, userAgent: req.get('user-agent') };
}

/**
 * /api/auth routes. Handlers stay thin: validate -> call service -> respond.
 * Express 5 forwards rejected promises to the error handler automatically.
 */
export function authRoutes(ctx: AppContext): Router {
  const router = Router();
  const auth = new AuthService(ctx);
  const limitsOn = ctx.env.NODE_ENV !== 'test';
  const loginLimiter = authRateLimit({ windowMs: FIFTEEN_MIN, limit: 10, enabled: limitsOn, keyByEmail: true });
  const emailLimiter = authRateLimit({ windowMs: FIFTEEN_MIN, limit: 5, enabled: limitsOn, keyByEmail: true });

  router.post('/register', emailLimiter, validateBody(registerSchema), async (req, res) => {
    await auth.register(req.body);
    res.status(201).json({
      message: 'Account created. Check your email for a verification link before signing in.',
    });
  });

  router.post('/verify-email', validateBody(verifyEmailSchema), async (req, res) => {
    await auth.verifyEmail(req.body.token);
    res.json({ message: 'Email verified. You can now sign in.' });
  });

  router.post('/resend-verification', emailLimiter, validateBody(resendVerificationSchema), async (req, res) => {
    await auth.resendVerification(req.body.email);
    res.json({ message: 'If that account exists and is unverified, a new link has been sent.' });
  });

  router.post('/login', loginLimiter, validateBody(loginSchema), async (req, res) => {
    // Session fixation defence: always issue a brand-new session on login and
    // discard any session the browser already had.
    const previous = req.cookies?.[ctx.env.SESSION_COOKIE_NAME];
    if (typeof previous === 'string' && previous) await auth.sessions.revoke(previous);

    const { token, expiresAt, userId } = await auth.login(req.body, sessionMeta(req));
    auth.sessions.setCookie(res, token, expiresAt);
    res.json({ user: await auth.getAuthUser(userId) });
  });

  router.post('/logout', async (req, res) => {
    const token = req.cookies?.[ctx.env.SESSION_COOKIE_NAME];
    if (typeof token === 'string' && token) await auth.sessions.revoke(token);
    auth.sessions.clearCookie(res);
    res.status(204).end();
  });

  router.post('/logout-all', requireAuth, async (req, res) => {
    await auth.sessions.revokeAllForUser(req.auth!.user.id);
    auth.sessions.clearCookie(res);
    res.status(204).end();
  });

  router.post('/forgot-password', emailLimiter, validateBody(forgotPasswordSchema), async (req, res) => {
    await auth.forgotPassword(req.body.email);
    res.json({ message: 'If an account exists for that email, a reset link has been sent.' });
  });

  router.post('/reset-password', validateBody(resetPasswordSchema), async (req, res) => {
    await auth.resetPassword(req.body);
    auth.sessions.clearCookie(res);
    res.json({ message: 'Password updated. Please sign in with your new password.' });
  });

  router.post('/change-password', requireAuth, validateBody(changePasswordSchema), async (req, res) => {
    await auth.changePassword(req.auth!.user.id, req.auth!.sessionId, req.body);
    res.json({ message: 'Password changed. Other devices have been signed out.' });
  });

  router.get('/me', requireAuth, async (req, res) => {
    res.json({ user: await auth.getAuthUser(req.auth!.user.id) });
  });

  return router;
}
