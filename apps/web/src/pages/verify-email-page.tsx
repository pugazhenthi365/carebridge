import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { AuthLayout } from '@/components/auth-layout';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useVerifyEmail } from '@/features/auth/use-auth';

/**
 * The email link opens this page; the page then POSTs the token. Because
 * verification needs JavaScript + POST, email link scanners that merely GET
 * the URL cannot consume the single-use token by accident.
 */
export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const verify = useVerifyEmail();
  const started = useRef(false); // React StrictMode runs effects twice in dev

  useEffect(() => {
    if (token && !started.current) {
      started.current = true;
      verify.mutate(token);
    }
  }, [token, verify]);

  return (
    <AuthLayout title="Email verification">
      <div className="grid gap-4">
        {!token && <Alert variant="destructive">This verification link is missing its token.</Alert>}
        {verify.isPending && <p className="text-sm text-muted-foreground">Verifying your email…</p>}
        {verify.isSuccess && <Alert variant="success">Your email is verified. You can now sign in.</Alert>}
        {verify.isError && <Alert variant="destructive">{verify.error.message}. Sign in to request a new link.</Alert>}
        {(verify.isSuccess || verify.isError || !token) && (
          <Button asChild>
            <Link to="/login">Go to sign in</Link>
          </Button>
        )}
      </div>
    </AuthLayout>
  );
}
