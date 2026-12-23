import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addMember, createHarness, createOrg, loginAs, resetDatabase, seedUser, type TestHarness } from './helpers';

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

describe('POST /api/orgs', () => {
  it('creates an organization and makes the creator its ADMIN', async () => {
    const { agent, org } = await createOrg(h, 'owner@acme.io', 'Acme Support, Inc.');
    expect(org).toMatchObject({ name: 'Acme Support, Inc.', slug: 'acme-support-inc', role: 'ADMIN', timezone: 'Asia/Kolkata' });
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user.memberships).toEqual([
      { organizationId: org.id, organizationName: 'Acme Support, Inc.', organizationSlug: 'acme-support-inc', role: 'ADMIN' },
    ]);
  });

  it('adds a suffix when an auto-generated slug is taken, but rejects a taken explicit slug', async () => {
    const { agent } = await createOrg(h, 'a@acme.io', 'Acme');
    const second = await agent.post('/api/orgs').send({ name: 'Acme' }).expect(201);
    expect(second.body.organization.slug).toMatch(/^acme-[0-9a-f]{6}$/);
    const explicit = await agent.post('/api/orgs').send({ name: 'Other', slug: 'acme' }).expect(409);
    expect(explicit.body.error.code).toBe('SLUG_TAKEN');
  });

  it('validates slug format, reserved slugs and time zones', async () => {
    await seedUser(h, 'a@acme.io');
    const agent = await loginAs(h, 'a@acme.io');
    const bad = await agent.post('/api/orgs').send({ name: 'Acme', slug: 'API', timezone: 'Mars/Base' }).expect(400);
    const paths = bad.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['slug', 'timezone']));
  });

  it('requires authentication', async () => {
    const { default: request } = await import('supertest');
    await request(h.app).post('/api/orgs').send({ name: 'Acme' }).expect(401);
  });
});

describe('GET /api/orgs and /api/orgs/:orgId', () => {
  it('lists only organizations where the caller has an active membership', async () => {
    const { org: a } = await createOrg(h, 'a@acme.io', 'Alpha');
    const { org: b } = await createOrg(h, 'b@acme.io', 'Beta');
    const { agent, membership } = await addMember(h, a.id, 'agent@acme.io', 'AGENT');
    await h.ctx.prisma.membership.create({ data: { userId: membership.userId, organizationId: b.id, role: 'CUSTOMER' } });

    const list = await agent.get('/api/orgs').expect(200);
    expect(list.body.organizations.map((o: { name: string; role: string }) => [o.name, o.role])).toEqual([
      ['Alpha', 'AGENT'],
      ['Beta', 'CUSTOMER'],
    ]);

    await h.ctx.prisma.membership.update({ where: { id: membership.id }, data: { status: 'DISABLED' } });
    const after = await agent.get('/api/orgs').expect(200);
    expect(after.body.organizations.map((o: { name: string }) => o.name)).toEqual(['Beta']);
  });

  it('returns organization details including the caller role', async () => {
    const { org } = await createOrg(h, 'a@acme.io');
    const { agent } = await addMember(h, org.id, 'c@acme.io', 'CUSTOMER');
    const res = await agent.get(`/api/orgs/${org.id}`).expect(200);
    expect(res.body.organization).toMatchObject({ id: org.id, role: 'CUSTOMER', customerSignupEnabled: true });
  });
});

describe('PATCH /api/orgs/:orgId', () => {
  it('lets admins update settings', async () => {
    const { agent, org } = await createOrg(h, 'a@acme.io');
    const res = await agent
      .patch(`/api/orgs/${org.id}`)
      .send({ name: 'Acme Global', timezone: 'Europe/London', customerSignupEnabled: false })
      .expect(200);
    expect(res.body.organization).toMatchObject({ name: 'Acme Global', timezone: 'Europe/London', customerSignupEnabled: false });
  });

  it('forbids managers and below', async () => {
    const { org } = await createOrg(h, 'a@acme.io');
    const { agent } = await addMember(h, org.id, 'm@acme.io', 'MANAGER');
    const res = await agent.patch(`/api/orgs/${org.id}`).send({ name: 'Hijacked' }).expect(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('rejects an empty update', async () => {
    const { agent, org } = await createOrg(h, 'a@acme.io');
    await agent.patch(`/api/orgs/${org.id}`).send({}).expect(400);
  });
});
