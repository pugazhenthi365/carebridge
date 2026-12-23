import type { AppContext } from '../../context';
import { Prisma } from '../../generated/prisma/client';

const OPEN_STATES = ['OPEN', 'IN_PROGRESS', 'PENDING', 'ON_HOLD'] as const;

/**
 * Manager dashboard metrics for the last N days, bucketed by day in the
 * ORGANIZATION'S time zone (a ticket created at 23:30 IST counts on that IST day).
 * All queries are scoped by organization_id; optional team filter.
 */
export class AnalyticsService {
  constructor(private readonly ctx: AppContext) {}

  async overview(organizationId: string, q: { days: number; teamId?: string }) {
    const db = this.ctx.prisma;
    const org = await db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } });
    const now = new Date();
    const since = new Date(now.getTime() - q.days * 86_400_000);
    const scope: Prisma.TicketWhereInput = { organizationId, ...(q.teamId && { teamId: q.teamId }) };
    const teamSql = q.teamId ? Prisma.sql`AND team_id = ${q.teamId}::uuid` : Prisma.empty;

    const [byStatus, openByPriority, createdCount, resolvedCount, unassignedOpen, created, resolved, frStats, resStats, agents, teams] = await Promise.all([
      db.ticket.groupBy({ by: ['status'], where: scope, _count: { _all: true } }),
      db.ticket.groupBy({ by: ['priority'], where: { ...scope, status: { in: [...OPEN_STATES] } }, _count: { _all: true } }),
      db.ticket.count({ where: { ...scope, createdAt: { gte: since } } }),
      db.ticket.count({ where: { ...scope, resolvedAt: { gte: since } } }),
      db.ticket.count({ where: { ...scope, status: { in: [...OPEN_STATES] }, assigneeMembershipId: null } }),
      db.$queryRaw<{ day: string; count: bigint }[]>`
        SELECT to_char(created_at AT TIME ZONE ${org.timezone}, 'YYYY-MM-DD') AS day, count(*) AS count
        FROM tickets WHERE organization_id = ${organizationId}::uuid AND created_at >= ${since} ${teamSql}
        GROUP BY 1`,
      db.$queryRaw<{ day: string; count: bigint }[]>`
        SELECT to_char(resolved_at AT TIME ZONE ${org.timezone}, 'YYYY-MM-DD') AS day, count(*) AS count
        FROM tickets WHERE organization_id = ${organizationId}::uuid AND resolved_at >= ${since} ${teamSql}
        GROUP BY 1`,
      // First response: tickets created in the period whose deadline has passed or that were answered.
      db.$queryRaw<{ measured: bigint; met: bigint; avg_minutes: number | null }[]>`
        SELECT count(*) AS measured,
               count(*) FILTER (WHERE first_responded_at IS NOT NULL AND first_responded_at <= first_response_due_at) AS met,
               avg(EXTRACT(EPOCH FROM (first_responded_at - created_at)) / 60) FILTER (WHERE first_responded_at IS NOT NULL) AS avg_minutes
        FROM tickets
        WHERE organization_id = ${organizationId}::uuid AND created_at >= ${since} ${teamSql}
          AND first_response_due_at IS NOT NULL AND (first_responded_at IS NOT NULL OR first_response_due_at < now())`,
      db.$queryRaw<{ measured: bigint; met: bigint; avg_minutes: number | null }[]>`
        SELECT count(*) AS measured,
               count(*) FILTER (WHERE resolved_at <= resolution_due_at) AS met,
               avg(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 60) AS avg_minutes
        FROM tickets
        WHERE organization_id = ${organizationId}::uuid AND resolved_at >= ${since} AND resolution_due_at IS NOT NULL ${teamSql}`,
      db.$queryRaw<{ membership_id: string; name: string; open: bigint; resolved: bigint; breached: bigint }[]>`
        SELECT m.id AS membership_id, u.name,
               count(t.id) FILTER (WHERE t.status IN ('OPEN','IN_PROGRESS','PENDING','ON_HOLD')) AS open,
               count(t.id) FILTER (WHERE t.resolved_at >= ${since}) AS resolved,
               count(t.id) FILTER (WHERE t.status IN ('OPEN','IN_PROGRESS','PENDING','ON_HOLD') AND (t.first_response_breached OR t.resolution_breached)) AS breached
        FROM memberships m
        JOIN users u ON u.id = m.user_id
        LEFT JOIN tickets t ON t.assignee_membership_id = m.id AND t.organization_id = m.organization_id ${q.teamId ? Prisma.sql`AND t.team_id = ${q.teamId}::uuid` : Prisma.empty}
        WHERE m.organization_id = ${organizationId}::uuid AND m.role <> 'CUSTOMER' AND m.status = 'ACTIVE'
        GROUP BY m.id, u.name
        ORDER BY open DESC, u.name`,
      db.$queryRaw<{ team_id: string; name: string; open: bigint }[]>`
        SELECT tm.id AS team_id, tm.name, count(t.id) FILTER (WHERE t.status IN ('OPEN','IN_PROGRESS','PENDING','ON_HOLD')) AS open
        FROM teams tm LEFT JOIN tickets t ON t.team_id = tm.id AND t.organization_id = tm.organization_id
        WHERE tm.organization_id = ${organizationId}::uuid
        GROUP BY tm.id, tm.name ORDER BY tm.name`,
    ]);

    // Continuous day series (days with no tickets show 0), in the org's time zone.
    const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: org.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    const series = Array.from({ length: q.days }, (_, i) => fmt.format(new Date(now.getTime() - (q.days - 1 - i) * 86_400_000)));
    const createdMap = new Map(created.map((r) => [r.day, Number(r.count)]));
    const resolvedMap = new Map(resolved.map((r) => [r.day, Number(r.count)]));
    const pct = (met: bigint, measured: bigint) => (Number(measured) ? Math.round((Number(met) / Number(measured)) * 1000) / 10 : null);
    const fr = frStats[0]!;
    const rs = resStats[0]!;

    return {
      periodDays: q.days,
      timezone: org.timezone,
      totals: {
        created: createdCount,
        resolved: resolvedCount,
        open: byStatus.filter((s) => (OPEN_STATES as readonly string[]).includes(s.status)).reduce((a, s) => a + s._count._all, 0),
        unassignedOpen,
      },
      byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
      openByPriority: Object.fromEntries(openByPriority.map((p) => [p.priority, p._count._all])),
      daily: series.map((day) => ({ day, created: createdMap.get(day) ?? 0, resolved: resolvedMap.get(day) ?? 0 })),
      sla: {
        firstResponse: { measured: Number(fr.measured), met: Number(fr.met), compliancePct: pct(fr.met, fr.measured), avgMinutes: fr.avg_minutes === null ? null : Math.round(Number(fr.avg_minutes)) },
        resolution: { measured: Number(rs.measured), met: Number(rs.met), compliancePct: pct(rs.met, rs.measured), avgMinutes: rs.avg_minutes === null ? null : Math.round(Number(rs.avg_minutes)) },
      },
      agents: agents.map((a) => ({ membershipId: a.membership_id, name: a.name, open: Number(a.open), resolved: Number(a.resolved), breachedOpen: Number(a.breached) })),
      teams: teams.map((t) => ({ teamId: t.team_id, name: t.name, open: Number(t.open) })),
    };
  }
}
