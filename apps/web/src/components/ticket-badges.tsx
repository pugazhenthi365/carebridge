import { TICKET_STATUS_LABELS, type TicketPriority, type TicketStatus } from '@carebridge/shared';
import { Clock, Pause } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { relativeTime } from '@/lib/format';

const STATUS_VARIANT: Record<TicketStatus, 'info' | 'warning' | 'secondary' | 'muted' | 'success' | 'outline'> = {
  OPEN: 'info',
  IN_PROGRESS: 'secondary',
  PENDING: 'warning',
  ON_HOLD: 'muted',
  RESOLVED: 'success',
  CLOSED: 'outline',
};

export function StatusBadge({ status }: { status: TicketStatus }) {
  return <Badge variant={STATUS_VARIANT[status]}>{TICKET_STATUS_LABELS[status]}</Badge>;
}

const PRIORITY_VARIANT: Record<TicketPriority, 'muted' | 'secondary' | 'warning' | 'danger'> = {
  LOW: 'muted',
  MEDIUM: 'secondary',
  HIGH: 'warning',
  URGENT: 'danger',
};
export const PRIORITY_LABELS: Record<TicketPriority, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', URGENT: 'Urgent' };

export function PriorityBadge({ priority }: { priority: TicketPriority }) {
  return <Badge variant={PRIORITY_VARIANT[priority]}>{PRIORITY_LABELS[priority]}</Badge>;
}

export interface SlaInfo {
  firstResponseDueAt: string | null;
  firstRespondedAt: string | null;
  resolutionDueAt: string | null;
  paused: boolean;
  firstResponseBreached: boolean;
  resolutionBreached: boolean;
}

/** One compact SLA indicator for lists: the most urgent relevant deadline. */
export function SlaBadge({ sla, status }: { sla: SlaInfo; status: TicketStatus }) {
  if (status === 'RESOLVED' || status === 'CLOSED') {
    return sla.resolutionBreached || sla.firstResponseBreached ? <Badge variant="danger">Missed</Badge> : <Badge variant="success">Met</Badge>;
  }
  if (sla.firstResponseBreached || sla.resolutionBreached) return <Badge variant="danger">Breached</Badge>;
  if (sla.paused) {
    return (
      <Badge variant="muted">
        <Pause className="size-3" aria-hidden /> Paused
      </Badge>
    );
  }
  const due = sla.firstRespondedAt ? sla.resolutionDueAt : sla.firstResponseDueAt;
  if (!due) return <span className="text-muted-foreground">—</span>;
  const soon = new Date(due).getTime() - Date.now() < 60 * 60_000;
  return (
    <Badge variant={soon ? 'warning' : 'outline'} title={`${sla.firstRespondedAt ? 'Resolution' : 'First response'} due ${new Date(due).toLocaleString()}`}>
      <Clock className="size-3" aria-hidden /> {sla.firstRespondedAt ? 'Resolve' : 'Reply'} {relativeTime(due)}
    </Badge>
  );
}
