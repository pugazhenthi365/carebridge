import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addMember, createHarness, createOrg, resetDatabase, type TestHarness } from './helpers';

/**
 * Customer access restrictions and internal-note privacy.
 * The rule under test: a customer can only ever see their OWN tickets, and an
 * internal note — or anything attached to one — must never appear in any
 * response a customer can receive.
 */
let h: TestHarness;
beforeAll(() => {
  h = createHarness();
});
beforeEach(async () => {
  await resetDatabase(h.ctx);
});
afterAll(async () => {
  await h.ctx.prisma.$disconnect();
});

const SECRET = 'INTERNAL-ONLY: customer is on the fraud watchlist';

async function setup() {
  const { agent: admin, org } = await createOrg(h, 'admin@acme.io', 'Acme');
  const agent = await addMember(h, org.id, 'agent@acme.io', 'AGENT');
  const alice = await addMember(h, org.id, 'alice@client.com', 'CUSTOMER');
  const bob = await addMember(h, org.id, 'bob@client.com', 'CUSTOMER');
  const base = `/api/orgs/${org.id}/tickets`;
  const ticket = (await alice.agent.post(base).send({ subject: 'Card declined', body: 'My card was declined' }).expect(201)).body.ticket;
  await agent.agent.post(`${base}/${ticket.id}/messages`).send({ type: 'INTERNAL_NOTE', body: SECRET }).expect(201);
  await agent.agent.post(`${base}/${ticket.id}/messages`).send({ body: 'We are looking into it' }).expect(201);
  return { admin, org, agent, alice, bob, base, ticket };
}

describe('customers see only their own tickets', () => {
  it('lists only own tickets and gets 404 for another customer\'s ticket', async () => {
    const s = await setup();
    await s.bob.agent.post(s.base).send({ subject: 'Bob issue', body: 'x' }).expect(201);
    const aliceList = (await s.alice.agent.get(s.base).expect(200)).body;
    expect(aliceList.items.map((t: { subject: string }) => t.subject)).toEqual(['Card declined']);
    const bobList = (await s.bob.agent.get(s.base).expect(200)).body;
    expect(bobList.items.map((t: { subject: string }) => t.subject)).toEqual(['Bob issue']);

    const res = await s.bob.agent.get(`${s.base}/${s.ticket.id}`).expect(404);
    expect(res.body.error.code).toBe('TICKET_NOT_FOUND');
    await s.bob.agent.post(`${s.base}/${s.ticket.id}/messages`).send({ body: 'hijack' }).expect(404);
  });

  it('staff-only filters cannot be used by customers to widen their view', async () => {
    const s = await setup();
    await s.bob.agent.post(s.base).send({ subject: 'Bob issue', body: 'x' }).expect(201);
    const bobCustomer = await h.ctx.prisma.customer.findFirstOrThrow({ where: { email: 'bob@client.com' } });
    const res = (await s.alice.agent.get(`${s.base}?customerId=${bobCustomer.id}&assignee=unassigned`).expect(200)).body;
    expect(res.items.map((t: { subject: string }) => t.subject)).toEqual(['Card declined']);
  });

  it('customers cannot change tickets, write notes or set status', async () => {
    const s = await setup();
    const url = `${s.base}/${s.ticket.id}`;
    await s.alice.agent.patch(url).send({ status: 'CLOSED' }).expect(403);
    await s.alice.agent.patch(url).send({ priority: 'URGENT' }).expect(403);
    await s.alice.agent.patch(url).send({ assigneeMembershipId: null }).expect(403);
    await s.alice.agent.post(`${url}/messages`).send({ type: 'INTERNAL_NOTE', body: 'sneaky' }).expect(403);
    await s.alice.agent.post(`${url}/messages`).send({ body: 'please close', status: 'CLOSED' }).expect(403);
    expect(await h.ctx.prisma.ticketMessage.count({ where: { body: 'sneaky' } })).toBe(0);
  });

  it('a customer of one organization cannot reach tickets of another', async () => {
    const s = await setup();
    const other = await createOrg(h, 'other@x.io', 'Other');
    await s.alice.agent.get(`/api/orgs/${other.org.id}/tickets`).expect(404);
    await s.alice.agent.get(`/api/orgs/${other.org.id}/tickets/${s.ticket.id}`).expect(404);
  });

  it('staff of another organization cannot reach the ticket through their own org URL', async () => {
    const s = await setup();
    const other = await createOrg(h, 'other@x.io', 'Other');
    await other.agent.get(`/api/orgs/${other.org.id}/tickets/${s.ticket.id}`).expect(404);
    await other.agent.patch(`/api/orgs/${other.org.id}/tickets/${s.ticket.id}`).send({ status: 'CLOSED' }).expect(404);
    await other.agent.post(`/api/orgs/${other.org.id}/tickets/${s.ticket.id}/messages`).send({ body: 'x' }).expect(404);
  });
});

