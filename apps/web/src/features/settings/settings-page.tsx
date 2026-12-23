import { DAY_NAMES, minuteToTime, TICKET_PRIORITIES, timeToMinute, type OrganizationSummary, type TicketPriority } from '@carebridge/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ErrorState, Loading, PageHeader } from '@/components/page';
import { PRIORITY_LABELS } from '@/components/ticket-badges';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { orgQueryKey, useOrg } from '@/features/org/org-context';
import { meQueryKey } from '@/features/auth/use-auth';
import { api, errorMessage } from '@/lib/api';

interface SlaSettings {
  timezone: string;
  policies: { priority: TicketPriority; firstResponseMinutes: number; resolutionMinutes: number; isDefault: boolean }[];
  businessHours: { isDefault: boolean; days: { dayOfWeek: number; startMinute: number; endMinute: number }[] };
  holidays: { id: string; date: string; name: string }[];
}

/** Admin settings. Other staff see the same values read-only. */
export function SettingsPage() {
  const { base, can } = useOrg();
  const q = useQuery({ queryKey: ['sla-settings', base], queryFn: async () => (await api<{ settings: SlaSettings }>(`${base}/settings/sla`)).settings });
  const readOnly = !can('settings.manage');
  return (
    <>
      <PageHeader title="Settings" description={readOnly ? 'Only admins can change these settings.' : 'Organization profile, SLAs, working hours and holidays.'} />
      <div className="grid max-w-4xl gap-6">
        <GeneralCard readOnly={!can('org.update')} />
        {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
          <>
            <PoliciesCard settings={q.data} readOnly={readOnly} />
            <HoursCard settings={q.data} readOnly={readOnly} />
            <HolidaysCard settings={q.data} readOnly={readOnly} />
          </>
        )}
      </div>
    </>
  );
}

function useSettingsMutation<T>(fn: (v: T) => Promise<unknown>) {
  const { base } = useOrg();
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => void qc.invalidateQueries({ queryKey: ['sla-settings', base] }) });
}

function GeneralCard({ readOnly }: { readOnly: boolean }) {
  const { org, base } = useOrg();
  const qc = useQueryClient();
  const [name, setName] = useState(org.name);
  const [timezone, setTimezone] = useState(org.timezone);
  const [signup, setSignup] = useState(org.customerSignupEnabled);
  const save = useMutation({
    mutationFn: () => api<{ organization: OrganizationSummary }>(base, { method: 'PATCH', body: { name, timezone, customerSignupEnabled: signup } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: orgQueryKey(org.id) }); void qc.invalidateQueries({ queryKey: meQueryKey }); void qc.invalidateQueries({ queryKey: ['sla-settings', base] }); },
  });
  const portal = `${window.location.origin}/portal/${org.slug}`;
  return (
    <Card>
      <CardHeader><CardTitle><h2>Organization</h2></CardTitle><CardDescription>Customer portal: <a className="text-primary underline break-all" href={portal}>{portal}</a></CardDescription></CardHeader>
      <CardContent>
        <form className="grid gap-4" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
          {save.isSuccess && <Alert variant="success">Saved.</Alert>}
          {save.error && <Alert variant="destructive">{errorMessage(save.error)}</Alert>}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5"><Label htmlFor="o-name">Name</Label><Input id="o-name" value={name} disabled={readOnly} onChange={(e) => setName(e.target.value)} /></div>
            <div className="grid gap-1.5"><Label htmlFor="o-tz">Time zone (IANA)</Label><Input id="o-tz" value={timezone} disabled={readOnly} onChange={(e) => setTimezone(e.target.value)} placeholder="Asia/Kolkata" /></div>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={signup} disabled={readOnly} onChange={(e) => setSignup(e.target.checked)} />
            Allow customers to sign up through the portal
          </label>
          {!readOnly && <div><Button type="submit" disabled={save.isPending}>Save</Button></div>}
        </form>
      </CardContent>
    </Card>
  );
}

function PoliciesCard({ settings, readOnly }: { settings: SlaSettings; readOnly: boolean }) {
  const { base } = useOrg();
  const [rows, setRows] = useState(settings.policies);
  useEffect(() => setRows(settings.policies), [settings.policies]);
  const save = useSettingsMutation(() => api(`${base}/settings/sla/policies`, { method: 'PUT', body: { policies: rows.map(({ priority, firstResponseMinutes, resolutionMinutes }) => ({ priority, firstResponseMinutes, resolutionMinutes })) } }));
  const set = (p: TicketPriority, k: 'firstResponseMinutes' | 'resolutionMinutes', v: number) => setRows(rows.map((r) => (r.priority === p ? { ...r, [k]: v } : r)));
  return (
    <Card>
      <CardHeader><CardTitle><h2>SLA targets</h2></CardTitle><CardDescription>Business minutes, counted only during working hours. Changes apply to new tickets.</CardDescription></CardHeader>
      <CardContent>
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
          {save.isSuccess && <Alert variant="success">SLA targets saved.</Alert>}
          {save.error && <Alert variant="destructive">{errorMessage(save.error)}</Alert>}
          <div className="grid gap-2">
            {TICKET_PRIORITIES.slice().reverse().map((p) => {
              const r = rows.find((x) => x.priority === p)!;
              return (
                <fieldset key={p} className="grid items-end gap-2 sm:grid-cols-[6rem_1fr_1fr]">
                  <legend className="sr-only">{PRIORITY_LABELS[p]} priority</legend>
                  <span className="pb-2 text-sm font-medium" aria-hidden>{PRIORITY_LABELS[p]}</span>
                  <div className="grid gap-1"><Label htmlFor={`fr-${p}`} className="text-xs">First response (min)</Label><Input id={`fr-${p}`} type="number" min={1} value={r.firstResponseMinutes} disabled={readOnly} onChange={(e) => set(p, 'firstResponseMinutes', Number(e.target.value))} /></div>
                  <div className="grid gap-1"><Label htmlFor={`rs-${p}`} className="text-xs">Resolution (min)</Label><Input id={`rs-${p}`} type="number" min={1} value={r.resolutionMinutes} disabled={readOnly} onChange={(e) => set(p, 'resolutionMinutes', Number(e.target.value))} /></div>
                </fieldset>
              );
            })}
          </div>
          {!readOnly && <div><Button type="submit" disabled={save.isPending}>Save SLA targets</Button></div>}
        </form>
      </CardContent>
    </Card>
  );
}

