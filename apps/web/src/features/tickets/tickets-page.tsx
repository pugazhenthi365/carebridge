import { TICKET_PRIORITIES, TICKET_STATUSES, TICKET_STATUS_LABELS } from '@carebridge/shared';
import { Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { EmptyState, ErrorState, Loading, PageHeader, Pagination } from '@/components/page';
import { PRIORITY_LABELS, PriorityBadge, SlaBadge, StatusBadge } from '@/components/ticket-badges';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { useOrg, useOrgPath } from '@/features/org/org-context';
import { relativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { CustomerTicketSummary, StaffTicketSummary } from './types';
import { useTeamsList, useTicketList } from './use-tickets';

const OPEN = 'OPEN,IN_PROGRESS,PENDING,ON_HOLD';
const VIEWS = [
  { id: 'open', label: 'Open', status: OPEN },
  { id: 'mine', label: 'Assigned to me', status: OPEN, assignee: 'me' },
  { id: 'unassigned', label: 'Unassigned', status: OPEN, assignee: 'unassigned' },
  { id: 'all', label: 'All' },
] as const;

/** Staff: the support queue. Customers: their own tickets. Filters live in the URL so views can be shared. */
export function TicketsPage() {
  const { isStaff, org } = useOrg();
  const path = useOrgPath();
  const [params, setParams] = useSearchParams();
  const view = VIEWS.find((v) => v.id === params.get('view')) ?? VIEWS[0];
  const [search, setSearch] = useState(params.get('search') ?? '');
  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };

  const filters = {
    status: params.get('status') ?? ('status' in view ? view.status : undefined),
    assignee: isStaff && 'assignee' in view ? view.assignee : undefined,
    priority: params.get('priority') ?? undefined,
    teamId: params.get('teamId') ?? undefined,
    customerId: params.get('customerId') ?? undefined,
    search: params.get('search') ?? undefined,
    sort: params.get('sort') ?? undefined,
    page: Number(params.get('page') ?? 1),
  };
  const q = useTicketList(filters);
  const teams = useTeamsList(isStaff);

  return (
    <>
      <PageHeader
        title={isStaff ? 'Tickets' : 'My tickets'}
        description={isStaff ? `Support queue for ${org.name}` : `Your support requests with ${org.name}`}
        actions={
          <Button asChild>
            <Link to={path('/tickets/new')}>
              <Plus className="size-4" aria-hidden /> New ticket
            </Link>
          </Button>
        }
      />

      {isStaff && (
        <div role="tablist" aria-label="Ticket views" className="mb-4 flex flex-wrap gap-1 border-b">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              role="tab"
              aria-selected={v.id === view.id}
              className={cn('-mb-px border-b-2 px-3 py-2 text-sm font-medium', v.id === view.id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}
              onClick={() => {
                const next = new URLSearchParams();
                next.set('view', v.id);
                setParams(next, { replace: true });
              }}
            >
              {v.label}
            </button>
          ))}
        </div>
      )}

      <form
        className="mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={(e) => {
          e.preventDefault();
          set('search', search.trim() || null);
        }}
        role="search"
      >
        <div className="relative lg:col-span-2">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" aria-hidden />
          <label htmlFor="ticket-search" className="sr-only">
            Search tickets
          </label>
          <Input id="ticket-search" className="pl-8" placeholder="Search subject or #number, press Enter" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <label className="sr-only" htmlFor="f-status">Status</label>
        <Select id="f-status" value={params.get('status') ?? ''} onChange={(e) => set('status', e.target.value || null)}>
          <option value="">{'status' in view ? 'Status: open' : 'Any status'}</option>
          {TICKET_STATUSES.map((s) => (
            <option key={s} value={s}>{TICKET_STATUS_LABELS[s]}</option>
          ))}
        </Select>
        <label className="sr-only" htmlFor="f-priority">Priority</label>
        <Select id="f-priority" value={params.get('priority') ?? ''} onChange={(e) => set('priority', e.target.value || null)}>
          <option value="">Any priority</option>
          {TICKET_PRIORITIES.map((p) => (
            <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>
          ))}
        </Select>
        {isStaff ? (
          <>
            <label className="sr-only" htmlFor="f-team">Team</label>
            <Select id="f-team" value={params.get('teamId') ?? ''} onChange={(e) => set('teamId', e.target.value || null)}>
              <option value="">All teams</option>
              {teams.data?.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </Select>
          </>
        ) : null}
      </form>

      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <EmptyState
          title="No tickets here"
          description={isStaff ? 'Nothing matches these filters.' : 'When you contact support, your requests appear here.'}
          action={!isStaff && <Button asChild><Link to={path('/tickets/new')}>Open a ticket</Link></Button>}
        />
      ) : (
        <>
          <Table>
            <caption className="sr-only">Tickets</caption>
            <THead>
              <TR>
                <TH>#</TH>
                <TH>Subject</TH>
                {isStaff && <TH className="hidden md:table-cell">Customer</TH>}
                <TH>Status</TH>
                <TH className="hidden sm:table-cell">Priority</TH>
                {isStaff && <TH className="hidden lg:table-cell">Assignee</TH>}
                {isStaff && <TH className="hidden sm:table-cell">SLA</TH>}
                <TH className="hidden md:table-cell">Updated</TH>
              </TR>
            </THead>
            <TBody>
              {q.data.items.map((t) => {
                const staffRow = t as StaffTicketSummary;
                return (
                  <TR key={t.id}>
                    <TD className="text-muted-foreground">{t.number}</TD>
                    <TD className="max-w-[20rem]">
                      <Link to={path(`/tickets/${t.id}`)} className="font-medium hover:underline">
                        <span className="line-clamp-2 sm:line-clamp-1">{(t as CustomerTicketSummary).subject}</span>
                      </Link>
                      {/* On phones the hidden columns are summarised under the subject. */}
                      <span className="mt-0.5 block text-xs text-muted-foreground md:hidden">
                        {isStaff ? `${staffRow.customer.name} · ` : ''}
                        {relativeTime(t.lastActivityAt)}
                      </span>
                    </TD>
                    {isStaff && <TD className="hidden whitespace-nowrap md:table-cell">{staffRow.customer.name}</TD>}
                    <TD><StatusBadge status={t.status} /></TD>
                    <TD className="hidden sm:table-cell"><PriorityBadge priority={t.priority} /></TD>
                    {isStaff && <TD className="hidden whitespace-nowrap lg:table-cell">{staffRow.assignee?.name ?? <span className="text-muted-foreground">Unassigned</span>}</TD>}
                    {isStaff && <TD className="hidden sm:table-cell"><SlaBadge sla={staffRow.sla} status={t.status} /></TD>}
                    <TD className="hidden whitespace-nowrap text-muted-foreground md:table-cell">{relativeTime(t.lastActivityAt)}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
          <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={(p) => set('page', String(p))} />
        </>
      )}
    </>
  );
}
