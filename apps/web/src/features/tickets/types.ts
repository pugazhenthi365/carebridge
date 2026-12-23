import type { MemberView, MessageType, Paginated, Role, TicketPriority, TicketStatus } from '@carebridge/shared';
import type { SlaInfo } from '@/components/ticket-badges';

export interface Attachment {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

export interface StaffTicketSummary {
  id: string;
  number: number;
  subject: string;
  status: TicketStatus;
  priority: TicketPriority;
  customer: { id: string; name: string; email: string; company: string | null };
  assignee: { membershipId: string; name: string; email: string } | null;
  team: { id: string; name: string } | null;
  sla: SlaInfo;
  lastActivityAt: string;
  createdAt: string;
}

export interface CustomerTicketSummary {
  id: string;
  number: number;
  subject: string;
  status: TicketStatus;
  priority: TicketPriority;
  lastActivityAt: string;
  createdAt: string;
}

export type TimelineItem =
  | { kind: 'message'; id: string; type: MessageType; authorType: 'STAFF' | 'CUSTOMER'; author: { id: string; name: string } | null; body: string; attachments: Attachment[]; createdAt: string }
  | { kind: 'event'; id: string; type: string; from: string | null; to: string | null; actor: { id: string; name: string } | null; createdAt: string };

export interface StaffTicketDetail extends StaffTicketSummary {
  timeline: TimelineItem[];
  resolvedAt: string | null;
  closedAt: string | null;
}

export interface CustomerMessage {
  id: string;
  authorType: 'STAFF' | 'CUSTOMER';
  authorName: string;
  body: string;
  attachments: Attachment[];
  createdAt: string;
}

export interface CustomerTicketDetail extends CustomerTicketSummary {
  messages: CustomerMessage[];
}

export type TicketPage = Paginated<StaffTicketSummary | CustomerTicketSummary>;
export type StaffMember = MemberView & { teams: { id: string; name: string }[]; role: Role };
