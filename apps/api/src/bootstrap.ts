import { loadEnv, type Env } from './config/env';
import type { AppContext } from './context';
import { createLogger } from './lib/logger';
import { ConsoleMailer, FileMailer, SmtpMailer, type Mailer } from './lib/mailer';
import { createPrismaClient } from './lib/prisma';
import { DatabaseAttachmentStorage } from './lib/storage';

/** Builds the shared application context for both the API server and the worker. */
export function createContext(env: Env = loadEnv()): AppContext {
  const logger = createLogger(env.LOG_LEVEL);
  if (env.NODE_ENV === 'production' && env.MAIL_OUTBOX_DIR) {
    throw new Error('MAIL_OUTBOX_DIR is a development/test setting and must not be set in production');
  }
  let mailer: Mailer;
  if (env.SMTP_HOST) {
    mailer = new SmtpMailer({ host: env.SMTP_HOST, port: env.SMTP_PORT, user: env.SMTP_USER, pass: env.SMTP_PASS }, env.EMAIL_FROM);
  } else if (env.MAIL_OUTBOX_DIR) {
    mailer = new FileMailer(env.MAIL_OUTBOX_DIR);
  } else {
    if (env.NODE_ENV === 'production') logger.warn('SMTP_HOST is not set: emails will only be written to the log');
    mailer = new ConsoleMailer(logger);
  }
  return { env, prisma: createPrismaClient(env.DATABASE_URL), mailer, logger, storage: new DatabaseAttachmentStorage() };
}
