import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashToken } from '../src/lib/tokens';
import { addMember, createHarness, createOrg, loginAs, resetDatabase, seedUser, tokenFromEmail, type TestHarness } from './helpers';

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

async function setup() {
  const { agent: admin, org } = await createOrg(h, 'admin@acme.io', 'Acme');
  return { admin, org, base: `/api/orgs/${org.id}/invitations` };
}

describe('creating invitations', () => {
  it('stores a hashed token and emails an accept link', async () => {
    const { admin, base } = await setup();
    const res = await admin.post(base).send({ email: 'New.Agent@Acme.io', role: 'AGENT' }).expect(201);
    expect(res.body.invitation).toMatchObject({ email: 'new.agent@acme.io', role: 'AGENT', status: 'PENDING', invitedBy: 'admin' });
    expect(res.body.invitation).not.toHaveProperty('token');

    const email = h.mailer.lastTo('new.agent@acme.io')!;
    expect(email.subject).toContain('Acme');
    expect(email.text).toContain('http://localhost:5173/invitations/accept?token=');
    const token = tokenFromEmail(h.mailer, 'new.agent@acme.io');
    const row = await h.ctx.prisma.invitation.findFirstOrThrow();
    expect(row.tokenHash).toBe(hashToken(token));
  });

  it('enforces who may invite which role', async () => {
    const { org, base } = await setup();
    const manager = await addMember(h, org.id, 'm@acme.io', 'MANAGER');
    await manager.agent.post(base).send({ email: 'x@acme.io', role: 'AGENT' }).expect(201);
    await manager.agent.post(base).send({ email: 'y@acme.io', role: 'TEAM_LEAD' }).expect(201);
    expect((await manager.agent.post(base).send({ email: 'z@acme.io', role: 'MANAGER' }).expect(403)).body.error.code).toBe('ROLE_NOT_ALLOWED');
    await manager.agent.post(base).send({ email: 'z@acme.io', role: 'ADMIN' }).expect(403);
    const lead = await addMember(h, org.id, 'lead@acme.io', 'TEAM_LEAD');
    await lead.agent.post(base).send({ email: 'q@acme.io', role: 'AGENT' }).expect(403);
  });

  it('never invites customers through the staff flow', async () => {
    const { admin, base } = await setup();
    await admin.post(base).send({ email: 'c@acme.io', role: 'CUSTOMER' }).expect(400);
  });

  it('refuses to invite someone who is already a member (including customers and disabled members)', async () => {
    const { admin, org, base } = await setup();
    await addMember(h, org.id, 'buyer@acme.io', 'CUSTOMER');
    expect((await admin.post(base).send({ email: 'buyer@acme.io', role: 'AGENT' }).expect(409)).body.error.code).toBe('ALREADY_MEMBER');
  });

  it('re-inviting the same email replaces the previous pending invitation', async () => {
    const { admin, base } = await setup();
    await admin.post(base).send({ email: 'n@acme.io', role: 'AGENT' }).expect(201);
    const oldToken = tokenFromEmail(h.mailer, 'n@acme.io');
    await admin.post(base).send({ email: 'n@acme.io', role: 'TEAM_LEAD' }).expect(201);
    const list = (await admin.get(base).expect(200)).body.invitations;
    expect(list).toHaveLength(1);
    expect(list[0].role).toBe('TEAM_LEAD');
    await request(h.app).post('/api/invitations/preview').send({ token: oldToken }).expect(400);
  });
});

