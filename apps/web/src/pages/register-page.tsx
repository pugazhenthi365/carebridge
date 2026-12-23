import { registerSchema } from '@carebridge/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { AuthLayout } from '@/components/auth-layout';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useRegister } from '@/features/auth/use-auth';

// The API schema plus a confirmation field that only exists in the UI.
const formSchema = registerSchema
  .extend({ confirmPassword: z.string() })
  .refine((v) => v.password === v.confirmPassword, { path: ['confirmPassword'], message: 'Passwords do not match' });

export function RegisterPage() {
  const registerUser = useRegister();
  const form = useForm({
    resolver: zodResolver(formSchema),
    defaultValues: { name: '', email: '', password: '', confirmPassword: '' },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit(async ({ confirmPassword: _c, ...values }) => {
    await registerUser.mutateAsync(values).catch(() => undefined);
  });

  if (registerUser.isSuccess) {
    return (
      <AuthLayout title="Check your email" description={`We sent a verification link to ${form.getValues('email')}.`}>
        <p className="text-sm text-muted-foreground">
          Open the link to activate your account, then{' '}
          <Link to="/login" className="text-primary underline underline-offset-4">
            sign in
          </Link>
          . The link expires in 24 hours.
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Create your account"
      description="Get started with CareBridge."
      footer={
        <>
          Already registered?{' '}
          <Link className="text-primary underline underline-offset-4" to="/login">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        {registerUser.error && <Alert variant="destructive">{registerUser.error.message}</Alert>}
        <FormField id="name" label="Full name" autoComplete="name" registration={form.register('name')} error={errors.name} />
        <FormField id="email" label="Email" type="email" autoComplete="email" registration={form.register('email')} error={errors.email} />
        <FormField id="password" label="Password" type="password" autoComplete="new-password" registration={form.register('password')} error={errors.password} />
        <FormField id="confirmPassword" label="Confirm password" type="password" autoComplete="new-password" registration={form.register('confirmPassword')} error={errors.confirmPassword} />
        <p className="text-xs text-muted-foreground">At least 10 characters, with a letter and a number.</p>
        <Button type="submit" disabled={registerUser.isPending}>
          {registerUser.isPending ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
    </AuthLayout>
  );
}
