import { customerSchema } from '@carebridge/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { EmptyState, ErrorState, Loading, PageHeader, Pagination } from '@/components/page';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useOrg, useOrgPath } from '@/features/org/org-context';
import { api, errorMessage, qs } from '@/lib/api';
import { dateTime } from '@/lib/format';

interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  company: string | null;
  notes: string | null;
  hasPortalAccount: boolean;
  createdAt: string;
}

type Draft = { name: string; email: string; phone: string; company: string; notes: string };
const empty: Draft = { name: '', email: '', phone: '', company: '', notes: '' };

function CustomerForm({ initial, onSubmit, pending, error, submitLabel, emailLocked }: { initial: Draft; onSubmit: (d: Draft) => void; pending: boolean; error: unknown; submitLabel: string; emailLocked?: boolean }) {
  const [d, setD] = useState(initial);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = customerSchema.safeParse(d);
    const next: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) next[String(i.path[0])] ??= i.message;
    setErrs(next);
    if (!Object.keys(next).length) onSubmit(d);
  };
  const field = (k: keyof Draft, label: string, type = 'text') => (
    <div className="grid gap-1.5">
      <Label htmlFor={`c-${k}`}>{label}</Label>
      <Input id={`c-${k}`} type={type} value={d[k]} disabled={k === 'email' && emailLocked} onChange={(e) => setD({ ...d, [k]: e.target.value })} aria-invalid={!!errs[k]} aria-describedby={errs[k] ? `c-${k}-err` : undefined} />
      {errs[k] && <p id={`c-${k}-err`} className="text-sm text-destructive">{errs[k]}</p>}
    </div>
  );
  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      {error ? <Alert variant="destructive">{errorMessage(error)}</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {field('name', 'Name')}
        {field('email', 'Email', 'email')}
        {field('phone', 'Phone')}
        {field('company', 'Company')}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="c-notes">Notes (staff only)</Label>
        <Textarea id="c-notes" rows={3} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} />
      </div>
      {emailLocked && <p className="text-xs text-muted-foreground">This customer uses the portal; their email comes from their account.</p>}
      <div>
        <Button type="submit" disabled={pending}>{pending ? 'Saving…' : submitLabel}</Button>
      </div>
    </form>
  );
}

