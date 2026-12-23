import { CheckCheck } from 'lucide-react';
import { Link } from 'react-router';
import { EmptyState, ErrorState, Loading, PageHeader } from '@/components/page';
import { Button } from '@/components/ui/button';
import { useOrg, useOrgPath } from '@/features/org/org-context';
import { relativeTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useMarkRead, useNotifications } from './use-notifications';

export function NotificationsPage() {
  const { base } = useOrg();
  const path = useOrgPath();
  const q = useNotifications(base, true, { limit: 100 });
  const mark = useMarkRead(base);
  return (
    <>
      <PageHeader
        title="Notifications"
        description={q.data ? `${q.data.unread} unread` : undefined}
        actions={q.data && q.data.unread > 0 && <Button variant="outline" onClick={() => mark.mutate('all')}><CheckCheck className="size-4" aria-hidden /> Mark all read</Button>}
      />
      {q.isPending ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.items.length === 0 ? <EmptyState title="You're all caught up" /> : (
        <ul className="grid max-w-3xl gap-2">
          {q.data.items.map((n) => (
            <li key={n.id} className={cn('rounded-lg border p-3', !n.readAt && 'border-primary/40 bg-accent')}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {!n.readAt && <span className="sr-only">Unread: </span>}
                    {n.ticketId ? <Link to={path(`/tickets/${n.ticketId}`)} className="hover:underline" onClick={() => !n.readAt && mark.mutate(n.id)}>{n.title}</Link> : n.title}
                  </p>
                  {n.body && <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{n.body}</p>}
                  <time className="text-xs text-muted-foreground" dateTime={n.createdAt}>{relativeTime(n.createdAt)}</time>
                </div>
                {!n.readAt && <Button size="sm" variant="ghost" onClick={() => mark.mutate(n.id)}>Mark read</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
