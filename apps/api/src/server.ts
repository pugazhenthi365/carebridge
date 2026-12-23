import { createApp } from './app';
import { createContext } from './bootstrap';
import { WorkerRuntime } from './jobs/runtime';

const ctx = createContext();
const { env, logger, prisma } = ctx;
const app = createApp(ctx);

// Hosting plans without a separate worker service (e.g. Render free) can run
// the job loop inside the API process. Safe alongside a real worker too:
// jobs are claimed with SKIP LOCKED and SLA breaches are flagged conditionally.
const runtime = env.RUN_WORKER_IN_PROCESS ? new WorkerRuntime(ctx) : null;

const server = app.listen(env.PORT, () => {
  logger.info(`CareBridge API listening on http://localhost:${env.PORT}`);
  runtime?.start();
});

async function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down`);
  server.close(async () => {
    await runtime?.stop();
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
