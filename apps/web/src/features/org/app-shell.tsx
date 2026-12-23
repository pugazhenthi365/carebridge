import { ROLE_LABELS, type Permission } from '@carebridge/shared';
import { Bell, Building2, ClipboardList, Gauge, LayoutList, LogOut, Menu, ScrollText, Settings, UserRound, Users, UsersRound, X } from 'lucide-react';
import { useEffect, useState, type ComponentType } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router';
import { Logo } from '@/components/auth-layout';
import { ErrorState, Loading } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { useLogout, useMe } from '@/features/auth/use-auth';
import { useNotifications } from '@/features/notifications/use-notifications';
import { ApiError } from '@/lib/api';
import { cn } from '@/lib/utils';
import { OrgProvider, useOrg, useOrgQuery } from './org-context';

interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  permission?: Permission;
  staffOnly?: boolean;
  customerLabel?: string;
}

const NAV: NavItem[] = [
  { to: 'tickets', label: 'Tickets', customerLabel: 'My tickets', icon: LayoutList },
  { to: 'dashboard', label: 'Dashboard', icon: Gauge, permission: 'analytics.read' },
  { to: 'customers', label: 'Customers', icon: UserRound, permission: 'customers.read' },
  { to: 'teams', label: 'Teams', icon: UsersRound, permission: 'teams.read' },
  { to: 'members', label: 'Members', icon: Users, permission: 'members.read' },
  { to: 'settings', label: 'Settings', icon: Settings, permission: 'settings.read' },
  { to: 'audit', label: 'Audit log', icon: ScrollText, permission: 'audit.read' },
  { to: 'notifications', label: 'Notifications', icon: Bell, permission: 'notifications.use' },
];

/** Resolves the organization from the URL, then renders the shell around the page. */
export function OrgLayout() {
  const { orgId = '' } = useParams();
  const q = useOrgQuery(orgId);
  if (q.isPending) return <Loading />;
  if (q.isError) {
    const notFound = q.error instanceof ApiError && q.error.status === 404;
    return (
      <main className="mx-auto max-w-lg p-6">
        {notFound ? (
          <div className="grid gap-3 text-center">
            <h1 className="text-xl font-semibold">Organization not found</h1>
            <p className="text-sm text-muted-foreground">It does not exist or you are not a member.</p>
            <Link className="text-primary underline" to="/app">
              Back to your organizations
            </Link>
          </div>
        ) : (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        )}
      </main>
    );
  }
  return (
    <OrgProvider org={q.data}>
      <Shell />
    </OrgProvider>
  );
}

function Shell() {
  const { org, can, isStaff, base } = useOrg();
  const { data: me } = useMe();
  const logout = useLogout();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const unread = useNotifications(base, can('notifications.use'), { limit: 1 }).data?.unread ?? 0;
  const items = NAV.filter((n) => !n.permission || can(n.permission));
  const { pathname } = useLocation();

  // SPA navigation does not reset focus like a full page load would. Return it
  // to the start of the document so the next Tab reaches "Skip to content".
  useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body) active.blur();
  }, [pathname]);

  const nav = (
    <nav aria-label="Main" className="grid gap-1">
      {items.map((n) => (
        <NavLink
          key={n.to}
          to={`/app/o/${org.id}/${n.to}`}
          onClick={() => setOpen(false)}
          className={({ isActive }) =>
            cn('flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium hover:bg-accent', isActive && 'bg-accent text-accent-foreground')
          }
        >
          <n.icon className="size-4" aria-hidden />
          <span>{!isStaff && n.customerLabel ? n.customerLabel : n.label}</span>
          {n.to === 'notifications' && unread > 0 && (
            <Badge variant="danger" className="ml-auto" aria-label={`${unread} unread`}>
              {unread}
            </Badge>
          )}
        </NavLink>
      ))}
    </nav>
  );

  const memberships = me?.memberships ?? [];

  return (
    <div className="min-h-svh lg:grid lg:grid-cols-[15rem_1fr]">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded focus:bg-card focus:px-3 focus:py-2 focus:shadow">
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="hidden border-r bg-card lg:flex lg:flex-col lg:gap-6 lg:p-4">
        <Logo />
        {nav}
      </aside>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button className="absolute inset-0 bg-black/30" aria-label="Close menu" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-72 flex-col gap-6 bg-card p-4 shadow-lg">
            <div className="flex items-center justify-between">
              <Logo />
              <Button variant="ghost" size="icon" aria-label="Close menu" onClick={() => setOpen(false)}>
                <X className="size-5" aria-hidden />
              </Button>
            </div>
            {nav}
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-2 border-b bg-card/95 px-4 py-2 backdrop-blur">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" aria-expanded={open} onClick={() => setOpen(true)}>
            <Menu className="size-5" aria-hidden />
          </Button>
          <div className="flex min-w-0 items-center gap-2">
            <Building2 className="hidden size-4 text-muted-foreground sm:block" aria-hidden />
            <label htmlFor="org-switcher" className="sr-only">
              Organization
            </label>
            <Select
              id="org-switcher"
              className="h-8 max-w-[11rem] sm:max-w-xs"
              value={org.id}
              onChange={(e) => navigate(e.target.value === '__all' ? '/app' : `/app/o/${e.target.value}/tickets`)}
            >
              {memberships.map((m) => (
                <option key={m.organizationId} value={m.organizationId}>
                  {m.organizationName}
                </option>
              ))}
              <option value="__all">All organizations…</option>
            </Select>
            <Badge variant="secondary" className="hidden sm:inline-flex">
              {ROLE_LABELS[org.role]}
            </Badge>
          </div>
          <div className="ml-auto flex items-center gap-1">
            {can('notifications.use') && (
              <Button variant="ghost" size="icon" asChild>
                <Link to={`/app/o/${org.id}/notifications`} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className="relative">
                  <Bell className="size-5" aria-hidden />
                  {unread > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-destructive" aria-hidden />}
                </Link>
              </Button>
            )}
            <Button variant="ghost" size="sm" asChild className="hidden sm:inline-flex">
              <Link to="/app">
                <ClipboardList className="size-4" aria-hidden /> {me?.name}
              </Link>
            </Button>
            <Button variant="ghost" size="icon" aria-label="Sign out" onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login') })}>
              <LogOut className="size-5" aria-hidden />
            </Button>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 p-4 outline-none sm:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
