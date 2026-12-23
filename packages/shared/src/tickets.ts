import { z } from 'zod';

/** Ticket enums shared by API and web. Values match the Prisma enums. */
export const TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'PENDING', 'ON_HOLD', 'RESOLVED', 'CLOSED'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'In Progress',
  PENDING: 'Pending',
  ON_HOLD: 'On Hold',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
};

export const TICKET_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export const MESSAGE_TYPES = ['PUBLIC_REPLY', 'INTERNAL_NOTE'] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

/**
 * Status rules.
 * - A CLOSED ticket is final for customers (they open a new ticket); staff may
 *   only move it back to OPEN (reopen), never straight to another state.
 * - When a customer replies to a PENDING or RESOLVED ticket it returns to OPEN,
 *   because the ball is back in the support team's court.
 */
export function canStaffTransition(from: TicketStatus, to: TicketStatus): boolean {
  if (from === to) return true;
  if (from === 'CLOSED') return to === 'OPEN';
  return true;
}

export function statusAfterCustomerReply(current: TicketStatus): TicketStatus {
  return current === 'PENDING' || current === 'RESOLVED' ? 'OPEN' : current;
}

/** Attachment limits, enforced by the API and shown by the UI. */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const ATTACHMENT_MAX_FILES = 5;
export const ATTACHMENT_ALLOWED_EXTENSIONS = [
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'txt', 'csv', 'log', 'docx', 'xlsx', 'pptx', 'zip',
] as const;

export const SUBJECT_MAX = 200;
export const MESSAGE_BODY_MAX = 20_000;

const subjectSchema = z.string().trim().min(3, 'Subject must be at least 3 characters').max(SUBJECT_MAX, 'Subject is too long');
const bodySchema = z.string().trim().min(1, 'Message cannot be empty').max(MESSAGE_BODY_MAX, 'Message is too long');
const nullableUuid = z.union([z.uuid('Invalid id'), z.null()]);

/** Multipart forms send empty strings for unset fields; treat them as "not provided". */
const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);

export const createTicketSchema = z.object({
  subject: subjectSchema,
  body: bodySchema,
  priority: z.preprocess(emptyToUndefined, z.enum(TICKET_PRIORITIES).default('MEDIUM')),
  /** Required when staff open a ticket for a customer; ignored for customers. */
  customerId: z.preprocess(emptyToUndefined, z.uuid('Invalid customer id').optional()),
});
export type CreateTicketInput = z.infer<typeof createTicketSchema>;

export const updateTicketSchema = z
  .object({
    subject: subjectSchema.optional(),
    status: z.enum(TICKET_STATUSES).optional(),
    priority: z.enum(TICKET_PRIORITIES).optional(),
    /** null = unassign */
    assigneeMembershipId: nullableUuid.optional(),
    teamId: nullableUuid.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;

export const createMessageSchema = z.object({
  type: z.preprocess(emptyToUndefined, z.enum(MESSAGE_TYPES).default('PUBLIC_REPLY')),
  body: bodySchema,
  /** Staff only: change the status in the same action ("reply and set Pending"). */
  status: z.preprocess(emptyToUndefined, z.enum(TICKET_STATUSES).optional()),
});
export type CreateMessageInput = z.infer<typeof createMessageSchema>;

const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : v),
    z.array(z.enum(values)).optional(),
  );

export const listTicketsQuerySchema = z.object({
  status: csv(TICKET_STATUSES),
  priority: csv(TICKET_PRIORITIES),
  /** "me", "unassigned" or a membership id */
  assignee: z.union([z.literal('me'), z.literal('unassigned'), z.uuid()]).optional(),
  teamId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  search: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(['updated', 'created', 'priority']).default('updated'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;
