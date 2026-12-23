import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { AuthLayout } from '@/components/auth-layout';
import { Loading } from '@/components/page';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { meQueryKey, useMe } from '@/features/auth/use-auth';
import { api, ApiError, errorMessage } from '@/lib/api';

/** Public entry point of an organization's customer portal: /portal/:slug. */
export function PortalPage() {
  const { slug = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const me = useMe();
  const info = useQuery({ queryKey: ['portal', slug], queryFn: async () => (await api<{ organization: { name: string; slug: string; customerSignupEnabled: boolean } }>(`/portal/${slug}`)).organization, retry: false });
  const join = useMutation({
    mutationFn: () => api<{ organization: { id: string } }>(`/portal/${slug}/join`, { method: 'POST' }),
    onSuccess: async ({ organization }) => {
      await qc.invalidateQueries({ queryKey: meQueryKey });
      navigate(`/app/o/${organization.id}/tickets`);
    },
  });

  if (info.isPending || me.isPending) return <Loading />;
  if (info.isError) {
    return (
      <AuthLayout title="Portal not found">
        <p className="text-sm text-muted-foreground">{info.error instanceof ApiError && info.error.status === 404 ? 'This support portal does not exist.' : errorMessage(info.error)}</p>
      </AuthLayout>
    );
  }
  const org = info.data;
  const membership = me.data?.memberships.find((m) => m.organizationSlug === org.slug);

  return (
    <AuthLayout title={`${org.name} support`} description="Raise requests and follow their progress.">
      <div className="grid gap-3">
        {join.error && <Alert variant="destructive">{errorMessage(join.error)}</Alert>}
        {membership ? (
          <Button asChild><Link to={`/app/o/${membership.organizationId}/tickets`}>Go to my tickets</Link></Button>
        ) : !me.data ? (
          <>
            <Button onClick={() => navigate('/login', { state: { from: location.pathname } })}>Sign in</Button>
            <Button variant="outline" asChild><Link to="/register">Create an account</Link></Button>
            <p className="text-xs text-muted-foreground">After creating and verifying your account, come back to this page to join.</p>
          </>
        ) : org.customerSignupEnabled ? (
          <Button onClick={() => join.mutate()} disabled={join.isPending}>{join.isPending ? 'Joining…' : `Join ${org.name} support`}</Button>
        ) : (
          <Alert>This organization does not accept new customer sign-ups. Contact them directly for access.</Alert>
        )}
      </div>
    </AuthLayout>
  );
}
