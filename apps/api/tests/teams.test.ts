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
  const { agent: admin, org } = await createOrg(h, 'admin@acme.io');
  const base = `/api/orgs/${org.id}/teams`;
  const lead = await addMember(h, org.id, 'lead@acme.io', 'TEAM_LEAD');
  const agent = await addMember(h, org.id, 'agent@acme.io', 'AGENT');
  const agent2 = await addMember(h, org.id, 'agent2@acme.io', 'AGENT');
  const billing = (await admin.post(base).send({ name: 'Billing', description: 'Invoices and refunds' }).expect(201)).body.team;
  return { admin, org, base, lead, agent, agent2, billing };
}

describe('team CRUD', () => {
  it('creates, lists, renames and deletes teams', async () => {
    const s = await setup();
    expect(s.billing).toMatchObject({ name: 'Billing', description: 'Invoices and refunds', memberCount: 0, members: [] });
    await s.admin.post(s.base).send({ name: 'Tier 2' }).expect(201);
    const list = (await s.agent.agent.get(s.base).expect(200)).body.teams;
    expect(list.map((t: { name: string }) => t.name)).toEqual(['Billing', 'Tier 2']);

    const renamed = await s.admin.patch(`${s.base}/${s.billing.id}`).send({ name: 'Payments' }).expect(200);
    expect(renamed.body.team.name).toBe('Payments');
    await s.admin.delete(`${s.base}/${s.billing.id}`).expect(204);
    await s.admin.get(`${s.base}/${s.billing.id}`).expect(404);
  });

  it('team names are unique per organization (but may repeat across organizations)', async () => {
    const s = await setup();
    expect((await s.admin.post(s.base).send({ name: 'Billing' }).expect(409)).body.error.code).toBe('TEAM_NAME_TAKEN');
    await s.admin.post(s.base).send({ name: 'Tier 2' }).expect(201);
    await s.admin.patch(`${s.base}/${s.billing.id}`).send({ name: 'Tier 2' }).expect(409);
    const other = await createOrg(h, 'other@x.io', 'Other');
    await other.agent.post(`/api/orgs/${other.org.id}/teams`).send({ name: 'Billing' }).expect(201);
  });

  it('only admins and managers can create, edit or delete teams', async () => {
    const s = await setup();
    await s.lead.agent.post(s.base).send({ name: 'Leads' }).expect(403);
    await s.agent.agent.patch(`${s.base}/${s.billing.id}`).send({ name: 'X' }).expect(403);
    await s.lead.agent.delete(`${s.base}/${s.billing.id}`).expect(403);
  });
});

describe('team membership', () => {
  it('adds and removes staff members', async () => {
    const s = await setup();
    const res = await s.admin.post(`${s.base}/${s.billing.id}/members`).send({ membershipId: s.agent.membership.id }).expect(201);
    expect(res.body.team.members).toEqual([
      expect.objectContaining({ membershipId: s.agent.membership.id, email: 'agent@acme.io', role: 'AGENT' }),
    ]);
    const dup = await s.admin.post(`${s.base}/${s.billing.id}/members`).send({ membershipId: s.agent.membership.id }).expect(409);
    expect(dup.body.error.code).toBe('ALREADY_IN_TEAM');

    const members = (await s.admin.get(`/api/orgs/${s.org.id}/members`).expect(200)).body.members;
    expect(members.find((m: { email: string }) => m.email === 'agent@acme.io').teams).toEqual([{ id: s.billing.id, name: 'Billing' }]);

    await s.admin.delete(`${s.base}/${s.billing.id}/members/${s.agent.membership.id}`).expect(204);
    await s.admin.delete(`${s.base}/${s.billing.id}/members/${s.agent.membership.id}`).expect(404);
  });

  it('refuses customers and disabled members', async () => {
    const s = await setup();
    const customer = await addMember(h, s.org.id, 'buyer@acme.io', 'CUSTOMER');
    const res = await s.admin.post(`${s.base}/${s.billing.id}/members`).send({ membershipId: customer.membership.id }).expect(400);
    expect(res.body.error.code).toBe('INVALID_TEAM_MEMBER');
    await h.ctx.prisma.membership.update({ where: { id: s.agent2.membership.id }, data: { status: 'DISABLED' } });
    await s.admin.post(`${s.base}/${s.billing.id}/members`).send({ membershipId: s.agent2.membership.id }).expect(400);
  });

  it('team leads manage members only of teams they belong to', async () => {
    const s = await setup();
    const tier2 = (await s.admin.post(s.base).send({ name: 'Tier 2' }).expect(201)).body.team;
    await s.admin.post(`${s.base}/${s.billing.id}/members`).send({ membershipId: s.lead.membership.id }).expect(201);

    await s.lead.agent.post(`${s.base}/${s.billing.id}/members`).send({ membershipId: s.agent.membership.id }).expect(201);
    await s.lead.agent.delete(`${s.base}/${s.billing.id}/members/${s.agent.membership.id}`).expect(204);
    await s.lead.agent.post(`${s.base}/${tier2.id}/members`).send({ membershipId: s.agent.membership.id }).expect(403);
  });

  it('agents cannot change team membership', async () => {
    const s = await setup();
    await s.admin.post(`${s.base}/${s.billing.id}/members`).send({ membershipId: s.agent.membership.id }).expect(201);
    await s.agent.agent.post(`${s.base}/${s.billing.id}/members`).send({ membershipId: s.agent2.membership.id }).expect(403);
    await s.agent.agent.delete(`${s.base}/${s.billing.id}/members/${s.agent.membership.id}`).expect(403);
  });

  it('deleting a team removes its memberships but not the members', async () => {
    const s = await setup();
    await s.admin.post(`${s.base}/${s.billing.id}/members`).send({ membershipId: s.agent.membership.id }).expect(201);
    await s.admin.delete(`${s.base}/${s.billing.id}`).expect(204);
    expect(await h.ctx.prisma.teamMember.count()).toBe(0);
    expect(await h.ctx.prisma.membership.findUnique({ where: { id: s.agent.membership.id } })).not.toBeNull();
  });
});
