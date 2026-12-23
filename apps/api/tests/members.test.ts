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
  const manager = await addMember(h, org.id, 'manager@acme.io', 'MANAGER');
  const lead = await addMember(h, org.id, 'lead@acme.io', 'TEAM_LEAD');
  const agent = await addMember(h, org.id, 'agent@acme.io', 'AGENT');
  const customer = await addMember(h, org.id, 'buyer@acme.io', 'CUSTOMER');
  const adminMembership = await h.ctx.prisma.membership.findFirstOrThrow({ where: { organizationId: org.id, role: 'ADMIN' } });
  const base = `/api/orgs/${org.id}/members`;
  return { org, admin, adminMembership, manager, lead, agent, customer, base };
}

describe('GET members', () => {
  it('lists staff by default, customers on request, with teams', async () => {
    const s = await setup();
    const staff = (await s.agent.agent.get(s.base).expect(200)).body.members;
    expect(staff.map((m: { email: string }) => m.email).sort()).toEqual(['admin@acme.io', 'agent@acme.io', 'lead@acme.io', 'manager@acme.io']);
    expect(staff[0]).toHaveProperty('teams');
    const customers = (await s.admin.get(`${s.base}?type=customer`).expect(200)).body.members;
    expect(customers.map((m: { email: string }) => m.email)).toEqual(['buyer@acme.io']);
    await s.admin.get(`${s.base}?type=bogus`).expect(400);
  });
});

describe('PATCH members (roles and status)', () => {
  it('admins can promote and demote staff', async () => {
    const s = await setup();
    const res = await s.admin.patch(`${s.base}/${s.agent.membership.id}`).send({ role: 'TEAM_LEAD' }).expect(200);
    expect(res.body.member).toMatchObject({ role: 'TEAM_LEAD', email: 'agent@acme.io' });
    await s.admin.patch(`${s.base}/${s.manager.membership.id}`).send({ role: 'ADMIN' }).expect(200);
  });

  it('managers can only assign roles below their own and cannot touch admins or managers', async () => {
    const s = await setup();
    await s.manager.agent.patch(`${s.base}/${s.agent.membership.id}`).send({ role: 'TEAM_LEAD' }).expect(200);
    const up = await s.manager.agent.patch(`${s.base}/${s.agent.membership.id}`).send({ role: 'MANAGER' }).expect(403);
    expect(up.body.error.code).toBe('ROLE_NOT_ALLOWED');
    await s.manager.agent.patch(`${s.base}/${s.adminMembership.id}`).send({ status: 'DISABLED' }).expect(403);
    const other = await addMember(h, s.org.id, 'manager2@acme.io', 'MANAGER');
    await s.manager.agent.patch(`${s.base}/${other.membership.id}`).send({ role: 'AGENT' }).expect(403);
  });

  it('team leads and agents cannot manage members', async () => {
    const s = await setup();
    await s.lead.agent.patch(`${s.base}/${s.agent.membership.id}`).send({ status: 'DISABLED' }).expect(403);
    await s.agent.agent.delete(`${s.base}/${s.lead.membership.id}`).expect(403);
  });

  it('nobody can change their own membership', async () => {
    const s = await setup();
    const res = await s.manager.agent.patch(`${s.base}/${s.manager.membership.id}`).send({ role: 'AGENT' }).expect(400);
    expect(res.body.error.code).toBe('CANNOT_MODIFY_SELF');
  });

  it('customer accounts cannot be turned into staff by a role change', async () => {
    const s = await setup();
    const res = await s.admin.patch(`${s.base}/${s.customer.membership.id}`).send({ role: 'AGENT' }).expect(400);
    expect(res.body.error.code).toBe('CUSTOMER_ROLE_CHANGE');
    // ...but their portal access can be disabled by a manager.
    await s.manager.agent.patch(`${s.base}/${s.customer.membership.id}`).send({ status: 'DISABLED' }).expect(200);
  });

  it('rejects CUSTOMER as a target role and unknown members', async () => {
    const s = await setup();
    await s.admin.patch(`${s.base}/${s.agent.membership.id}`).send({ role: 'CUSTOMER' }).expect(400);
    await s.admin.patch(`${s.base}/00000000-0000-4000-8000-000000000000`).send({ role: 'AGENT' }).expect(404);
  });
});

