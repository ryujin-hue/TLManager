import { redirect } from 'next/navigation';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { Card, CardBody, Field, Input } from '@/components/ui';
import { createWorkspaceAction, signOutFromOnboardingAction } from '@/app/actions/workspace';
import { requireSession } from '@/lib/auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function OnboardingPage() {
  const session = await requireSession('/onboarding');
  const supabase = await createSupabaseServerClient();
  const { data: existing } = await supabase.from('workspace_members').select('id').eq('user_id', session.user.id).limit(1);
  if (existing && existing.length > 0) redirect('/dashboard');

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-lg flex-col justify-center px-4 py-10">
      <div className="mb-6">
        <p className="text-2xl font-semibold tracking-tight text-slate-900">Create your workspace</p>
        <p className="mt-1 text-sm text-slate-600">
          A workspace holds your bots, chats, moderation rules and messages. Only you and the people you add can see it.
        </p>
      </div>
      <Card>
        <CardBody>
          <ActionForm action={createWorkspaceAction}>
            <Field label="Workspace name" htmlFor="name" hint="For example: My Community Team">
              <Input id="name" name="name" required maxLength={120} placeholder="My Community Team" />
            </Field>
            <SubmitButton className="w-full">Create workspace</SubmitButton>
          </ActionForm>
        </CardBody>
      </Card>
      <form action={signOutFromOnboardingAction} className="mt-4 text-center">
        <button type="submit" className="text-sm text-slate-600 underline">
          Sign out ({session.user.email})
        </button>
      </form>
    </main>
  );
}
