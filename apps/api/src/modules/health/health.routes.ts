import { Router } from 'express';
import type { AppContext } from '../../context';

/** Liveness + database readiness. Render's health check points at /api/health. */
export function healthRoutes(ctx: AppContext): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    try {
      await ctx.prisma.$queryRaw`SELECT 1`;
      res.json({ status: 'ok', database: 'ok', time: new Date().toISOString() });
    } catch (err) {
      ctx.logger.error({ err }, 'Health check: database unreachable');
      res.status(503).json({ status: 'degraded', database: 'unreachable', time: new Date().toISOString() });
    }
  });
  return router;
}
