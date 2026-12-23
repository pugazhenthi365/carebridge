import { Router } from 'express';
import type { AppContext } from '../../context';
import { AppError } from '../../lib/errors';
import { requireAuth } from '../../middleware/authenticate';
import { PortalService } from './portal.service';

/** /api/portal/:slug — the customer-facing entry point of an organization. */
export function portalRoutes(ctx: AppContext): Router {
  const router = Router();
  const portal = new PortalService(ctx);
  const slugParam = (v: unknown): string => {
    if (typeof v !== 'string' || !/^[a-z0-9-]{1,60}$/i.test(v)) throw new AppError(404, 'ORG_NOT_FOUND', 'Organization not found');
    return v;
  };

  router.get('/:slug', async (req, res) => {
    res.json({ organization: await portal.info(slugParam(req.params.slug)) });
  });

  router.post('/:slug/join', requireAuth, async (req, res) => {
    res.status(201).json({ organization: await portal.join(req.auth!.user, slugParam(req.params.slug)) });
  });

  return router;
}
