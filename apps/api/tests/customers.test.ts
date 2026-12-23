import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addMember, createHarness, createOrg, loginAs, resetDatabase, seedUser, type TestHarness } from './helpers';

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
  const agent = await addMember(h, org.id, 'agent@acme.io', 'AGENT');
  return { admin, org, agent, base: `/api/orgs/${org.id}/customers` };
}

describe('staff customer management', () => {
  it('agents create, read and update customers', async () => {
    const s = await setup();
    const created = await s.agent.agent
      .post(s.base)
      .send({ name: 'Priya Nair', email: 'Priya@Client.com', phone: '+91 98765 43210', company: 'Client Co', notes: 'VIP' })
      .expect(201);
    expect(created.body.customer).toMatchObject({ name: 'Priya Nair', email: 'priya@client.com', hasPortalAccount: false });
    const id = created.body.customer.id;

    await s.agent.agent.get(`${s.base}/${id}`).expect(200);
    const updated = await s.agent.agent.patch(`${s.base}/${id}`).send({ company: '', notes: 'Prefers email' }).expect(200);
    expect(updated.body.customer).toMatchObject({ company: null, notes: 'Prefers email' });
  });

  it('customer emails are unique per organization', async () => {
    const s = await setup();
    await s.admin.post(s.base).send({ name: 'A', email: 'a@client.com' }).expect(201);
    expect((await s.admin.post(s.base).send({ name: 'B', email: 'A@client.com' }).expect(409)).body.error.code).toBe('CUSTOMER_EXISTS');
    const b = (await s.admin.post(s.base).send({ name: 'B', email: 'b@client.com' }).expect(201)).body.customer;
    await s.admin.patch(`${s.base}/${b.id}`).send({ email: 'a@client.com' }).expect(409);
  });

  it('only admins and managers can delete customers', async () => {
    const s = await setup();
    const c = (await s.admin.post(s.base).send({ name: 'A', email: 'a@client.com' }).expect(201)).body.customer;
    await s.agent.agent.delete(`${s.base}/${c.id}`).expect(403);
    const manager = await addMember(h, s.org.id, 'm@acme.io', 'MANAGER');
    await manager.agent.delete(`${s.base}/${c.id}`).expect(204);
    await s.admin.get(`${s.base}/${c.id}`).expect(404);
  });

  it('searches name, email and company case-insensitively, with pagination', async () => {
    const s = await setup();
    const people = [
      ['Aarav Shah', 'aarav@globex.com', 'Globex'],
      ['Bella Cruz', 'bella@initech.com', 'Initech'],
      ['Chen Wei', 'chen@globex.com', 'Globex'],
      ['Dana Fox', 'dana@umbrella.com', 'Umbrella'],
      ['Eli Stone', 'eli@initech.com', 'Initech'],
    ];
    for (const [name, email, company] of people) await s.admin.post(s.base).send({ name, email, company }).expect(201);

    const globex = (await s.admin.get(`${s.base}?search=GLOBEX`).expect(200)).body;
    expect(globex.items.map((c: { name: string }) => c.name)).toEqual(['Aarav Shah', 'Chen Wei']);
    expect(globex.total).toBe(2);

    const page2 = (await s.admin.get(`${s.base}?page=2&pageSize=2`).expect(200)).body;
    expect(page2).toMatchObject({ page: 2, pageSize: 2, total: 5 });
    expect(page2.items.map((c: { name: string }) => c.name)).toEqual(['Chen Wei', 'Dana Fox']);

    await s.admin.get(`${s.base}?pageSize=500`).expect(400);
  });

  it('rejects invalid input', async () => {
    const s = await setup();
    const res = await s.admin.post(s.base).send({ name: '', email: 'nope', notes: 'x'.repeat(2001) }).expect(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(expect.arrayContaining(['name', 'email', 'notes']));
  });
});

describe('customer portal join', () => {
  it('exposes public portal information by slug', async () => {
    const s = await setup();
    const res = await request(h.app).get(`/api/portal/${s.org.slug}`).expect(200);
    expect(res.body.organization).toEqual({ name: 'Acme', slug: s.org.slug, customerSignupEnabled: true });
    await request(h.app).get('/api/portal/does-not-exist').expect(404);
  });

  it('a signed-in user joins as a CUSTOMER and gets a customer record', async () => {
    const s = await setup();
    await seedUser(h, 'buyer@mail.com', 'Buyer One');
    const buyer = await loginAs(h, 'buyer@mail.com');
    const res = await buyer.post(`/api/portal/${s.org.slug}/join`).expect(201);
    expect(res.body.organization).toMatchObject({ id: s.org.id, role: 'CUSTOMER' });

    const list = (await s.agent.agent.get(s.base).expect(200)).body.items;
    expect(list).toEqual([expect.objectContaining({ name: 'Buyer One', email: 'buyer@mail.com', hasPortalAccount: true })]);
    // Customers cannot use staff endpoints.
    await buyer.get(s.base).expect(403);
  });

  it('links to a customer record that staff created earlier with the same email', async () => {
    const s = await setup();
    const pre = (await s.agent.agent.post(s.base).send({ name: 'Pre Created', email: 'buyer@mail.com', company: 'Kept' }).expect(201)).body.customer;
    await seedUser(h, 'buyer@mail.com', 'Buyer One');
    await (await loginAs(h, 'buyer@mail.com')).post(`/api/portal/${s.org.slug}/join`).expect(201);
    const after = (await s.agent.agent.get(`${s.base}/${pre.id}`).expect(200)).body.customer;
    expect(after).toMatchObject({ name: 'Pre Created', company: 'Kept', hasPortalAccount: true });
    expect(await h.ctx.prisma.customer.count()).toBe(1);
  });

  it('cannot join twice, and staff cannot join their own organization as customers', async () => {
    const s = await setup();
    await seedUser(h, 'buyer@mail.com');
    const buyer = await loginAs(h, 'buyer@mail.com');
    await buyer.post(`/api/portal/${s.org.slug}/join`).expect(201);
    expect((await buyer.post(`/api/portal/${s.org.slug}/join`).expect(409)).body.error.code).toBe('ALREADY_MEMBER');
    await s.agent.agent.post(`/api/portal/${s.org.slug}/join`).expect(409);
    expect(await h.ctx.prisma.customer.count()).toBe(1); // failed joins rolled back
  });

  it('respects the organization setting that disables customer sign-up', async () => {
    const s = await setup();
    await s.admin.patch(`/api/orgs/${s.org.id}`).send({ customerSignupEnabled: false }).expect(200);
    await seedUser(h, 'buyer@mail.com');
    const res = await (await loginAs(h, 'buyer@mail.com')).post(`/api/portal/${s.org.slug}/join`).expect(403);
    expect(res.body.error.code).toBe('SIGNUP_DISABLED');
  });

  it('requires a session to join', async () => {
    const s = await setup();
    await request(h.app).post(`/api/portal/${s.org.slug}/join`).expect(401);
  });

  it('a portal customer email cannot be edited by staff, and deleting the customer removes portal access', async () => {
    const s = await setup();
    await seedUser(h, 'buyer@mail.com');
    const buyer = await loginAs(h, 'buyer@mail.com');
    await buyer.post(`/api/portal/${s.org.slug}/join`).expect(201);
    const c = (await s.admin.get(s.base)).body.items[0];

    expect((await s.admin.patch(`${s.base}/${c.id}`).send({ email: 'new@mail.com' }).expect(400)).body.error.code).toBe('EMAIL_MANAGED_BY_ACCOUNT');
    await s.admin.patch(`${s.base}/${c.id}`).send({ phone: '123' }).expect(200);

    await buyer.get(`/api/orgs/${s.org.id}`).expect(200);
    await s.admin.delete(`${s.base}/${c.id}`).expect(204);
    await buyer.get(`/api/orgs/${s.org.id}`).expect(404);
    expect(await h.ctx.prisma.user.findUnique({ where: { email: 'buyer@mail.com' } })).not.toBeNull();
  });
});
