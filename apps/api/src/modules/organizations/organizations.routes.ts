import { createOrganizationSchema, updateOrganizationSchema } from '@carebridge/shared';
import { Router } from 'express';
import type { AppContext } from '../../context';
import { requireAuth, requireVerifiedEmail } from '../../middleware/authenticate';
import { orgContext, requirePermission } from '../../middleware/org-context';
import { validateBody } from '../../middleware/validate';
import { customersRoutes } from '../customers/customers.routes';
import { invitationsOrgRoutes } from '../invitations/invitations.routes';
import { membersRoutes } from '../members/members.routes';
import { teamsRoutes } from '../teams/teams.routes';
import { ticketsRoutes } from '../tickets/tickets.routes';
import { analyticsRoutes, auditRoutes } from '../analytics/analytics.routes';
import { notificationsRoutes } from '../notifications/notifications.routes';
import { slaRoutes } from '../sla/sla.routes';
import { OrganizationService } from './organizations.service';

/**
 * /api/orgs
 *   POST /            create organization (caller becomes ADMIN)
 *   GET  /            organizations the caller belongs to
 *   /:orgId/...       tenant-scoped routes; orgContext resolves the membership first
 */
export function organizationsRoutes(ctx: AppContext): Router {
  const router = Router();
  const orgs = new OrganizationService(ctx);

  router.use(requireAuth);

  router.post('/', requireVerifiedEmail, validateBody(createOrganizationSchema), async (req, res) => {
    res.status(201).json({ organization: await orgs.create(req.auth!.user.id, req.body) });
  });

  router.get('/', async (req, res) => {
    res.json({ organizations: await orgs.listForUser(req.auth!.user.id) });
  });

  const scoped = Router({ mergeParams: true });
  router.use('/:orgId', orgContext(ctx), scoped);

  scoped.get('/', requirePermission('org.read'), async (req, res) => {
    res.json({ organization: await orgs.get(req.membership!.organizationId, req.membership!.role) });
  });

  scoped.patch('/', requirePermission('org.update'), validateBody(updateOrganizationSchema), async (req, res) => {
    res.json({ organization: await orgs.update(req.membership!.organizationId, req.membership!.role, req.body, { actorId: req.auth!.user.id, ip: req.ip }) });
  });

  scoped.use('/members', membersRoutes(ctx));
  scoped.use('/invitations', invitationsOrgRoutes(ctx));
  scoped.use('/teams', teamsRoutes(ctx));
  scoped.use('/customers', customersRoutes(ctx));
  scoped.use('/tickets', ticketsRoutes(ctx));
  scoped.use('/settings/sla', slaRoutes(ctx));
  scoped.use('/notifications', notificationsRoutes(ctx));
  scoped.use('/analytics', analyticsRoutes(ctx));
  scoped.use('/audit-logs', auditRoutes(ctx));

  return router;
}
