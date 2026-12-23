import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashToken } from '../src/lib/tokens';
import { createHarness, createVerifiedUser, PASSWORD, resetDatabase, tokenFromEmail, type TestHarness } from './helpers';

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

const register = (body: object) => request(h.app).post('/api/auth/register').send(body);

describe('POST /api/auth/register', () => {
  it('creates an unverified user, stores a scrypt hash and emails a verification link', async () => {
    const res = await register({ name: 'Ana', email: 'Ana@Example.com', password: PASSWORD }).expect(201);
    expect(res.body.message).toMatch(/verification link/);

    const user = await h.ctx.prisma.user.findUniqueOrThrow({ where: { email: 'ana@example.com' } });
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.passwordHash).toMatch(/^scrypt\$/);
    expect(user.passwordHash).not.toContain(PASSWORD);

    const email = h.mailer.lastTo('ana@example.com');
    expect(email?.subject).toMatch(/Verify/);
    expect(email?.text).toContain('http://localhost:5173/verify-email?token=');
  });

  it('stores only the hash of the verification token', async () => {
    await register({ name: 'Ana', email: 'ana@example.com', password: PASSWORD }).expect(201);
    const raw = tokenFromEmail(h.mailer, 'ana@example.com');
    const row = await h.ctx.prisma.authToken.findFirstOrThrow();
    expect(row.tokenHash).toBe(hashToken(raw));
    expect(row.tokenHash).not.toBe(raw);
  });

  it('does not reveal that an email is already registered', async () => {
    const first = await register({ name: 'Ana', email: 'ana@example.com', password: PASSWORD }).expect(201);
    const second = await register({ name: 'Imposter', email: 'ana@example.com', password: 'another-pass-1' }).expect(201);
    expect(second.body).toEqual(first.body);
    expect(await h.ctx.prisma.user.count()).toBe(1);
    expect(h.mailer.lastTo('ana@example.com')?.subject).toMatch(/already have/);
  });

  it('rejects invalid input with field-level details', async () => {
    const res = await register({ name: '', email: 'not-an-email', password: 'short' }).expect(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const paths = res.body.error.details.map((d: { path: string }) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['name', 'email', 'password']));
  });

  it('rejects malformed JSON with a clean 400', async () => {
    const res = await request(h.app)
      .post('/api/auth/register')
      .set('Content-Type', 'application/json')
      .send('{"name":')
      .expect(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });
});

