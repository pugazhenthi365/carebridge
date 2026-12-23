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
  const manager = await addMember(h, org.id, 'manager@acme.io', 'MANAGER');
  const lead = await addMember(h, org.id, 'lead@acme.io', 'TEAM_LEAD');
  const agent = await addMember(h, org.id, 'agent@acme.io', 'AGENT');
  const customer = await addMember(h, org.id, 'buyer@client.com', 'CUSTOMER');
  const base = `/api/orgs/${org.id}`;
  return { admin, manager, lead, agent, customer, org, base };
}

describe('analytics overview', () => {
  it('reports totals, breakdowns, a continuous daily series, SLA compliance and agent workload', async () => {
    const s = await setup();
    const mk = async (subject: string, priority: string) =>
      (await s.customer.agent.post(`${s.base}/tickets`).send({ subject, body: 'x', priority }).expect(201)).body.ticket;
    const a = await mk('A ticket', 'HIGH');
    const b = await mk('B ticket', 'LOW');
    const c = await mk('C ticket', 'URGENT');
    await s.agent.agent.patch(`${s.base}/tickets/${a.id}`).send({ assigneeMembershipId: s.agent.membership.id }).expect(200);
    await s.agent.agent.post(`${s.base}/tickets/${a.id}/messages`).send({ body: 'on it', status: 'RESOLVED' }).expect(201); // on time
    // b: answered late
    await h.ctx.prisma.ticket.update({ where: { id: b.id }, data: { firstResponseDueAt: new Date(Date.now() - 60_000) } });
    await s.agent.agent.post(`${s.base}/tickets/${b.id}/messages`).send({ body: 'sorry for the wait' }).expect(201);
    // c: overdue and unanswered
    await h.ctx.prisma.ticket.update({ where: { id: c.id }, data: { firstResponseDueAt: new Date(Date.now() - 60_000) } });

    const o = (await s.manager.agent.get(`${s.base}/analytics/overview?days=7`).expect(200)).body.overview;
    expect(o.totals).toEqual({ created: 3, resolved: 1, open: 2, unassignedOpen: 2 });
    expect(o.byStatus).toEqual({ OPEN: 2, RESOLVED: 1 });
    expect(o.openByPriority).toEqual({ LOW: 1, URGENT: 1 });
    expect(o.daily).toHaveLength(7);
    expect(o.daily.reduce((n: number, d: { created: number }) => n + d.created, 0)).toBe(3);
    expect(o.daily[6].created).toBe(3); // today, in Asia/Kolkata
    expect(o.sla.firstResponse).toMatchObject({ measured: 3, met: 1, compliancePct: 33.3 });
    expect(o.sla.resolution).toMatchObject({ measured: 1, met: 1, compliancePct: 100 });
    expect(o.agents.find((x: { name: string }) => x.name === 'agent')).toMatchObject({ open: 0, resolved: 1 });
  });

  it('is available to team leads and above only, and can be filtered by team', async () => {
    const s = await setup();
    await s.agent.agent.get(`${s.base}/analytics/overview`).expect(403);
    await s.customer.agent.get(`${s.base}/analytics/overview`).expect(403);
    const team = (await s.admin.post(`${s.base}/teams`).send({ name: 'Billing' }).expect(201)).body.team;
    await s.customer.agent.post(`${s.base}/tickets`).send({ subject: 'Unrouted', body: 'x' }).expect(201);
    const o = (await s.lead.agent.get(`${s.base}/analytics/overview?teamId=${team.id}`).expect(200)).body.overview;
    expect(o.totals.created).toBe(0);
    expect(o.teams).toEqual([{ teamId: team.id, name: 'Billing', open: 0 }]);
    await s.lead.agent.get(`${s.base}/analytics/overview?days=1000`).expect(400);
  });
});

describe('audit logs', () => {
  it('records administrative actions with actor and details', async () => {
    const s = await setup();
    await s.admin.patch(s.base).send({ name: 'Acme Global' }).expect(200);
    await s.admin.patch(`${s.base}/members/${s.agent.membership.id}`).send({ role: 'TEAM_LEAD' }).expect(200);
    await s.manager.agent.post(`${s.base}/invitations`).send({ email: 'new@acme.io', role: 'AGENT' }).expect(201);
    const team = (await s.manager.agent.post(`${s.base}/teams`).send({ name: 'Billing' }).expect(201)).body.team;
    await s.manager.agent.post(`${s.base}/teams/${team.id}/members`).send({ membershipId: s.lead.membership.id }).expect(201);
    const cust = (await s.agent.agent.post(`${s.base}/customers`).send({ name: 'C', email: 'c@x.io' }).expect(201)).body.customer;
    await s.manager.agent.delete(`${s.base}/customers/${cust.id}`).expect(204);
    await s.admin.delete(`${s.base}/members/${s.lead.membership.id}`).expect(204);

    const log = (await s.admin.get(`${s.base}/audit-logs`).expect(200)).body;
    expect(log.items.map((e: { action: string }) => e.action)).toEqual([
      'member.removed',
      'customer.deleted',
      'customer.created',
      'team.member_added',
      'team.created',
      'invitation.created',
      'member.updated',
      'organization.updated',
      'organization.created',
    ]);
    const roleChange = log.items.find((e: { action: string }) => e.action === 'member.updated');
    expect(roleChange).toMatchObject({ actor: { email: 'admin@acme.io' }, metadata: { from: { role: 'AGENT' }, to: { role: 'TEAM_LEAD' } } });
    expect(log.items.find((e: { action: string }) => e.action === 'organization.updated').metadata).toEqual({ name: { from: 'Acme', to: 'Acme Global' } });

    const filtered = (await s.admin.get(`${s.base}/audit-logs?action=customer.`).expect(200)).body;
    expect(filtered.total).toBe(2);
  });

  it('failed actions leave no audit entry (same transaction)', async () => {
    const s = await setup();
    const before = await h.ctx.prisma.auditLog.count();
    await s.admin.post(`${s.base}/teams`).send({ name: 'Billing' }).expect(201);
    await s.admin.post(`${s.base}/teams`).send({ name: 'Billing' }).expect(409);
    expect(await h.ctx.prisma.auditLog.count()).toBe(before + 1);
  });

  it('is readable by admins and managers only and has no write endpoints', async () => {
    const s = await setup();
    await s.manager.agent.get(`${s.base}/audit-logs`).expect(200);
    await s.lead.agent.get(`${s.base}/audit-logs`).expect(403);
    await s.agent.agent.get(`${s.base}/audit-logs`).expect(403);
    const id = (await h.ctx.prisma.auditLog.findFirstOrThrow()).id;
    await s.admin.delete(`${s.base}/audit-logs/${id}`).expect(404);
    await s.admin.patch(`${s.base}/audit-logs/${id}`).send({}).expect(404);
  });
});
