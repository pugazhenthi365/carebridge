import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WorkerRuntime } from '../src/jobs/runtime';
import { notifyStaff } from '../src/modules/notifications/notifications.service';
import { addMember, createHarness, createOrg, resetDatabase, type TestHarness } from './helpers';

/**
 * Notifications must respect conversation visibility:
 *  - customers are emailed about PUBLIC activity only, with public content only;
 *  - internal notes trigger staff in-app notifications only;
 *  - customers never receive in-app notifications.
 */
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

const SECRET = 'INTERNAL: refund approved only if they threaten to churn';

async function setup() {
  const { agent: admin, org } = await createOrg(h, 'admin@acme.io', 'Acme');
  const manager = await addMember(h, org.id, 'manager@acme.io', 'MANAGER');
  const lead = await addMember(h, org.id, 'lead@acme.io', 'TEAM_LEAD');
  const agent = await addMember(h, org.id, 'agent@acme.io', 'AGENT');
  const agent2 = await addMember(h, org.id, 'agent2@acme.io', 'AGENT');
  const customer = await addMember(h, org.id, 'buyer@client.com', 'CUSTOMER');
  const base = `/api/orgs/${org.id}`;
  const drain = () => new WorkerRuntime(h.ctx).drain();
  return { admin, manager, lead, agent, agent2, customer, org, base, drain };
}

const notificationsOf = async (email: string) =>
  h.ctx.prisma.notification.findMany({ where: { user: { email } }, orderBy: { createdAt: 'asc' } });

describe('customer email notifications (via background jobs)', () => {
  it('confirms a new ticket, emails public staff replies, and the resolution', async () => {
    const s = await setup();
    const t = (await s.customer.agent.post(`${s.base}/tickets`).send({ subject: 'Invoice wrong', body: 'Charged twice' }).expect(201)).body.ticket;
    await s.agent.agent.post(`${s.base}/tickets/${t.id}/messages`).send({ body: 'We have refunded the duplicate charge.', status: 'RESOLVED' }).expect(201);
    expect(h.mailer.sent).toHaveLength(0); // nothing is sent inside the request
    expect(await s.drain()).toEqual({ succeeded: 3, failed: 0 });

    const mails = h.mailer.sent.filter((m) => m.to === 'buyer@client.com');
    expect(mails.map((m) => m.subject)).toEqual([
      '[Acme] We received your request #1: Invoice wrong',
      '[Acme] Re: #1 Invoice wrong',
      '[Acme] #1 is now Resolved',
    ]);
    expect(mails[1]!.text).toContain('We have refunded the duplicate charge.');
    expect(mails[1]!.text).toContain(`http://localhost:5173/app/o/${s.org.id}/tickets/${t.id}`);
  });

  it('internal notes never produce a customer email, and no email ever contains note text', async () => {
    const s = await setup();
    const t = (await s.customer.agent.post(`${s.base}/tickets`).send({ subject: 'Refund?', body: 'Please refund' }).expect(201)).body.ticket;
    const jobsBefore = await h.ctx.prisma.job.count();
    await s.agent.agent.post(`${s.base}/tickets/${t.id}/messages`).send({ type: 'INTERNAL_NOTE', body: SECRET }).expect(201);
    expect(await h.ctx.prisma.job.count()).toBe(jobsBefore);

    await s.agent.agent.post(`${s.base}/tickets/${t.id}/messages`).send({ body: 'We are reviewing your request.' }).expect(201);
    await s.drain();
    for (const m of h.mailer.sent) {
      expect(m.text).not.toContain(SECRET);
      expect(m.html).not.toContain('churn');
    }
    const jobs = await h.ctx.prisma.job.findMany();
    expect(JSON.stringify(jobs.map((j) => j.payload))).not.toContain(SECRET);
  });

  it('a note added together with a status change still sends only the status email (no note content)', async () => {
    const s = await setup();
    const t = (await s.customer.agent.post(`${s.base}/tickets`).send({ subject: 'Access', body: 'x' }).expect(201)).body.ticket;
    await s.agent.agent.patch(`${s.base}/tickets/${t.id}`).send({ status: 'RESOLVED' }).expect(200);
    await s.agent.agent.post(`${s.base}/tickets/${t.id}/messages`).send({ type: 'INTERNAL_NOTE', body: SECRET }).expect(201);
    await s.drain();
    expect(h.mailer.sent.map((m) => m.subject)).toEqual(['[Acme] We received your request #1: Access', '[Acme] #1 is now Resolved']);
    expect(JSON.stringify(h.mailer.sent)).not.toContain(SECRET);
  });

  it('staff-opened tickets email the customer the first (public) message', async () => {
    const s = await setup();
    const c = (await s.agent.agent.post(`${s.base}/customers`).send({ name: 'Phone Caller', email: 'caller@x.io' }).expect(201)).body.customer;
    await s.agent.agent.post(`${s.base}/tickets`).send({ subject: 'Your call today', body: 'As discussed on the phone…', customerId: c.id }).expect(201);
    await s.drain();
    expect(h.mailer.sent).toEqual([expect.objectContaining({ to: 'caller@x.io', subject: '[Acme] Ticket #1 opened for you: Your call today' })]);
  });
});