function HoursCard({ settings, readOnly }: { settings: SlaSettings; readOnly: boolean }) {
  const { base } = useOrg();
  const init = () => DAY_NAMES.map((_, d) => {
    const found = settings.businessHours.days.find((x) => x.dayOfWeek === d);
    return { dayOfWeek: d, open: !!found, start: minuteToTime(found?.startMinute ?? 540), end: minuteToTime(found?.endMinute ?? 1020) };
  });
  const [days, setDays] = useState(init);
  useEffect(() => setDays(init()), [settings.businessHours]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useSettingsMutation(() => api(`${base}/settings/sla/business-hours`, {
    method: 'PUT',
    body: { days: days.filter((d) => d.open).map((d) => ({ dayOfWeek: d.dayOfWeek, startMinute: timeToMinute(d.start), endMinute: d.end === '00:00' ? 1440 : timeToMinute(d.end) })) },
  }));
  return (
    <Card>
      <CardHeader><CardTitle><h2>Business hours</h2></CardTitle><CardDescription>In {settings.timezone}.{settings.businessHours.isDefault && ' Using the default (Mon–Fri 09:00–17:00).'}</CardDescription></CardHeader>
      <CardContent>
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined); }}>
          {save.isSuccess && <Alert variant="success">Business hours saved.</Alert>}
          {save.error && <Alert variant="destructive">{errorMessage(save.error)}</Alert>}
          {days.map((d, i) => (
            <fieldset key={d.dayOfWeek} className="flex flex-wrap items-center gap-3">
              <legend className="sr-only">{DAY_NAMES[d.dayOfWeek]}</legend>
              <label className="flex w-32 items-center gap-2 text-sm">
                <input type="checkbox" className="size-4" checked={d.open} disabled={readOnly} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, open: e.target.checked } : x)))} />
                {DAY_NAMES[d.dayOfWeek]}
              </label>
              <Label htmlFor={`st-${i}`} className="sr-only">{DAY_NAMES[d.dayOfWeek]} opening time</Label>
              <Input id={`st-${i}`} type="time" className="w-32" value={d.start} disabled={readOnly || !d.open} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
              <span aria-hidden>–</span>
              <Label htmlFor={`en-${i}`} className="sr-only">{DAY_NAMES[d.dayOfWeek]} closing time</Label>
              <Input id={`en-${i}`} type="time" className="w-32" value={d.end} disabled={readOnly || !d.open} onChange={(e) => setDays(days.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} />
            </fieldset>
          ))}
          {!readOnly && <div><Button type="submit" disabled={save.isPending}>Save business hours</Button></div>}
        </form>
      </CardContent>
    </Card>
  );
}

function HolidaysCard({ settings, readOnly }: { settings: SlaSettings; readOnly: boolean }) {
  const { base } = useOrg();
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const add = useSettingsMutation(() => api(`${base}/settings/sla/holidays`, { body: { date, name } }));
  const remove = useSettingsMutation((id: string) => api(`${base}/settings/sla/holidays/${id}`, { method: 'DELETE' }));
  return (
    <Card>
      <CardHeader><CardTitle><h2>Holidays</h2></CardTitle><CardDescription>Whole days excluded from SLA time.</CardDescription></CardHeader>
      <CardContent className="grid gap-3">
        {(add.error || remove.error) && <Alert variant="destructive">{errorMessage(add.error ?? remove.error)}</Alert>}
        <ul className="grid gap-1">
          {settings.holidays.map((h) => (
            <li key={h.id} className="flex items-center justify-between rounded-md border px-3 py-1.5 text-sm">
              <span><span className="font-medium">{h.date}</span> · {h.name}</span>
              {!readOnly && <Button size="icon" variant="ghost" aria-label={`Delete holiday ${h.name}`} onClick={() => remove.mutate(h.id)}><Trash2 className="size-4" aria-hidden /></Button>}
            </li>
          ))}
          {settings.holidays.length === 0 && <li className="text-sm text-muted-foreground">No holidays.</li>}
        </ul>
        {!readOnly && (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined, { onSuccess: () => { setDate(''); setName(''); } }); }}>
            <div className="grid gap-1"><Label htmlFor="h-date">Date</Label><Input id="h-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></div>
            <div className="grid flex-1 gap-1"><Label htmlFor="h-name">Name</Label><Input id="h-name" value={name} onChange={(e) => setName(e.target.value)} required /></div>
            <Button type="submit" disabled={add.isPending}>Add holiday</Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
