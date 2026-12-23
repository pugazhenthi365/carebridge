import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { allowedOrigins } from './config/env';
import type { AppContext } from './context';
import { authenticate } from './middleware/authenticate';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { originCheck } from './middleware/origin-check';
import { authRoutes } from './modules/auth/auth.routes';
import { healthRoutes } from './modules/health/health.routes';
import { invitationsPublicRoutes } from './modules/invitations/invitations.routes';
import { organizationsRoutes } from './modules/organizations/organizations.routes';
import { portalRoutes } from './modules/portal/portal.routes';

/**
 * Builds the Express app from an injected context. No side effects (no
 * listen(), no DB connect) so tests can create an app per test file.
 */
export function createApp(ctx: AppContext): Express {
  const app = express();
  const origins = allowedOrigins(ctx.env);

  app.disable('x-powered-by');
  if (ctx.env.TRUST_PROXY) app.set('trust proxy', ctx.env.TRUST_PROXY); // number of proxy hops (Render = 1, Vercel rewrite + Render = 2)

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || origins.includes(origin)),
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(originCheck(origins));
  app.use(authenticate(ctx));

  app.use('/api/health', healthRoutes(ctx));
  app.use('/api/auth', authRoutes(ctx));
  app.use('/api/orgs', organizationsRoutes(ctx));
  app.use('/api/invitations', invitationsPublicRoutes(ctx));
  app.use('/api/portal', portalRoutes(ctx));

  app.use(notFoundHandler);
  app.use(errorHandler(ctx.logger));
  return app;
}
