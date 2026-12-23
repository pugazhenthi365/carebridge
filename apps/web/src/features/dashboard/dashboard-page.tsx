import { formatMinutes, TICKET_PRIORITIES, TICKET_STATUSES, TICKET_STATUS_LABELS } from '@carebridge/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorState, Loading, PageHeader } from '@/components/page';
import { PRIORITY_LABELS } from '@/components/ticket-badges';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { useOrg } from '@/features/org/org-context';
import { useTeamsList } from '@/features/tickets/use-tickets';
import { api, qs } from '@/lib/api';

interface Overview {
  periodDays: number;
  timezone: string;
  totals: { created: number; resolved: number; open: number; unassignedOpen: number };
  byStatus: Record<string, number>;
  openByPriority: Record<string, number>;
  daily: { day: string; created: number; resolved: number }[];
  sla: Record<'firstResponse' | 'resolution', { measured: number; met: number; compliancePct: number | null; avgMinutes: number | null }>;
  agents: { membershipId: string; name: string; open: number; resolved: number; breachedOpen: number }[];
  teams: { teamId: string; name: string; open: number }[];
}

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <Card className="gap-1 py-4">
      <CardContent className="px-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

/** Created vs resolved per day. SVG bars with an accessible data table behind a toggle. */
function DailyChart({ data }: { data: Overview['daily'] }) {
  const [showTable, setShowTable] = useState(false);
  const max = Math.max(1, ...data.flatMap((d) => [d.created, d.resolved]));
  const w = 720;
  const h = 180;
  const slot = w / data.length;
  const bar = Math.max(2, slot / 2 - 2);
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between">
        <CardTitle><h2>Created vs resolved</h2></CardTitle>
        <button className="text-sm text-primary underline" onClick={() => setShowTable((v) => !v)} aria-expanded={showTable}>{showTable ? 'Show chart' : 'Show as table'}</button>
      </CardHeader>
      <CardContent>
        {showTable ? (
          <Table>
            <THead><TR><TH>Day</TH><TH>Created</TH><TH>Resolved</TH></TR></THead>
            <TBody>{data.map((d) => <TR key={d.day}><TD>{d.day}</TD><TD>{d.created}</TD><TD>{d.resolved}</TD></TR>)}</TBody>
          </Table>
        ) : (
          <>
            <svg viewBox={`0 0 ${w} ${h + 20}`} className="h-auto w-full" role="img" aria-label={`Daily tickets created and resolved over ${data.length} days. Total created ${data.reduce((a, d) => a + d.created, 0)}, resolved ${data.reduce((a, d) => a + d.resolved, 0)}.`}>
              {data.map((d, i) => {
                const x = i * slot + 1;
                const ch = (d.created / max) * h;
                const rh = (d.resolved / max) * h;
                return (
                  <g key={d.day}>
                    <title>{`${d.day}: ${d.created} created, ${d.resolved} resolved`}</title>
                    <rect x={x} y={h - ch} width={bar} height={ch} className="fill-primary" rx={1} />
                    <rect x={x + bar + 1} y={h - rh} width={bar} height={rh} className="fill-emerald-400" rx={1} />
                  </g>
                );
              })}
              <line x1={0} x2={w} y1={h} y2={h} className="stroke-border" />
              <text x={0} y={h + 15} className="fill-muted-foreground text-[11px]">{data[0]?.day}</text>
              <text x={w} y={h + 15} textAnchor="end" className="fill-muted-foreground text-[11px]">{data[data.length - 1]?.day}</text>
            </svg>
            <div className="mt-2 flex gap-4 text-xs text-muted-foreground">
              <span className="flex items-center gap-1"><span className="size-2.5 rounded-sm bg-primary" aria-hidden /> Created</span>
              <span className="flex items-center gap-1"><span className="size-2.5 rounded-sm bg-emerald-400" aria-hidden /> Resolved</span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Breakdown({ title, rows }: { title: string; rows: { label: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Card>
      <CardHeader><CardTitle><h2>{title}</h2></CardTitle></CardHeader>
      <CardContent>
        <dl className="grid gap-2">
          {rows.map((r) => (
            <div key={r.label} className="grid grid-cols-[7rem_1fr_2.5rem] items-center gap-2 text-sm">
              <dt>{r.label}</dt>
              <div className="h-2 rounded bg-muted" aria-hidden><div className="h-2 rounded bg-primary" style={{ width: `${(r.value / max) * 100}%` }} /></div>
              <dd className="text-right tabular-nums">{r.value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

export function DashboardPage() {
  const { base } = useOrg();
  const [days, setDays] = useState(30);
  const [teamId, setTeamId] = useState('');
  const teams = useTeamsList();
  const q = useQuery({
    queryKey: ['analytics', base, days, teamId],
    queryFn: async () => (await api<{ overview: Overview }>(`${base}/analytics/overview${qs({ days, teamId })}`)).overview,
    placeholderData: (p) => p,
  });
  const pct = (v: number | null) => (v === null ? '—' : `${v}%`);
  const mins = (v: number | null) => (v === null ? '—' : formatMinutes(v));

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={q.data ? `Last ${q.data.periodDays} days · times in ${q.data.timezone}` : 'Support performance'}
        actions={
          <div className="flex gap-2">
            <Label htmlFor="d-period" className="sr-only">Period</Label>
            <Select id="d-period" className="w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </Select>
            <Label htmlFor="d-team" className="sr-only">Team</Label>
            <Select id="d-team" className="w-auto" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">All teams</option>
              {teams.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </div>
        }
      />
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="grid gap-6">
          <section aria-label="Key figures" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Open tickets" value={q.data.totals.open} hint={`${q.data.totals.unassignedOpen} unassigned`} />
            <Stat label="Created" value={q.data.totals.created} hint={`Resolved: ${q.data.totals.resolved}`} />
            <Stat label="First-response SLA" value={pct(q.data.sla.firstResponse.compliancePct)} hint={`${q.data.sla.firstResponse.met}/${q.data.sla.firstResponse.measured} met · avg ${mins(q.data.sla.firstResponse.avgMinutes)}`} />
            <Stat label="Resolution SLA" value={pct(q.data.sla.resolution.compliancePct)} hint={`${q.data.sla.resolution.met}/${q.data.sla.resolution.measured} met · avg ${mins(q.data.sla.resolution.avgMinutes)}`} />
          </section>
          <DailyChart data={q.data.daily} />
          <div className="grid gap-6 lg:grid-cols-2">
            <Breakdown title="Tickets by status" rows={TICKET_STATUSES.map((s) => ({ label: TICKET_STATUS_LABELS[s], value: q.data.byStatus[s] ?? 0 }))} />
            <Breakdown title="Open tickets by priority" rows={[...TICKET_PRIORITIES].reverse().map((p) => ({ label: PRIORITY_LABELS[p], value: q.data.openByPriority[p] ?? 0 }))} />
          </div>
          <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
            <section aria-labelledby="agents-h">
              <h2 id="agents-h" className="mb-2 font-semibold">Agent workload</h2>
              <Table>
                <THead><TR><TH>Agent</TH><TH>Open</TH><TH>Breached (open)</TH><TH>Resolved</TH></TR></THead>
                <TBody>{q.data.agents.map((a) => <TR key={a.membershipId}><TD>{a.name}</TD><TD>{a.open}</TD><TD className={a.breachedOpen ? 'font-semibold text-destructive' : ''}>{a.breachedOpen}</TD><TD>{a.resolved}</TD></TR>)}</TBody>
              </Table>
            </section>
            <section aria-labelledby="teams-h">
              <h2 id="teams-h" className="mb-2 font-semibold">Open by team</h2>
              <Table>
                <THead><TR><TH>Team</TH><TH>Open</TH></TR></THead>
                <TBody>{q.data.teams.length ? q.data.teams.map((t) => <TR key={t.teamId}><TD>{t.name}</TD><TD>{t.open}</TD></TR>) : <TR><TD colSpan={2} className="text-muted-foreground">No teams</TD></TR>}</TBody>
              </Table>
            </section>
          </div>
        </div>
      )}
    </>
  );
}
