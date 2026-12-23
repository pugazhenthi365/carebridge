import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addMember, createHarness, createOrg, resetDatabase, type TestHarness } from './helpers';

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

async function setup() {
  const { agent: admin, org } = await createOrg(h, 'admin@acme.io', 'Acme');
  const lead = await addMember(h, org.id, 'lead@acme.io', 'TEAM_LEAD');
  const agent = await addMember(h, org.id, 'agent@acme.io', 'AGENT');
  const agent2 = await addMember(h, org.id, 'agent2@acme.io', 'AGENT');
  const customer = await addMember(h, org.id, 'buyer@client.com', 'CUSTOMER');
  const base = `/api/orgs/${org.id}/tickets`;
  const newTicket = async (subject = 'Cannot log in', priority = 'MEDIUM') =>
    (await customer.agent.post(base).send({ subject, body: 'Help please', priority }).expect(201)).body.ticket;
  return { admin, org, lead, agent, agent2, customer, base, newTicket };
}

describe('creating tickets', () => {
  it('a customer opens a ticket: numbered, OPEN, first message is a public reply, CREATED event recorded', async () => {
    const s = await setup();
    const t = await s.newTicket('Invoice is wrong', 'HIGH');
    expect(t).toMatchObject({ number: 1, subject: 'Invoice is wrong', status: 'OPEN', priority: 'HIGH' });
    expect(t.messages).toEqual([expect.objectContaining({ authorType: 'CUSTOMER', body: 'Help please', authorName: 'buyer' })]);

    const staffView = (await s.agent.agent.get(`${s.base}/${t.id}`).expect(200)).body.ticket;
    expect(staffView.customer.email).toBe('buyer@client.com');
    expect(staffView.timeline.map((e: { kind: string; type: string }) => `${e.kind}:${e.type}`)).toEqual([
      'message:PUBLIC_REPLY',
      'event:CREATED',
    ]);
  });

  it('a customer record is created on demand and linked to the customer account', async () => {
    const s = await setup();
    await s.newTicket();
    const c = await h.ctx.prisma.customer.findFirstOrThrow({ where: { organizationId: s.org.id } });
    expect(c).toMatchObject({ email: 'buyer@client.com', userId: s.customer.user.id });
  });

  it('staff open tickets on behalf of a customer, who must belong to the organization', async () => {
    const s = await setup();
    const c = (await s.agent.agent.post(`/api/orgs/${s.org.id}/customers`).send({ name: 'Phone Caller', email: 'caller@x.io' }).expect(201)).body.customer;
    const t = (await s.agent.agent.post(s.base).send({ subject: 'Called about refund', body: 'Logged by phone', customerId: c.id }).expect(201)).body.ticket;
    expect(t.customer.id).toBe(c.id);
    expect(t.timeline[0]).toMatchObject({ authorType: 'STAFF' });

    expect((await s.agent.agent.post(s.base).send({ subject: 'No customer', body: 'x' }).expect(400)).body.error.code).toBe('CUSTOMER_REQUIRED');
    const other = await createOrg(h, 'other@x.io', 'Other');
    const foreign = (await other.agent.post(`/api/orgs/${other.org.id}/customers`).send({ name: 'F', email: 'f@x.io' }).expect(201)).body.customer;
    await s.agent.agent.post(s.base).send({ subject: 'Wrong org', body: 'x', customerId: foreign.id }).expect(404);
  });

  it('numbers tickets per organization, without gaps or duplicates under concurrency', async () => {
    const s = await setup();
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => s.customer.agent.post(s.base).send({ subject: `Parallel ${i}`, body: 'x' })),
    );
    const numbers = results.map((r) => r.body.ticket.number).sort((a: number, b: number) => a - b);
    expect(numbers).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const other = await createOrg(h, 'o@x.io', 'Other');
    const c = await addMember(h, other.org.id, 'c@x.io', 'CUSTOMER');
    const t = (await c.agent.post(`/api/orgs/${other.org.id}/tickets`).send({ subject: 'First', body: 'x' }).expect(201)).body.ticket;
    expect(t.number).toBe(1);
  });

  it('validates subject, body and priority', async () => {
    const s = await setup();
    const res = await s.customer.agent.post(s.base).send({ subject: 'x', body: '', priority: 'CRITICAL' }).expect(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(expect.arrayContaining(['subject', 'body', 'priority']));
  });
});

