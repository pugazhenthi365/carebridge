import { createTicketSchema, TICKET_PRIORITIES } from '@carebridge/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { FileInput } from '@/components/file-input';
import { PageHeader } from '@/components/page';
import { PRIORITY_LABELS } from '@/components/ticket-badges';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useOrg, useOrgPath } from '@/features/org/org-context';
import { api, errorMessage, qs } from '@/lib/api';
import { useTicketInvalidation } from './use-tickets';

interface CustomerOption {
  id: string;
  name: string;
  email: string;
}

export function NewTicketPage() {
  const { isStaff, base } = useOrg();
  const path = useOrgPath();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const invalidate = useTicketInvalidation();
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [priority, setPriority] = useState('MEDIUM');
  const [customerId, setCustomerId] = useState(params.get('customerId') ?? '');
  const [customerSearch, setCustomerSearch] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const customers = useQuery({
    queryKey: ['customers', base, 'picker', customerSearch],
    queryFn: () => api<{ items: CustomerOption[] }>(`${base}/customers${qs({ search: customerSearch || undefined, pageSize: 50 })}`),
    enabled: isStaff,
  });

  const create = useMutation({
    mutationFn: (form: FormData) => api<{ ticket: { id: string } }>(`${base}/tickets`, { body: form }),
    onSuccess: ({ ticket }) => {
      invalidate();
      navigate(path(`/tickets/${ticket.id}`));
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = createTicketSchema.safeParse({ subject, body, priority, customerId: isStaff ? customerId : undefined });
    const errs: Record<string, string> = {};
    if (!parsed.success) for (const i of parsed.error.issues) errs[String(i.path[0])] ??= i.message;
    if (isStaff && !customerId) errs.customerId = 'Choose a customer';
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;
    const form = new FormData();
    form.set('subject', subject);
    form.set('body', body);
    form.set('priority', priority);
    if (isStaff) form.set('customerId', customerId);
    for (const f of files) form.append('files', f);
    create.mutate(form);
  };

  const err = (k: string) =>
    fieldErrors[k] ? (
      <p id={`${k}-error`} className="text-sm text-destructive">
        {fieldErrors[k]}
      </p>
    ) : null;

  return (
    <>
      <PageHeader title="New ticket" description={isStaff ? 'Open a ticket on behalf of a customer.' : 'Tell us what you need help with.'} />
      <Card className="max-w-3xl">
        <CardContent>
          <form onSubmit={submit} className="grid gap-5" noValidate>
            {create.error && <Alert variant="destructive">{errorMessage(create.error)}</Alert>}
            {isStaff && (
              <div className="grid gap-2">
                <Label htmlFor="customer-select">Customer</Label>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input aria-label="Search customers" placeholder="Search customers…" value={customerSearch} onChange={(e) => setCustomerSearch(e.target.value)} />
                  <Select id="customer-select" value={customerId} onChange={(e) => setCustomerId(e.target.value)} aria-invalid={!!fieldErrors.customerId} aria-describedby={fieldErrors.customerId ? 'customerId-error' : undefined}>
                    <option value="">Select a customer…</option>
                    {customers.data?.items.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.email})
                      </option>
                    ))}
                  </Select>
                </div>
                {err('customerId')}
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor="subject">Subject</Label>
              <Input id="subject" value={subject} onChange={(e) => setSubject(e.target.value)} aria-invalid={!!fieldErrors.subject} aria-describedby={fieldErrors.subject ? 'subject-error' : undefined} />
              {err('subject')}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="body">Description</Label>
              <Textarea id="body" rows={7} value={body} onChange={(e) => setBody(e.target.value)} aria-invalid={!!fieldErrors.body} aria-describedby={fieldErrors.body ? 'body-error' : undefined} />
              {err('body')}
            </div>
            <div className="grid max-w-xs gap-2">
              <Label htmlFor="priority">Priority</Label>
              <Select id="priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
                {TICKET_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p]}
                  </option>
                ))}
              </Select>
            </div>
            <FileInput files={files} onChange={setFiles} onError={setFileError} />
            {fileError && <Alert variant="destructive">{fileError}</Alert>}
            <div className="flex gap-2">
              <Button type="submit" disabled={create.isPending}>
                {create.isPending ? 'Submitting…' : 'Submit ticket'}
              </Button>
              <Button type="button" variant="outline" onClick={() => navigate(-1)}>
                Cancel
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </>
  );
}
