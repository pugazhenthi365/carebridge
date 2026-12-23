import { businessHoursSchema, holidaySchema, updateSlaPoliciesSchema } from '@carebridge/shared';
import { Router } from 'express';
import type { AppContext } from '../../context';
import { idParam } from '../../lib/validation';
import { requirePermission } from '../../middleware/org-context';
import { validateBody } from '../../middleware/validate';
import { SlaService } from './sla.service';

/** /api/orgs/:orgId/settings/sla — staff may read, admins may change. */
export function slaRoutes(ctx: AppContext): Router {
  const router = Router({ mergeParams: true });
  const sla = new SlaService(ctx);
  const org = (req: { membership?: { organizationId: string } }) => req.membership!.organizationId;

  router.get('/', requirePermission('settings.read'), async (req, res) => {
    res.json({ settings: await sla.getSettings(org(req)) });
  });
  router.put('/policies', requirePermission('settings.manage'), validateBody(updateSlaPoliciesSchema), async (req, res) => {
    res.json({ settings: await sla.updatePolicies(org(req), req.auth!.user.id, req.body, req.ip) });
  });
  router.put('/business-hours', requirePermission('settings.manage'), validateBody(businessHoursSchema), async (req, res) => {
    res.json({ settings: await sla.updateBusinessHours(org(req), req.auth!.user.id, req.body, req.ip) });
  });
  router.post('/holidays', requirePermission('settings.manage'), validateBody(holidaySchema), async (req, res) => {
    res.status(201).json({ settings: await sla.addHoliday(org(req), req.auth!.user.id, req.body, req.ip) });
  });
  router.delete('/holidays/:holidayId', requirePermission('settings.manage'), async (req, res) => {
    const id = idParam(req.params.holidayId, 'HOLIDAY_NOT_FOUND', 'Holiday not found');
    res.json({ settings: await sla.removeHoliday(org(req), req.auth!.user.id, id, req.ip) });
  });
  return router;
}
