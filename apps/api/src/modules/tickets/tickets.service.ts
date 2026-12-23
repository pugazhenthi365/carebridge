import {
  can,
  canStaffTransition,
  isStaffRole,
  statusAfterCustomerReply,
  type CreateMessageInput,
  type CreateTicketInput,
  type ListTicketsQuery,
  type Paginated,
  type Role,
  type TicketStatus,
  type UpdateTicketInput,
} from '@carebridge/shared';
import { createHash, randomUUID } from 'node:crypto';
import type { AppContext } from '../../context';
import type { Prisma } from '../../generated/prisma/client';
import { AppError, forbidden } from '../../lib/errors';
import { detectFileType, sanitizeFileName } from '../../lib/file-type';
import { isUniqueViolation } from '../../lib/validation';
import { enqueue } from '../../jobs/queue';
import { excerpt, membershipUserId, notifyStaff, supervisorUserIds } from '../notifications/notifications.service';
import { SlaService } from '../sla/sla.service';
import { staffReplyEmail, statusChangedEmail, ticketOpenedForYouEmail, ticketReceivedEmail } from './ticket.emails';
import {
  customerMessages,
  customerTicketDetail,
  customerTicketSummary,
  staffMessageView,
  staffTicketDetail,
  staffTicketSummary,
} from './tickets.views';

export interface TicketActor {
  membershipId: string;
  organizationId: string;
  role: Role;
  userId: string;
  userName: string;
  userEmail: string;
}

export interface IncomingFile {
  originalName: string;
  data: Uint8Array;
}

type Tx = Prisma.TransactionClient;

const ticketNotFound = () => new AppError(404, 'TICKET_NOT_FOUND', 'Ticket not found');

const PRIORITY_RANK = { URGENT: 0, HIGH: 1, MEDIUM: 2, LOW: 3 } as const;

const summaryInclude = {
  customer: { select: { id: true, name: true, email: true, company: true } },
  assignee: { select: { id: true, user: { select: { id: true, name: true, email: true } } } },
  team: { select: { id: true, name: true } },
} satisfies Prisma.TicketInclude;

