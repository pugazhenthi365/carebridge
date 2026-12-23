import { hostname } from 'node:os';
import type { Prisma, PrismaClient } from '../generated/prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

/** Job types and their payloads. */
export interface JobPayloads {
  'email.send': { to: string; subject: string; text: string; html: string };
}
export type JobType = keyof JobPayloads;

export interface ClaimedJob {
  id: string;
  seq: bigint;
  run_at: Date;
  type: string;
  payload: unknown;
  attempts: number;
  max_attempts: number;
}

/**
 * Adds a job. Pass the transaction client of the business change so the job
 * exists only if that change commits (transactional outbox): a reply is never
 * emailed if saving the reply failed, and a saved reply is never left without
 * its email job.
 */
export async function enqueue<T extends JobType>(
  db: Db,
  type: T,
  payload: JobPayloads[T],
  opts: { organizationId?: string; runAt?: Date; maxAttempts?: number } = {},
): Promise<void> {
  await db.job.create({
    data: {
      type,
      payload: payload as unknown as Prisma.InputJsonValue,
      organizationId: opts.organizationId ?? null,
      ...(opts.runAt && { runAt: opts.runAt }), // default: database now()
      maxAttempts: opts.maxAttempts ?? 5,
    },
  });
}

export const workerId = () => `${hostname()}:${process.pid}`;

/**
 * Claims up to `limit` due jobs. FOR UPDATE SKIP LOCKED lets several worker
 * processes poll the same table: each row is locked by exactly one claimer and
 * the others skip it instead of waiting, so no job runs twice concurrently.
 */
export async function claimJobs(db: PrismaClient, limit: number, worker: string): Promise<ClaimedJob[]> {
  const rows = await db.$queryRaw<ClaimedJob[]>`
    UPDATE jobs SET status = 'RUNNING', locked_at = now(), locked_by = ${worker}, attempts = attempts + 1
    WHERE id IN (
      SELECT id FROM jobs
      WHERE status = 'PENDING' AND run_at <= now()
      ORDER BY run_at, seq
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, seq, run_at, type, payload, attempts, max_attempts`;
  // UPDATE ... RETURNING does not preserve the subquery's order: sort explicitly
  // so jobs run in the order they were created.
  return rows.sort((a, b) => a.run_at.getTime() - b.run_at.getTime() || (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0));
}

export async function completeJob(db: PrismaClient, id: string): Promise<void> {
  await db.job.update({ where: { id }, data: { status: 'SUCCEEDED', completedAt: new Date(), lockedAt: null, lastError: null } });
}

/** Exponential back-off: 30 s, 2 min, 8 min, 32 min ... capped at 1 hour. */
export function retryDelayMs(attempts: number): number {
  return Math.min(30_000 * 4 ** (attempts - 1), 3_600_000);
}

/** Schedules a retry, or marks the job DEAD after its last attempt. */
export async function failJob(db: PrismaClient, job: ClaimedJob, error: unknown): Promise<'retry' | 'dead'> {
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 2000);
  const dead = job.attempts >= job.max_attempts;
  await db.job.update({
    where: { id: job.id },
    data: dead
      ? { status: 'DEAD', lastError: message, lockedAt: null, completedAt: new Date() }
      : { status: 'PENDING', lastError: message, lockedAt: null, runAt: new Date(Date.now() + retryDelayMs(job.attempts)) },
  });
  return dead ? 'dead' : 'retry';
}

/** A worker that crashed mid-job leaves it RUNNING; put such jobs back after a timeout. */
export async function releaseStaleJobs(db: PrismaClient, olderThanMs = 10 * 60_000): Promise<number> {
  const { count } = await db.job.updateMany({
    where: { status: 'RUNNING', lockedAt: { lt: new Date(Date.now() - olderThanMs) } },
    data: { status: 'PENDING', lockedAt: null, lockedBy: null },
  });
  return count;
}

/** Keeps the table small: finished jobs older than the retention period are removed. */
export async function purgeFinishedJobs(db: PrismaClient, olderThanDays = 14): Promise<number> {
  const { count } = await db.job.deleteMany({
    where: { status: 'SUCCEEDED', completedAt: { lt: new Date(Date.now() - olderThanDays * 86_400_000) } },
  });
  return count;
}
