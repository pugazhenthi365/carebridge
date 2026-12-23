import { DEFAULT_SLA } from '@carebridge/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runSlaCheck } from '../src/jobs/sla-monitor';
import { addBusinessMinutes, businessMinutesBetween, DEFAULT_WINDOWS } from '../src/lib/business-time';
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

const ALWAYS_OPEN = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startMinute: 0, endMinute: 1440 }));

async function setup() {
  const { agent: admin, org } = await createOrg(h, 'admin@acme.io', 'Acme'); // Asia/Kolkata
  const manager = await addMember(h, org.id, 'manager@acme.io', 'MANAGER');
  const agent = await addMember(h, org.id, 'agent@acme.io', 'AGENT');
  const customer = await addMember(h, org.id, 'buyer@client.com', 'CUSTOMER');
  const base = `/api/orgs/${org.id}`;
  const newTicket = async (priority = 'MEDIUM') =>
    (await customer.agent.post(`${base}/tickets`).send({ subject: 'Help needed', body: 'x', priority }).expect(201)).body.ticket;
  return { admin, manager, agent, customer, org, base, newTicket };
}

describe('SLA settings', () => {
  it('returns defaults until configured; admins configure, managers cannot', async () => {
    const s = await setup();
    const res = (await s.agent.agent.get(`${s.base}/settings/sla`).expect(200)).body.settings;
    expect(res.timezone).toBe('Asia/Kolkata');
    expect(res.policies.find((p: { priority: string }) => p.priority === 'URGENT')).toMatchObject({ ...DEFAULT_SLA.URGENT, isDefault: true });
    expect(res.businessHours).toMatchObject({ isDefault: true, days: DEFAULT_WINDOWS });

    const policies = (['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const).map((priority) => ({ priority, firstResponseMinutes: 10, resolutionMinutes: 100 }));
    await s.manager.agent.put(`${s.base}/settings/sla/policies`).send({ policies }).expect(403);
    const updated = (await s.admin.put(`${s.base}/settings/sla/policies`).send({ policies }).expect(200)).body.settings;
    expect(updated.policies.every((p: { firstResponseMinutes: number; isDefault: boolean }) => p.firstResponseMinutes === 10 && !p.isDefault)).toBe(true);

    await s.admin.put(`${s.base}/settings/sla/policies`).send({ policies: policies.slice(0, 2) }).expect(400);
    await s.admin.put(`${s.base}/settings/sla/business-hours`).send({ days: [] }).expect(400);
    const hours = (await s.admin.put(`${s.base}/settings/sla/business-hours`).send({ days: [{ dayOfWeek: 6, startMinute: 600, endMinute: 840 }] }).expect(200)).body.settings;
    expect(hours.businessHours).toEqual({ isDefault: false, days: [{ dayOfWeek: 6, startMinute: 600, endMinute: 840 }] });
  });

  it('manages holidays and audits every settings change', async () => {
    const s = await setup();
    const res = (await s.admin.post(`${s.base}/settings/sla/holidays`).send({ date: '2027-01-26', name: 'Republic Day' }).expect(201)).body.settings;
    expect(res.holidays).toEqual([expect.objectContaining({ date: '2027-01-26', name: 'Republic Day' })]);
    expect((await s.admin.post(`${s.base}/settings/sla/holidays`).send({ date: '2027-01-26', name: 'Again' }).expect(409)).body.error.code).toBe('HOLIDAY_EXISTS');
    await s.admin.delete(`${s.base}/settings/sla/holidays/${res.holidays[0].id}`).expect(200);
    const actions = (await h.ctx.prisma.auditLog.findMany({ where: { organizationId: s.org.id }, orderBy: { createdAt: 'asc' } })).map((a) => a.action);
    expect(actions).toEqual(['organization.created', 'holiday.created', 'holiday.deleted']);
  });
});

describe('SLA deadlines on tickets', () => {
  it('computes due dates in the organization time zone with its calendar', async () => {
    const s = await setup();
    const t = await s.newTicket('HIGH');
    const row = await h.ctx.prisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    const cal = { timeZone: 'Asia/Kolkata', windows: DEFAULT_WINDOWS, holidays: [] };
    expect(row.firstResponseDueAt!.toISOString()).toBe(addBusinessMinutes(row.createdAt, DEFAULT_SLA.HIGH.firstResponseMinutes, cal).toISOString());
    expect(row.resolutionDueAt!.toISOString()).toBe(addBusinessMinutes(row.createdAt, DEFAULT_SLA.HIGH.resolutionMinutes, cal).toISOString());

    const staffView = (await s.agent.agent.get(`${s.base}/tickets/${t.id}`).expect(200)).body.ticket;
    expect(staffView.sla).toMatchObject({ firstRespondedAt: null, paused: false, firstResponseBreached: false });
    const customerView = await s.customer.agent.get(`${s.base}/tickets/${t.id}`).expect(200);
    expect(customerView.body.ticket.sla).toBeUndefined();
  });

  it('uses the configured policy for new tickets', async () => {
    const s = await setup();
    await s.admin.put(`${s.base}/settings/sla/business-hours`).send({ days: ALWAYS_OPEN }).expect(200);
    const policies = (['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const).map((priority) => ({ priority, firstResponseMinutes: 15, resolutionMinutes: 90 }));
    await s.admin.put(`${s.base}/settings/sla/policies`).send({ policies }).expect(200);
    const t = await s.newTicket('LOW');
    const row = await h.ctx.prisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.firstResponseDueAt!.getTime() - row.createdAt.getTime()).toBe(15 * 60_000);
    expect(row.resolutionDueAt!.getTime() - row.createdAt.getTime()).toBe(90 * 60_000);
  });

  it('first response = first staff PUBLIC reply; internal notes do not count; late replies are flagged', async () => {
    const s = await setup();
    const t = await s.newTicket();
    await s.agent.agent.post(`${s.base}/tickets/${t.id}/messages`).send({ type: 'INTERNAL_NOTE', body: 'looking' }).expect(201);
    expect((await h.ctx.prisma.ticket.findUniqueOrThrow({ where: { id: t.id } })).firstRespondedAt).toBeNull();

    await h.ctx.prisma.ticket.update({ where: { id: t.id }, data: { firstResponseDueAt: new Date(Date.now() - 60_000) } });
    await s.agent.agent.post(`${s.base}/tickets/${t.id}/messages`).send({ body: 'Hello!' }).expect(201);
    const row = await h.ctx.prisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.firstRespondedAt).not.toBeNull();
    expect(row.firstResponseBreached).toBe(true);

    // A later reply does not move the first-response time.
    await s.agent.agent.post(`${s.base}/tickets/${t.id}/messages`).send({ body: 'Again' }).expect(201);
    expect((await h.ctx.prisma.ticket.findUniqueOrThrow({ where: { id: t.id } })).firstRespondedAt).toEqual(row.firstRespondedAt);
  });

  it('pauses the resolution clock while PENDING and extends the deadline by the paused business time', async () => {
    const s = await setup();
    await s.admin.put(`${s.base}/settings/sla/business-hours`).send({ days: ALWAYS_OPEN }).expect(200);
    const t = await s.newTicket();
    const before = await h.ctx.prisma.ticket.findUniqueOrThrow({ where: { id: t.id } });

    await s.agent.agent.patch(`${s.base}/tickets/${t.id}`).send({ status: 'PENDING' }).expect(200);
    const paused = await h.ctx.prisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    expect(paused.slaPausedAt).not.toBeNull();
    expect((await s.agent.agent.get(`${s.base}/tickets/${t.id}`)).body.ticket.sla.paused).toBe(true);

    // Pretend the ticket has been waiting on the customer for 2 hours.
    await h.ctx.prisma.ticket.update({ where: { id: t.id }, data: { slaPausedAt: new Date(Date.now() - 2 * 3_600_000) } });
    await s.customer.agent.post(`${s.base}/tickets/${t.id}/messages`).send({ body: 'Here you go' }).expect(201); // back to OPEN
    const resumed = await h.ctx.prisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    expect(resumed.status).toBe('OPEN');
    expect(resumed.slaPausedAt).toBeNull();
    expect(resumed.slaPausedMinutes).toBeGreaterThanOrEqual(119);
    expect(resumed.slaPausedMinutes).toBeLessThanOrEqual(121);
    expect(resumed.resolutionDueAt!.getTime() - before.resolutionDueAt!.getTime()).toBe(resumed.slaPausedMinutes * 60_000);
    expect(resumed.firstResponseDueAt).toEqual(before.firstResponseDueAt); // first response never pauses
  });

  it('paused business time excludes nights and weekends', async () => {
    const s = await setup();
    const t = await s.newTicket();
    await s.agent.agent.patch(`${s.base}/tickets/${t.id}`).send({ status: 'ON_HOLD' }).expect(200);
    const pausedAt = new Date(Date.now() - 4 * 86_400_000);
    await h.ctx.prisma.ticket.update({ where: { id: t.id }, data: { slaPausedAt: pausedAt } });
    await s.agent.agent.patch(`${s.base}/tickets/${t.id}`).send({ status: 'IN_PROGRESS' }).expect(200);
    const row = await h.ctx.prisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    const expected = businessMinutesBetween(pausedAt, new Date(), { timeZone: 'Asia/Kolkata', windows: DEFAULT_WINDOWS, holidays: [] });
    expect(Math.abs(row.slaPausedMinutes - expected)).toBeLessThanOrEqual(1);
    expect(row.slaPausedMinutes).toBeLessThan(4 * 24 * 60); // far less than wall-clock time
  });

  it('changing priority recomputes the deadlines', async () => {
    const s = await setup();
    await s.admin.put(`${s.base}/settings/sla/business-hours`).send({ days: ALWAYS_OPEN }).expect(200);
    const t = await s.newTicket('LOW');
    await s.agent.agent.patch(`${s.base}/tickets/${t.id}`).send({ priority: 'URGENT' }).expect(200);
    const row = await h.ctx.prisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.firstResponseDueAt!.getTime() - row.createdAt.getTime()).toBe(DEFAULT_SLA.URGENT.firstResponseMinutes * 60_000);
    expect(row.resolutionDueAt!.getTime() - row.createdAt.getTime()).toBe(DEFAULT_SLA.URGENT.resolutionMinutes * 60_000);
  });

  it('resolving after the deadline records a resolution breach', async () => {
    const s = await setup();
    const t = await s.newTicket();
    await h.ctx.prisma.ticket.update({ where: { id: t.id }, data: { resolutionDueAt: new Date(Date.now() - 1000) } });
    await s.agent.agent.patch(`${s.base}/tickets/${t.id}`).send({ status: 'RESOLVED' }).expect(200);
    expect((await h.ctx.prisma.ticket.findUniqueOrThrow({ where: { id: t.id } })).resolutionBreached).toBe(true);
  });
});

describe('SLA breach monitor', () => {
  it('flags overdue tickets once and notifies the assignee and managers, never the customer', async () => {
    const s = await setup();
    const t = await s.newTicket();
    await s.agent.agent.patch(`${s.base}/tickets/${t.id}`).send({ assigneeMembershipId: s.agent.membership.id }).expect(200);
    await h.ctx.prisma.ticket.update({ where: { id: t.id }, data: { firstResponseDueAt: new Date(Date.now() - 60_000) } });
    await h.ctx.prisma.notification.deleteMany();

    expect(await runSlaCheck(h.ctx)).toEqual({ firstResponse: 1, resolution: 0 });
    expect(await runSlaCheck(h.ctx)).toEqual({ firstResponse: 0, resolution: 0 }); // idempotent

    const notes = await h.ctx.prisma.notification.findMany({ include: { user: true } });
    expect(notes.map((n) => n.user.email).sort()).toEqual(['admin@acme.io', 'agent@acme.io', 'manager@acme.io']);
    expect(notes.every((n) => n.type === 'SLA_BREACHED')).toBe(true);
    expect((await s.agent.agent.get(`${s.base}/tickets/${t.id}`)).body.ticket.sla.firstResponseBreached).toBe(true);
  });

  it('does not flag paused, resolved or answered tickets', async () => {
    const s = await setup();
    const [a, b, c] = [await s.newTicket(), await s.newTicket(), await s.newTicket()];
    await s.agent.agent.patch(`${s.base}/tickets/${a.id}`).send({ status: 'PENDING' }).expect(200);
    await s.agent.agent.post(`${s.base}/tickets/${b.id}/messages`).send({ body: 'hi', status: 'RESOLVED' }).expect(201);
    await s.agent.agent.post(`${s.base}/tickets/${c.id}/messages`).send({ body: 'answered' }).expect(201);
    const past = new Date(Date.now() - 60_000);
    await h.ctx.prisma.ticket.updateMany({ data: { resolutionDueAt: past } });
    await h.ctx.prisma.ticket.updateMany({ where: { id: a.id }, data: { firstResponseDueAt: new Date(Date.now() + 3_600_000) } });
    const r = await runSlaCheck(h.ctx);
    expect(r.firstResponse).toBe(0);
    expect(r.resolution).toBe(1); // only c: answered but still open
    expect((await h.ctx.prisma.ticket.findUniqueOrThrow({ where: { id: c.id } })).resolutionBreached).toBe(true);
  });
});
