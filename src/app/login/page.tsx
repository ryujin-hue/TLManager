import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { Card, CardBody, Field, Input } from '@/components/ui';
import { signInAction } from '@/app/actions/auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { envStatus } from '@/lib/env';

export const dynamic = 'force-dynamic';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const params = await searchParams;
  const status = envStatus();
  if (!status.publicOk) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center p-6">
        <Card>
          <CardBody>
            <h1 className="text-lg font-semibold">Configuration required</h1>
            <p className="mt-2 text-sm text-slate-600">
              Missing environment variables: {status.missing.join(', ')}. See <code>.env.example</code> and <code>docs/DEPLOYMENT.md</code>.
            </p>
          </CardBody>
        </Card>
      </main>
    );
  }
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect('/dashboard');

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
      <div className="mb-6 text-center">
        <p className="text-2xl font-semibold tracking-tight text-slate-900">TLManager</p>
        <p className="mt-1 text-sm text-slate-600">Sign in to manage your Telegram groups and channels.</p>
      </div>
      <Card>
        <CardBody>
          {params.error ? (
            <p className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              Sign-in link failed or expired. Try again.
            </p>
          ) : null}
          <ActionForm action={signInAction}>
            <input type="hidden" name="next" value={params.next ?? '/dashboard'} />
            <Field label="Email" htmlFor="email">
              <Input id="email" name="email" type="email" autoComplete="email" required placeholder="owner@example.com" />
            </Field>
            <Field label="Password" htmlFor="password">
              <Input id="password" name="password" type="password" autoComplete="current-password" required minLength={8} />
            </Field>
            <SubmitButton className="w-full">Sign in</SubmitButton>
          </ActionForm>
          <p className="mt-4 text-center text-sm text-slate-600">
            No account yet? <Link href="/signup">Create one</Link>
          </p>
        </CardBody>
      </Card>
    </main>
  );
}
