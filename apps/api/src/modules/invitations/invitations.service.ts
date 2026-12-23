import { canAssignRole, ROLE_LABELS, type CreateInvitationInput, type OrganizationSummary, type Role } from '@carebridge/shared';
import type { AppContext } from '../../context';
import { audit } from '../../lib/audit';
import { AppError, forbidden } from '../../lib/errors';
import { generateToken, hashToken } from '../../lib/tokens';
import { isUniqueViolation } from '../../lib/validation';
import { emailLayout, escapeHtml } from '../auth/auth.emails';
import type { Actor } from '../members/members.service';
import { toOrganizationSummary } from '../organizations/organizations.service';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type InvitationStatus = 'PENDING' | 'EXPIRED' | 'ACCEPTED' | 'REVOKED';

export interface InvitationView {
  id: string;
  email: string;
  role: Role;
  status: InvitationStatus;
  invitedBy: string | null;
  expiresAt: string;
  createdAt: string;
}

type InvitationRow = {
  id: string;
  email: string;
  role: Role;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  invitedBy?: { name: string } | null;
};

function statusOf(inv: InvitationRow, now = Date.now()): InvitationStatus {
  if (inv.acceptedAt) return 'ACCEPTED';
  if (inv.revokedAt) return 'REVOKED';
  if (inv.expiresAt.getTime() <= now) return 'EXPIRED';
  return 'PENDING';
}

function toView(inv: InvitationRow): InvitationView {
  return {
    id: inv.id,
    email: inv.email,
    role: inv.role,
    status: statusOf(inv),
    invitedBy: inv.invitedBy?.name ?? null,
    expiresAt: inv.expiresAt.toISOString(),
    createdAt: inv.createdAt.toISOString(),
  };
}

const invalidToken = () => new AppError(400, 'INVALID_TOKEN', 'This invitation is invalid, expired or has already been used');

export class InvitationsService {
  constructor(private readonly ctx: AppContext) {}

  private async sendInvitationEmail(to: string, orgName: string, inviterName: string, role: Role, token: string) {
    const url = new URL('/invitations/accept', this.ctx.env.WEB_APP_URL);
    url.searchParams.set('token', token);
    const link = url.toString();
    const roleLabel = ROLE_LABELS[role];
    try {
      await this.ctx.mailer.send({
        to,
        subject: `You're invited to join ${orgName} on CareBridge`,
        text: `${inviterName} invited you to join ${orgName} on CareBridge as ${roleLabel}.\n\nAccept the invitation:\n${link}\n\nThe link expires in 7 days. Sign in (or create an account) with ${to} to accept.`,
        html: emailLayout(
          `Join ${orgName}`,
          `${escapeHtml(inviterName)} invited you to join <b>${escapeHtml(orgName)}</b> as <b>${escapeHtml(roleLabel)}</b>. The link expires in 7 days. Sign in or create an account with ${escapeHtml(to)} to accept.`,
          'Accept invitation',
          link,
        ),
      });
    } catch (err) {
      this.ctx.logger.error({ err, to }, 'Failed to send invitation email');
    }
  }

  private assertCanGrant(actor: Actor, role: Role) {
    if (!canAssignRole(actor.role, role)) throw forbidden('You cannot invite people with this role', 'ROLE_NOT_ALLOWED');
  }

