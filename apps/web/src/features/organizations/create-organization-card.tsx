import { createOrganizationSchema } from '@carebridge/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { FormField } from '@/components/form-field';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useCreateOrganization } from './use-organizations';

const browserTimeZone = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
})();

/** Creates a new organization; the API makes the current user its Admin. */
export function CreateOrganizationCard() {
  const create = useCreateOrganization();
  const form = useForm({
    resolver: zodResolver(createOrganizationSchema),
    defaultValues: { name: '', timezone: browserTimeZone },
  });
  const onSubmit = form.handleSubmit(async (values) => {
    await create.mutateAsync(values).then(() => form.reset({ name: '', timezone: values.timezone })).catch(() => undefined);
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Create an organization</CardTitle>
        <CardDescription>You will be its Admin and can invite your team.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="grid gap-4" noValidate>
          {create.isSuccess && <Alert variant="success">Created {create.data.organization.name}.</Alert>}
          {create.error && <Alert variant="destructive">{create.error.message}</Alert>}
          <FormField id="orgName" label="Organization name" registration={form.register('name')} error={form.formState.errors.name} />
          <FormField id="timezone" label="Time zone" registration={form.register('timezone')} error={form.formState.errors.timezone} />
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? 'Creating…' : 'Create organization'}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
