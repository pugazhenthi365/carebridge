import { passwordSchema } from '@carebridge/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router';
import { z } from 'zod';
import { AuthLayout } from '@/components/auth-layout';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { meQueryKey, useResetPassword } from '@/features/auth/use-auth';

const formSchema = z
  .object({ password: passwordSchema, confirmPassword: z.string() })
  .refine((v) => v.password === v.confirmPassword, { path: ['confirmPassword'], message: 'Passwords do not match' });

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const reset = useResetPassword();
  const qc = useQueryClient();
  const form = useForm({ resolver: zodResolver(formSchema), defaultValues: { password: '', confirmPassword: '' } });

  const onSubmit = form.handleSubmit(async ({ password }) => {
    await reset.mutateAsync({ token, password }).catch(() => undefined);
    qc.setQueryData(meQueryKey, null); // the API revoked every session
  });

  if (!token) {
    return (
      <AuthLayout title="Reset your password">
        <Alert variant="destructive">This reset link is missing its token. Request a new one.</Alert>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title="Choose a new password">
      {reset.isSuccess ? (
        <div className="grid gap-4">
          <Alert variant="success">{reset.data.message}</Alert>
          <Button asChild>
            <Link to="/login">Go to sign in</Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="grid gap-4" noValidate>
          {reset.error && (
            <Alert variant="destructive">
              {reset.error.message}{' '}
              <Link to="/forgot-password" className="font-medium underline">
                Request a new link
              </Link>
            </Alert>
          )}
          <FormField id="password" label="New password" type="password" autoComplete="new-password" registration={form.register('password')} error={form.formState.errors.password} />
          <FormField id="confirmPassword" label="Confirm new password" type="password" autoComplete="new-password" registration={form.register('confirmPassword')} error={form.formState.errors.confirmPassword} />
          <Button type="submit" disabled={reset.isPending}>
            {reset.isPending ? 'Saving…' : 'Set new password'}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