describe('previewing and accepting', () => {
  async function invite(role: 'AGENT' | 'MANAGER' = 'AGENT', email = 'new@acme.io') {
    const s = await setup();
    await s.admin.post(s.base).send({ email, role }).expect(201);
    return { ...s, token: tokenFromEmail(h.mailer, email) };
  }

  it('preview shows organization, role and invited email without accepting', async () => {
    const { token } = await invite('MANAGER');
    const res = await request(h.app).post('/api/invitations/preview').send({ token }).expect(200);
    expect(res.body.invitation).toMatchObject({ organizationName: 'Acme', role: 'MANAGER', email: 'new@acme.io', invitedBy: 'admin' });
    expect(await h.ctx.prisma.membership.count({ where: { role: 'MANAGER' } })).toBe(0);
  });

  it('accepting creates the membership with the invited role and is single-use', async () => {
    const { org, token } = await invite('MANAGER');
    await seedUser(h, 'new@acme.io');
    const agent = await loginAs(h, 'new@acme.io');
    const res = await agent.post('/api/invitations/accept').send({ token }).expect(200);
    expect(res.body.organization).toMatchObject({ id: org.id, role: 'MANAGER' });
    await agent.get(`/api/orgs/${org.id}/members`).expect(200);
    const again = await agent.post('/api/invitations/accept').send({ token }).expect(400);
    expect(again.body.error.code).toBe('INVALID_TOKEN');
  });

  it('requires a session and the matching email address', async () => {
    const { token } = await invite();
    await request(h.app).post('/api/invitations/accept').send({ token }).expect(401);
    await seedUser(h, 'someone.else@acme.io');
    const wrong = await loginAs(h, 'someone.else@acme.io');
    const res = await wrong.post('/api/invitations/accept').send({ token }).expect(403);
    expect(res.body.error.code).toBe('INVITATION_EMAIL_MISMATCH');
    // The invitation is still usable by the right person.
    await seedUser(h, 'new@acme.io');
    await (await loginAs(h, 'new@acme.io')).post('/api/invitations/accept').send({ token }).expect(200);
  });

  it('rejects expired and revoked invitations', async () => {
    const { admin, base, token } = await invite();
    await seedUser(h, 'new@acme.io');
    const agent = await loginAs(h, 'new@acme.io');

    await h.ctx.prisma.invitation.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await agent.post('/api/invitations/accept').send({ token }).expect(400);
    expect((await admin.get(base)).body.invitations[0].status).toBe('EXPIRED');

    await h.ctx.prisma.invitation.updateMany({ data: { expiresAt: new Date(Date.now() + 60_000) } });
    const id = (await admin.get(base)).body.invitations[0].id;
    await admin.delete(`${base}/${id}`).expect(204);
    await agent.post('/api/invitations/accept').send({ token }).expect(400);
    expect((await admin.get(base)).body.invitations).toHaveLength(0);
  });

  it('resend issues a new token and invalidates the old link', async () => {
    const { admin, base, token: oldToken } = await invite();
    const id = (await admin.get(base)).body.invitations[0].id;
    await admin.post(`${base}/${id}/resend`).expect(200);
    const newToken = tokenFromEmail(h.mailer, 'new@acme.io');
    expect(newToken).not.toBe(oldToken);
    await request(h.app).post('/api/invitations/preview').send({ token: oldToken }).expect(400);
    await request(h.app).post('/api/invitations/preview').send({ token: newToken }).expect(200);
  });

  it('managers cannot revoke or resend invitations for roles they could not grant', async () => {
    const { admin, org, base } = await invite('MANAGER', 'boss@acme.io');
    const id = (await admin.get(base)).body.invitations[0].id;
    const manager = await addMember(h, org.id, 'm@acme.io', 'MANAGER');
    await manager.agent.delete(`${base}/${id}`).expect(403);
    await manager.agent.post(`${base}/${id}/resend`).expect(403);
  });

  it('a person who already joined cannot accept a second invitation to the same org', async () => {
    const { admin, base, org, token } = await invite();
    await seedUser(h, 'new@acme.io');
    // Simulate a race: they joined as a customer after the invitation was sent.
    const user = await h.ctx.prisma.user.findUniqueOrThrow({ where: { email: 'new@acme.io' } });
    await h.ctx.prisma.membership.create({ data: { userId: user.id, organizationId: org.id, role: 'CUSTOMER' } });
    const agent = await loginAs(h, 'new@acme.io');
    expect((await agent.post('/api/invitations/accept').send({ token }).expect(409)).body.error.code).toBe('ALREADY_MEMBER');
    // The failed attempt did not consume the invitation (transaction rolled back).
    expect((await admin.get(base)).body.invitations[0].status).toBe('PENDING');
  });
});