describe('listing and filtering (staff)', () => {
  it('filters by status, priority, assignee and search, and paginates', async () => {
    const s = await setup();
    const a = await s.newTicket('Password reset loop', 'LOW');
    const b = await s.newTicket('Billing question', 'URGENT');
    const c = await s.newTicket('Export to CSV fails', 'HIGH');
    await s.agent.agent.patch(`${s.base}/${b.id}`).send({ assigneeMembershipId: s.agent.membership.id, status: 'IN_PROGRESS' }).expect(200);

    const list = async (q: string) => (await s.agent.agent.get(`${s.base}?${q}`).expect(200)).body;
    expect((await list('status=IN_PROGRESS')).items.map((t: { id: string }) => t.id)).toEqual([b.id]);
    expect((await list('priority=LOW,HIGH')).items.map((t: { id: string }) => t.id).sort()).toEqual([a.id, c.id].sort());
    expect((await list('assignee=me')).items.map((t: { id: string }) => t.id)).toEqual([b.id]);
    expect((await list('assignee=unassigned')).total).toBe(2);
    expect((await list('search=csv')).items.map((t: { id: string }) => t.id)).toEqual([c.id]);
    expect((await list('search=%232')).items.map((t: { number: number }) => t.number)).toEqual([2]);
    expect((await list('sort=priority')).items.map((t: { priority: string }) => t.priority)).toEqual(['URGENT', 'HIGH', 'LOW']);
    const page = await list('pageSize=2&page=2');
    expect(page).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(page.items).toHaveLength(1);
    await s.agent.agent.get(`${s.base}?status=BOGUS`).expect(400);
  });
});

describe('status, priority and history', () => {
  it('records events and sets resolved/closed timestamps', async () => {
    const s = await setup();
    const t = await s.newTicket();
    const res = await s.agent.agent.patch(`${s.base}/${t.id}`).send({ status: 'RESOLVED', priority: 'HIGH' }).expect(200);
    expect(res.body.ticket).toMatchObject({ status: 'RESOLVED', priority: 'HIGH' });
    expect(res.body.ticket.resolvedAt).not.toBeNull();
    const events = res.body.ticket.timeline.filter((e: { kind: string }) => e.kind === 'event');
    expect(events.map((e: { type: string; from: string; to: string }) => [e.type, e.from, e.to])).toEqual([
      ['CREATED', null, '#1'],
      ['STATUS_CHANGED', 'OPEN', 'RESOLVED'],
      ['PRIORITY_CHANGED', 'MEDIUM', 'HIGH'],
    ]);
    expect(events[1].actor.name).toBe('agent');

    const closed = (await s.agent.agent.patch(`${s.base}/${t.id}`).send({ status: 'CLOSED' }).expect(200)).body.ticket;
    expect(closed.closedAt).not.toBeNull();
    expect(closed.resolvedAt).not.toBeNull(); // closing keeps the resolution time
  });

  it('supports all six statuses and only allows reopening a closed ticket', async () => {
    const s = await setup();
    const t = await s.newTicket();
    for (const status of ['IN_PROGRESS', 'PENDING', 'ON_HOLD', 'RESOLVED', 'CLOSED']) {
      await s.agent.agent.patch(`${s.base}/${t.id}`).send({ status }).expect(200);
    }
    const bad = await s.agent.agent.patch(`${s.base}/${t.id}`).send({ status: 'IN_PROGRESS' }).expect(409);
    expect(bad.body.error.code).toBe('INVALID_STATUS_TRANSITION');
    const reopened = (await s.agent.agent.patch(`${s.base}/${t.id}`).send({ status: 'OPEN' }).expect(200)).body.ticket;
    expect(reopened).toMatchObject({ status: 'OPEN', closedAt: null, resolvedAt: null });
  });

  it('a no-op update records nothing', async () => {
    const s = await setup();
    const t = await s.newTicket();
    await s.agent.agent.patch(`${s.base}/${t.id}`).send({ status: 'OPEN', priority: 'MEDIUM' }).expect(200);
    expect(await h.ctx.prisma.ticketEvent.count()).toBe(1); // only CREATED
  });
});

