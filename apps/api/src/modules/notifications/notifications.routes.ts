import { notificationsQuerySchema } from '@carebridge/shared';
import { Router } from 'express';
import type { AppContext } from '../../context';
import { idParam, parseQuery } from '../../lib/validation';
import { requirePermission } from '../../middleware/org-context';
import { NotificationsService } from './notifications.service';

/** /api/orgs/:orgId/notifications — the caller's own staff notifications. */
export function notificationsRoutes(ctx: AppContext): Router {
  const router = Router({ mergeParams: true });
  const notifications = new NotificationsService(ctx);
  router.use(requirePermission('notifications.use'));

  router.get('/', async (req, res) => {
    const q = parseQuery(notificationsQuerySchema, req.query);
    res.json(await notifications.list(req.auth!.user.id, req.membership!.organizationId, q));
  });
  router.post('/read-all', async (req, res) => {
    res.json({ updated: await notifications.markAllRead(req.auth!.user.id, req.membership!.organizationId) });
  });
  router.post('/:notificationId/read', async (req, res) => {
    const id = idParam(req.params.notificationId, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
    await notifications.markRead(req.auth!.user.id, req.membership!.organizationId, id);
    res.status(204).end();
  });
  return router;
}
