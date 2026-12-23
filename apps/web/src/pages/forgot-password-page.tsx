import { forgotPasswordSchema } from '@carebridge/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { AuthLayout } from '@/components/auth-layout';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useForgotPassword } from '@/features/auth/use-auth';

export function ForgotPasswordPage() {
  const forgot = useForgotPassword();
  const form = useForm({ resolver: zodResolver(forgotPasswordSchema), defaultValues: { email: '' } });
  const onSubmit = form.handleSubmit((values) => forgot.mutateAsync(values).catch(() => undefined));

  return (
    <AuthLayout
      title="Reset your password"
      description="Enter your email and we will send you a reset link."
      footer={
        <Link to="/login" className="text-primary underline underline-offset-4">
          Back to sign in
        </Link>
      }
    >
      {forgot.isSuccess ? (
        <Alert variant="success">{forgot.data.message}</Alert>
      ) : (
        <form onSubmit={onSubmit} className="grid gap-4" noValidate>
          {forgot.error && <Alert variant="destructive">{forgot.error.message}</Alert>}
          <FormField id="email" label="Email" type="email" autoComplete="email" registration={form.register('email')} error={form.formState.errors.email} />
          <Button type="submit" disabled={forgot.isPending}>
            {forgot.isPending ? 'Sending…' : 'Send reset link'}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
