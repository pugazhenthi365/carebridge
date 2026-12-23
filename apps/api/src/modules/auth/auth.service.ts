import type { AuthUser, ChangePasswordInput, LoginInput, RegisterInput, ResetPasswordInput } from '@carebridge/shared';
import type { AppContext } from '../../context';
import { AppError, unauthorized } from '../../lib/errors';
import { getDummyHash, hashPassword, needsRehash, verifyPassword } from '../../lib/password';
import { generateToken, hashToken } from '../../lib/tokens';
import type { AuthTokenType } from '../../generated/prisma/client';
import { alreadyRegisteredEmail, passwordResetEmail, verificationEmail } from './auth.emails';
import { SessionService, type SessionMeta } from './session.service';

const HOUR_MS = 60 * 60 * 1000;
const TOKEN_TTL_MS: Record<AuthTokenType, number> = {
  EMAIL_VERIFICATION: 24 * HOUR_MS,
  PASSWORD_RESET: 1 * HOUR_MS,
};

export class AuthService {
  readonly sessions: SessionService;

  constructor(private readonly ctx: AppContext) {
    this.sessions = new SessionService(ctx);
  }

  private link(path: string, token?: string): string {
    const url = new URL(path, this.ctx.env.WEB_APP_URL);
    if (token) url.searchParams.set('token', token);
    return url.toString();
  }

  /** Emails are best-effort in Phase 1; Phase 4 moves them onto the job queue with retries. */
  private async sendEmail(message: Parameters<AppContext['mailer']['send']>[0]): Promise<void> {
    try {
      await this.ctx.mailer.send(message);
    } catch (err) {
      this.ctx.logger.error({ err, to: message.to, subject: message.subject }, 'Failed to send email');
    }
  }

  /** Creates a single-use token, invalidating any earlier unused token of the same type. */
  private async issueToken(userId: string, type: AuthTokenType): Promise<string> {
    const token = generateToken();
    await this.ctx.prisma.$transaction([
      this.ctx.prisma.authToken.deleteMany({ where: { userId, type, usedAt: null } }),
      this.ctx.prisma.authToken.create({
        data: { userId, type, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + TOKEN_TTL_MS[type]) },
      }),
    ]);
    return token;
  }

  /**
   * Atomically marks a token as used. The conditional update (usedAt IS NULL
   * AND not expired) means two concurrent requests cannot both consume it.
   */
  private async consumeToken(token: string, type: AuthTokenType): Promise<string> {
    const tokenHash = hashToken(token);
    const { count } = await this.ctx.prisma.authToken.updateMany({
      where: { tokenHash, type, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (count !== 1) throw new AppError(400, 'INVALID_TOKEN', 'This link is invalid or has expired');
    const row = await this.ctx.prisma.authToken.findUniqueOrThrow({ where: { tokenHash }, select: { userId: true } });
    return row.userId;
  }

  /**
   * Registration never reveals whether an email is already registered: the
   * response is identical, and the owner of an existing account receives a
   * "you already have an account" email instead.
   */
  async register(input: RegisterInput): Promise<void> {
    const existing = await this.ctx.prisma.user.findUnique({ where: { email: input.email } });
    // Hash in both branches so response time does not reveal which branch ran.
    const passwordHash = await hashPassword(input.password);

    if (existing) {
      await this.sendEmail(
        alreadyRegisteredEmail(existing.email, existing.name, this.link('/login'), this.link('/forgot-password')),
      );
      return;
    }

    let user;
    try {
      user = await this.ctx.prisma.user.create({ data: { email: input.email, name: input.name, passwordHash } });
    } catch (err) {
      // P2002 = unique constraint: a concurrent request registered the same email.
      if ((err as { code?: string }).code === 'P2002') return;
      throw err;
    }
    const token = await this.issueToken(user.id, 'EMAIL_VERIFICATION');
    await this.sendEmail(verificationEmail(user.email, user.name, this.link('/verify-email', token)));
  }

  async verifyEmail(token: string): Promise<void> {
    const userId = await this.consumeToken(token, 'EMAIL_VERIFICATION');
    await this.ctx.prisma.user.updateMany({
      where: { id: userId, emailVerifiedAt: null },
      data: { emailVerifiedAt: new Date() },
    });
  }

  async resendVerification(email: string): Promise<void> {
    const user = await this.ctx.prisma.user.findUnique({ where: { email } });
    if (!user || user.emailVerifiedAt) return; // same response either way
    const token = await this.issueToken(user.id, 'EMAIL_VERIFICATION');
    await this.sendEmail(verificationEmail(user.email, user.name, this.link('/verify-email', token)));
  }

  async login(input: LoginInput, meta: SessionMeta): Promise<{ token: string; expiresAt: Date; userId: string }> {
    const user = await this.ctx.prisma.user.findUnique({ where: { email: input.email } });
    const valid = await verifyPassword(input.password, user?.passwordHash ?? (await getDummyHash()));
    if (!user || !valid) throw new AppError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password');

    // Only reached with the correct password, so this does not leak account existence.
    if (!user.emailVerifiedAt) {
      throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email address before signing in');
    }

    if (needsRehash(user.passwordHash)) {
      await this.ctx.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await hashPassword(input.password) },
      });
    }
    const session = await this.sessions.create(user.id, meta);
    return { ...session, userId: user.id };
  }

  async forgotPassword(email: string): Promise<void> {
    const user = await this.ctx.prisma.user.findUnique({ where: { email } });
    if (!user) return; // identical response for unknown emails
    const token = await this.issueToken(user.id, 'PASSWORD_RESET');
    await this.sendEmail(passwordResetEmail(user.email, user.name, this.link('/reset-password', token)));
  }

  /** Resetting proves inbox ownership, so it also verifies the email. All sessions are revoked. */
  async resetPassword(input: ResetPasswordInput): Promise<void> {
    const userId = await this.consumeToken(input.token, 'PASSWORD_RESET');
    const passwordHash = await hashPassword(input.password);
    const user = await this.ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    await this.ctx.prisma.$transaction([
      this.ctx.prisma.user.update({
        where: { id: userId },
        data: { passwordHash, emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
      }),
      this.ctx.prisma.session.deleteMany({ where: { userId } }),
      this.ctx.prisma.authToken.deleteMany({ where: { userId, type: 'PASSWORD_RESET', usedAt: null } }),
    ]);
  }

  /** Changing password keeps the current session but signs out every other device. */
  async changePassword(userId: string, currentSessionId: string, input: ChangePasswordInput): Promise<void> {
    const user = await this.ctx.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
      throw new AppError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect');
    }
    const passwordHash = await hashPassword(input.newPassword);
    await this.ctx.prisma.$transaction([
      this.ctx.prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
      this.ctx.prisma.session.deleteMany({ where: { userId, id: { not: currentSessionId } } }),
    ]);
  }

  async getAuthUser(userId: string): Promise<AuthUser> {
    const user = await this.ctx.prisma.user.findUnique({
      where: { id: userId },
      include: {
        memberships: {
          where: { status: 'ACTIVE' },
          include: { organization: { select: { id: true, name: true, slug: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!user) throw unauthorized();
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      emailVerified: user.emailVerifiedAt !== null,
      createdAt: user.createdAt.toISOString(),
      memberships: user.memberships.map((m) => ({
        organizationId: m.organization.id,
        organizationName: m.organization.name,
        organizationSlug: m.organization.slug,
        role: m.role,
      })),
    };
  }
}
