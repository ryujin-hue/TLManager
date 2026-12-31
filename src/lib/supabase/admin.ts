import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getPublicEnv, getServerEnv } from '@/lib/env';

let adminClient: SupabaseClient | null = null;

/**
 * Service-role Supabase client. Bypasses RLS.
 * Use only in trusted server code after explicit authorization checks.
 */
export function createSupabaseAdminClient(): SupabaseClient {
  if (adminClient) return adminClient;
  const pub = getPublicEnv();
  const server = getServerEnv();
  adminClient = createClient(pub.NEXT_PUBLIC_SUPABASE_URL, server.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return adminClient;
}
