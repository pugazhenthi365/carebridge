/**
 * Demo data for local development, screenshots and end-to-end tests.
 *
 *   npm run db:seed -w @carebridge/api            # creates the demo org if missing
 *   npm run db:seed -w @carebridge/api -- --reset # deletes and recreates it
 *
 * Uses the real services (tickets, SLA, notifications, audit) so the data is
 * exactly what the application would produce. Refuses to run with
 * NODE_ENV=production unless SEED_ALLOW_PRODUCTION=1 (e.g. a public demo).
 */
import { createContext } from '../src/bootstrap';
import { hashPassword } from '../src/lib/password';
import { TicketsService, type TicketActor } from '../src/modules/tickets/tickets.service';

export const DEMO_PASSWORD = 'Demo-pass-123';
export const DEMO_SLUG = 'acme';
const DOMAIN = 'demo.carebridge.dev';

const ctx = createContext();
const { prisma, env } = ctx;

if (env.NODE_ENV === 'production' && process.env.SEED_ALLOW_PRODUCTION !== '1') {
  console.error('Refusing to seed a production database. Set SEED_ALLOW_PRODUCTION=1 to override.');
  process.exit(1);
}

const people = [
  { key: 'admin', name: 'Asha Admin', role: 'ADMIN' },
  { key: 'manager', name: 'Maya Manager', role: 'MANAGER' },
  { key: 'lead', name: 'Leo Lead', role: 'TEAM_LEAD' },
  { key: 'agent', name: 'Arjun Agent', role: 'AGENT' },
  { key: 'agent2', name: 'Ananya Agent', role: 'AGENT' },
  { key: 'customer', name: 'Chris Customer', role: 'CUSTOMER' },
  { key: 'customer2', name: 'Dana Customer', role: 'CUSTOMER' },
] as const;
const email = (key: string) => `${key}@${DOMAIN}`;

async function reset() {
  const org = await prisma.organization.findUnique({ where: { slug: DEMO_SLUG } });
  if (org) {
    // Tickets restrict customer deletion, so remove tickets first, then the org cascades.
    await prisma.ticket.deleteMany({ where: { organizationId: org.id } });
    await prisma.organization.delete({ where: { id: org.id } });
  }
  await prisma.user.deleteMany({ where: { email: { endsWith: `@${DOMAIN}` } } });
  await prisma.attachmentBlob.deleteMany({ where: { key: { startsWith: `${org?.id ?? 'none'}/` } } });
}

