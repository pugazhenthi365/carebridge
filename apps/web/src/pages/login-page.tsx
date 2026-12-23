import { loginSchema } from '@carebridge/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useNavigate } from 'react-router';
import { AuthLayout } from '@/components/auth-layout';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useLogin, useResendVerification } from '@/features/auth/use-auth';
import { ApiError } from '@/lib/api';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const requested = (location.state as { from?: string } | null)?.from;
  const from = requested && requested.startsWith('/') && !requested.startsWith('//') ? requested : '/app';
  const login = useLogin();
  const resend = useResendVerification();
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);

  const form = useForm({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });

  const onSubmit = form.handleSubmit(async (values) => {
    setUnverifiedEmail(null);
    try {
      await login.mutateAsync(values);
      navigate(from, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED') setUnverifiedEmail(values.email);
    }
  });

  const error = login.error instanceof ApiError && login.error.code !== 'EMAIL_NOT_VERIFIED' ? login.error : null;

  return (
    <AuthLayout
      title="Sign in"
      description="Welcome back to CareBridge."
      footer={
        <>
          No account?{' '}
          <Link className="text-primary underline underline-offset-4" to="/register">
            Create one
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        {error && <Alert variant="destructive">{error.message}</Alert>}
        {unverifiedEmail && (
          <Alert variant="destructive">
            Please verify your email before signing in.{' '}
            {resend.isSuccess ? (
              <span className="font-medium">A new link has been sent.</span>
            ) : (
              <button
                type="button"
                className="font-medium underline"
                onClick={() => resend.mutate(unverifiedEmail)}
                disabled={resend.isPending}
              >
                Resend verification email
              </button>
            )}
          </Alert>
        )}
        <FormField id="email" label="Email" type="email" autoComplete="email" registration={form.register('email')} error={form.formState.errors.email} />
        <FormField id="password" label="Password" type="password" autoComplete="current-password" registration={form.register('password')} error={form.formState.errors.password} />
        <div className="-mt-2 text-right text-sm">
          <Link to="/forgot-password" className="text-primary underline underline-offset-4">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" disabled={login.isPending}>
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </AuthLayout>
  );
}
