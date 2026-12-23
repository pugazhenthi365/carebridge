import { assignableRoles, canManageMember, ROLE_LABELS, STAFF_ROLES, type Role } from '@carebridge/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorState, Loading, PageHeader } from '@/components/page';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { useMe } from '@/features/auth/use-auth';
import { useOrg } from '@/features/org/org-context';
import type { StaffMember } from '@/features/tickets/types';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

interface Invitation {
  id: string;
  email: string;
  role: Role;
  status: string;
  invitedBy: string | null;
  expiresAt: string;
}

export function MembersPage() {
  const { base, can, org } = useOrg();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'staff' | 'customer'>('staff');
  const members = useQuery({ queryKey: ['members', base, tab], queryFn: async () => (await api<{ members: StaffMember[] }>(`${base}/members?type=${tab}`)).members });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['members', base] });
  const update = useMutation({ mutationFn: ({ id, body }: { id: string; body: object }) => api(`${base}/members/${id}`, { method: 'PATCH', body }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => api(`${base}/members/${id}`, { method: 'DELETE' }), onSuccess: refresh });
  const [confirm, setConfirm] = useState<string | null>(null);
  const manage = can('members.manage');

  return (
    <>
      <PageHeader title="Members" description="Staff and customer accounts of this organization." />
      {can('invitations.manage') && <Invitations />}
      <div role="tablist" aria-label="Member type" className="mb-4 flex gap-1 border-b">
        {(['staff', 'customer'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn('-mb-px border-b-2 px-3 py-2 text-sm font-medium', tab === t ? 'border-primary text-primary' : 'border-transparent text-muted-foreground')}>
            {t === 'staff' ? 'Staff' : 'Customer accounts'}
          </button>
        ))}
      </div>
      {(update.error || remove.error) && <Alert variant="destructive" className="mb-4">{errorMessage(update.error ?? remove.error)}</Alert>}
      {members.isPending ? <Loading /> : members.isError ? <ErrorState error={members.error} onRetry={() => members.refetch()} /> : (
        <Table>
          <caption className="sr-only">{tab === 'staff' ? 'Staff members' : 'Customer accounts'}</caption>
          <THead><TR><TH>Name</TH><TH>Email</TH><TH>Role</TH>{tab === 'staff' && <TH>Teams</TH>}<TH>Status</TH><TH>Joined</TH>{manage && <TH><span className="sr-only">Actions</span></TH>}</TR></THead>
          <TBody>
            {members.data.map((m) => {
              const self = m.userId === me?.id;
              const editable = manage && !self && canManageMember(org.role, m.role);
              const roleOptions = [...new Set([m.role, ...assignableRoles(org.role)])].filter((r) => STAFF_ROLES.includes(r));
              return (
                <TR key={m.membershipId}>
                  <TD className="font-medium whitespace-nowrap">{m.name}{self && <span className="text-muted-foreground"> (you)</span>}</TD>
                  <TD className="break-all">{m.email}</TD>
                  <TD>
                    {editable && tab === 'staff' ? (
                      <Select aria-label={`Role of ${m.name}`} className="h-8 w-36" value={m.role} onChange={(e) => update.mutate({ id: m.membershipId, body: { role: e.target.value } })}>
                        {roleOptions.map((r) => <option key={r} value={r} disabled={r !== m.role && !assignableRoles(org.role).includes(r)}>{ROLE_LABELS[r]}</option>)}
                      </Select>
                    ) : ROLE_LABELS[m.role]}
                  </TD>
                  {tab === 'staff' && <TD className="text-muted-foreground">{m.teams.map((t) => t.name).join(', ') || '—'}</TD>}
                  <TD>{m.status === 'ACTIVE' ? <Badge variant="success">Active</Badge> : <Badge variant="muted">Disabled</Badge>}</TD>
                  <TD className="whitespace-nowrap text-muted-foreground">{dateTime(m.joinedAt)}</TD>
                  {manage && (
                    <TD className="whitespace-nowrap text-right">
                      {editable && (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="outline" onClick={() => update.mutate({ id: m.membershipId, body: { status: m.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' } })}>
                            {m.status === 'ACTIVE' ? 'Disable' : 'Enable'}
                          </Button>
                          {confirm === m.membershipId ? (
                            <Button size="sm" variant="destructive" onClick={() => { remove.mutate(m.membershipId); setConfirm(null); }}>Confirm remove</Button>
                          ) : (
                            <Button size="sm" variant="ghost" onClick={() => setConfirm(m.membershipId)}>Remove</Button>
                          )}
                        </div>
                      )}
                    </TD>
                  )}
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
    </>
  );
}

function Invitations() {
  const { base, org } = useOrg();
  const qc = useQueryClient();
  const roles = assignableRoles(org.role);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>(roles.includes('AGENT') ? 'AGENT' : roles[0]!);
  const list = useQuery({ queryKey: ['invitations', base], queryFn: async () => (await api<{ invitations: Invitation[] }>(`${base}/invitations`)).invitations });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['invitations', base] });
  const create = useMutation({ mutationFn: () => api(`${base}/invitations`, { body: { email, role } }), onSuccess: () => { setEmail(''); refresh(); } });
  const resend = useMutation({ mutationFn: (id: string) => api(`${base}/invitations/${id}/resend`, { method: 'POST' }), onSuccess: refresh });
  const revoke = useMutation({ mutationFn: (id: string) => api(`${base}/invitations/${id}`, { method: 'DELETE' }), onSuccess: refresh });
  const err = create.error ?? resend.error ?? revoke.error;

  return (
    <Card className="mb-6">
      <CardHeader><CardTitle><h2>Invite staff</h2></CardTitle></CardHeader>
      <CardContent className="grid gap-4">
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (email) create.mutate(); }}>
          <div className="grid min-w-56 flex-1 gap-1.5">
            <Label htmlFor="inv-email">Email</Label>
            <Input id="inv-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="colleague@company.com" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="inv-role">Role</Label>
            <Select id="inv-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {roles.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </Select>
          </div>
          <Button type="submit" disabled={create.isPending}>{create.isPending ? 'Sending…' : 'Send invitation'}</Button>
        </form>
        {create.isSuccess && <Alert variant="success">Invitation sent.</Alert>}
        {err && <Alert variant="destructive">{errorMessage(err)}</Alert>}
        {list.data && list.data.length > 0 && (
          <ul className="grid gap-2" aria-label="Pending invitations">
            {list.data.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                <span><span className="font-medium">{i.email}</span> · {ROLE_LABELS[i.role]} · {i.status === 'EXPIRED' ? <Badge variant="danger">Expired</Badge> : <span className="text-muted-foreground">expires {dateTime(i.expiresAt)}</span>}</span>
                <span className="flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => resend.mutate(i.id)}>Resend</Button>
                  <Button size="sm" variant="ghost" onClick={() => revoke.mutate(i.id)}>Revoke</Button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