describe('assignment and team routing', () => {
  it('agents may take unassigned tickets and release their own, nothing else', async () => {
    const s = await setup();
    const t = await s.newTicket();
    const url = `${s.base}/${t.id}`;
    await s.agent.agent.patch(url).send({ assigneeMembershipId: s.agent.membership.id }).expect(200);
    const steal = await s.agent2.agent.patch(url).send({ assigneeMembershipId: s.agent2.membership.id }).expect(403);
    expect(steal.body.error.code).toBe('ASSIGNMENT_NOT_ALLOWED');
    await s.agent2.agent.patch(url).send({ assigneeMembershipId: null }).expect(403);
    await s.agent.agent.patch(url).send({ assigneeMembershipId: s.agent2.membership.id }).expect(403);
    await s.agent.agent.patch(url).send({ assigneeMembershipId: null }).expect(200);
  });

  it('team leads assign anyone; assignees must be active staff of the organization', async () => {
    const s = await setup();
    const t = await s.newTicket();
    const url = `${s.base}/${t.id}`;
    const res = await s.lead.agent.patch(url).send({ assigneeMembershipId: s.agent2.membership.id }).expect(200);
    expect(res.body.ticket.assignee).toMatchObject({ membershipId: s.agent2.membership.id, name: 'agent2' });
    const ev = res.body.ticket.timeline.find((e: { type: string }) => e.type === 'ASSIGNEE_CHANGED');
    expect(ev).toMatchObject({ from: null, to: 'agent2' });

    expect((await s.lead.agent.patch(url).send({ assigneeMembershipId: s.customer.membership.id }).expect(400)).body.error.code).toBe('INVALID_ASSIGNEE');
    await h.ctx.prisma.membership.update({ where: { id: s.agent.membership.id }, data: { status: 'DISABLED' } });
    await s.lead.agent.patch(url).send({ assigneeMembershipId: s.agent.membership.id }).expect(400);
    const other = await createOrg(h, 'o@x.io', 'Other');
    const foreignAgent = await addMember(h, other.org.id, 'fa@x.io', 'AGENT');
    await s.lead.agent.patch(url).send({ assigneeMembershipId: foreignAgent.membership.id }).expect(400);
  });

  it('routes to a team; the assignee must belong to that team; agents cannot route', async () => {
    const s = await setup();
    const t = await s.newTicket();
    const url = `${s.base}/${t.id}`;
    const team = (await s.admin.post(`/api/orgs/${s.org.id}/teams`).send({ name: 'Billing' }).expect(201)).body.team;
    await s.admin.post(`/api/orgs/${s.org.id}/teams/${team.id}/members`).send({ membershipId: s.agent.membership.id }).expect(201);

    await s.agent.agent.patch(url).send({ teamId: team.id }).expect(403);
    await s.lead.agent.patch(url).send({ teamId: team.id }).expect(200);
    const res = await s.lead.agent.patch(url).send({ assigneeMembershipId: s.agent2.membership.id }).expect(400);
    expect(res.body.error.code).toBe('ASSIGNEE_NOT_IN_TEAM');
    const ok = (await s.lead.agent.patch(url).send({ assigneeMembershipId: s.agent.membership.id }).expect(200)).body.ticket;
    expect(ok).toMatchObject({ team: { id: team.id, name: 'Billing' }, assignee: { membershipId: s.agent.membership.id } });

    const filtered = (await s.agent.agent.get(`${s.base}?teamId=${team.id}`).expect(200)).body;
    expect(filtered.total).toBe(1);
    await s.lead.agent.patch(url).send({ teamId: '00000000-0000-4000-8000-000000000000' }).expect(400);
  });

  it('removing a member unassigns their tickets; deleting a team un-routes its tickets', async () => {
    const s = await setup();
    const t = await s.newTicket();
    const team = (await s.admin.post(`/api/orgs/${s.org.id}/teams`).send({ name: 'Billing' }).expect(201)).body.team;
    await s.admin.post(`/api/orgs/${s.org.id}/teams/${team.id}/members`).send({ membershipId: s.agent.membership.id }).expect(201);
    await s.lead.agent.patch(`${s.base}/${t.id}`).send({ teamId: team.id, assigneeMembershipId: s.agent.membership.id }).expect(200);

    await s.admin.delete(`/api/orgs/${s.org.id}/members/${s.agent.membership.id}`).expect(204);
    await s.admin.delete(`/api/orgs/${s.org.id}/teams/${team.id}`).expect(204);
    const after = (await s.lead.agent.get(`${s.base}/${t.id}`).expect(200)).body.ticket;
    expect(after).toMatchObject({ assignee: null, team: null });
    expect(after.timeline.length).toBeGreaterThan(2); // history kept
  });

  it('a customer with tickets cannot be deleted', async () => {
    const s = await setup();
    await s.newTicket();
    const c = await h.ctx.prisma.customer.findFirstOrThrow();
    const res = await s.admin.delete(`/api/orgs/${s.org.id}/customers/${c.id}`).expect(409);
    expect(res.body.error.code).toBe('CUSTOMER_HAS_TICKETS');
  });
});

