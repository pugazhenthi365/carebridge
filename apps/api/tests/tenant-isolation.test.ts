import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addMember, createHarness, createOrg, resetDatabase, seedUser, loginAs, type TestHarness } from './helpers';

/**
 * The most important security property of a multi-tenant system: nothing in
 * organization B is reachable by someone whose only membership is in A —
 * not by changing the org id in the URL and not by using B's resource ids
 * under A's URL.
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

async function twoTenants() {
  const a = await createOrg(h, 'admin@alpha.io', 'Alpha');
  const b = await createOrg(h, 'admin@beta.io', 'Beta');
  const teamB = (await b.agent.post(`/api/orgs/${b.org.id}/teams`).send({ name: 'Beta Team' }).expect(201)).body.team;
  const customerB = (
    await b.agent.post(`/api/orgs/${b.org.id}/customers`).send({ name: 'Beta Customer', email: 'cust@beta.io' }).expect(201)
  ).body.customer;
  const agentB = await addMember(h, b.org.id, 'agent@beta.io', 'AGENT');
  return { a, b, teamB, customerB, agentB };
}

describe('tenant isolation', () => {
  it('returns 404 (not 403) for every route of an organization the caller does not belong to', async () => {
    const { a, b, teamB, customerB } = await twoTenants();
    const paths = [
      `/api/orgs/${b.org.id}`,
      `/api/orgs/${b.org.id}/members`,
      `/api/orgs/${b.org.id}/invitations`,
      `/api/orgs/${b.org.id}/teams`,
      `/api/orgs/${b.org.id}/teams/${teamB.id}`,
      `/api/orgs/${b.org.id}/customers`,
      `/api/orgs/${b.org.id}/customers/${customerB.id}`,
    ];
    for (const path of paths) {
      const res = await a.agent.get(path);
      expect(res.status, path).toBe(404);
      expect(res.body.error.code, path).toBe('ORG_NOT_FOUND');
    }
    await a.agent.patch(`/api/orgs/${b.org.id}`).send({ name: 'pwned' }).expect(404);
    await a.agent.post(`/api/orgs/${b.org.id}/customers`).send({ name: 'x', email: 'x@x.io' }).expect(404);
    await a.agent.delete(`/api/orgs/${b.org.id}/teams/${teamB.id}`).expect(404);
  });

  it("cannot reach another tenant's resources through its own organization URL", async () => {
    const { a, teamB, customerB, agentB } = await twoTenants();
    const base = `/api/orgs/${a.org.id}`;
    expect((await a.agent.get(`${base}/teams/${teamB.id}`)).body.error.code).toBe('TEAM_NOT_FOUND');
    await a.agent.patch(`${base}/teams/${teamB.id}`).send({ name: 'Renamed' }).expect(404);
    await a.agent.delete(`${base}/teams/${teamB.id}`).expect(404);
    expect((await a.agent.get(`${base}/customers/${customerB.id}`)).body.error.code).toBe('CUSTOMER_NOT_FOUND');
    await a.agent.patch(`${base}/customers/${customerB.id}`).send({ name: 'Renamed' }).expect(404);
    await a.agent.delete(`${base}/customers/${customerB.id}`).expect(404);
    await a.agent.patch(`${base}/members/${agentB.membership.id}`).send({ status: 'DISABLED' }).expect(404);
    await a.agent.delete(`${base}/members/${agentB.membership.id}`).expect(404);

    // Adding B's staff member to A's team is refused.
    const teamA = (await a.agent.post(`${base}/teams`).send({ name: 'Alpha Team' }).expect(201)).body.team;
    await a.agent.post(`${base}/teams/${teamA.id}/members`).send({ membershipId: agentB.membership.id }).expect(404);

    // Nothing in B changed.
    expect(await h.ctx.prisma.team.findUnique({ where: { id: teamB.id } })).toMatchObject({ name: 'Beta Team' });
    expect(await h.ctx.prisma.customer.findUnique({ where: { id: customerB.id } })).toMatchObject({ name: 'Beta Customer' });
    expect(await h.ctx.prisma.membership.findUnique({ where: { id: agentB.membership.id } })).toMatchObject({ status: 'ACTIVE' });
  });

  it('the database itself refuses a team membership that crosses organizations (composite foreign keys)', async () => {
    const { a, teamB, agentB } = await twoTenants();
    const teamA = (await a.agent.post(`/api/orgs/${a.org.id}/teams`).send({ name: 'Alpha Team' }).expect(201)).body.team;
    // Bypass the API entirely and try to write an inconsistent row.
    await expect(
      h.ctx.prisma.teamMember.create({ data: { organizationId: a.org.id, teamId: teamA.id, membershipId: agentB.membership.id } }),
    ).rejects.toThrow();
    await expect(
      h.ctx.prisma.teamMember.create({ data: { organizationId: a.org.id, teamId: teamB.id, membershipId: agentB.membership.id } }),
    ).rejects.toThrow();
  });

  it('member lists and customer lists never include another tenant', async () => {
    const { a } = await twoTenants();
    const members = (await a.agent.get(`/api/orgs/${a.org.id}/members?type=all`).expect(200)).body.members;
    expect(members.map((m: { email: string }) => m.email)).toEqual(['admin@alpha.io']);
    const customers = (await a.agent.get(`/api/orgs/${a.org.id}/customers`).expect(200)).body;
    expect(customers.total).toBe(0);
  });

  it('treats malformed ids as not found instead of crashing', async () => {
    const { a } = await twoTenants();
    expect((await a.agent.get('/api/orgs/not-a-uuid')).status).toBe(404);
    expect((await a.agent.get(`/api/orgs/${a.org.id}/teams/123`)).body.error.code).toBe('TEAM_NOT_FOUND');
    expect((await a.agent.get(`/api/orgs/${a.org.id}/customers/'%20OR%201=1`)).status).toBe(404);
  });

  it('disabling a membership cuts off access immediately, even with an open session', async () => {
    const { a } = await twoTenants();
    const agentA = await addMember(h, a.org.id, 'agent@alpha.io', 'AGENT');
    await agentA.agent.get(`/api/orgs/${a.org.id}/customers`).expect(200);
    await a.agent.patch(`/api/orgs/${a.org.id}/members/${agentA.membership.id}`).send({ status: 'DISABLED' }).expect(200);
    await agentA.agent.get(`/api/orgs/${a.org.id}/customers`).expect(404);
    await a.agent.patch(`/api/orgs/${a.org.id}/members/${agentA.membership.id}`).send({ status: 'ACTIVE' }).expect(200);
    await agentA.agent.get(`/api/orgs/${a.org.id}/customers`).expect(200);
  });

  it('customers of an organization get 403 on every staff endpoint', async () => {
    const { a } = await twoTenants();
    const customer = await addMember(h, a.org.id, 'buyer@alpha.io', 'CUSTOMER');
    for (const path of ['members', 'invitations', 'teams', 'customers']) {
      const res = await customer.agent.get(`/api/orgs/${a.org.id}/${path}`);
      expect(res.status, path).toBe(403);
    }
    await customer.agent.get(`/api/orgs/${a.org.id}`).expect(200); // they may see the org itself
  });

  it('requires a session for organization routes', async () => {
    const { a } = await twoTenants();
    await request(h.app).get(`/api/orgs/${a.org.id}/members`).expect(401);
    await seedUser(h, 'outsider@x.io');
    const outsider = await loginAs(h, 'outsider@x.io');
    await outsider.get(`/api/orgs/${a.org.id}`).expect(404);
  });
});
