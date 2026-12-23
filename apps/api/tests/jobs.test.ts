import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AppContext } from '../src/context';
import { claimJobs, enqueue, releaseStaleJobs, retryDelayMs } from '../src/jobs/queue';
import { WorkerRuntime } from '../src/jobs/runtime';
import type { EmailMessage, Mailer } from '../src/lib/mailer';
import { addMember, createHarness, createOrg, resetDatabase, type TestHarness } from './helpers';

let h: TestHarness;
beforeAll(() => {
  h = createHarness();
});
beforeEach(async () => {
  await resetDatabase(h.ctx);
  h.mailer.clear();
});
afterAll(async () => {
  await h.ctx.prisma.$disconnect();
});

const email = (i: number) => ({ to: `user${i}@x.io`, subject: `S${i}`, text: 't', html: '<p>t</p>' });

describe('PostgreSQL job queue', () => {
  it('runs enqueued jobs and marks them succeeded', async () => {
    await enqueue(h.ctx.prisma, 'email.send', email(1));
    const r = await new WorkerRuntime(h.ctx).drain();
    expect(r).toEqual({ succeeded: 1, failed: 0 });
    expect(h.mailer.sent.map((m) => m.to)).toEqual(['user1@x.io']);
    expect(await h.ctx.prisma.job.findFirstOrThrow()).toMatchObject({ status: 'SUCCEEDED', attempts: 1 });
  });

  it('two workers draining concurrently process every job exactly once (SKIP LOCKED)', async () => {
    for (let i = 0; i < 30; i++) await enqueue(h.ctx.prisma, 'email.send', email(i));
    const [a, b] = await Promise.all([new WorkerRuntime(h.ctx, { batchSize: 3 }).drain(), new WorkerRuntime(h.ctx, { batchSize: 3 }).drain()]);
    expect(a.succeeded + b.succeeded).toBe(30);
    const recipients = h.mailer.sent.map((m) => m.to);
    expect(new Set(recipients).size).toBe(30);
    expect(recipients).toHaveLength(30);
  });

  it('does not run jobs scheduled for the future', async () => {
    await enqueue(h.ctx.prisma, 'email.send', email(1), { runAt: new Date(Date.now() + 60_000) });
    expect((await new WorkerRuntime(h.ctx).drain()).succeeded).toBe(0);
  });

  it('retries failures with back-off and marks the job DEAD after the last attempt', async () => {
    let calls = 0;
    const failing: Mailer = {
      async send(_m: EmailMessage) {
        calls++;
        throw new Error('SMTP down');
      },
    };
    const ctx: AppContext = { ...h.ctx, mailer: failing };
    await enqueue(h.ctx.prisma, 'email.send', email(1), { maxAttempts: 3 });
    const runtime = new WorkerRuntime(ctx);

    await runtime.drain();
    let job = await h.ctx.prisma.job.findFirstOrThrow();
    expect(job).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'SMTP down' });
    expect(job.runAt.getTime()).toBeGreaterThan(Date.now() + 25_000); // ~30 s back-off

    for (let attempt = 2; attempt <= 3; attempt++) {
      await h.ctx.prisma.job.update({ where: { id: job.id }, data: { runAt: new Date() } }); // fast-forward
      await runtime.drain();
    }
    job = await h.ctx.prisma.job.findFirstOrThrow();
    expect(job).toMatchObject({ status: 'DEAD', attempts: 3 });
    expect(calls).toBe(3);
    expect(retryDelayMs(1)).toBe(30_000);
    expect(retryDelayMs(2)).toBe(120_000);
    expect(retryDelayMs(10)).toBe(3_600_000);
  });

  it('fails unknown job types instead of dropping them silently', async () => {
    await h.ctx.prisma.job.create({ data: { type: 'unknown.type', payload: {}, maxAttempts: 1 } });
    await new WorkerRuntime(h.ctx).drain();
    expect(await h.ctx.prisma.job.findFirstOrThrow()).toMatchObject({ status: 'DEAD', lastError: 'No handler for job type "unknown.type"' });
  });

  it('releases jobs left RUNNING by a crashed worker', async () => {
    await enqueue(h.ctx.prisma, 'email.send', email(1));
    await claimJobs(h.ctx.prisma, 10, 'crashed-worker');
    await h.ctx.prisma.job.updateMany({ data: { lockedAt: new Date(Date.now() - 11 * 60_000) } });
    expect(await releaseStaleJobs(h.ctx.prisma)).toBe(1);
    expect((await new WorkerRuntime(h.ctx).drain()).succeeded).toBe(1);
  });

  it('is transactional with the business change: a failed ticket creation leaves no email job', async () => {
    const { org } = await createOrg(h, 'admin@acme.io');
    const customer = await addMember(h, org.id, 'buyer@client.com', 'CUSTOMER');
    await customer.agent
      .post(`/api/orgs/${org.id}/tickets`)
      .field('subject', 'Bad upload')
      .field('body', 'x')
      .attach('files', Buffer.from('<script>'), 'evil.png')
      .expect(415);
    expect(await h.ctx.prisma.job.count()).toBe(0);
    await customer.agent.post(`/api/orgs/${org.id}/tickets`).send({ subject: 'Good one', body: 'x' }).expect(201);
    expect(await h.ctx.prisma.job.count()).toBe(1);
  });
});