  async list(organizationId: string): Promise<InvitationView[]> {
    const rows = await this.ctx.prisma.invitation.findMany({
      where: { organizationId, acceptedAt: null, revokedAt: null },
      include: { invitedBy: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toView);
  }

  async create(actor: Actor & { userId: string }, input: CreateInvitationInput): Promise<InvitationView> {
    this.assertCanGrant(actor, input.role);

    const existingMember = await this.ctx.prisma.membership.findFirst({
      where: { organizationId: actor.organizationId, user: { email: input.email } },
    });
    if (existingMember) {
      throw new AppError(409, 'ALREADY_MEMBER', 'This person already has an account in this organization');
    }

    const token = generateToken();
    const invitation = await this.ctx.prisma.$transaction(async (tx) => {
      // Re-inviting replaces any earlier pending invitation for the same email.
      await tx.invitation.updateMany({
        where: { organizationId: actor.organizationId, email: input.email, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const created = await tx.invitation.create({
        data: {
          organizationId: actor.organizationId,
          email: input.email,
          role: input.role,
          tokenHash: hashToken(token),
          invitedById: actor.userId,
          expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        },
        include: { invitedBy: { select: { name: true } }, organization: { select: { name: true } } },
      });
      await audit(tx, { organizationId: actor.organizationId, actorId: actor.userId, action: 'invitation.created', targetType: 'invitation', targetId: created.id, metadata: { email: input.email, role: input.role }, ipAddress: actor.ip });
      return created;
    });
    await this.sendInvitationEmail(invitation.email, invitation.organization.name, invitation.invitedBy?.name ?? 'A colleague', invitation.role, token);
    return toView(invitation);
  }

  private async findPendingInOrg(organizationId: string, id: string) {
    const inv = await this.ctx.prisma.invitation.findFirst({
      where: { id, organizationId },
      include: { invitedBy: { select: { name: true } }, organization: { select: { name: true } } },
    });
    if (!inv || inv.acceptedAt || inv.revokedAt) throw new AppError(404, 'INVITATION_NOT_FOUND', 'Invitation not found');
    return inv;
  }

  async revoke(actor: Actor, id: string): Promise<void> {
    const inv = await this.findPendingInOrg(actor.organizationId, id);
    this.assertCanGrant(actor, inv.role);
    await this.ctx.prisma.$transaction(async (tx) => {
      await tx.invitation.update({ where: { id: inv.id }, data: { revokedAt: new Date() } });
      await audit(tx, { organizationId: actor.organizationId, actorId: actor.userId ?? null, action: 'invitation.revoked', targetType: 'invitation', targetId: inv.id, metadata: { email: inv.email, role: inv.role }, ipAddress: actor.ip });
    });
  }

  /** Issues a fresh token and expiry (the old link stops working) and emails it again. */
  async resend(actor: Actor & { userId: string; userName: string }, id: string): Promise<InvitationView> {
    const inv = await this.findPendingInOrg(actor.organizationId, id);
    this.assertCanGrant(actor, inv.role);
    const token = generateToken();
    const updated = await this.ctx.prisma.$transaction(async (tx) => {
      const u = await tx.invitation.update({
        where: { id: inv.id },
        data: { tokenHash: hashToken(token), expiresAt: new Date(Date.now() + INVITATION_TTL_MS) },
        include: { invitedBy: { select: { name: true } } },
      });
      await audit(tx, { organizationId: actor.organizationId, actorId: actor.userId, action: 'invitation.resent', targetType: 'invitation', targetId: inv.id, metadata: { email: inv.email }, ipAddress: actor.ip });
      return u;
    });
    await this.sendInvitationEmail(inv.email, inv.organization.name, actor.userName, inv.role, token);
    return toView(updated);
  }

  /** Public: shows what an invitation link is for, without accepting it. */
  async preview(token: string) {
    const inv = await this.ctx.prisma.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { organization: { select: { name: true } }, invitedBy: { select: { name: true } } },
    });
    if (!inv || statusOf(inv) !== 'PENDING') throw invalidToken();
    return {
      organizationName: inv.organization.name,
      email: inv.email,
      role: inv.role,
      invitedBy: inv.invitedBy?.name ?? null,
      expiresAt: inv.expiresAt.toISOString(),
    };
  }

  /**
   * Accepts an invitation for the signed-in user. The account email must match
   * the invited email: holding the link alone is not enough, which protects
   * against forwarded or leaked invitation emails.
   */
  async accept(user: { id: string; email: string }, token: string): Promise<OrganizationSummary> {
    const tokenHash = hashToken(token);
    const inv = await this.ctx.prisma.invitation.findUnique({ where: { tokenHash } });
    if (!inv || statusOf(inv) !== 'PENDING') throw invalidToken();
    if (inv.email !== user.email) {
      throw forbidden(`This invitation was sent to a different email address. Sign in as ${inv.email} to accept it.`, 'INVITATION_EMAIL_MISMATCH');
    }

    try {
      return await this.ctx.prisma.$transaction(async (tx) => {
        // Atomic single use, same pattern as email-verification tokens.
        const { count } = await tx.invitation.updateMany({
          where: { tokenHash, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
          data: { acceptedAt: new Date() },
        });
        if (count !== 1) throw invalidToken();
        const membership = await tx.membership.create({
          data: { userId: user.id, organizationId: inv.organizationId, role: inv.role },
          include: { organization: true },
        });
        await audit(tx, { organizationId: inv.organizationId, actorId: user.id, action: 'invitation.accepted', targetType: 'invitation', targetId: inv.id, metadata: { email: inv.email, role: inv.role } });
        return toOrganizationSummary(membership.organization, membership.role);
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError(409, 'ALREADY_MEMBER', 'You are already a member of this organization');
      throw err;
    }
  }
}