export function CustomersPage() {
  const { base, can } = useOrg();
  const path = useOrgPath();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [creating, setCreating] = useState(false);
  const page = Number(params.get('page') ?? 1);
  const q = useQuery({
    queryKey: ['customers', base, params.toString()],
    queryFn: () => api<{ items: Customer[]; page: number; pageSize: number; total: number }>(`${base}/customers${qs({ search: params.get('search'), page, pageSize: 20 })}`),
    placeholderData: (p) => p,
  });
  const create = useMutation({
    mutationFn: (d: Draft) => api<{ customer: Customer }>(`${base}/customers`, { body: d }),
    onSuccess: () => {
      setCreating(false);
      void qc.invalidateQueries({ queryKey: ['customers', base] });
    },
  });

  return (
    <>
      <PageHeader
        title="Customers"
        description="People and companies you support."
        actions={can('customers.write') && <Button onClick={() => setCreating((v) => !v)}><Plus className="size-4" aria-hidden /> Add customer</Button>}
      />
      {creating && (
        <Card className="mb-6">
          <CardHeader><CardTitle>New customer</CardTitle></CardHeader>
          <CardContent><CustomerForm initial={empty} onSubmit={(d) => create.mutate(d)} pending={create.isPending} error={create.error} submitLabel="Create customer" /></CardContent>
        </Card>
      )}
      <form role="search" className="mb-4 max-w-md" onSubmit={(e) => { e.preventDefault(); setParams(search ? { search } : {}); }}>
        <Label htmlFor="cust-search" className="sr-only">Search customers</Label>
        <Input id="cust-search" placeholder="Search name, email or company, press Enter" value={search} onChange={(e) => setSearch(e.target.value)} />
      </form>
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.items.length === 0 ? (
        <EmptyState title="No customers found" />
      ) : (
        <>
          <Table>
            <caption className="sr-only">Customers</caption>
            <THead><TR><TH>Name</TH><TH>Email</TH><TH>Company</TH><TH>Portal</TH><TH>Added</TH></TR></THead>
            <TBody>
              {q.data.items.map((c) => (
                <TR key={c.id}>
                  <TD><Link className="font-medium hover:underline" to={path(`/customers/${c.id}`)}>{c.name}</Link></TD>
                  <TD className="break-all">{c.email}</TD>
                  <TD>{c.company ?? '—'}</TD>
                  <TD>{c.hasPortalAccount ? <Badge variant="success">Active</Badge> : <Badge variant="muted">No account</Badge>}</TD>
                  <TD className="whitespace-nowrap text-muted-foreground">{dateTime(c.createdAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={(p) => { const n = new URLSearchParams(params); n.set('page', String(p)); setParams(n); }} />
        </>
      )}
    </>
  );
}

export function CustomerDetailPage() {
  const { customerId = '' } = useParams();
  const { base, can } = useOrg();
  const path = useOrgPath();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const q = useQuery({ queryKey: ['customer', base, customerId], queryFn: async () => (await api<{ customer: Customer }>(`${base}/customers/${customerId}`)).customer });
  const update = useMutation({
    mutationFn: (d: Draft) => api(`${base}/customers/${customerId}`, { method: 'PATCH', body: q.data?.hasPortalAccount ? { ...d, email: undefined } : d }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['customer', base, customerId] }),
  });
  const remove = useMutation({
    mutationFn: () => api(`${base}/customers/${customerId}`, { method: 'DELETE' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['customers', base] }); navigate(path('/customers')); },
  });
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const c = q.data;
  return (
    <>
      <PageHeader
        title={c.name}
        description={<>{c.email}{c.company ? ` · ${c.company}` : ''}</>}
        actions={
          <>
            <Button variant="outline" asChild><Link to={path(`/tickets?view=all&customerId=${c.id}`)}>View tickets</Link></Button>
            <Button asChild><Link to={path(`/tickets/new?customerId=${c.id}`)}>New ticket</Link></Button>
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <Card>
          <CardHeader><CardTitle>Details</CardTitle></CardHeader>
          <CardContent>
            {update.isSuccess && <Alert variant="success" className="mb-4">Saved.</Alert>}
            {can('customers.write') ? (
              <CustomerForm
                key={c.id + c.createdAt}
                initial={{ name: c.name, email: c.email, phone: c.phone ?? '', company: c.company ?? '', notes: c.notes ?? '' }}
                onSubmit={(d) => update.mutate(d)}
                pending={update.isPending}
                error={update.error}
                submitLabel="Save changes"
                emailLocked={c.hasPortalAccount}
              />
            ) : (
              <p className="text-sm">{c.notes ?? 'No notes.'}</p>
            )}
          </CardContent>
        </Card>
        {can('customers.delete') && (
          <Card className="h-fit border-destructive/30">
            <CardHeader><CardTitle className="text-sm">Delete customer</CardTitle></CardHeader>
            <CardContent className="grid gap-3 text-sm">
              <p className="text-muted-foreground">Removes the record and their portal access. Customers with tickets cannot be deleted.</p>
              {remove.error && <Alert variant="destructive">{errorMessage(remove.error)}</Alert>}
              {confirm ? (
                <div className="flex gap-2">
                  <Button variant="destructive" size="sm" disabled={remove.isPending} onClick={() => remove.mutate()}>Confirm delete</Button>
                  <Button variant="outline" size="sm" onClick={() => setConfirm(false)}>Cancel</Button>
                </div>
              ) : (
                <Button variant="outline" size="sm" onClick={() => setConfirm(true)}>Delete…</Button>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
