import { can, TICKET_PRIORITIES, TICKET_STATUSES, TICKET_STATUS_LABELS, type TicketPriority, type TicketStatus } from '@carebridge/shared';
import { ArrowLeft, Download, Lock } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { ErrorState, Loading } from '@/components/page';
import { PRIORITY_LABELS, PriorityBadge, StatusBadge } from '@/components/ticket-badges';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { useMe } from '@/features/auth/use-auth';
import { useOrg, useOrgPath } from '@/features/org/org-context';
import { ApiError, errorMessage } from '@/lib/api';
import { dateTime, fileSize, initials, relativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Composer } from './composer';
import type { Attachment, CustomerTicketDetail, StaffTicketDetail, TimelineItem } from './types';
import { useStaffMembers, useTeamsList, useTicket, useUpdateTicket } from './use-tickets';

export function TicketDetailPage() {
  const { ticketId = '' } = useParams();
  const { isStaff } = useOrg();
  const path = useOrgPath();
  const q = useTicket(ticketId);

  if (q.isPending) return <Loading />;
  if (q.isError) {
    return q.error instanceof ApiError && q.error.status === 404 ? (
      <div className="grid gap-2 py-12 text-center">
        <h1 className="text-xl font-semibold">Ticket not found</h1>
        <Link to={path('/tickets')} className="text-primary underline">Back to tickets</Link>
      </div>
    ) : (
      <ErrorState error={q.error} onRetry={() => q.refetch()} />
    );
  }
  return isStaff ? <StaffView ticket={q.data as StaffTicketDetail} /> : <CustomerView ticket={q.data as CustomerTicketDetail} />;
}

function Header({ number, subject, status, priority }: { number: number; subject: string; status: TicketStatus; priority: TicketPriority }) {
  const path = useOrgPath();
  return (
    <div className="mb-6 grid gap-2">
      <Link to={path('/tickets')} className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Tickets
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">
        <span className="text-muted-foreground">#{number}</span> {subject}
      </h1>
      <div className="flex gap-2">
        <StatusBadge status={status} />
        <PriorityBadge priority={priority} />
      </div>
    </div>
  );
}

