import type { Express } from 'express';
import request from 'supertest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import type { AppContext } from '../src/context';
import { createLogger } from '../src/lib/logger';
import { MemoryMailer } from '../src/lib/mailer';
import { hashPassword } from '../src/lib/password';
import { createPrismaClient } from '../src/lib/prisma';
import { DatabaseAttachmentStorage } from '../src/lib/storage';
import type { Role } from '@carebridge/shared';

export interface TestHarness {
  app: Express;
  ctx: AppContext;
  mailer: MemoryMailer;
}

export function createHarness(overrides: Partial<NodeJS.ProcessEnv> = {}): TestHarness {
  const env = loadEnv({ ...process.env, ...overrides });
  const mailer = new MemoryMailer();
  const ctx: AppContext = {
    env,
    prisma: createPrismaClient(env.DATABASE_URL),
    mailer,
    logger: createLogger(process.env.PROBE_LOG ?? 'silent'),
    storage: new DatabaseAttachmentStorage(),
  };
  return { app: createApp(ctx), ctx, mailer };
}

/** Empties every table between tests (fast, keeps the schema). */
export async function resetDatabase(ctx: AppContext): Promise<void> {
  await ctx.prisma.$executeRawUnsafe(
    'TRUNCATE TABLE notifications, jobs, audit_logs, sla_policies, business_hours, holidays, attachment_blobs, ticket_attachments, ticket_events, ticket_messages, tickets, team_members, teams, invitations, customers, auth_tokens, sessions, memberships, organizations, users RESTART IDENTITY CASCADE',
  );
}

/** Pulls the ?token= value out of the most recent email sent to `email`. */
export function tokenFromEmail(mailer: MemoryMailer, email: string): string {
  const message = mailer.lastTo(email);
  if (!message) throw new Error(`No email sent to ${email}`);
  const match = message.text.match(/token=([A-Za-z0-9_-]+)/);
  if (!match?.[1]) throw new Error(`No token link in email "${message.subject}"`);
  return match[1];
}

export const PASSWORD = 'correct-horse-42';

/** Registers, verifies and logs in a user; returns a cookie-keeping agent. */
export async function createVerifiedUser(h: TestHarness, email = 'ana@example.com', name = 'Ana Agent') {
  await request(h.app).post('/api/auth/register').send({ name, email, password: PASSWORD }).expect(201);
  const token = tokenFromEmail(h.mailer, email);
  await request(h.app).post('/api/auth/verify-email').send({ token }).expect(200);
  const agent = request.agent(h.app);
  await agent.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return agent;
}

// ── Phase 2 helpers: create users directly in the database (fast) and sign them in through the API.

let passwordHash: Promise<string> | undefined;

export async function seedUser(h: TestHarness, email: string, name = email.split('@')[0]!) {
  passwordHash ??= hashPassword(PASSWORD);
  return h.ctx.prisma.user.create({ data: { email, name, passwordHash: await passwordHash, emailVerifiedAt: new Date() } });
}

export async function loginAs(h: TestHarness, email: string) {
  const agent = request.agent(h.app);
  await agent.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
  return agent;
}

/** Creates an organization through the API; the creator becomes its ADMIN. */
export async function createOrg(h: TestHarness, adminEmail: string, name = 'Acme Support') {
  await seedUser(h, adminEmail);
  const agent = await loginAs(h, adminEmail);
  const res = await agent.post('/api/orgs').send({ name, timezone: 'Asia/Kolkata' }).expect(201);
  return { agent, org: res.body.organization as { id: string; slug: string; name: string } };
}

/** Adds a user with the given role to an organization (directly) and signs them in. */
export async function addMember(h: TestHarness, orgId: string, email: string, role: Role) {
  const user = await seedUser(h, email);
  const membership = await h.ctx.prisma.membership.create({ data: { userId: user.id, organizationId: orgId, role } });
  const agent = await loginAs(h, email);
  return { user, membership, agent };
}