describe('conversation', () => {
  it('staff reply and set status in one action; history interleaves messages and events in order', async () => {
    const s = await setup();
    const t = await s.newTicket();
    const msg = (await s.agent.agent.post(`${s.base}/${t.id}/messages`).send({ body: 'Try clearing cookies', status: 'PENDING' }).expect(201)).body.message;
    expect(msg).toMatchObject({ type: 'PUBLIC_REPLY', authorType: 'STAFF', author: { name: 'agent' } });
    await s.agent.agent.post(`${s.base}/${t.id}/messages`).send({ type: 'INTERNAL_NOTE', body: 'Probably SSO config' }).expect(201);

    const detail = (await s.agent.agent.get(`${s.base}/${t.id}`).expect(200)).body.ticket;
    expect(detail.status).toBe('PENDING');
    expect(detail.timeline.map((e: { kind: string; type: string }) => `${e.kind}:${e.type}`)).toEqual([
      'message:PUBLIC_REPLY',
      'event:CREATED',
      'message:PUBLIC_REPLY',
      'event:STATUS_CHANGED',
      'message:INTERNAL_NOTE',
    ]);
  });

  it('staff must reopen a closed ticket before replying, but may still add internal notes', async () => {
    const s = await setup();
    const t = await s.newTicket();
    await s.agent.agent.patch(`${s.base}/${t.id}`).send({ status: 'CLOSED' }).expect(200);
    expect((await s.agent.agent.post(`${s.base}/${t.id}/messages`).send({ body: 'hello' }).expect(409)).body.error.code).toBe('TICKET_CLOSED');
    await s.agent.agent.post(`${s.base}/${t.id}/messages`).send({ type: 'INTERNAL_NOTE', body: 'post-mortem' }).expect(201);
    await s.agent.agent.post(`${s.base}/${t.id}/messages`).send({ body: 'reply', status: 'OPEN' }).expect(409);
  });
});
