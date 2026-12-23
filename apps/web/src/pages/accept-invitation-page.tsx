import { ROLE_LABELS } from '@carebridge/shared';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { AuthLayout } from '@/components/auth-layout';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useMe } from '@/features/auth/use-auth';
import { useAcceptInvitation, useInvitationPreview } from '@/features/organizations/use-organizations';

/**
 * Landing page for staff invitation emails. Shows what the invitation is for,
 * then lets the invited person accept it once signed in with the invited email.
 */
export function AcceptInvitationPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const location = useLocation();
  const navigate = useNavigate();
  const { data: user, isPending: userPending } = useMe();
  const preview = useInvitationPreview(token);
  const accept = useAcceptInvitation();

  if (!token) {
    return (
      <AuthLayout title="Invitation">
        <Alert variant="destructive">This invitation link is missing its token.</Alert>
      </AuthLayout>
    );
  }
  if (preview.isPending || userPending) {
    return (
      <AuthLayout title="Invitation">
        <p className="text-sm text-muted-foreground">Loading invitation…</p>
      </AuthLayout>
    );
  }
  if (preview.isError) {
    return (
      <AuthLayout title="Invitation">
        <Alert variant="destructive">{preview.error.message}. Ask the person who invited you to send a new one.</Alert>
      </AuthLayout>
    );
  }

  const inv = preview.data;
  const here = location.pathname + location.search;
  const wrongAccount = user && user.email !== inv.email;

  return (
    <AuthLayout
      title={`Join ${inv.organizationName}`}
      description={`${inv.invitedBy ?? 'Someone'} invited ${inv.email} to join as ${ROLE_LABELS[inv.role]}.`}
    >
      <div className="grid gap-4">
        {accept.error && <Alert variant="destructive">{accept.error.message}</Alert>}
        {!user && (
          <>
            <p className="text-sm text-muted-foreground">Sign in with {inv.email} to accept. New to CareBridge? Create an account with that email first.</p>
            <Button onClick={() => navigate('/login', { state: { from: here } })}>Sign in to accept</Button>
            <Button variant="outline" asChild>
              <Link to="/register">Create an account</Link>
            </Button>
          </>
        )}
        {wrongAccount && (
          <Alert variant="destructive">
            You are signed in as {user.email}, but this invitation is for {inv.email}. Sign out and sign in with the invited email.
          </Alert>
        )}
        {user && !wrongAccount && (
          <Button
            disabled={accept.isPending}
            onClick={() => accept.mutate(token, { onSuccess: () => navigate('/app', { replace: true }) })}
          >
            {accept.isPending ? 'Joining…' : `Accept and join ${inv.organizationName}`}
          </Button>
        )}
      </div>
    </AuthLayout>
  );
}
