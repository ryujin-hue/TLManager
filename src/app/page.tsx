import { redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { envStatus } from '@/lib/env';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const status = envStatus();
  if (!status.publicOk) {
    return (
      <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 p-6">
        <h1 className="text-2xl font-semibold text-slate-900">TLManager needs configuration</h1>
        <p className="text-sm text-slate-600">
          Set the Supabase environment variables, then reload this page. Missing: {status.missing.join(', ')}.
        </p>
      </main>
    );
  }
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  redirect(user ? '/dashboard' : '/login');
}
