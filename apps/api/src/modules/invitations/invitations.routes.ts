import { createInvitationSchema, invitationTokenSchema } from '@carebridge/shared';
import { Router } from 'express';
import type { AppContext } from '../../context';
import { idParam } from '../../lib/validation';
import { requireAuth } from '../../middleware/authenticate';
import { actorOf, requirePermission } from '../../middleware/org-context';
import { authRateLimit } from '../../middleware/rate-limit';
import { validateBody } from '../../middleware/validate';
import { InvitationsService } from './invitations.service';

const invitationId = (v: unknown) => idParam(v, 'INVITATION_NOT_FOUND', 'Invitation not found');

/** /api/orgs/:orgId/invitations — managing invitations (admins and managers). */
export function invitationsOrgRoutes(ctx: AppContext): Router {
  const router = Router({ mergeParams: true });
  const invitations = new InvitationsService(ctx);
  router.use(requirePermission('invitations.manage'));

  router.get('/', async (req, res) => {
    res.json({ invitations: await invitations.list(req.membership!.organizationId) });
  });

  router.post('/', validateBody(createInvitationSchema), async (req, res) => {
    res.status(201).json({ invitation: await invitations.create(actorOf(req), req.body) });
  });

  router.post('/:invitationId/resend', async (req, res) => {
    res.json({ invitation: await invitations.resend(actorOf(req), invitationId(req.params.invitationId)) });
  });

  router.delete('/:invitationId', async (req, res) => {
    await invitations.revoke(actorOf(req), invitationId(req.params.invitationId));
    res.status(204).end();
  });

  return router;
}

/** /api/invitations — used by the person who received the invitation. */
export function invitationsPublicRoutes(ctx: AppContext): Router {
  const router = Router();
  const invitations = new InvitationsService(ctx);
  // The token travels in the JSON body, not the URL, so it never appears in access logs.
  const limiter = authRateLimit({ windowMs: 15 * 60 * 1000, limit: 30, enabled: ctx.env.NODE_ENV !== 'test' });

  router.post('/preview', limiter, validateBody(invitationTokenSchema), async (req, res) => {
    res.json({ invitation: await invitations.preview(req.body.token) });
  });

  router.post('/accept', requireAuth, validateBody(invitationTokenSchema), async (req, res) => {
    res.json({ organization: await invitations.accept(req.auth!.user, req.body.token) });
  });

  return router;
}
