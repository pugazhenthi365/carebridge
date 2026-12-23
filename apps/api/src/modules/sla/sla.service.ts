import {
  DEFAULT_SLA,
  TICKET_PRIORITIES,
  type BusinessHoursInput,
  type HolidayInput,
  type TicketPriority,
  type UpdateSlaPoliciesInput,
} from '@carebridge/shared';
import type { AppContext } from '../../context';
import type { Prisma, PrismaClient } from '../../generated/prisma/client';
import { audit } from '../../lib/audit';
import { addBusinessMinutes, businessMinutesBetween, DEFAULT_WINDOWS, type BusinessCalendar } from '../../lib/business-time';
import { AppError } from '../../lib/errors';
import { isUniqueViolation } from '../../lib/validation';

type Db = PrismaClient | Prisma.TransactionClient;

export interface SlaTargets {
  firstResponseMinutes: number;
  resolutionMinutes: number;
}

const toIsoDate = (d: Date) => d.toISOString().slice(0, 10);

/**
 * SLA configuration (policies, business hours, holidays) and the deadline
 * arithmetic used by the ticket lifecycle. Unconfigured organizations get
 * sensible defaults, so SLAs work from the first ticket.
 */
export class SlaService {
  constructor(private readonly ctx: AppContext) {}

  async calendar(db: Db, organizationId: string): Promise<BusinessCalendar> {
    // Sequential on purpose: `db` may be a transaction client, which runs on a
    // single connection and must not receive overlapping queries.
    const org = await db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } });
    const hours = await db.businessHours.findMany({ where: { organizationId } });
    const holidays = await db.holiday.findMany({ where: { organizationId }, select: { date: true } });
    return {
      timeZone: org.timezone,
      windows: hours.length ? hours.map((h) => ({ dayOfWeek: h.dayOfWeek, startMinute: h.startMinute, endMinute: h.endMinute })) : DEFAULT_WINDOWS,
      holidays: holidays.map((h) => toIsoDate(h.date)),
    };
  }

  async targets(db: Db, organizationId: string, priority: TicketPriority): Promise<SlaTargets> {
    const row = await db.slaPolicy.findUnique({ where: { organizationId_priority: { organizationId, priority } } });
    return row ? { firstResponseMinutes: row.firstResponseMinutes, resolutionMinutes: row.resolutionMinutes } : DEFAULT_SLA[priority];
  }

  /** Deadlines for a ticket created at `createdAt`, including time spent paused. */
  async deadlines(db: Db, organizationId: string, priority: TicketPriority, createdAt: Date, pausedMinutes: number) {
    const cal = await this.calendar(db, organizationId);
    const t = await this.targets(db, organizationId, priority);
    return {
      firstResponseDueAt: addBusinessMinutes(createdAt, t.firstResponseMinutes, cal),
      resolutionDueAt: addBusinessMinutes(createdAt, t.resolutionMinutes + pausedMinutes, cal),
    };
  }

  async pausedBusinessMinutes(db: Db, organizationId: string, from: Date, to: Date): Promise<number> {
    return businessMinutesBetween(from, to, await this.calendar(db, organizationId));
  }

  // ───────────────────────── settings

  async getSettings(organizationId: string) {
    const db = this.ctx.prisma;
    const [org, policies, hours, holidays] = await Promise.all([
      db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { timezone: true } }),
      db.slaPolicy.findMany({ where: { organizationId } }),
      db.businessHours.findMany({ where: { organizationId }, orderBy: { dayOfWeek: 'asc' } }),
      db.holiday.findMany({ where: { organizationId }, orderBy: { date: 'asc' } }),
    ]);
    return {
      timezone: org.timezone,
      policies: TICKET_PRIORITIES.map((priority) => {
        const row = policies.find((p) => p.priority === priority);
        return { priority, ...(row ? { firstResponseMinutes: row.firstResponseMinutes, resolutionMinutes: row.resolutionMinutes } : DEFAULT_SLA[priority]), isDefault: !row };
      }),
      businessHours: {
        isDefault: hours.length === 0,
        days: (hours.length ? hours : DEFAULT_WINDOWS).map((h) => ({ dayOfWeek: h.dayOfWeek, startMinute: h.startMinute, endMinute: h.endMinute })),
      },
      holidays: holidays.map((h) => ({ id: h.id, date: toIsoDate(h.date), name: h.name })),
    };
  }

  /** New targets apply to tickets created from now on; existing deadlines are not rewritten. */
  async updatePolicies(organizationId: string, actorId: string, input: UpdateSlaPoliciesInput, ip?: string) {
    await this.ctx.prisma.$transaction(async (tx) => {
      for (const p of input.policies) {
        await tx.slaPolicy.upsert({
          where: { organizationId_priority: { organizationId, priority: p.priority } },
          create: { organizationId, ...p },
          update: { firstResponseMinutes: p.firstResponseMinutes, resolutionMinutes: p.resolutionMinutes },
        });
      }
      await audit(tx, { organizationId, actorId, action: 'sla.policies_updated', targetType: 'organization', targetId: organizationId, metadata: { policies: input.policies }, ipAddress: ip });
    });
    return this.getSettings(organizationId);
  }

  async updateBusinessHours(organizationId: string, actorId: string, input: BusinessHoursInput, ip?: string) {
    await this.ctx.prisma.$transaction(async (tx) => {
      await tx.businessHours.deleteMany({ where: { organizationId } });
      await tx.businessHours.createMany({ data: input.days.map((d) => ({ organizationId, ...d })) });
      await audit(tx, { organizationId, actorId, action: 'business_hours.updated', targetType: 'organization', targetId: organizationId, metadata: { days: input.days }, ipAddress: ip });
    });
    return this.getSettings(organizationId);
  }

  async addHoliday(organizationId: string, actorId: string, input: HolidayInput, ip?: string) {
    try {
      await this.ctx.prisma.$transaction(async (tx) => {
        const h = await tx.holiday.create({ data: { organizationId, date: new Date(`${input.date}T00:00:00Z`), name: input.name } });
        await audit(tx, { organizationId, actorId, action: 'holiday.created', targetType: 'holiday', targetId: h.id, metadata: { ...input }, ipAddress: ip });
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError(409, 'HOLIDAY_EXISTS', 'There is already a holiday on that date');
      throw err;
    }
    return this.getSettings(organizationId);
  }

  async removeHoliday(organizationId: string, actorId: string, holidayId: string, ip?: string) {
    await this.ctx.prisma.$transaction(async (tx) => {
      const h = await tx.holiday.findFirst({ where: { id: holidayId, organizationId } });
      if (!h) throw new AppError(404, 'HOLIDAY_NOT_FOUND', 'Holiday not found');
      await tx.holiday.delete({ where: { id: h.id } });
      await audit(tx, { organizationId, actorId, action: 'holiday.deleted', targetType: 'holiday', targetId: h.id, metadata: { date: toIsoDate(h.date), name: h.name }, ipAddress: ip });
    });
    return this.getSettings(organizationId);
  }
}
