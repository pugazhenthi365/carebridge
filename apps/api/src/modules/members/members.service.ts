import { canAssignRole, canManageMember, isStaffRole, type MemberView, type Role, type UpdateMemberInput } from '@carebridge/shared';
import type { AppContext } from '../../context';
import type { Prisma } from '../../generated/prisma/client';
import { audit } from '../../lib/audit';
import { AppError, forbidden } from '../../lib/errors';

export interface Actor {
  membershipId: string;
  organizationId: string;
  role: Role;
  /** Present for HTTP requests; used for audit logging. */
  userId?: string;
  ip?: string;
}

const memberNotFound = () => new AppError(404, 'MEMBER_NOT_FOUND', 'Member not found');

/**
 * Locks the organization's active admin rows for the rest of the transaction
 * and fails if `targetId` is the only one. Two admins demoting each other at
 * the same moment are serialised by the row locks: the second transaction
 * re-reads after the first commits and sees that only one admin is left.
 */
async function assertNotLastAdmin(tx: Prisma.TransactionClient, organizationId: string, targetId: string) {
  const admins = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM memberships
    WHERE organization_id = ${organizationId}::uuid AND role = 'ADMIN' AND status = 'ACTIVE'
    FOR UPDATE`;
  if (!admins.some((a) => a.id !== targetId)) {
    throw new AppError(409, 'LAST_ADMIN', 'An organization must keep at least one active admin');
  }
}

export class MembersService {
  constructor(private readonly ctx: AppContext) {}

  async list(organizationId: string, type: 'staff' | 'customer' | 'all'): Promise<(MemberView & { teams: { id: string; name: string }[] })[]> {
    const roleFilter =
      type === 'staff' ? { not: 'CUSTOMER' as const } : type === 'customer' ? { equals: 'CUSTOMER' as const } : undefined;
    const rows = await this.ctx.prisma.membership.findMany({
      where: { organizationId, ...(roleFilter && { role: roleFilter }) },
      include: {
        user: { select: { id: true, name: true, email: true } },
        teamMembers: { include: { team: { select: { id: true, name: true } } } },
      },
      orderBy: [{ user: { name: 'asc' } }],
    });
    return rows.map((m) => ({
      ...toMemberView(m),
      teams: m.teamMembers.map((tm) => tm.team).sort((a, b) => a.name.localeCompare(b.name)),
    }));
  }

  /** Shared checks for changing or removing another member. */
  private checkCanManage(actor: Actor, target: { id: string; role: Role }) {
    if (target.id === actor.membershipId) {
      throw new AppError(400, 'CANNOT_MODIFY_SELF', 'You cannot change or remove your own membership');
    }
    if (!canManageMember(actor.role, target.role)) throw forbidden('You cannot manage members with this role');
  }

  async update(actor: Actor, membershipId: string, input: UpdateMemberInput): Promise<MemberView> {
    return this.ctx.prisma.$transaction(async (tx) => {
      const target = await tx.membership.findFirst({ where: { id: membershipId, organizationId: actor.organizationId } });
      if (!target) throw memberNotFound();
      this.checkCanManage(actor, target);

      if (input.role !== undefined && input.role !== target.role) {
        if (!isStaffRole(target.role)) {
          throw new AppError(400, 'CUSTOMER_ROLE_CHANGE', 'Customer accounts cannot be given staff roles; send a staff invitation instead');
        }
        if (!canAssignRole(actor.role, input.role)) throw forbidden('You cannot assign this role', 'ROLE_NOT_ALLOWED');
      }

      const losesAdmin =
        target.role === 'ADMIN' &&
        target.status === 'ACTIVE' &&
        ((input.role !== undefined && input.role !== 'ADMIN') || input.status === 'DISABLED');
      if (losesAdmin) await assertNotLastAdmin(tx, actor.organizationId, target.id);

      const updated = await tx.membership.update({
        where: { id: target.id },
        data: { ...(input.role && { role: input.role }), ...(input.status && { status: input.status }) },
        include: { user: { select: { id: true, name: true, email: true } } },
      });
      await audit(tx, {
        organizationId: actor.organizationId,
        actorId: actor.userId ?? null,
        action: 'member.updated',
        targetType: 'membership',
        targetId: target.id,
        metadata: { user: updated.user.email, from: { role: target.role, status: target.status }, to: { role: updated.role, status: updated.status } },
        ipAddress: actor.ip,
      });
      return toMemberView(updated);
    });
  }

  /** Removes the membership (team memberships cascade). The user account itself is untouched. */
  async remove(actor: Actor, membershipId: string): Promise<void> {
    await this.ctx.prisma.$transaction(async (tx) => {
      const target = await tx.membership.findFirst({ where: { id: membershipId, organizationId: actor.organizationId } });
      if (!target) throw memberNotFound();
      this.checkCanManage(actor, target);
      if (target.role === 'ADMIN' && target.status === 'ACTIVE') await assertNotLastAdmin(tx, actor.organizationId, target.id);
      // Tickets keep their history but lose the assignee (the FK is NO ACTION by design).
      await tx.ticket.updateMany({
        where: { organizationId: actor.organizationId, assigneeMembershipId: target.id },
        data: { assigneeMembershipId: null },
      });
      await tx.membership.delete({ where: { id: target.id } });
      await audit(tx, { organizationId: actor.organizationId, actorId: actor.userId ?? null, action: 'member.removed', targetType: 'membership', targetId: target.id, metadata: { userId: target.userId, role: target.role }, ipAddress: actor.ip });
    });
  }
}

export function toMemberView(m: {
  id: string;
  role: Role;
  status: 'ACTIVE' | 'DISABLED';
  createdAt: Date;
  user: { id: string; name: string; email: string };
}): MemberView {
  return {
    membershipId: m.id,
    userId: m.user.id,
    name: m.user.name,
    email: m.user.email,
    role: m.role,
    status: m.status,
    joinedAt: m.createdAt.toISOString(),
  };
}