async function main() {
  if (process.argv.includes('--reset')) await reset();
  if (await prisma.organization.findUnique({ where: { slug: DEMO_SLUG } })) {
    console.log(`Demo organization "${DEMO_SLUG}" already exists (use --reset to recreate).`);
    return;
  }

  const passwordHash = await hashPassword(DEMO_PASSWORD);
  const org = await prisma.organization.create({ data: { name: 'Acme Support', slug: DEMO_SLUG, timezone: 'Asia/Kolkata' } });
  const users: Record<string, { id: string; name: string; email: string; membershipId: string; role: (typeof people)[number]['role'] }> = {};
  for (const p of people) {
    const u = await prisma.user.create({ data: { email: email(p.key), name: p.name, passwordHash, emailVerifiedAt: new Date() } });
    const m = await prisma.membership.create({ data: { userId: u.id, organizationId: org.id, role: p.role } });
    users[p.key] = { id: u.id, name: u.name, email: u.email, membershipId: m.id, role: p.role };
  }
  await prisma.auditLog.create({ data: { organizationId: org.id, actorId: users.admin!.id, action: 'organization.created', targetType: 'organization', targetId: org.id, metadata: { name: org.name, slug: DEMO_SLUG, seeded: true } } });

  const billing = await prisma.team.create({ data: { organizationId: org.id, name: 'Billing', description: 'Invoices, refunds and payments' } });
  const technical = await prisma.team.create({ data: { organizationId: org.id, name: 'Technical', description: 'Login, integrations and bugs' } });
  await prisma.teamMember.createMany({
    data: [
      { organizationId: org.id, teamId: billing.id, membershipId: users.lead!.membershipId },
      { organizationId: org.id, teamId: billing.id, membershipId: users.agent!.membershipId },
      { organizationId: org.id, teamId: technical.id, membershipId: users.agent2!.membershipId },
    ],
  });
  await prisma.holiday.create({ data: { organizationId: org.id, date: new Date('2027-01-26T00:00:00Z'), name: 'Republic Day' } });

  const globex = await prisma.customer.create({ data: { organizationId: org.id, name: 'Gita (Globex Corp)', email: `gita@globex.example`, company: 'Globex Corp', phone: '+91 98200 00000', notes: 'Enterprise plan; prefers phone.' } });

  const actor = (key: string): TicketActor => {
    const u = users[key]!;
    return { membershipId: u.membershipId, organizationId: org.id, role: u.role, userId: u.id, userName: u.name, userEmail: u.email };
  };
  const tickets = new TicketsService(ctx);

  type Step = (id: string) => Promise<unknown>;
  const scenario = async (who: string, input: { subject: string; body: string; priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'; customerId?: string }, daysAgo: number, steps: Step[]) => {
    const t = await tickets.create(actor(who), input, []);
    for (const step of steps) await step(t.id);
    // Spread demo tickets over the last weeks so the dashboard has history.
    const shift = daysAgo * 86_400_000;
    if (shift) {
      const row = await prisma.ticket.findUniqueOrThrow({ where: { id: t.id } });
      const back = (d: Date | null) => (d ? new Date(d.getTime() - shift) : d);
      await prisma.ticket.update({
        where: { id: t.id },
        data: {
          createdAt: back(row.createdAt)!, lastActivityAt: back(row.lastActivityAt)!, firstResponseDueAt: back(row.firstResponseDueAt),
          firstRespondedAt: back(row.firstRespondedAt), resolutionDueAt: back(row.resolutionDueAt), resolvedAt: back(row.resolvedAt), closedAt: back(row.closedAt),
        },
      });
      // Shift every message/event by the same amount so their order and spacing are kept.
      await prisma.$executeRaw`UPDATE ticket_messages SET created_at = created_at - make_interval(secs => ${shift / 1000}) WHERE ticket_id = ${t.id}::uuid`;
      await prisma.$executeRaw`UPDATE ticket_events SET created_at = created_at - make_interval(secs => ${shift / 1000}) WHERE ticket_id = ${t.id}::uuid`;
    }
    return t;
  };
  const reply = (who: string, body: string, status?: 'PENDING' | 'RESOLVED' | 'CLOSED' | 'IN_PROGRESS'): Step => (id) => tickets.addMessage(actor(who), id, { type: 'PUBLIC_REPLY', body, status }, []);
  const note = (who: string, body: string): Step => (id) => tickets.addMessage(actor(who), id, { type: 'INTERNAL_NOTE', body }, []);
  const assign = (lead: string, to: string, teamId?: string): Step => (id) => tickets.update(actor(lead), id, { assigneeMembershipId: users[to]!.membershipId, ...(teamId && { teamId }) });

  await scenario('customer', { subject: 'Charged twice for December invoice', body: 'Hi, my card was charged twice for invoice INV-1042. Can you refund one of them?', priority: 'HIGH' }, 12, [
    assign('lead', 'agent', billing.id),
    note('agent', 'Confirmed duplicate charge in Stripe. Refund approved by finance.'),
    reply('agent', 'Sorry about that! We have refunded the duplicate charge; it will appear in 5–7 business days.', 'RESOLVED'),
  ]);
  await scenario('customer2', { subject: 'Cannot log in after password change', body: 'Since changing my password yesterday I get "invalid credentials".', priority: 'URGENT' }, 6, [
    assign('lead', 'agent2', technical.id),
    reply('agent2', 'Could you tell us which browser you use and whether you see any error code?', 'PENDING'),
  ]);
  await scenario('customer', { subject: 'Export to CSV is missing columns', body: 'The CSV export no longer includes the "Region" column.', priority: 'MEDIUM' }, 3, [
    assign('lead', 'agent2', technical.id),
    note('agent2', 'Reproduced on staging. Bug BUG-213 filed; fix planned for next release.'),
    reply('agent2', 'Thanks for reporting this — we reproduced it and a fix is scheduled.', 'IN_PROGRESS'),
  ]);
  await scenario('agent', { subject: 'Upgrade to annual plan', body: 'As discussed on the phone, here is the summary of the annual plan options.', priority: 'LOW', customerId: globex.id }, 20, [
    reply('agent', 'Your plan has been upgraded. Thank you!', 'CLOSED'),
  ]);
  await scenario('customer2', { subject: 'Question about data retention', body: 'How long do you keep deleted records?', priority: 'LOW' }, 1, []);
  await scenario('customer', { subject: 'Invoice address needs updating', body: 'Please change our billing address to 12 MG Road, Bengaluru.', priority: 'MEDIUM' }, 0, []);

  // Deliver the queued demo emails (console/outbox mailer in development).
  const { WorkerRuntime } = await import('../src/jobs/runtime');
  await new WorkerRuntime(ctx).drain();

  console.log(`\nDemo organization "Acme Support" (/portal/${DEMO_SLUG}) created.`);
  console.log(`Password for every demo account: ${DEMO_PASSWORD}`);
  for (const p of people) console.log(`  ${p.role.padEnd(9)} ${email(p.key)}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