describe('internal notes are never exposed to customers', () => {
  it('the customer ticket detail contains no internal note, no assignee, no team and no history', async () => {
    const s = await setup();
    await s.agent.agent.patch(`${s.base}/${s.ticket.id}`).send({ assigneeMembershipId: s.agent.membership.id }).expect(200);
    const res = await s.alice.agent.get(`${s.base}/${s.ticket.id}`).expect(200);

    // Search the raw response text, not just the parsed shape.
    expect(res.text).not.toContain(SECRET);
    expect(res.text).not.toContain('INTERNAL_NOTE');
    expect(res.text).not.toContain('agent@acme.io');
    const t = res.body.ticket;
    expect(Object.keys(t).sort()).toEqual(['createdAt', 'id', 'lastActivityAt', 'messages', 'number', 'priority', 'status', 'subject', 'updatedAt']);
    expect(t.messages.map((m: { body: string; authorName: string }) => [m.authorName, m.body])).toEqual([
      ['alice', 'My card was declined'],
      ['agent', 'We are looking into it'],
    ]);
    expect(Object.keys(t.messages[1]).sort()).toEqual(['attachments', 'authorName', 'authorType', 'body', 'createdAt', 'id']);
  });

  it('no customer-reachable endpoint leaks the note (list, detail, reply response)', async () => {
    const s = await setup();
    const responses = [
      await s.alice.agent.get(s.base),
      await s.alice.agent.get(`${s.base}/${s.ticket.id}`),
      await s.alice.agent.post(`${s.base}/${s.ticket.id}/messages`).send({ body: 'Any update?' }),
      await s.alice.agent.post(s.base).send({ subject: 'Another one', body: 'x' }),
    ];
    for (const r of responses) {
      expect(r.status).toBeLessThan(300);
      expect(r.text).not.toContain(SECRET);
    }
  });

  it('staff see the note in the timeline', async () => {
    const s = await setup();
    const t = (await s.agent.agent.get(`${s.base}/${s.ticket.id}`).expect(200)).body.ticket;
    expect(t.timeline.find((e: { type: string }) => e.type === 'INTERNAL_NOTE').body).toBe(SECRET);
  });
});

describe('customer replies', () => {
  it('reopen pending and resolved tickets, and are refused on closed tickets', async () => {
    const s = await setup();
    const url = `${s.base}/${s.ticket.id}`;
    await s.agent.agent.patch(url).send({ status: 'PENDING' }).expect(200);
    await s.alice.agent.post(`${url}/messages`).send({ body: 'Here is the info' }).expect(201);
    expect((await s.agent.agent.get(url)).body.ticket.status).toBe('OPEN');

    await s.agent.agent.patch(url).send({ status: 'RESOLVED' }).expect(200);
    await s.alice.agent.post(`${url}/messages`).send({ body: 'Still broken' }).expect(201);
    const t = (await s.agent.agent.get(url)).body.ticket;
    expect(t.status).toBe('OPEN');
    const lastEvent = t.timeline.filter((e: { kind: string }) => e.kind === 'event').pop();
    expect(lastEvent).toMatchObject({ type: 'STATUS_CHANGED', from: 'RESOLVED', to: 'OPEN', actor: { name: 'alice' } });

    await s.agent.agent.patch(url).send({ status: 'CLOSED' }).expect(200);
    const closed = await s.alice.agent.post(`${url}/messages`).send({ body: 'Hello?' }).expect(409);
    expect(closed.body.error.code).toBe('TICKET_CLOSED');
  });

  it('a disabled customer membership loses access immediately', async () => {
    const s = await setup();
    await s.alice.agent.get(`${s.base}/${s.ticket.id}`).expect(200);
    await s.admin.patch(`/api/orgs/${s.org.id}/members/${s.alice.membership.id}`).send({ status: 'DISABLED' }).expect(200);
    await s.alice.agent.get(`${s.base}/${s.ticket.id}`).expect(404);
  });
});

describe('each privacy layer holds on its own', () => {
  it('layer 1 — the customer query asks the database for public replies only', async () => {
    const s = await setup();
    const { TicketsService } = await import('../src/modules/tickets/tickets.service');
    const service = new TicketsService(h.ctx);
    const calls: unknown[] = [];
    const original = h.ctx.prisma.ticket.findFirst.bind(h.ctx.prisma.ticket);
    const spy = (args: unknown) => {
      calls.push(args);
      return original(args as Parameters<typeof original>[0]);
    };
    (h.ctx.prisma.ticket as { findFirst: unknown }).findFirst = spy;
    try {
      const actor = {
        membershipId: s.alice.membership.id,
        organizationId: s.org.id,
        role: 'CUSTOMER' as const,
        userId: s.alice.user.id,
        userName: 'alice',
        userEmail: 'alice@client.com',
      };
      await service.get(actor, s.ticket.id);
    } finally {
      (h.ctx.prisma.ticket as { findFirst: unknown }).findFirst = original;
    }
    const args = calls[0] as { include: { messages: { where: unknown } } };
    expect(args.include.messages.where).toEqual({ type: 'PUBLIC_REPLY' });
  });

  it('layer 2 — the customer view drops internal notes even if the query returned them', async () => {
    const { customerMessages } = await import('../src/modules/tickets/tickets.views');
    const base = { authorType: 'STAFF' as const, createdAt: new Date(), author: { id: 'u', name: 'Agent' }, attachments: [] };
    const out = customerMessages([
      { ...base, id: '1', type: 'PUBLIC_REPLY', body: 'visible' },
      { ...base, id: '2', type: 'INTERNAL_NOTE', body: SECRET },
    ]);
    expect(out.map((m) => m.body)).toEqual(['visible']);
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });
});
