import type { Env } from './config/env';
import type { Logger } from './lib/logger';
import type { Mailer } from './lib/mailer';
import type { AttachmentStorage } from './lib/storage';
import type { PrismaClient } from './lib/prisma';

/**
 * Everything a request handler needs, created once in server.ts and passed in
 * explicitly. Tests build their own context (test database, in-memory mailer),
 * which is why the app uses dependency injection instead of module singletons.
 */
export interface AppContext {
  env: Env;
  prisma: PrismaClient;
  mailer: Mailer;
  logger: Logger;
  /** Attachment byte storage (Phase 3). */
  storage: AttachmentStorage;
}
