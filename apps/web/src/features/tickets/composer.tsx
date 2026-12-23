import { TICKET_STATUSES, TICKET_STATUS_LABELS, type TicketStatus } from '@carebridge/shared';
import { Lock, MessageSquare } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { FileInput } from '@/components/file-input';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { usePostMessage } from './use-tickets';

/**
 * Reply box. Staff choose between a public reply and an internal note; the
 * note mode is visually distinct (amber, lock icon) so agents always know
 * whether the customer will see what they type.
 */
export function Composer({ ticketId, staff, status }: { ticketId: string; staff: boolean; status: TicketStatus }) {
  const [mode, setMode] = useState<'PUBLIC_REPLY' | 'INTERNAL_NOTE'>('PUBLIC_REPLY');
  const [body, setBody] = useState('');
  const [nextStatus, setNextStatus] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const post = usePostMessage(ticketId);
  const note = mode === 'INTERNAL_NOTE';
  const closedForReplies = status === 'CLOSED' && !note;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    const form = new FormData();
    form.set('type', mode);
    form.set('body', body);
    if (staff && nextStatus) form.set('status', nextStatus);
    for (const f of files) form.append('files', f);
    post.mutate(form, {
      onSuccess: () => {
        setBody('');
        setFiles([]);
        setNextStatus('');
      },
    });
  };

  return (
    <form onSubmit={submit} className={cn('grid gap-3 rounded-lg border p-4', note ? 'border-amber-300 bg-amber-50' : 'bg-card')} aria-label="Write a message">
      {staff && (
        <div role="radiogroup" aria-label="Message type" className="flex gap-1">
          {(
            [
              ['PUBLIC_REPLY', 'Public reply', MessageSquare],
              ['INTERNAL_NOTE', 'Internal note', Lock],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => setMode(value)}
              className={cn('inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium', mode === value ? (value === 'INTERNAL_NOTE' ? 'bg-amber-200 text-amber-950' : 'bg-primary text-primary-foreground') : 'hover:bg-accent')}
            >
              <Icon className="size-4" aria-hidden /> {label}
            </button>
          ))}
        </div>
      )}
      {note && <p className="text-xs font-medium text-amber-900">Internal notes are visible to staff only. The customer is never notified.</p>}
      {closedForReplies ? (
        <Alert>{staff ? 'This ticket is closed. Reopen it (set status to Open) before replying, or add an internal note.' : 'This ticket is closed. Please open a new ticket if you need more help.'}</Alert>
      ) : (
        <>
          <Label htmlFor={`composer-${ticketId}`} className="sr-only">
            {note ? 'Internal note' : 'Reply'}
          </Label>
          <Textarea id={`composer-${ticketId}`} rows={5} placeholder={note ? 'Add a note for your team…' : 'Write your reply…'} value={body} onChange={(e) => setBody(e.target.value)} />
          <FileInput files={files} onChange={setFiles} onError={setFileError} />
          {fileError && <Alert variant="destructive">{fileError}</Alert>}
          {post.error && <Alert variant="destructive">{errorMessage(post.error)}</Alert>}
          <div className="flex flex-wrap items-center gap-2">
            {staff && (
              <>
                <Label htmlFor={`next-status-${ticketId}`} className="text-sm font-normal text-muted-foreground">
                  and set status
                </Label>
                <Select id={`next-status-${ticketId}`} className="w-auto" value={nextStatus} onChange={(e) => setNextStatus(e.target.value)}>
                  <option value="">(unchanged)</option>
                  {TICKET_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {TICKET_STATUS_LABELS[s]}
                    </option>
                  ))}
                </Select>
              </>
            )}
            <Button type="submit" className="ml-auto" disabled={post.isPending || !body.trim()}>
              {post.isPending ? 'Sending…' : note ? 'Add note' : 'Send reply'}
            </Button>
          </div>
        </>
      )}
    </form>
  );
}
