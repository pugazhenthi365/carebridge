import type { AppContext } from '../context';
import { SessionService } from '../modules/auth/session.service';
import { claimJobs, completeJob, failJob, purgeFinishedJobs, releaseStaleJobs, workerId, type JobPayloads } from './queue';
import { runSlaCheck } from './sla-monitor';

type Handler = (payload: unknown, ctx: AppContext) => Promise<void>;

/** Job type -> handler. Unknown types fail (and end up DEAD) rather than being silently dropped. */
export const handlers: Record<string, Handler> = {
  'email.send': async (payload, ctx) => {
    await ctx.mailer.send(payload as JobPayloads['email.send']);
  },
};

export interface RuntimeOptions {
  pollIntervalMs?: number;
  batchSize?: number;
  slaIntervalMs?: number;
  housekeepingIntervalMs?: number;
}

/**
 * The background worker loop: claim due jobs, run them, record the outcome;
 * every minute run the SLA monitor; every hour release stuck jobs, purge old
 * ones and delete expired sessions. Used by apps/worker, and optionally inside
 * the API process (RUN_WORKER_IN_PROCESS) on hosting plans without workers.
 */
export class WorkerRuntime {
  private stopping = false;
  private loop?: Promise<void>;
  private readonly id = workerId();
  private lastSla = 0;
  private lastHousekeeping = 0;

  constructor(private readonly ctx: AppContext, private readonly opts: RuntimeOptions = {}) {}

  /** Processes every due job once (also used directly by tests). */
  async drain(): Promise<{ succeeded: number; failed: number }> {
    let succeeded = 0;
    let failed = 0;
    for (;;) {
      const jobs = await claimJobs(this.ctx.prisma, this.opts.batchSize ?? 10, this.id);
      if (jobs.length === 0) break;
      for (const job of jobs) {
        try {
          const handler = handlers[job.type];
          if (!handler) throw new Error(`No handler for job type "${job.type}"`);
          await handler(job.payload, this.ctx);
          await completeJob(this.ctx.prisma, job.id);
          succeeded++;
        } catch (err) {
          const outcome = await failJob(this.ctx.prisma, job, err);
          this.ctx.logger.warn({ jobId: job.id, type: job.type, attempt: job.attempts, outcome, err }, 'Job failed');
          failed++;
        }
      }
    }
    return { succeeded, failed };
  }

  async tick(now = Date.now()): Promise<void> {
    await this.drain();
    if (now - this.lastSla >= (this.opts.slaIntervalMs ?? 60_000)) {
      this.lastSla = now;
      const r = await runSlaCheck(this.ctx);
      if (r.firstResponse || r.resolution) this.ctx.logger.info(r, 'SLA breaches recorded');
    }
    if (now - this.lastHousekeeping >= (this.opts.housekeepingIntervalMs ?? 3_600_000)) {
      this.lastHousekeeping = now;
      const released = await releaseStaleJobs(this.ctx.prisma);
      const purged = await purgeFinishedJobs(this.ctx.prisma);
      const sessions = await new SessionService(this.ctx).deleteExpired();
      this.ctx.logger.info({ released, purged, sessions }, 'Housekeeping done');
    }
  }

  start(): void {
    if (this.loop) return;
    this.ctx.logger.info({ worker: this.id }, 'Worker runtime started');
    this.loop = (async () => {
      while (!this.stopping) {
        try {
          await this.tick();
        } catch (err) {
          this.ctx.logger.error({ err }, 'Worker tick failed');
        }
        await new Promise((r) => setTimeout(r, this.opts.pollIntervalMs ?? 5_000));
      }
    })();
  }

  /** Stops after the current tick finishes (graceful shutdown). */
  async stop(): Promise<void> {
    this.stopping = true;
    await this.loop;
  }
}
