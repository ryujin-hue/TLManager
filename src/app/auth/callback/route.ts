import { NextResponse, type NextRequest } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';

export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get('code');
  const nextParam = url.searchParams.get('next');
  const next = nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/dashboard';

  if (!code) {
    const failUrl = url.clone();
    failUrl.pathname = '/login';
    failUrl.search = '?error=missing_code';
    return NextResponse.redirect(failUrl);
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    const failUrl = url.clone();
    failUrl.pathname = '/login';
    failUrl.search = '?error=callback_failed';
    return NextResponse.redirect(failUrl);
  }

  const successUrl = url.clone();
  const [pathname, query] = next.split('?');
  successUrl.pathname = pathname ?? '/dashboard';
  successUrl.search = query ? `?${query}` : '';
  return NextResponse.redirect(successUrl);
}