describe('staff in-app notifications', () => {
  it('a new customer ticket notifies admins, managers and team leads — not agents, not the customer', async () => {
    const s = await setup();
    await s.customer.agent.post(`${s.base}/tickets`).send({ subject: 'Hello', body: 'Need help' }).expect(201);
    const recipients = (await h.ctx.prisma.notification.findMany({ include: { user: true } })).map((n) => n.user.email).sort();
    expect(recipients).toEqual(['admin@acme.io', 'lead@acme.io', 'manager@acme.io']);
  });

  it('assignment, customer replies and internal notes notify the right staff member', async () => {
    const s = await setup();
    const t = (await s.customer.agent.post(`${s.base}/tickets`).send({ subject: 'Hello', body: 'x' }).expect(201)).body.ticket;
    await h.ctx.prisma.notification.deleteMany();

    await s.lead.agent.patch(`${s.base}/tickets/${t.id}`).send({ assigneeMembershipId: s.agent.membership.id }).expect(200);
    await s.customer.agent.post(`${s.base}/tickets/${t.id}/messages`).send({ body: 'Any news?' }).expect(201);
    await s.agent2.agent.post(`${s.base}/tickets/${t.id}/messages`).send({ type: 'INTERNAL_NOTE', body: SECRET }).expect(201);
    await s.agent.agent.post(`${s.base}/tickets/${t.id}/messages`).send({ type: 'INTERNAL_NOTE', body: 'my own note' }).expect(201);

    const mine = await notificationsOf('agent@acme.io');
    expect(mine.map((n) => n.type)).toEqual(['TICKET_ASSIGNED', 'CUSTOMER_REPLIED', 'INTERNAL_NOTE_ADDED']);
    expect(mine[1]!.body).toBe('Any news?');
    expect(mine[2]!.body).toBe(SECRET); // staff may see note excerpts
    expect(await h.ctx.prisma.notification.count({ where: { user: { email: 'buyer@client.com' } } })).toBe(0);
    // Self-assignment and own notes do not notify yourself.
    expect(mine.some((n) => n.title.includes('by agent '))).toBe(false);
  });

  it('notifyStaff refuses customer recipients even if a caller passes them', async () => {
    const s = await setup();
    const count = await notifyStaff(h.ctx.prisma, [s.customer.user.id, s.agent.user.id], {
      organizationId: s.org.id,
      type: 'INTERNAL_NOTE_ADDED',
      title: 'x',
      body: SECRET,
    });
    expect(count).toBe(1);
    expect(await notificationsOf('buyer@client.com')).toHaveLength(0);
  });

  it('notification API: list, unread count, mark read, mark all — only your own', async () => {
    const s = await setup();
    await s.customer.agent.post(`${s.base}/tickets`).send({ subject: 'One', body: 'x' }).expect(201);
    await s.customer.agent.post(`${s.base}/tickets`).send({ subject: 'Two', body: 'x' }).expect(201);

    const list = (await s.manager.agent.get(`${s.base}/notifications`).expect(200)).body;
    expect(list.unread).toBe(2);
    expect(list.items.map((n: { title: string; ticketNumber: number }) => [n.title, n.ticketNumber])).toEqual([
      ['New ticket #2: Two', 2],
      ['New ticket #1: One', 1],
    ]);
    await s.admin.post(`${s.base}/notifications/${list.items[0].id}/read`).expect(404); // not the admin's
    await s.manager.agent.post(`${s.base}/notifications/${list.items[0].id}/read`).expect(204);
    expect((await s.manager.agent.get(`${s.base}/notifications?unreadOnly=true`)).body.items).toHaveLength(1);
    expect((await s.manager.agent.post(`${s.base}/notifications/read-all`).expect(200)).body.updated).toBe(1);
    expect((await s.manager.agent.get(`${s.base}/notifications`)).body.unread).toBe(0);

    await s.customer.agent.get(`${s.base}/notifications`).expect(403);
  });
});