describe('last admin protection', () => {
  // Self-modification is blocked, so an organization can only lose its last admin
  // through a race (two admins demoting each other) or a stale actor. Both are covered.

  it('two admins demoting each other at the same moment never leave the organization without an admin', async () => {
    for (let round = 0; round < 5; round++) {
      await resetDatabase(h.ctx);
      const { agent: a1, org } = await createOrg(h, 'a1@acme.io');
      const a1m = await h.ctx.prisma.membership.findFirstOrThrow({ where: { organizationId: org.id } });
      const a2 = await addMember(h, org.id, 'a2@acme.io', 'ADMIN');
      const base = `/api/orgs/${org.id}/members`;

      const [r1, r2] = await Promise.all([
        a1.patch(`${base}/${a2.membership.id}`).send({ role: 'AGENT' }),
        a2.agent.patch(`${base}/${a1m.id}`).send({ role: 'AGENT' }),
      ]);
      const statuses = [r1.status, r2.status].sort();
      expect(statuses[0]).toBe(200); // exactly one demotion wins
      expect([403, 409]).toContain(statuses[1]); // the loser is refused (stale role or LAST_ADMIN)
      const admins = await h.ctx.prisma.membership.count({ where: { organizationId: org.id, role: 'ADMIN', status: 'ACTIVE' } });
      expect(admins).toBe(1);
    }
  });

  it('refuses to demote, disable or remove the only active admin (stale-actor path)', async () => {
    const s = await setup();
    // An actor whose ADMIN membership was disabled after their request was authorised.
    const stale = await addMember(h, s.org.id, 'stale@acme.io', 'ADMIN');
    await h.ctx.prisma.membership.update({ where: { id: stale.membership.id }, data: { status: 'DISABLED' } });
    const { MembersService } = await import('../src/modules/members/members.service');
    const service = new MembersService(h.ctx);
    const actor = { membershipId: stale.membership.id, organizationId: s.org.id, role: 'ADMIN' as const };

    for (const input of [{ role: 'MANAGER' as const }, { status: 'DISABLED' as const }]) {
      await expect(service.update(actor, s.adminMembership.id, input)).rejects.toMatchObject({ code: 'LAST_ADMIN', status: 409 });
    }
    await expect(service.remove(actor, s.adminMembership.id)).rejects.toMatchObject({ code: 'LAST_ADMIN' });
    expect(await h.ctx.prisma.membership.findUnique({ where: { id: s.adminMembership.id } })).toMatchObject({ role: 'ADMIN', status: 'ACTIVE' });
  });

  it('disabled admins do not count as remaining admins', async () => {
    const s = await setup();
    const a2 = await addMember(h, s.org.id, 'a2@acme.io', 'ADMIN');
    const a3 = await addMember(h, s.org.id, 'a3@acme.io', 'ADMIN');
    await s.admin.patch(`${s.base}/${a3.membership.id}`).send({ status: 'DISABLED' }).expect(200);
    // a2 demotes the original admin: allowed, a2 remains.
    await a2.agent.patch(`${s.base}/${s.adminMembership.id}`).send({ role: 'MANAGER' }).expect(200);
    const { MembersService } = await import('../src/modules/members/members.service');
    const actor = { membershipId: a3.membership.id, organizationId: s.org.id, role: 'ADMIN' as const };
    await expect(new MembersService(h.ctx).update(actor, a2.membership.id, { role: 'AGENT' })).rejects.toMatchObject({ code: 'LAST_ADMIN' });
  });
});

describe('DELETE members', () => {
  it('removes the membership and its team memberships but keeps the user account', async () => {
    const s = await setup();
    const team = (await s.admin.post(`/api/orgs/${s.org.id}/teams`).send({ name: 'Billing' }).expect(201)).body.team;
    await s.admin.post(`/api/orgs/${s.org.id}/teams/${team.id}/members`).send({ membershipId: s.agent.membership.id }).expect(201);
    await s.manager.agent.delete(`${s.base}/${s.agent.membership.id}`).expect(204);
    expect(await h.ctx.prisma.teamMember.count()).toBe(0);
    expect(await h.ctx.prisma.user.findUnique({ where: { email: 'agent@acme.io' } })).not.toBeNull();
    await s.agent.agent.get(`/api/orgs/${s.org.id}`).expect(404);
  });
});
