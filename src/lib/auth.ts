import 'server-only';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { can, type PermissionAction, type WorkspaceRole } from '@/lib/roles';

export const ACTIVE_WORKSPACE_COOKIE = 'tl_workspace';

export interface Session {
  user: User;
  supabase: SupabaseClient;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  owner_id: string;
  created_at: string;
}

export interface WorkspaceContext extends Session {
  workspace: WorkspaceSummary;
  role: WorkspaceRole;
  memberships: Array<{ workspace_id: string; role: WorkspaceRole; name: string }>;
}

/** Require a signed-in user. Redirects to /login when absent. */
export async function requireSession(nextPath?: string): Promise<Session> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(nextPath ? `/login?next=${encodeURIComponent(nextPath)}` : '/login');
  }
  return { user, supabase };
}

/**
 * Require a signed-in user with an active workspace membership.
 * Redirects to /onboarding when the user has no workspace yet.
 */
export async function requireWorkspace(nextPath?: string): Promise<WorkspaceContext> {
  const session = await requireSession(nextPath);
  const { data: memberRows, error: memberError } = await session.supabase
    .from('workspace_members')
    .select('workspace_id, role, workspaces(id, name, owner_id, created_at)')
    .eq('user_id', session.user.id);

  if (memberError) {
    throw new Error('Unable to load workspace membership');
  }

  const memberships = (memberRows ?? []).flatMap((row) => {
    const ws = row.workspaces as WorkspaceSummary | WorkspaceSummary[] | null;
    const workspace = Array.isArray(ws) ? ws[0] : ws;
    if (!workspace) return [];
    const role = String(row.role) as WorkspaceRole;
    return [{ workspace_id: workspace.id, role, name: workspace.name, workspace }];
  });

  if (memberships.length === 0) {
    redirect('/onboarding');
  }

  const cookieStore = await cookies();
  const preferred = cookieStore.get(ACTIVE_WORKSPACE_COOKIE)?.value;
  const active = memberships.find((m) => m.workspace_id === preferred) ?? memberships[0];
  if (!active) redirect('/onboarding');

  return {
    ...session,
    workspace: active.workspace,
    role: active.role,
    memberships: memberships.map((m) => ({ workspace_id: m.workspace_id, role: m.role, name: m.name })),
  };
}

/** Throw-free permission check for an already loaded context. */
export function assertCan(ctx: Pick<WorkspaceContext, 'role'>, action: PermissionAction): void {
  if (!can(ctx.role, action)) {
    throw new Error('You do not have permission to perform this action');
  }
}

/**
 * Load a decrypted bot token. Caller MUST already have authorized the user
 * for the bot's workspace. Uses the service-role client so token columns are
 * never read with the user's session.
 */
export async function loadBotToken(botId: string, workspaceId: string): Promise<{
  token: string;
  bot: { id: string; workspace_id: string; name: string; username: string | null; telegram_bot_id: number; status: string };
} | null> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from('telegram_bots')
    .select('id, workspace_id, name, username, telegram_bot_id, status, token_ciphertext, token_iv, token_tag')
    .eq('id', botId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as {
    id: string;
    workspace_id: string;
    name: string;
    username: string | null;
    telegram_bot_id: number;
    status: string;
    token_ciphertext: string;
    token_iv: string;
    token_tag: string;
  };
  const { decryptSecret } = await import('@/lib/crypto');
  const { getServerEnv } = await import('@/lib/env');
  const token = decryptSecret(
    { ciphertext: row.token_ciphertext, iv: row.token_iv, tag: row.token_tag },
    getServerEnv().BOT_TOKEN_ENCRYPTION_KEY,
    row.id,
  );
  return {
    token,
    bot: {
      id: row.id,
      workspace_id: row.workspace_id,
      name: row.name,
      username: row.username,
      telegram_bot_id: row.telegram_bot_id,
      status: row.status,
    },
  };
}

export { logActivity, createNotification } from '@/lib/notifications';
