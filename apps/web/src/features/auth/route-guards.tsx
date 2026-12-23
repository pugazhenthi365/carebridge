import { Navigate, Outlet, useLocation } from 'react-router';
import { useMe } from './use-auth';

function FullPageSpinner() {
  return (
    <div className="flex min-h-svh items-center justify-center text-sm text-muted-foreground" aria-busy="true">
      Loading…
    </div>
  );
}

/**
 * Client-side guard for UX only. The real enforcement is on the API: every
 * protected endpoint checks the session server-side, so bypassing this guard
 * in the browser reveals nothing.
 */
export function RequireAuth() {
  const { data: user, isPending } = useMe();
  const location = useLocation();
  if (isPending) return <FullPageSpinner />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

/**
 * Signed-in users visiting /login or /register are sent on. Right after a
 * successful login this guard re-renders first (the user is now in the query
 * cache), so it must honour the page the user was originally heading to
 * (location.state.from), e.g. an invitation link — not always /app.
 */
export function GuestOnly() {
  const { data: user, isPending } = useMe();
  const location = useLocation();
  if (isPending) return <FullPageSpinner />;
  if (user) {
    const from = (location.state as { from?: string } | null)?.from;
    // Only same-app paths: never redirect to another origin.
    const target = from && from.startsWith('/') && !from.startsWith('//') ? from : '/app';
    return <Navigate to={target} replace />;
  }
  return <Outlet />;
}
