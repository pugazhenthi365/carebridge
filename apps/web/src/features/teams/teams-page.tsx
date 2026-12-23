import { ROLE_LABELS } from '@carebridge/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { EmptyState, ErrorState, Loading, PageHeader } from '@/components/page';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { useMe } from '@/features/auth/use-auth';
import { useOrg } from '@/features/org/org-context';
import { useStaffMembers, useTeamsList } from '@/features/tickets/use-tickets';
import { api, errorMessage } from '@/lib/api';

interface TeamDetail {
  id: string;
  name: string;
  description: string | null;
  members: { membershipId: string; userId: string; name: string; email: string; role: keyof typeof ROLE_LABELS }[];
}

/** Teams overview. Managers create/rename/delete; team leads manage members of their own teams. */
export function TeamsPage() {
  const { base, can } = useOrg();
  const qc = useQueryClient();
  const teams = useTeamsList();
  const [name, setName] = useState('');
  const create = useMutation({
    mutationFn: () => api(`${base}/teams`, { body: { name } }),
    onSuccess: () => { setName(''); void qc.invalidateQueries({ queryKey: ['teams', base] }); },
  });

  return (
    <>
      <PageHeader title="Teams" description="Group agents so tickets can be routed to the right people." />
      {can('teams.manage') && (
        <form className="mb-6 flex max-w-lg flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(); }}>
          <div className="grid flex-1 gap-1.5">
            <Label htmlFor="team-name">New team name</Label>
            <Input id="team-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Billing" />
          </div>
          <Button type="submit" disabled={create.isPending}><Plus className="size-4" aria-hidden /> Create team</Button>
          {create.error && <Alert variant="destructive" className="w-full">{errorMessage(create.error)}</Alert>}
        </form>
      )}
      {teams.isPending ? <Loading /> : teams.isError ? <ErrorState error={teams.error} onRetry={() => teams.refetch()} /> : teams.data.length === 0 ? (
        <EmptyState title="No teams yet" description={can('teams.manage') ? 'Create your first team above.' : 'A manager has not created teams yet.'} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">{teams.data.map((t) => <TeamCard key={t.id} teamId={t.id} />)}</div>
      )}
    </>
  );
}

function TeamCard({ teamId }: { teamId: string }) {
  const { base, can, org } = useOrg();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const staff = useStaffMembers();
  const [pick, setPick] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const q = useQuery({ queryKey: ['team', base, teamId], queryFn: async () => (await api<{ team: TeamDetail }>(`${base}/teams/${teamId}`)).team });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['team', base, teamId] }); void qc.invalidateQueries({ queryKey: ['teams', base] }); void qc.invalidateQueries({ queryKey: ['members', base] }); };
  const add = useMutation({ mutationFn: () => api(`${base}/teams/${teamId}/members`, { body: { membershipId: pick } }), onSuccess: () => { setPick(''); refresh(); } });
  const remove = useMutation({ mutationFn: (m: string) => api(`${base}/teams/${teamId}/members/${m}`, { method: 'DELETE' }), onSuccess: refresh });
  const del = useMutation({ mutationFn: () => api(`${base}/teams/${teamId}`, { method: 'DELETE' }), onSuccess: refresh });

  if (q.isPending) return <Card><CardContent><Loading /></CardContent></Card>;
  if (q.isError) return <ErrorState error={q.error} />;
  const t = q.data;
  // Mirrors the API rule: team leads manage only teams they belong to.
  const canManageMembers = can('teams.manage') || (org.role === 'TEAM_LEAD' && t.members.some((m) => m.userId === me?.id));
  const candidates = (staff.data ?? []).filter((s) => s.status === 'ACTIVE' && !t.members.some((m) => m.membershipId === s.membershipId));
  const error = add.error ?? remove.error ?? del.error;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2">
        <div>
          <CardTitle><h2>{t.name}</h2></CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">{t.members.length} member{t.members.length === 1 ? '' : 's'}</p>
        </div>
        {can('teams.manage') && (confirmDelete ? (
          <div className="flex gap-1">
            <Button size="sm" variant="destructive" onClick={() => del.mutate()}>Delete</Button>
            <Button size="sm" variant="outline" onClick={() => setConfirmDelete(false)}>Cancel</Button>
          </div>
        ) : (
          <Button size="icon" variant="ghost" aria-label={`Delete team ${t.name}`} onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" aria-hidden /></Button>
        ))}
      </CardHeader>
      <CardContent className="grid gap-3">
        {error && <Alert variant="destructive">{errorMessage(error)}</Alert>}
        <ul className="grid gap-1">
          {t.members.map((m) => (
            <li key={m.membershipId} className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-sm">
              <span><span className="font-medium">{m.name}</span> <span className="text-muted-foreground">· {ROLE_LABELS[m.role]}</span></span>
              {canManageMembers && (
                <Button size="icon" variant="ghost" aria-label={`Remove ${m.name} from ${t.name}`} onClick={() => remove.mutate(m.membershipId)}><X className="size-4" aria-hidden /></Button>
              )}
            </li>
          ))}
          {t.members.length === 0 && <li className="text-sm text-muted-foreground">No members yet.</li>}
        </ul>
        {canManageMembers && candidates.length > 0 && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (pick) add.mutate(); }}>
            <Label htmlFor={`add-${t.id}`} className="sr-only">Add member to {t.name}</Label>
            <Select id={`add-${t.id}`} value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">Add a staff member…</option>
              {candidates.map((c) => <option key={c.membershipId} value={c.membershipId}>{c.name} ({ROLE_LABELS[c.role]})</option>)}
            </Select>
            <Button type="submit" variant="outline" disabled={!pick || add.isPending}>Add</Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
