import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { EmptyState, ErrorState, Loading, PageHeader, Pagination } from '@/components/page';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { useOrg } from '@/features/org/org-context';
import { api, qs } from '@/lib/api';
import { dateTime } from '@/lib/format';

interface AuditItem {
  id: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: unknown;
  actor: { name: string; email: string } | null;
  ipAddress: string | null;
  createdAt: string;
}

const PREFIXES = ['organization.', 'member.', 'invitation.', 'team.', 'customer.', 'portal.', 'sla.', 'business_hours.', 'holiday.'];

/** Read-only view of the append-only audit log. */
export function AuditPage() {
  const { base } = useOrg();
  const [action, setAction] = useState('');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['audit', base, action, page],
    queryFn: () => api<{ items: AuditItem[]; page: number; pageSize: number; total: number }>(`${base}/audit-logs${qs({ action, page, pageSize: 25 })}`),
    placeholderData: (p) => p,
  });
  return (
    <>
      <PageHeader title="Audit log" description="Administrative actions in this organization. Entries cannot be edited or deleted." />
      <div className="mb-4 max-w-xs">
        <Label htmlFor="a-filter" className="sr-only">Filter by action</Label>
        <Select id="a-filter" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }}>
          <option value="">All actions</option>
          {PREFIXES.map((p) => <option key={p} value={p}>{p.replace(/[._]/g, ' ').trim()}</option>)}
        </Select>
      </div>
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.items.length === 0 ? <EmptyState title="No entries" /> : (
        <>
          <Table>
            <caption className="sr-only">Audit log entries</caption>
            <THead><TR><TH>When</TH><TH>Actor</TH><TH>Action</TH><TH>Details</TH></TR></THead>
            <TBody>
              {q.data.items.map((e) => (
                <TR key={e.id}>
                  <TD className="whitespace-nowrap text-muted-foreground">{dateTime(e.createdAt)}</TD>
                  <TD className="whitespace-nowrap">{e.actor?.name ?? 'System'}</TD>
                  <TD><code className="rounded bg-muted px-1.5 py-0.5 text-xs">{e.action}</code></TD>
                  <TD className="max-w-md"><code className="line-clamp-2 text-xs break-all text-muted-foreground">{e.metadata ? JSON.stringify(e.metadata) : '—'}</code></TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />
        </>
      )}
    </>
  );
}