describe('email verification', () => {
  it('verifies once and rejects reuse of the same link', async () => {
    await register({ name: 'Ana', email: 'ana@example.com', password: PASSWORD });
    const token = tokenFromEmail(h.mailer, 'ana@example.com');

    await request(h.app).post('/api/auth/verify-email').send({ token }).expect(200);
    const user = await h.ctx.prisma.user.findUniqueOrThrow({ where: { email: 'ana@example.com' } });
    expect(user.emailVerifiedAt).not.toBeNull();

    const again = await request(h.app).post('/api/auth/verify-email').send({ token }).expect(400);
    expect(again.body.error.code).toBe('INVALID_TOKEN');
  });

  it('rejects expired tokens', async () => {
    await register({ name: 'Ana', email: 'ana@example.com', password: PASSWORD });
    const token = tokenFromEmail(h.mailer, 'ana@example.com');
    await h.ctx.prisma.authToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await request(h.app).post('/api/auth/verify-email').send({ token }).expect(400);
  });

  it('resending invalidates the previous link', async () => {
    await register({ name: 'Ana', email: 'ana@example.com', password: PASSWORD });
    const oldToken = tokenFromEmail(h.mailer, 'ana@example.com');
    await request(h.app).post('/api/auth/resend-verification').send({ email: 'ana@example.com' }).expect(200);
    const newToken = tokenFromEmail(h.mailer, 'ana@example.com');
    expect(newToken).not.toBe(oldToken);
    await request(h.app).post('/api/auth/verify-email').send({ token: oldToken }).expect(400);
    await request(h.app).post('/api/auth/verify-email').send({ token: newToken }).expect(200);
  });

  it('only one of two concurrent uses of a token succeeds', async () => {
    await register({ name: 'Ana', email: 'ana@example.com', password: PASSWORD });
    const token = tokenFromEmail(h.mailer, 'ana@example.com');
    const results = await Promise.all([
      request(h.app).post('/api/auth/verify-email').send({ token }),
      request(h.app).post('/api/auth/verify-email').send({ token }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
  });
});

describe('login, session and logout', () => {
  it('blocks login until the email is verified', async () => {
    await register({ name: 'Ana', email: 'ana@example.com', password: PASSWORD });
    const res = await request(h.app).post('/api/auth/login').send({ email: 'ana@example.com', password: PASSWORD }).expect(403);
    expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('returns the same error for a wrong password and an unknown email', async () => {
    await createVerifiedUser(h);
    const wrong = await request(h.app).post('/api/auth/login').send({ email: 'ana@example.com', password: 'nope-nope-1' }).expect(401);
    const unknown = await request(h.app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'nope-nope-1' }).expect(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('sets an HTTP-only SameSite session cookie and stores only its hash', async () => {
    await createVerifiedUser(h);
    const res = await request(h.app).post('/api/auth/login').send({ email: 'ana@example.com', password: PASSWORD }).expect(200);
    const cookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('cb_session='))!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\//);
    const raw = decodeURIComponent(cookie.split(';')[0]!.split('=')[1]!);
    const session = await h.ctx.prisma.session.findUnique({ where: { tokenHash: hashToken(raw) } });
    expect(session).not.toBeNull();
    expect(res.body.user).toMatchObject({ email: 'ana@example.com', emailVerified: true, memberships: [] });
  });

  it('GET /me requires a session and returns the user with memberships', async () => {
    await request(h.app).get('/api/auth/me').expect(401);
    const agent = await createVerifiedUser(h);

    const user = await h.ctx.prisma.user.findUniqueOrThrow({ where: { email: 'ana@example.com' } });
    const org = await h.ctx.prisma.organization.create({ data: { name: 'Acme', slug: 'acme' } });
    await h.ctx.prisma.membership.create({ data: { userId: user.id, organizationId: org.id, role: 'MANAGER' } });

    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.user.memberships).toEqual([
      { organizationId: org.id, organizationName: 'Acme', organizationSlug: 'acme', role: 'MANAGER' },
    ]);
    expect(me.body.user).not.toHaveProperty('passwordHash');
  });

  it('logout deletes the server-side session so the cookie stops working', async () => {
    const agent = await createVerifiedUser(h);
    await agent.get('/api/auth/me').expect(200);
    await agent.post('/api/auth/logout').expect(204);
    expect(await h.ctx.prisma.session.count()).toBe(0);
    await agent.get('/api/auth/me').expect(401);
  });

  it('a stolen cookie value is useless after logout (server-side revocation)', async () => {
    await createVerifiedUser(h);
    const login = await request(h.app).post('/api/auth/login').send({ email: 'ana@example.com', password: PASSWORD });
    const cookie = ([] as string[]).concat(login.headers['set-cookie'] ?? []).find((c) => c.startsWith('cb_session='))!.split(';')[0]!;
    await request(h.app).get('/api/auth/me').set('Cookie', cookie).expect(200);
    await request(h.app).post('/api/auth/logout').set('Cookie', cookie).expect(204);
    await request(h.app).get('/api/auth/me').set('Cookie', cookie).expect(401);
  });

  it('rejects expired sessions', async () => {
    const agent = await createVerifiedUser(h);
    await h.ctx.prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await agent.get('/api/auth/me').expect(401);
    expect(await h.ctx.prisma.session.count()).toBe(0);
  });

  it('enforces the absolute session lifetime even when idle expiry is in the future', async () => {
    const agent = await createVerifiedUser(h);
    await h.ctx.prisma.session.updateMany({ data: { absoluteExpiresAt: new Date(Date.now() - 1000) } });
    await agent.get('/api/auth/me').expect(401);
  });

  it('issues a fresh session on login and discards the previous one (session fixation)', async () => {
    const agent = await createVerifiedUser(h);
    const before = await h.ctx.prisma.session.findFirstOrThrow();
    await agent.post('/api/auth/login').send({ email: 'ana@example.com', password: PASSWORD }).expect(200);
    const sessions = await h.ctx.prisma.session.findMany();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.id).not.toBe(before.id);
  });

  it('logout-all revokes every session of the user', async () => {
    const a = await createVerifiedUser(h);
    const b = request.agent(h.app);
    await b.post('/api/auth/login').send({ email: 'ana@example.com', password: PASSWORD }).expect(200);
    expect(await h.ctx.prisma.session.count()).toBe(2);
    await a.post('/api/auth/logout-all').expect(204);
    await b.get('/api/auth/me').expect(401);
  });
});

describe('password reset', () => {
  it('responds identically for known and unknown emails', async () => {
    await createVerifiedUser(h);
    const known = await request(h.app).post('/api/auth/forgot-password').send({ email: 'ana@example.com' }).expect(200);
    const unknown = await request(h.app).post('/api/auth/forgot-password').send({ email: 'x@example.com' }).expect(200);
    expect(known.body).toEqual(unknown.body);
    expect(h.mailer.lastTo('x@example.com')).toBeUndefined();
  });

  it('resets the password, revokes all sessions and the link is single-use', async () => {
    const agent = await createVerifiedUser(h);
    await request(h.app).post('/api/auth/forgot-password').send({ email: 'ana@example.com' }).expect(200);
    const token = tokenFromEmail(h.mailer, 'ana@example.com');

    await request(h.app).post('/api/auth/reset-password').send({ token, password: 'brand-new-pass-7' }).expect(200);
    await agent.get('/api/auth/me').expect(401); // old session revoked
    await request(h.app).post('/api/auth/reset-password').send({ token, password: 'another-pass-8' }).expect(400);

    await request(h.app).post('/api/auth/login').send({ email: 'ana@example.com', password: PASSWORD }).expect(401);
    await request(h.app).post('/api/auth/login').send({ email: 'ana@example.com', password: 'brand-new-pass-7' }).expect(200);
  });

  it('a verification token cannot be used as a reset token', async () => {
    await register({ name: 'Ana', email: 'ana@example.com', password: PASSWORD });
    const verificationToken = tokenFromEmail(h.mailer, 'ana@example.com');
    await request(h.app)
      .post('/api/auth/reset-password')
      .send({ token: verificationToken, password: 'brand-new-pass-7' })
      .expect(400);
  });

  it('resetting also verifies an unverified email (inbox ownership proven)', async () => {
    await register({ name: 'Ana', email: 'ana@example.com', password: PASSWORD });
    await request(h.app).post('/api/auth/forgot-password').send({ email: 'ana@example.com' });
    const token = tokenFromEmail(h.mailer, 'ana@example.com');
    await request(h.app).post('/api/auth/reset-password').send({ token, password: 'brand-new-pass-7' }).expect(200);
    await request(h.app).post('/api/auth/login').send({ email: 'ana@example.com', password: 'brand-new-pass-7' }).expect(200);
  });
});

describe('change password', () => {
  it('requires the current password and signs out other devices only', async () => {
    const a = await createVerifiedUser(h);
    const b = request.agent(h.app);
    await b.post('/api/auth/login').send({ email: 'ana@example.com', password: PASSWORD }).expect(200);

    const bad = await a.post('/api/auth/change-password').send({ currentPassword: 'wrong-one-1', newPassword: 'brand-new-pass-7' }).expect(400);
    expect(bad.body.error.code).toBe('INVALID_CURRENT_PASSWORD');

    await a.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'brand-new-pass-7' }).expect(200);
    await a.get('/api/auth/me').expect(200);
    await b.get('/api/auth/me').expect(401);
  });
});

describe('security middleware', () => {
  it('rejects state-changing requests from a foreign Origin (CSRF)', async () => {
    const res = await request(h.app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'a@b.co', password: 'x' })
      .expect(403);
    expect(res.body.error.code).toBe('BAD_ORIGIN');
  });

  it('allows requests from the web app origin and returns CORS credentials headers', async () => {
    const res = await request(h.app)
      .post('/api/auth/forgot-password')
      .set('Origin', 'http://localhost:5173')
      .send({ email: 'a@b.co' })
      .expect(200);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('sets security headers and hides Express', async () => {
    const res = await request(h.app).get('/api/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'ok' });
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('returns JSON 404 for unknown routes', async () => {
    const res = await request(h.app).get('/api/nope').expect(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('rate limiting', () => {
  it('limits repeated login attempts when enabled', async () => {
    const limited = createHarness({ NODE_ENV: 'development' });
    try {
      const attempt = () => request(limited.app).post('/api/auth/login').send({ email: 'ana@example.com', password: 'wrong-pass-1' });
      for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(401);
      const blocked = await attempt();
      expect(blocked.status).toBe(429);
      expect(blocked.body.error.code).toBe('RATE_LIMITED');
    } finally {
      await limited.ctx.prisma.$disconnect();
    }
  });
});
