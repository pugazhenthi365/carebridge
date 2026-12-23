import { createContext, WorkerRuntime } from '@carebridge/api/worker';
import { loadConfig } from './config';

/**
 * CareBridge background worker.
 *
 * Runs the job runtime exported by @carebridge/api: claims jobs from the
 * PostgreSQL `jobs` table with SELECT ... FOR UPDATE SKIP LOCKED (emails with
 * retries and back-off), runs the SLA breach monitor every minute and hourly
 * housekeeping (stale-job release, job purge, expired sessions).
 * Several worker processes can run at once safely.
 */
const config = loadConfig();
const ctx = createContext();
const runtime = new WorkerRuntime(ctx, { pollIntervalMs: config.WORKER_POLL_INTERVAL_MS });

runtime.start();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    ctx.logger.info(`${signal} received, finishing current tick`);
    await runtime.stop();
    await ctx.prisma.$disconnect();
    process.exit(0);
  });
}
