import type { CookieOptions, Response } from 'express';
import type { AppContext } from '../../context';
import { generateToken, hashToken } from '../../lib/tokens';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Avoid a database write on every request: only refresh activity every 5 minutes. */
const TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export interface SessionMeta {
  ipAddress?: string;
  userAgent?: string;
}

/**
 * Server-side session store backed by the `sessions` table.
 *
 * - The raw token lives only in the HTTP-only cookie; the DB has its SHA-256.
 * - Idle expiry (default 7 days) slides forward with activity.
 * - Absolute expiry (default 30 days) caps a session no matter what.
 * - Logout, password reset and password change delete rows, which revokes
 *   access immediately — the main advantage over stateless JWTs.
 */
export class SessionService {
  constructor(private readonly ctx: AppContext) {}

  private get idleMs() {
    return this.ctx.env.SESSION_IDLE_DAYS * DAY_MS;
  }
  private get absoluteMs() {
    return this.ctx.env.SESSION_ABSOLUTE_DAYS * DAY_MS;
  }

  async create(userId: string, meta: SessionMeta): Promise<{ token: string; expiresAt: Date }> {
    const token = generateToken();
    const now = Date.now();
    const absoluteExpiresAt = new Date(now + this.absoluteMs);
    const expiresAt = new Date(Math.min(now + this.idleMs, absoluteExpiresAt.getTime()));
    await this.ctx.prisma.session.create({
      data: {
        tokenHash: hashToken(token),
        userId,
        expiresAt,
        absoluteExpiresAt,
        ipAddress: meta.ipAddress?.slice(0, 45),
        userAgent: meta.userAgent?.slice(0, 512),
      },
    });
    return { token, expiresAt };
  }

  /** Returns the session and its user, or null if the token is unknown or expired. */
  async validate(token: string) {
    const session = await this.ctx.prisma.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: { select: { id: true, email: true, name: true, emailVerifiedAt: true } } },
    });
    if (!session) return null;

    const now = Date.now();
    if (session.expiresAt.getTime() <= now || session.absoluteExpiresAt.getTime() <= now) {
      await this.ctx.prisma.session.delete({ where: { id: session.id } }).catch(() => undefined);
      return null;
    }

    if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
      const expiresAt = new Date(Math.min(now + this.idleMs, session.absoluteExpiresAt.getTime()));
      await this.ctx.prisma.session.update({
        where: { id: session.id },
        data: { lastSeenAt: new Date(now), expiresAt },
      });
      session.expiresAt = expiresAt;
    }
    return session;
  }

  async revoke(token: string): Promise<void> {
    await this.ctx.prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  }

  async revokeAllForUser(userId: string, exceptSessionId?: string): Promise<number> {
    const { count } = await this.ctx.prisma.session.deleteMany({
      where: { userId, ...(exceptSessionId && { id: { not: exceptSessionId } }) },
    });
    return count;
  }

  /** Housekeeping, run by the worker in Phase 4; safe to call any time. */
  async deleteExpired(): Promise<number> {
    const now = new Date();
    const { count } = await this.ctx.prisma.session.deleteMany({
      where: { OR: [{ expiresAt: { lte: now } }, { absoluteExpiresAt: { lte: now } }] },
    });
    return count;
  }

  cookieOptions(expiresAt?: Date): CookieOptions {
    const sameSite = this.ctx.env.SESSION_COOKIE_SAMESITE;
    return {
      httpOnly: true, // not readable from JavaScript, so XSS cannot steal it
      secure: this.ctx.env.NODE_ENV === 'production' || sameSite === 'none',
      sameSite,
      path: '/',
      ...(expiresAt && { expires: expiresAt }),
    };
  }

  setCookie(res: Response, token: string, expiresAt: Date): void {
    res.cookie(this.ctx.env.SESSION_COOKIE_NAME, token, this.cookieOptions(expiresAt));
  }

  clearCookie(res: Response): void {
    res.clearCookie(this.ctx.env.SESSION_COOKIE_NAME, this.cookieOptions());
  }
}