function Attachments({ items, ticketId }: { items: Attachment[]; ticketId: string }) {
  const { base } = useOrg();
  if (!items.length) return null;
  return (
    <ul className="mt-3 flex flex-wrap gap-2" aria-label="Attachments">
      {items.map((a) => (
        <li key={a.id}>
          <a href={`/api${base}/tickets/${ticketId}/attachments/${a.id}`} className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-xs hover:bg-accent" download>
            <Download className="size-3" aria-hidden /> {a.fileName} <span className="text-muted-foreground">({fileSize(a.sizeBytes)})</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function Bubble({ name, staff, internal, createdAt, children }: { name: string; staff: boolean; internal?: boolean; createdAt: string; children: React.ReactNode }) {
  return (
    <article className={cn('flex gap-3', internal && 'rounded-lg')} aria-label={`${internal ? 'Internal note' : 'Message'} from ${name}`}>
      <div aria-hidden className={cn('flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold', staff ? 'bg-primary text-primary-foreground' : 'bg-secondary text-secondary-foreground')}>
        {initials(name)}
      </div>
      <div className={cn('min-w-0 flex-1 rounded-lg border p-3', internal ? 'border-amber-300 bg-amber-50' : staff ? 'bg-card' : 'bg-secondary/50')}>
        <div className="mb-1 flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">{name}</span>
          {internal && (
            <Badge variant="warning">
              <Lock className="size-3" aria-hidden /> Internal note
            </Badge>
          )}
          <time className="text-xs text-muted-foreground" dateTime={createdAt} title={dateTime(createdAt)}>
            {relativeTime(createdAt)}
          </time>
        </div>
        {children}
      </div>
    </article>
  );
}

const EVENT_TEXT: Record<string, (e: Extract<TimelineItem, { kind: 'event' }>) => string> = {
  CREATED: () => 'opened the ticket',
  STATUS_CHANGED: (e) => `changed status from ${TICKET_STATUS_LABELS[e.from as TicketStatus] ?? e.from} to ${TICKET_STATUS_LABELS[e.to as TicketStatus] ?? e.to}`,
  PRIORITY_CHANGED: (e) => `changed priority from ${e.from} to ${e.to}`,
  ASSIGNEE_CHANGED: (e) => (e.to ? `assigned the ticket to ${e.to}` : `unassigned ${e.from ?? 'the ticket'}`),
  TEAM_CHANGED: (e) => (e.to ? `routed the ticket to ${e.to}` : 'removed the team'),
  SUBJECT_CHANGED: (e) => `renamed the ticket to "${e.to}"`,
};

function StaffView({ ticket: t }: { ticket: StaffTicketDetail }) {
  return (
    <>
      <Header number={t.number} subject={t.subject} status={t.status} priority={t.priority} />
      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <section aria-label="Conversation" className="grid min-w-0 content-start gap-4">
          <ol className="grid gap-4">
            {t.timeline.map((item) =>
              item.kind === 'message' ? (
                <li key={item.id}>
                  <Bubble name={item.author?.name ?? (item.authorType === 'CUSTOMER' ? t.customer.name : 'Staff')} staff={item.authorType === 'STAFF'} internal={item.type === 'INTERNAL_NOTE'} createdAt={item.createdAt}>
                    <p className="text-sm whitespace-pre-wrap break-words">{item.body}</p>
                    <Attachments items={item.attachments} ticketId={t.id} />
                  </Bubble>
                </li>
              ) : (
                <li key={item.id} className="pl-12 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{item.actor?.name ?? 'System'}</span> {EVENT_TEXT[item.type]?.(item) ?? item.type.toLowerCase()} ·{' '}
                  <time dateTime={item.createdAt}>{relativeTime(item.createdAt)}</time>
                </li>
              ),
            )}
          </ol>
          <Composer ticketId={t.id} staff status={t.status} />
        </section>
        <Sidebar ticket={t} />
      </div>
    </>
  );
}

function Sidebar({ ticket: t }: { ticket: StaffTicketDetail }) {
  const { org } = useOrg();
  const path = useOrgPath();
  const update = useUpdateTicket(t.id);
  const assignAny = can(org.role, 'tickets.assign.any');
  const members = useStaffMembers();
  const teams = useTeamsList();
  const activeStaff = (members.data ?? []).filter((m) => m.status === 'ACTIVE' && (!t.team || m.teams.some((tm) => tm.id === t.team!.id)));

  return (
    <aside className="grid content-start gap-4" aria-label="Ticket details">
      {update.error && <Alert variant="destructive">{errorMessage(update.error)}</Alert>}
      <Card className="gap-4 py-4">
        <CardHeader className="px-4"><CardTitle className="text-sm">Properties</CardTitle></CardHeader>
        <CardContent className="grid gap-3 px-4">
          <div className="grid gap-1.5">
            <Label htmlFor="p-status">Status</Label>
            <Select id="p-status" value={t.status} disabled={update.isPending} onChange={(e) => update.mutate({ status: e.target.value })}>
              {TICKET_STATUSES.map((s) => (
                <option key={s} value={s} disabled={t.status === 'CLOSED' && s !== 'OPEN' && s !== 'CLOSED'}>
                  {TICKET_STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="p-priority">Priority</Label>
            <Select id="p-priority" value={t.priority} disabled={update.isPending} onChange={(e) => update.mutate({ priority: e.target.value })}>
              {TICKET_PRIORITIES.map((p) => (
                <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>
              ))}
            </Select>
          </div>
          <AssigneeField ticket={t} assignAny={assignAny} options={activeStaff} pending={update.isPending} onChange={(v) => update.mutate({ assigneeMembershipId: v })} />
          <div className="grid gap-1.5">
            <Label htmlFor="p-team">Team</Label>
            <Select id="p-team" value={t.team?.id ?? ''} disabled={!assignAny || update.isPending} onChange={(e) => update.mutate({ teamId: e.target.value || null })}>
              <option value="">No team</option>
              {teams.data?.map((tm) => (
                <option key={tm.id} value={tm.id}>{tm.name}</option>
              ))}
            </Select>
            {!assignAny && <p className="text-xs text-muted-foreground">Team leads and managers route tickets.</p>}
          </div>
        </CardContent>
      </Card>

      <Card className="gap-3 py-4">
        <CardHeader className="px-4"><CardTitle className="text-sm">SLA</CardTitle></CardHeader>
        <CardContent className="grid gap-2 px-4 text-sm">
          <SlaRow label="First response" due={t.sla.firstResponseDueAt} done={t.sla.firstRespondedAt} breached={t.sla.firstResponseBreached} />
          <SlaRow label="Resolution" due={t.sla.resolutionDueAt} done={t.resolvedAt} breached={t.sla.resolutionBreached} paused={t.sla.paused} />
        </CardContent>
      </Card>

      <Card className="gap-3 py-4">
        <CardHeader className="px-4"><CardTitle className="text-sm">Customer</CardTitle></CardHeader>
        <CardContent className="grid gap-1 px-4 text-sm">
          <Link to={path(`/customers/${t.customer.id}`)} className="font-medium hover:underline">{t.customer.name}</Link>
          <span className="break-all text-muted-foreground">{t.customer.email}</span>
          {t.customer.company && <span className="text-muted-foreground">{t.customer.company}</span>}
          <span className="mt-2 text-xs text-muted-foreground">Opened {dateTime(t.createdAt)}</span>
        </CardContent>
      </Card>
    </aside>
  );
}

/** Team leads and above pick anyone; agents can only take a free ticket or release their own (as the API enforces). */
function AssigneeField({ ticket: t, assignAny, options, pending, onChange }: { ticket: StaffTicketDetail; assignAny: boolean; options: { membershipId: string; name: string; userId: string }[]; pending: boolean; onChange: (v: string | null) => void }) {
  const { data: me } = useMe();
  const mine = options.find((o) => o.userId === me?.id);
  const isMine = !!mine && t.assignee?.membershipId === mine.membershipId;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor="p-assignee">Assignee</Label>
      {assignAny ? (
        <Select id="p-assignee" value={t.assignee?.membershipId ?? ''} disabled={pending} onChange={(e) => onChange(e.target.value || null)}>
          <option value="">Unassigned</option>
          {t.assignee && !options.some((o) => o.membershipId === t.assignee!.membershipId) && <option value={t.assignee.membershipId}>{t.assignee.name}</option>}
          {options.map((o) => (
            <option key={o.membershipId} value={o.membershipId}>{o.name}</option>
          ))}
        </Select>
      ) : (
        <div className="flex items-center justify-between gap-2 text-sm">
          <span id="p-assignee">{t.assignee?.name ?? 'Unassigned'}</span>
          {!t.assignee && mine && (
            <button className="text-primary underline" disabled={pending} onClick={() => onChange(mine.membershipId)}>Assign to me</button>
          )}
          {isMine && (
            <button className="text-primary underline" disabled={pending} onClick={() => onChange(null)}>Release</button>
          )}
        </div>
      )}
    </div>
  );
}

function SlaRow({ label, due, done, breached, paused }: { label: string; due: string | null; done: string | null; breached: boolean; paused?: boolean }) {
  let state: React.ReactNode;
  if (breached) state = <Badge variant="danger">Breached</Badge>;
  else if (done) state = <Badge variant="success">Met</Badge>;
  else if (paused) state = <Badge variant="muted">Paused</Badge>;
  else state = <Badge variant="outline">Due {relativeTime(due)}</Badge>;
  return (
    <div className="flex items-center justify-between gap-2">
      <span>{label}</span>
      <span className="flex items-center gap-2" title={due ? `Due ${dateTime(due)}` : undefined}>{state}</span>
    </div>
  );
}

function CustomerView({ ticket: t }: { ticket: CustomerTicketDetail }) {
  return (
    <>
      <Header number={t.number} subject={t.subject} status={t.status} priority={t.priority} />
      <section aria-label="Conversation" className="grid max-w-3xl gap-4">
        <ol className="grid gap-4">
          {t.messages.map((m) => (
            <li key={m.id}>
              <Bubble name={m.authorName} staff={m.authorType === 'STAFF'} createdAt={m.createdAt}>
                <p className="text-sm whitespace-pre-wrap break-words">{m.body}</p>
                <Attachments items={m.attachments} ticketId={t.id} />
              </Bubble>
            </li>
          ))}
        </ol>
        <Composer ticketId={t.id} staff={false} status={t.status} />
      </section>
    </>
  );
}
