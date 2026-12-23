import { createBrowserRouter, Link, Navigate, useRouteError } from 'react-router';
import { GuestOnly, RequireAuth } from '@/features/auth/route-guards';
import { OrgLayout } from '@/features/org/app-shell';
import { PortalPage } from '@/features/portal/portal-page';
import { Loading } from '@/components/page';
import { lazy, Suspense, type ComponentType } from 'react';

/**
 * Route-level code splitting: each workspace page is its own chunk, so the
 * sign-in pages and the customer portal do not download the staff workspace.
 */
function page<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  const C: ComponentType = lazy(async () => ({ default: (await load())[name] as ComponentType }));
  return (
    <Suspense fallback={<Loading />}>
      <C />
    </Suspense>
  );
}
import { AcceptInvitationPage } from '@/pages/accept-invitation-page';
import { AppHomePage } from '@/pages/app-home-page';
import { ForgotPasswordPage } from '@/pages/forgot-password-page';
import { LoginPage } from '@/pages/login-page';
import { RegisterPage } from '@/pages/register-page';
import { ResetPasswordPage } from '@/pages/reset-password-page';
import { VerifyEmailPage } from '@/pages/verify-email-page';

function NotFoundPage() {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-2">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <Link to="/" className="text-primary underline">
        Go home
      </Link>
    </main>
  );
}

/** Last-resort error screen for unexpected render errors (instead of a blank page). */
function RouteError() {
  const error = useRouteError();
  console.error(error);
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-3 p-6 text-center" role="alert">
      <h1 className="text-2xl font-semibold">Something went wrong</h1>
      <p className="max-w-md text-sm text-muted-foreground">An unexpected error occurred. Reload the page; if it keeps happening, sign out and back in.</p>
      <div className="flex gap-3">
        <button className="text-primary underline" onClick={() => window.location.reload()}>Reload</button>
        <Link to="/app" className="text-primary underline">Go home</Link>
      </div>
    </main>
  );
}

export const routes = [
  { path: '/', element: <Navigate to="/app" replace />, errorElement: <RouteError /> },
  {
    element: <GuestOnly />,
    children: [
      { path: '/login', element: <LoginPage /> },
      { path: '/register', element: <RegisterPage /> },
      { path: '/forgot-password', element: <ForgotPasswordPage /> },
    ],
  },
  // Reachable whether or not someone is signed in (links arrive by email).
  { path: '/verify-email', element: <VerifyEmailPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/invitations/accept', element: <AcceptInvitationPage /> },
  { path: '/portal/:slug', element: <PortalPage />, errorElement: <RouteError /> },
  {
    element: <RequireAuth />,
    errorElement: <RouteError />,
    children: [
      { path: '/app', element: <AppHomePage /> },
      {
        path: '/app/o/:orgId',
        element: <OrgLayout />,
        errorElement: <RouteError />,
        children: [
          { index: true, element: <Navigate to="tickets" replace /> },
          { path: 'tickets', element: page(() => import('@/features/tickets/tickets-page'), 'TicketsPage') },
          { path: 'tickets/new', element: page(() => import('@/features/tickets/new-ticket-page'), 'NewTicketPage') },
          { path: 'tickets/:ticketId', element: page(() => import('@/features/tickets/ticket-detail-page'), 'TicketDetailPage') },
          { path: 'customers', element: page(() => import('@/features/customers/customers-pages'), 'CustomersPage') },
          { path: 'customers/:customerId', element: page(() => import('@/features/customers/customers-pages'), 'CustomerDetailPage') },
          { path: 'teams', element: page(() => import('@/features/teams/teams-page'), 'TeamsPage') },
          { path: 'members', element: page(() => import('@/features/members/members-page'), 'MembersPage') },
          { path: 'dashboard', element: page(() => import('@/features/dashboard/dashboard-page'), 'DashboardPage') },
          { path: 'settings', element: page(() => import('@/features/settings/settings-page'), 'SettingsPage') },
          { path: 'audit', element: page(() => import('@/features/audit/audit-page'), 'AuditPage') },
          { path: 'notifications', element: page(() => import('@/features/notifications/notifications-page'), 'NotificationsPage') },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
];

export const router = createBrowserRouter(routes);
