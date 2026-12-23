import { isStaffRole, type Role, type TeamInput } from '@carebridge/shared';
import type { AppContext } from '../../context';
import { audit, type AuditContext } from '../../lib/audit';
import { AppError, forbidden } from '../../lib/errors';
import { isUniqueViolation } from '../../lib/validation';
import type { Actor } from '../members/members.service';

const teamNotFound = () => new AppError(404, 'TEAM_NOT_FOUND', 'Team not found');
const nameTaken = () => new AppError(409, 'TEAM_NAME_TAKEN', 'A team with this name already exists');

export interface TeamView {
  id: string;
  name: string;
  description: string | null;
  memberCount: number;
  createdAt: string;
}

export interface TeamDetailView extends TeamView {
  members: { membershipId: string; userId: string; name: string; email: string; role: Role }[];
}

export class TeamsService {
  constructor(private readonly ctx: AppContext) {}

  async list(organizationId: string): Promise<TeamView[]> {
    const teams = await this.ctx.prisma.team.findMany({
      where: { organizationId },
      include: { _count: { select: { members: true } } },
      orderBy: { name: 'asc' },
    });
    return teams.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      memberCount: t._count.members,
      createdAt: t.createdAt.toISOString(),
    }));
  }

  async get(organizationId: string, teamId: string): Promise<TeamDetailView> {
    const team = await this.ctx.prisma.team.findFirst({
      where: { id: teamId, organizationId },
      include: { members: { include: { membership: { include: { user: { select: { id: true, name: true, email: true } } } } } } },
    });
    if (!team) throw teamNotFound();
    return {
      id: team.id,
      name: team.name,
      description: team.description,
      memberCount: team.members.length,
      createdAt: team.createdAt.toISOString(),
      members: team.members
        .map((tm) => ({
          membershipId: tm.membershipId,
          userId: tm.membership.user.id,
          name: tm.membership.user.name,
          email: tm.membership.user.email,
          role: tm.membership.role,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  async create(organizationId: string, input: TeamInput, ac?: AuditContext): Promise<TeamDetailView> {
    try {
      const team = await this.ctx.prisma.$transaction(async (tx) => {
        const created = await tx.team.create({ data: { organizationId, name: input.name, description: input.description ?? null } });
        await audit(tx, { organizationId, actorId: ac?.actorId ?? null, action: 'team.created', targetType: 'team', targetId: created.id, metadata: { name: created.name }, ipAddress: ac?.ip });
        return created;
      });
      return this.get(organizationId, team.id);
    } catch (err) {
      if (isUniqueViolation(err)) throw nameTaken();
      throw err;
    }
  }

  async update(organizationId: string, teamId: string, input: Partial<TeamInput>, ac?: AuditContext): Promise<TeamDetailView> {
    try {
      await this.ctx.prisma.$transaction(async (tx) => {
        // updateMany with organizationId in the filter: an id from another tenant matches nothing.
        const { count } = await tx.team.updateMany({ where: { id: teamId, organizationId }, data: input });
        if (count === 0) throw teamNotFound();
        await audit(tx, { organizationId, actorId: ac?.actorId ?? null, action: 'team.updated', targetType: 'team', targetId: teamId, metadata: { ...input }, ipAddress: ac?.ip });
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw nameTaken();
      throw err;
    }
    return this.get(organizationId, teamId);
  }

  async remove(organizationId: string, teamId: string, ac?: AuditContext): Promise<void> {
    await this.ctx.prisma.$transaction(async (tx) => {
      // Tickets routed to the team stay, without a team (the FK is NO ACTION by design).
      await tx.ticket.updateMany({ where: { organizationId, teamId }, data: { teamId: null } });
      const team = await tx.team.findFirst({ where: { id: teamId, organizationId } });
      const { count } = await tx.team.deleteMany({ where: { id: teamId, organizationId } });
      if (count === 0) throw teamNotFound();
      await audit(tx, { organizationId, actorId: ac?.actorId ?? null, action: 'team.deleted', targetType: 'team', targetId: teamId, metadata: { name: team?.name }, ipAddress: ac?.ip });
    });
  }

  /** Team leads may only change the membership of teams they belong to; managers and admins any team. */
  private async assertCanManageTeamMembers(actor: Actor, teamId: string) {
    const team = await this.ctx.prisma.team.findFirst({ where: { id: teamId, organizationId: actor.organizationId } });
    if (!team) throw teamNotFound();
    if (actor.role === 'TEAM_LEAD') {
      const own = await this.ctx.prisma.teamMember.findUnique({
        where: { teamId_membershipId: { teamId, membershipId: actor.membershipId } },
      });
      if (!own) throw forbidden('Team leads can only manage teams they belong to');
    }
  }

  async addMember(actor: Actor, teamId: string, membershipId: string): Promise<TeamDetailView> {
    await this.assertCanManageTeamMembers(actor, teamId);
    const target = await this.ctx.prisma.membership.findFirst({ where: { id: membershipId, organizationId: actor.organizationId } });
    if (!target) throw new AppError(404, 'MEMBER_NOT_FOUND', 'Member not found');
    if (!isStaffRole(target.role) || target.status !== 'ACTIVE') {
      throw new AppError(400, 'INVALID_TEAM_MEMBER', 'Only active staff members can be added to teams');
    }
    try {
      // organizationId is part of both composite foreign keys, so the database
      // would also reject a team or membership from another organization.
      await this.ctx.prisma.$transaction(async (tx) => {
        await tx.teamMember.create({ data: { organizationId: actor.organizationId, teamId, membershipId } });
        await audit(tx, { organizationId: actor.organizationId, actorId: actor.userId ?? null, action: 'team.member_added', targetType: 'team', targetId: teamId, metadata: { membershipId }, ipAddress: actor.ip });
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError(409, 'ALREADY_IN_TEAM', 'This member is already in the team');
      throw err;
    }
    return this.get(actor.organizationId, teamId);
  }

  async removeMember(actor: Actor, teamId: string, membershipId: string): Promise<void> {
    await this.assertCanManageTeamMembers(actor, teamId);
    await this.ctx.prisma.$transaction(async (tx) => {
      const { count } = await tx.teamMember.deleteMany({ where: { teamId, membershipId, organizationId: actor.organizationId } });
      if (count === 0) throw new AppError(404, 'MEMBER_NOT_FOUND', 'This member is not in the team');
      await audit(tx, { organizationId: actor.organizationId, actorId: actor.userId ?? null, action: 'team.member_removed', targetType: 'team', targetId: teamId, metadata: { membershipId }, ipAddress: actor.ip });
    });
  }
}
