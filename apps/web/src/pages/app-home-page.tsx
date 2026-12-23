import { changePasswordSchema, ROLE_LABELS } from '@carebridge/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { Logo } from '@/components/auth-layout';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useChangePassword, useLogout, useMe } from '@/features/auth/use-auth';
import { CreateOrganizationCard } from '@/features/organizations/create-organization-card';

/**
 * Signed-in landing page: account details, organization memberships, creating
 * an organization and password change. The full staff and customer experiences
 * arrive in Phase 5.
 */
export function AppHomePage() {
  const { data: user } = useMe();
  const logout = useLogout();
  const navigate = useNavigate();
  const change = useChangePassword();
  const form = useForm({ resolver: zodResolver(changePasswordSchema), defaultValues: { currentPassword: '', newPassword: '' } });

  if (!user) return null;

  const onChange = form.handleSubmit(async (values) => {
    await change.mutateAsync(values).then(() => form.reset()).catch(() => undefined);
  });

  return (
    <div className="min-h-svh">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-3">
          <Logo />
          <div className="flex items-center gap-3 text-sm">
            <span className="text-muted-foreground">{user.email}</span>
            <Button variant="outline" size="sm" onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login') })}>
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-4xl gap-6 px-6 py-8 md:grid-cols-2">
        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle>
              <h1>Welcome, {user.name}</h1>
            </CardTitle>
            <CardDescription>Member since {new Date(user.createdAt).toLocaleDateString()}</CardDescription>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Your organizations</CardTitle>
            <CardDescription>Open an organization to work in it. Each membership carries its own role.</CardDescription>
          </CardHeader>
          <CardContent>
            {user.memberships.length === 0 ? (
              <p className="text-sm text-muted-foreground">You are not a member of any organization yet.</p>
            ) : (
              <ul className="grid gap-2">
                {user.memberships.map((m) => (
                  <li key={m.organizationId}>
                    <Link to={`/app/o/${m.organizationId}/tickets`} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm hover:bg-accent">
                      <span className="font-medium">{m.organizationName}</span>
                      <span className="rounded bg-secondary px-2 py-0.5 text-xs">{ROLE_LABELS[m.role]}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <CreateOrganizationCard />

        <Card>
          <CardHeader>
            <CardTitle>Change password</CardTitle>
            <CardDescription>Other devices will be signed out.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onChange} className="grid gap-4" noValidate>
              {change.isSuccess && <Alert variant="success">{change.data.message}</Alert>}
              {change.error && <Alert variant="destructive">{change.error.message}</Alert>}
              <FormField id="currentPassword" label="Current password" type="password" autoComplete="current-password" registration={form.register('currentPassword')} error={form.formState.errors.currentPassword} />
              <FormField id="newPassword" label="New password" type="password" autoComplete="new-password" registration={form.register('newPassword')} error={form.formState.errors.newPassword} />
              <Button type="submit" disabled={change.isPending}>
                {change.isPending ? 'Saving…' : 'Update password'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
