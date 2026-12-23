import type {
  MessageAuthorType,
  TicketEventType,
  TicketMessageType,
  TicketPriority,
  TicketStatus,
} from '../../generated/prisma/client';

/**
 * Response shapes. Staff and customer views are built by SEPARATE functions
 * that copy fields one by one (a whitelist). A customer view is never a staff
 * view with fields removed, so adding a new internal field to tickets can never
 * leak it to customers by accident.
 */

type AttachmentRow = { id: string; fileName: string; contentType: string; sizeBytes: number; createdAt: Date };
type MessageRow = {
  id: string;
  type: TicketMessageType;
  authorType: MessageAuthorType;
  body: string;
  createdAt: Date;
  author: { id: string; name: string } | null;
  attachments: AttachmentRow[];
};
type EventRow = {
  id: string;
  type: TicketEventType;
  fromValue: string | null;
  toValue: string | null;
  createdAt: Date;
  actor: { id: string; name: string } | null;
};
export type TicketRow = {
  id: string;
  number: number;
  subject: string;
  status: TicketStatus;
  priority: TicketPriority;
  lastActivityAt: Date;
  resolvedAt: Date | null;
  closedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  customer: { id: string; name: string; email: string; company: string | null };
  firstResponseDueAt: Date | null;
  firstRespondedAt: Date | null;
  resolutionDueAt: Date | null;
  slaPausedAt: Date | null;
  firstResponseBreached: boolean;
  resolutionBreached: boolean;
  assignee: { id: string; user: { id: string; name: string; email: string } } | null;
  team: { id: string; name: string } | null;
};

const attachmentView = (a: AttachmentRow) => ({
  id: a.id,
  fileName: a.fileName,
  contentType: a.contentType,
  sizeBytes: a.sizeBytes,
  createdAt: a.createdAt.toISOString(),
});

// ───────────────────────── staff

export function staffTicketSummary(t: TicketRow) {
  return {
    id: t.id,
    number: t.number,
    subject: t.subject,
    status: t.status,
    priority: t.priority,
    customer: { id: t.customer.id, name: t.customer.name, email: t.customer.email, company: t.customer.company },
    assignee: t.assignee ? { membershipId: t.assignee.id, name: t.assignee.user.name, email: t.assignee.user.email } : null,
    team: t.team ? { id: t.team.id, name: t.team.name } : null,
    lastActivityAt: t.lastActivityAt.toISOString(),
    /** SLA status (staff only). */
    sla: {
      firstResponseDueAt: t.firstResponseDueAt?.toISOString() ?? null,
      firstRespondedAt: t.firstRespondedAt?.toISOString() ?? null,
      resolutionDueAt: t.resolutionDueAt?.toISOString() ?? null,
      paused: t.slaPausedAt !== null,
      firstResponseBreached: t.firstResponseBreached,
      resolutionBreached: t.resolutionBreached,
    },
    resolvedAt: t.resolvedAt?.toISOString() ?? null,
    closedAt: t.closedAt?.toISOString() ?? null,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

export function staffMessageView(m: MessageRow) {
  return {
    kind: 'message' as const,
    id: m.id,
    type: m.type,
    authorType: m.authorType,
    author: m.author ? { id: m.author.id, name: m.author.name } : null,
    body: m.body,
    attachments: m.attachments.map(attachmentView),
    createdAt: m.createdAt.toISOString(),
  };
}

export function staffTicketDetail(t: TicketRow & { messages: MessageRow[]; events: EventRow[] }) {
  const timeline = [
    ...t.messages.map(staffMessageView),
    ...t.events.map((e) => ({
      kind: 'event' as const,
      id: e.id,
      type: e.type,
      from: e.fromValue,
      to: e.toValue,
      actor: e.actor ? { id: e.actor.id, name: e.actor.name } : null,
      createdAt: e.createdAt.toISOString(),
    })),
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.kind === 'event' ? 1 : -1));
  return { ...staffTicketSummary(t), timeline };
}

// ───────────────────────── customer

export function customerTicketSummary(t: Pick<TicketRow, 'id' | 'number' | 'subject' | 'status' | 'priority' | 'lastActivityAt' | 'createdAt' | 'updatedAt'>) {
  return {
    id: t.id,
    number: t.number,
    subject: t.subject,
    status: t.status,
    priority: t.priority,
    lastActivityAt: t.lastActivityAt.toISOString(),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  };
}

/**
 * Second line of defence: even though the database query for customers only
 * selects PUBLIC_REPLY messages, this filter drops anything else. Customers see
 * the staff member's display name, never internal ids, emails, assignees,
 * teams or history events.
 */
export function customerMessages(messages: MessageRow[]) {
  return messages
    .filter((m) => m.type === 'PUBLIC_REPLY')
    .map((m) => ({
      id: m.id,
      authorType: m.authorType,
      authorName: m.author?.name ?? (m.authorType === 'STAFF' ? 'Support team' : 'Customer'),
      body: m.body,
      attachments: m.attachments.map(attachmentView),
      createdAt: m.createdAt.toISOString(),
    }));
}

export function customerTicketDetail(t: Parameters<typeof customerTicketSummary>[0] & { messages: MessageRow[] }) {
  return { ...customerTicketSummary(t), messages: customerMessages(t.messages) };
}