const messageInclude = {
  author: { select: { id: true, name: true } },
  attachments: {
    select: { id: true, fileName: true, contentType: true, sizeBytes: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.TicketMessageInclude;

const isStaff = (actor: TicketActor) => isStaffRole(actor.role);
const PAUSED: TicketStatus[] = ['PENDING', 'ON_HOLD'];

export class TicketsService {
  private readonly sla: SlaService;

  constructor(private readonly ctx: AppContext) {
    this.sla = new SlaService(ctx);
  }

  /**
   * Queues an email to the ticket's customer (transactional outbox: the job
   * row commits with the change). Builders only ever receive public content.
   */
  private async emailCustomer(tx: Tx, ticketId: string, build: (to: string, name: string, ref: { orgName: string; number: number; subject: string; link: string }) => Parameters<typeof enqueue<'email.send'>>[2]) {
    const t = await tx.ticket.findUniqueOrThrow({
      where: { id: ticketId },
      select: { id: true, number: true, subject: true, organizationId: true, organization: { select: { name: true } }, customer: { select: { name: true, email: true } } },
    });
    const link = new URL(`/app/o/${t.organizationId}/tickets/${t.id}`, this.ctx.env.WEB_APP_URL).toString();
    const email = build(t.customer.email, t.customer.name, { orgName: t.organization.name, number: t.number, subject: t.subject, link });
    await enqueue(tx, 'email.send', email, { organizationId: t.organizationId });
  }

  /**
   * The ONE place that decides which tickets an actor may see.
   * Staff: any ticket of their organization.
   * Customers: only tickets whose customer record is linked to their own user.
   * Anything else is "not found" — a customer cannot tell whether another
   * customer's ticket id exists.
   */
  private visibilityFilter(actor: TicketActor): Prisma.TicketWhereInput {
    return isStaff(actor)
      ? { organizationId: actor.organizationId }
      : { organizationId: actor.organizationId, customer: { userId: actor.userId } };
  }

  private async findVisible(db: Tx | AppContext['prisma'], actor: TicketActor, ticketId: string) {
    const ticket = await db.ticket.findFirst({ where: { id: ticketId, ...this.visibilityFilter(actor) } });
    if (!ticket) throw ticketNotFound();
    return ticket;
  }

  /**
   * Customer members get a customer record on demand (e.g. if staff added them
   * directly). Runs OUTSIDE the ticket transaction and is idempotent: when the
   * same customer opens several tickets at once, all requests race to create the
   * record, one wins, and the others hit the unique constraint, re-read and link
   * the winner's row. (Inside a transaction a constraint error would abort it.)
   */
  private async ensureOwnCustomerRecord(actor: TicketActor) {
    const db = this.ctx.prisma;
    for (let attempt = 0; attempt < 3; attempt++) {
      const linked = await db.customer.findFirst({ where: { organizationId: actor.organizationId, userId: actor.userId } });
      if (linked) return linked;
      const byEmail = await db.customer.findUnique({
        where: { organizationId_email: { organizationId: actor.organizationId, email: actor.userEmail } },
      });
      try {
        if (byEmail) {
          // Link only if still unlinked (conditional update = no lost update).
          await db.customer.updateMany({ where: { id: byEmail.id, userId: null }, data: { userId: actor.userId } });
          continue;
        }
        return await db.customer.create({
          data: { organizationId: actor.organizationId, name: actor.userName, email: actor.userEmail, userId: actor.userId },
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
      }
    }
    throw new AppError(409, 'CUSTOMER_RECORD_CONFLICT', 'Could not set up your customer record; please try again');
  }

  /** Validates every file BEFORE anything is written. */
  private prepareFiles(files: IncomingFile[]) {
    return files.map((f) => {
      const fileName = sanitizeFileName(f.originalName);
      if (f.data.byteLength === 0) throw new AppError(400, 'EMPTY_FILE', `"${fileName}" is empty`);
      const kind = detectFileType(f.data, fileName);
      if (!kind) {
        throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', `"${fileName}" is not an allowed file type, or its content does not match its extension`);
      }
      return {
        fileName,
        contentType: kind.contentType,
        data: f.data,
        sizeBytes: f.data.byteLength,
        sha256: createHash('sha256').update(f.data).digest('hex'),
      };
    });
  }

  private async saveAttachments(tx: Tx, actor: TicketActor, ticketId: string, messageId: string, files: ReturnType<TicketsService['prepareFiles']>) {
    for (const f of files) {
      const storageKey = `${actor.organizationId}/${ticketId}/${randomUUID()}`;
      await this.ctx.storage.put(tx, storageKey, f.data);
      await tx.ticketAttachment.create({
        data: {
          organizationId: actor.organizationId,
          ticketId,
          messageId,
          fileName: f.fileName,
          contentType: f.contentType,
          sizeBytes: f.sizeBytes,
          sha256: f.sha256,
          storageKey,
          uploadedById: actor.userId,
        },
      });
    }
  }

  // ───────────────────────────────────────────── list

  async list(actor: TicketActor, q: ListTicketsQuery): Promise<Paginated<unknown>> {
    const where: Prisma.TicketWhereInput = { ...this.visibilityFilter(actor) };
    if (q.status?.length) where.status = { in: q.status };
    if (q.priority?.length) where.priority = { in: q.priority };
    if (q.search) {
      const asNumber = Number(q.search.replace(/^#/, ''));
      where.OR = [
        { subject: { contains: q.search, mode: 'insensitive' } },
        ...(Number.isInteger(asNumber) && asNumber > 0 ? [{ number: asNumber }] : []),
      ];
    }
    if (isStaff(actor)) {
      if (q.assignee === 'me') where.assigneeMembershipId = actor.membershipId;
      else if (q.assignee === 'unassigned') where.assigneeMembershipId = null;
      else if (q.assignee) where.assigneeMembershipId = q.assignee;
      if (q.teamId) where.teamId = q.teamId;
      if (q.customerId) where.customerId = q.customerId;
    }

    const orderBy: Prisma.TicketOrderByWithRelationInput[] =
      q.sort === 'created' ? [{ createdAt: 'desc' }] : [{ lastActivityAt: 'desc' }];
    orderBy.push({ number: 'desc' });

    if (q.sort === 'priority') {
      // Enum order in PostgreSQL is declaration order (LOW..URGENT), so sort in memory for the page.
      const rows = await this.ctx.prisma.ticket.findMany({ where, include: summaryInclude, orderBy });
      rows.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
      const page = rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
      return {
        items: page.map((t) => (isStaff(actor) ? staffTicketSummary(t) : customerTicketSummary(t))),
        page: q.page,
        pageSize: q.pageSize,
        total: rows.length,
      };
    }

    const [total, rows] = await this.ctx.prisma.$transaction([
      this.ctx.prisma.ticket.count({ where }),
      this.ctx.prisma.ticket.findMany({ where, include: summaryInclude, orderBy, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    return {
      items: rows.map((t) => (isStaff(actor) ? staffTicketSummary(t) : customerTicketSummary(t))),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  // ───────────────────────────────────────────── detail

  async get(actor: TicketActor, ticketId: string) {
    if (isStaff(actor)) {
      const t = await this.ctx.prisma.ticket.findFirst({
        where: { id: ticketId, ...this.visibilityFilter(actor) },
        include: {
          ...summaryInclude,
          messages: { include: messageInclude, orderBy: { createdAt: 'asc' } },
          events: { include: { actor: { select: { id: true, name: true } } }, orderBy: { createdAt: 'asc' } },
        },
      });
      if (!t) throw ticketNotFound();
      return staffTicketDetail(t);
    }

    // Customers: internal notes are excluded IN THE QUERY, so they never leave the database.
    const t = await this.ctx.prisma.ticket.findFirst({
      where: { id: ticketId, ...this.visibilityFilter(actor) },
      include: {
        messages: { where: { type: 'PUBLIC_REPLY' }, include: messageInclude, orderBy: { createdAt: 'asc' } },
      },
    });
    if (!t) throw ticketNotFound();
    return customerTicketDetail(t);
  }

  // ───────────────────────────────────────────── create

  async create(actor: TicketActor, input: CreateTicketInput, files: IncomingFile[]) {
    const prepared = this.prepareFiles(files);
    const ownCustomer = isStaff(actor) ? null : await this.ensureOwnCustomerRecord(actor);

    const ticketId = await this.ctx.prisma.$transaction(async (tx) => {
      let customerId: string;
      if (isStaff(actor)) {
        if (!input.customerId) throw new AppError(400, 'CUSTOMER_REQUIRED', 'Choose the customer this ticket is for');
        const customer = await tx.customer.findFirst({ where: { id: input.customerId, organizationId: actor.organizationId } });
        if (!customer) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found');
        customerId = customer.id;
      } else {
        // A customer's ticket is always for themselves; a supplied customerId is ignored.
        customerId = ownCustomer!.id;
      }

      // Per-organization ticket numbers: the UPDATE takes a row lock on the
      // organization, so concurrent creations get consecutive, unique numbers.
      const seq = await tx.$queryRaw<{ ticket_sequence: number }[]>`
        UPDATE organizations SET ticket_sequence = ticket_sequence + 1
        WHERE id = ${actor.organizationId}::uuid
        RETURNING ticket_sequence`;
      const number = Number(seq[0]!.ticket_sequence);

      const createdAt = new Date();
      const due = await this.sla.deadlines(tx, actor.organizationId, input.priority, createdAt, 0);
      const ticket = await tx.ticket.create({
        data: {
          organizationId: actor.organizationId,
          number,
          subject: input.subject,
          priority: input.priority,
          customerId,
          createdById: actor.userId,
          createdAt,
          lastActivityAt: createdAt,
          ...due,
        },
      });
      const message = await tx.ticketMessage.create({
        data: {
          organizationId: actor.organizationId,
          ticketId: ticket.id,
          type: 'PUBLIC_REPLY',
          authorType: isStaff(actor) ? 'STAFF' : 'CUSTOMER',
          authorId: actor.userId,
          body: input.body,
        },
      });
      await this.saveAttachments(tx, actor, ticket.id, message.id, prepared);
      await tx.ticketEvent.create({
        data: { organizationId: actor.organizationId, ticketId: ticket.id, type: 'CREATED', toValue: `#${number}`, actorId: actor.userId },
      });
      if (isStaff(actor)) {
        await this.emailCustomer(tx, ticket.id, (to, name, ref) => ticketOpenedForYouEmail(to, name, ref, input.body));
      } else {
        await this.emailCustomer(tx, ticket.id, (to, name, ref) => ticketReceivedEmail(to, name, ref));
        await notifyStaff(tx, await supervisorUserIds(tx, actor.organizationId), {
          organizationId: actor.organizationId,
          type: 'TICKET_CREATED',
          ticketId: ticket.id,
          title: `New ticket #${number}: ${input.subject}`,
          body: excerpt(input.body),
        });
      }
      return ticket.id;
    });

    return this.get(actor, ticketId);
  }

  // ───────────────────────────────────────────── update (staff)

  async update(actor: TicketActor, ticketId: string, input: UpdateTicketInput) {
    if (!isStaff(actor)) throw forbidden();
    const assignAny = can(actor.role, 'tickets.assign.any');

    await this.ctx.prisma.$transaction(async (tx) => {
      const t = await this.findVisible(tx, actor, ticketId);
      const data: Prisma.TicketUncheckedUpdateInput = {};
      const events: Prisma.TicketEventCreateManyInput[] = [];
      const event = (type: Prisma.TicketEventCreateManyInput['type'], from: string | null, to: string | null) =>
        events.push({ organizationId: actor.organizationId, ticketId: t.id, type, fromValue: from, toValue: to, actorId: actor.userId });

      if (input.subject !== undefined && input.subject !== t.subject) {
        data.subject = input.subject;
        event('SUBJECT_CHANGED', t.subject, input.subject);
      }

      const now = new Date();
      if (input.status !== undefined && input.status !== t.status) {
        Object.assign(data, await this.statusChange(tx, t, input.status, now));
        event('STATUS_CHANGED', t.status, input.status);
      }

      if (input.priority !== undefined && input.priority !== t.priority) {
        data.priority = input.priority;
        event('PRIORITY_CHANGED', t.priority, input.priority);
        Object.assign(data, await this.recomputeDeadlines(tx, { ...t, ...(data as object) } as typeof t, input.priority, now));
      }

      let finalTeamId = t.teamId;
      if (input.teamId !== undefined && input.teamId !== t.teamId) {
        if (!assignAny) throw forbidden('Only team leads, managers and admins can route tickets to teams');
        if (input.teamId) {
          const team = await tx.team.findFirst({ where: { id: input.teamId, organizationId: actor.organizationId } });
          if (!team) throw new AppError(400, 'INVALID_TEAM', 'Team not found in this organization');
          event('TEAM_CHANGED', await this.teamName(tx, t.teamId), team.name);
        } else {
          event('TEAM_CHANGED', await this.teamName(tx, t.teamId), null);
        }
        data.teamId = input.teamId;
        finalTeamId = input.teamId;
      }

      let finalAssignee = t.assigneeMembershipId;
      if (input.assigneeMembershipId !== undefined && input.assigneeMembershipId !== t.assigneeMembershipId) {
        const target = input.assigneeMembershipId;
        if (!assignAny) {
          // Agents: take an unassigned ticket, or release their own. Nothing else.
          const takingFree = target === actor.membershipId && t.assigneeMembershipId === null;
          const releasingOwn = target === null && t.assigneeMembershipId === actor.membershipId;
          if (!takingFree && !releasingOwn) {
            throw forbidden('Agents can only take unassigned tickets or release their own', 'ASSIGNMENT_NOT_ALLOWED');
          }
        }
        let toName: string | null = null;
        if (target) {
          const m = await tx.membership.findFirst({
            where: { id: target, organizationId: actor.organizationId },
            include: { user: { select: { name: true } } },
          });
          if (!m || m.status !== 'ACTIVE' || !isStaffRole(m.role)) {
            throw new AppError(400, 'INVALID_ASSIGNEE', 'Tickets can only be assigned to active staff of this organization');
          }
          toName = m.user.name;
        }
        event('ASSIGNEE_CHANGED', await this.assigneeName(tx, t.assigneeMembershipId), toName);
        data.assigneeMembershipId = target;
        finalAssignee = target;
      }

      // If a ticket is routed to a team, its assignee must be in that team.
      if (finalTeamId && finalAssignee && (input.teamId !== undefined || input.assigneeMembershipId !== undefined)) {
        const inTeam = await tx.teamMember.findUnique({
          where: { teamId_membershipId: { teamId: finalTeamId, membershipId: finalAssignee } },
        });
        if (!inTeam) throw new AppError(400, 'ASSIGNEE_NOT_IN_TEAM', 'The assignee is not a member of the ticket\'s team');
      }

      if (events.length === 0) return;
      await tx.ticket.update({ where: { id: t.id }, data: { ...data, lastActivityAt: now } });
      await tx.ticketEvent.createMany({ data: events });

      if (data.assigneeMembershipId) {
        await notifyStaff(tx, [await membershipUserId(tx, data.assigneeMembershipId as string)], {
          organizationId: actor.organizationId,
          type: 'TICKET_ASSIGNED',
          ticketId: t.id,
          title: `#${t.number} was assigned to you`,
          body: (data.subject as string | undefined) ?? t.subject,
        }, actor.userId);
      }
      if (data.status === 'RESOLVED' || data.status === 'CLOSED') {
        await this.emailCustomer(tx, t.id, (to, name, ref) => statusChangedEmail(to, name, ref, data.status as TicketStatus));
      }
    });

    return this.get(actor, ticketId);
  }

  /**
   * Status transition including SLA clock handling:
   * - entering PENDING / ON_HOLD pauses the resolution clock;
   * - leaving a paused state adds the paused BUSINESS minutes to the target;
   * - resolving after the deadline records a resolution breach.
   */
  private async statusChange(
    tx: Tx,
    t: { organizationId: string; status: TicketStatus; priority: Prisma.TicketGetPayload<object>['priority']; createdAt: Date; slaPausedAt: Date | null; slaPausedMinutes: number; resolutionDueAt: Date | null },
    to: TicketStatus,
    now: Date,
  ): Promise<Prisma.TicketUncheckedUpdateInput> {
    const from = t.status;
    if (!canStaffTransition(from, to)) {
      throw new AppError(409, 'INVALID_STATUS_TRANSITION', 'A closed ticket can only be reopened (set to Open)');
    }
    const data: Prisma.TicketUncheckedUpdateInput = {
      status: to,
      resolvedAt: to === 'RESOLVED' ? now : to === 'CLOSED' ? undefined : null,
      closedAt: to === 'CLOSED' ? now : null,
    };

    let pausedMinutes = t.slaPausedMinutes;
    if (t.slaPausedAt && !PAUSED.includes(to)) {
      pausedMinutes += await this.sla.pausedBusinessMinutes(tx, t.organizationId, t.slaPausedAt, now);
      data.slaPausedAt = null;
      data.slaPausedMinutes = pausedMinutes;
      const due = await this.sla.deadlines(tx, t.organizationId, t.priority, t.createdAt, pausedMinutes);
      data.resolutionDueAt = due.resolutionDueAt;
    } else if (!t.slaPausedAt && PAUSED.includes(to)) {
      data.slaPausedAt = now;
    }

    const dueAt = (data.resolutionDueAt as Date | undefined) ?? t.resolutionDueAt;
    if (to === 'RESOLVED' && dueAt && now > dueAt) data.resolutionBreached = true;
    return data;
  }

  /** Priority changed: deadlines are recomputed from creation time with the new targets. */
  private async recomputeDeadlines(
    tx: Tx,
    t: { organizationId: string; createdAt: Date; slaPausedMinutes: number; slaPausedAt: Date | null; firstRespondedAt: Date | null; resolvedAt: Date | null },
    priority: Prisma.TicketGetPayload<object>['priority'],
    now: Date,
  ): Promise<Prisma.TicketUncheckedUpdateInput> {
    const due = await this.sla.deadlines(tx, t.organizationId, priority, t.createdAt, t.slaPausedMinutes);
    return {
      ...due,
      firstResponseBreached: (t.firstRespondedAt ?? now) > due.firstResponseDueAt,
      resolutionBreached: t.resolvedAt ? t.resolvedAt > due.resolutionDueAt : !t.slaPausedAt && now > due.resolutionDueAt,
    };
  }

  private async teamName(tx: Tx, id: string | null) {
    if (!id) return null;
    return (await tx.team.findUnique({ where: { id }, select: { name: true } }))?.name ?? null;
  }

  private async assigneeName(tx: Tx, membershipId: string | null) {
    if (!membershipId) return null;
    const m = await tx.membership.findUnique({ where: { id: membershipId }, include: { user: { select: { name: true } } } });
    return m?.user.name ?? null;
  }

  // ───────────────────────────────────────────── messages

  async addMessage(actor: TicketActor, ticketId: string, input: CreateMessageInput, files: IncomingFile[]) {
    const staff = isStaff(actor);
    if (!staff && input.type !== 'PUBLIC_REPLY') throw forbidden('Customers cannot write internal notes');
    if (!staff && input.status !== undefined) throw forbidden('Customers cannot change the ticket status');
    const prepared = this.prepareFiles(files);

    const messageId = await this.ctx.prisma.$transaction(async (tx) => {
      const t = await this.findVisible(tx, actor, ticketId);
      if (t.status === 'CLOSED' && input.type === 'PUBLIC_REPLY') {
        throw new AppError(409, 'TICKET_CLOSED', staff ? 'Reopen the ticket before replying' : 'This ticket is closed. Please open a new ticket.');
      }

      const message = await tx.ticketMessage.create({
        data: {
          organizationId: actor.organizationId,
          ticketId: t.id,
          type: input.type,
          authorType: staff ? 'STAFF' : 'CUSTOMER',
          authorId: actor.userId,
          body: input.body,
        },
      });
      await this.saveAttachments(tx, actor, t.id, message.id, prepared);

      const now = new Date();
      const nextStatus = staff ? (input.status ?? t.status) : statusAfterCustomerReply(t.status);
      const data: Prisma.TicketUncheckedUpdateInput = { lastActivityAt: now };
      if (nextStatus !== t.status) {
        Object.assign(data, await this.statusChange(tx, t, nextStatus, now));
        await tx.ticketEvent.create({
          data: { organizationId: actor.organizationId, ticketId: t.id, type: 'STATUS_CHANGED', fromValue: t.status, toValue: nextStatus, actorId: actor.userId },
        });
      }
      // First response = the first PUBLIC reply by staff. Internal notes do not count.
      if (staff && input.type === 'PUBLIC_REPLY' && !t.firstRespondedAt) {
        data.firstRespondedAt = now;
        if (t.firstResponseDueAt && now > t.firstResponseDueAt) data.firstResponseBreached = true;
      }
      await tx.ticket.update({ where: { id: t.id }, data });

      // Notifications respect visibility:
      if (staff && input.type === 'PUBLIC_REPLY') {
        // Customer email contains the PUBLIC reply only.
        await this.emailCustomer(tx, t.id, (to, name, ref) => staffReplyEmail(to, name, ref, actor.userName, input.body));
        if (nextStatus !== t.status && (nextStatus === 'RESOLVED' || nextStatus === 'CLOSED')) {
          await this.emailCustomer(tx, t.id, (to, name, ref) => statusChangedEmail(to, name, ref, nextStatus));
        }
      } else if (staff && input.type === 'INTERNAL_NOTE') {
        // Internal notes: staff-only in-app notification, never an email to the customer.
        await notifyStaff(tx, [await membershipUserId(tx, t.assigneeMembershipId)], {
          organizationId: actor.organizationId,
          type: 'INTERNAL_NOTE_ADDED',
          ticketId: t.id,
          title: `Internal note on #${t.number} by ${actor.userName}`,
          body: excerpt(input.body),
        }, actor.userId);
      } else if (!staff) {
        const assignee = await membershipUserId(tx, t.assigneeMembershipId);
        await notifyStaff(tx, assignee ? [assignee] : await supervisorUserIds(tx, actor.organizationId), {
          organizationId: actor.organizationId,
          type: 'CUSTOMER_REPLIED',
          ticketId: t.id,
          title: `Customer replied on #${t.number}`,
          body: excerpt(input.body),
        });
      }
      return message.id;
    });

    const message = await this.ctx.prisma.ticketMessage.findUniqueOrThrow({ where: { id: messageId }, include: messageInclude });
    if (staff) return staffMessageView(message);
    // Customers only ever post public replies, but build the response with the customer whitelist anyway.
    return customerMessages([message])[0];
  }

  // ───────────────────────────────────────────── attachments

  /**
   * Returns an attachment the actor may read. Same visibility as the ticket,
   * plus: files on internal notes are invisible to customers (404, not 403).
   */
  async getAttachment(actor: TicketActor, ticketId: string, attachmentId: string) {
    const ticket = await this.findVisible(this.ctx.prisma, actor, ticketId);
    const attachment = await this.ctx.prisma.ticketAttachment.findFirst({
      where: {
        id: attachmentId,
        ticketId: ticket.id,
        organizationId: actor.organizationId,
        ...(isStaff(actor) ? {} : { message: { type: 'PUBLIC_REPLY' } }),
      },
    });
    if (!attachment) throw new AppError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found');
    const data = await this.ctx.storage.get(this.ctx.prisma, attachment.storageKey);
    if (!data) {
      this.ctx.logger.error({ attachmentId }, 'Attachment bytes missing from storage');
      throw new AppError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found');
    }
    return { attachment, data };
  }
}
