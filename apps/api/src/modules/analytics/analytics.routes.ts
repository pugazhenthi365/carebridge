import { analyticsQuerySchema, auditQuerySchema } from '@carebridge/shared';
import { Router } from 'express';
import type { AppContext } from '../../context';
import { parseQuery } from '../../lib/validation';
import { requirePermission } from '../../middleware/org-context';
import { AnalyticsService } from './analytics.service';

/** /api/orgs/:orgId/analytics */
export function analyticsRoutes(ctx: AppContext): Router {
  const router = Router({ mergeParams: true });
  const analytics = new AnalyticsService(ctx);
  router.get('/overview', requirePermission('analytics.read'), async (req, res) => {
    res.json({ overview: await analytics.overview(req.membership!.organizationId, parseQuery(analyticsQuerySchema, req.query)) });
  });
  return router;
}

/** /api/orgs/:orgId/audit-logs — read-only, newest first. */
export function auditRoutes(ctx: AppContext): Router {
  const router = Router({ mergeParams: true });
  router.get('/', requirePermission('audit.read'), async (req, res) => {
    const q = parseQuery(auditQuerySchema, req.query);
    const where = { organizationId: req.membership!.organizationId, ...(q.action && { action: { startsWith: q.action } }) };
    const [total, rows] = await ctx.prisma.$transaction([
      ctx.prisma.auditLog.count({ where }),
      ctx.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { actor: { select: { name: true, email: true } } },
      }),
    ]);
    res.json({
      items: rows.map((r) => ({
        id: r.id,
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        metadata: r.metadata,
        actor: r.actor ? { name: r.actor.name, email: r.actor.email } : null,
        ipAddress: r.ipAddress,
        createdAt: r.createdAt.toISOString(),
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    });
  });
  return router;
}
