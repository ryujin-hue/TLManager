import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { Card, CardBody, Field, Input } from '@/components/ui';
import { signUpAction } from '@/app/actions/auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function SignUpPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect('/dashboard');

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
      <div className="mb-6 text-center">
        <p className="text-2xl font-semibold tracking-tight text-slate-900">Create your TLManager account</p>
        <p className="mt-1 text-sm text-slate-600">You will set up your workspace on the next step.</p>
      </div>
      <Card>
        <CardBody>
          <ActionForm action={signUpAction}>
            <Field label="Display name" htmlFor="display_name">
              <Input id="display_name" name="display_name" autoComplete="name" maxLength={80} placeholder="Your name" />
            </Field>
            <Field label="Email" htmlFor="email">
              <Input id="email" name="email" type="email" autoComplete="email" required placeholder="owner@example.com" />
            </Field>
            <Field label="Password" htmlFor="password" hint="At least 8 characters.">
              <Input id="password" name="password" type="password" autoComplete="new-password" required minLength={8} />
            </Field>
            <SubmitButton className="w-full">Create account</SubmitButton>
          </ActionForm>
          <p className="mt-4 text-center text-sm text-slate-600">
            Already have an account? <Link href="/login">Sign in</Link>
          </p>
        </CardBody>
      </Card>
    </main>
  );
}
