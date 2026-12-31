'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { requireSession, requireWorkspace, ACTIVE_WORKSPACE_COOKIE, assertCan } from '@/lib/auth';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { logActivity, createNotification } from '@/lib/notifications';
import { actionError, actionOk, type ActionState } from '@/lib/action-state';
import { databaseErrorMessage, formError, formString, roleSchema, workspaceNameSchema } from '@/lib/validation';
import { errorMessage } from '@/lib/utils';

async function ownedWorkspaceIds(userId: string): Promise<string[]> {
  const admin = createSupabaseAdminClient();
  const { data } = await admin.from('workspaces').select('id').eq('owner_id', userId);
  return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
}

export async function createWorkspaceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession('/onboarding');
  const parsed = workspaceNameSchema.safeParse(formString(formData, 'name'));
  if (!parsed.success) return actionError(formError(parsed.error));

  const { data, error } = await session.supabase
    .from('workspaces')
    .insert({ name: parsed.data, owner_id: session.user.id })
    .select('id')
    .single();
  if (error || !data) return actionError(databaseErrorMessage(error));
  const created = data as { id: string };

  await logActivity(session.supabase, {
    workspace_id: created.id,
    actor_user_id: session.user.id,
    action: 'workspace_created',
    entity_type: 'workspace',
    entity_id: created.id,
    summary: `Workspace "${parsed.data}" created`,
  });

  const cookieStore = await cookies();
  cookieStore.set(ACTIVE_WORKSPACE_COOKIE, created.id, { path: '/', sameSite: 'lax', httpOnly: false, maxAge: 60 * 60 * 24 * 365 });
  redirect('/dashboard');
}

export async function signOutFromOnboardingAction(): Promise<void> {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  redirect('/login');
}

export async function switchWorkspaceAction(formData: FormData): Promise<void> {
  const ctx = await requireWorkspace();
  const target = formString(formData, 'workspace_id');
  const membership = ctx.memberships.find((m) => m.workspace_id === target);
  if (!membership) redirect('/dashboard');
  const cookieStore = await cookies();
  cookieStore.set(ACTIVE_WORKSPACE_COOKIE, membership.workspace_id, { path: '/', sameSite: 'lax', httpOnly: false, maxAge: 60 * 60 * 24 * 365 });
  redirect('/dashboard');
}

export async function updateWorkspaceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/settings');
  try {
    assertCan(ctx, 'workspace:update');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = workspaceNameSchema.safeParse(formString(formData, 'name'));
  if (!parsed.success) return actionError(formError(parsed.error));

  const { error } = await ctx.supabase.from('workspaces').update({ name: parsed.data }).eq('id', ctx.workspace.id);
  if (error) return actionError(databaseErrorMessage(error));
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'workspace_updated',
    entity_type: 'workspace',
    entity_id: ctx.workspace.id,
    summary: `Workspace renamed to "${parsed.data}"`,
  });
  revalidatePath('/settings');
  revalidatePath('/dashboard');
  return actionOk('Workspace name updated.');
}

export async function deleteWorkspaceAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/settings');
  try {
    assertCan(ctx, 'workspace:delete');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const confirmation = formString(formData, 'confirmation').trim();
  if (confirmation !== ctx.workspace.name) {
    return actionError('Type the exact workspace name to confirm deletion.');
  }
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from('workspaces').delete().eq('id', ctx.workspace.id).eq('owner_id', ctx.user.id);
  if (error) return actionError(databaseErrorMessage(error));
  const cookieStore = await cookies();
  cookieStore.delete(ACTIVE_WORKSPACE_COOKIE);
  redirect('/onboarding');
}

export async function deleteAccountAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const session = await requireSession('/settings');
  if (formString(formData, 'confirmation').trim() !== 'DELETE') {
    return actionError('Type DELETE to confirm account deletion.');
  }
  const admin = createSupabaseAdminClient();
  const owned = await ownedWorkspaceIds(session.user.id);
  for (const workspaceId of owned) {
    const { error } = await admin.from('workspaces').delete().eq('id', workspaceId).eq('owner_id', session.user.id);
    if (error) return actionError('Could not remove an owned workspace before deleting the account.');
  }
  const { error } = await admin.auth.admin.deleteUser(session.user.id);
  if (error) return actionError('Could not delete the account. Contact the administrator.');
  await session.supabase.auth.signOut();
  redirect('/login');
}

export async function addMemberAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/members');
  try {
    assertCan(ctx, 'members:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = z
    .object({ email: z.string().trim().email('Enter a valid email'), role: roleSchema })
    .safeParse({ email: formString(formData, 'email'), role: formString(formData, 'role') });
  if (!parsed.success) return actionError(formError(parsed.error));

  const admin = createSupabaseAdminClient();
  const { data: profile } = await admin.from('profiles').select('id, email').eq('email', parsed.data.email).maybeSingle();
  const target = profile as { id: string; email: string | null } | null;
  if (!target) {
    return actionError('No TLManager account uses that email. The person must sign up first.');
  }
  if (parsed.data.role === 'admin' && ctx.role !== 'owner') {
    return actionError('Only the workspace owner can add an admin.');
  }
  const { error } = await ctx.supabase
    .from('workspace_members')
    .insert({ workspace_id: ctx.workspace.id, user_id: target.id, role: parsed.data.role });
  if (error) return actionError(databaseErrorMessage(error));
  if (parsed.data.role === 'admin' || parsed.data.role === 'moderator') {
    await admin.from('managed_admins').upsert(
      { workspace_id: ctx.workspace.id, user_id: target.id, role: parsed.data.role, granted_by: ctx.user.id },
      { onConflict: 'workspace_id,user_id' },
    );
  }
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'member_added',
    entity_type: 'member',
    entity_id: target.id,
    summary: `Added ${parsed.data.email} as ${parsed.data.role}`,
  });
  await createNotification(admin, {
    workspace_id: ctx.workspace.id,
    user_id: target.id,
    type: 'member_added',
    title: 'You were added to a workspace',
    body: `You are now a ${parsed.data.role} in "${ctx.workspace.name}".`,
  });
  revalidatePath('/members');
  return actionOk(`${parsed.data.email} added as ${parsed.data.role}.`);
}

export async function updateMemberRoleAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/members');
  try {
    assertCan(ctx, 'members:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = z.object({ member_id: z.string().uuid(), role: roleSchema }).safeParse({
    member_id: formString(formData, 'member_id'),
    role: formString(formData, 'role'),
  });
  if (!parsed.success) return actionError(formError(parsed.error));

  const { data: member } = await ctx.supabase
    .from('workspace_members')
    .select('id, user_id, role, workspace_id')
    .eq('id', parsed.data.member_id)
    .eq('workspace_id', ctx.workspace.id)
    .maybeSingle();
  const row = member as { id: string; user_id: string; role: string } | null;
  if (!row) return actionError('Member not found in this workspace.');
  if (row.role === 'owner') return actionError('The workspace owner role cannot be changed.');
  if (row.role === 'admin' && ctx.role !== 'owner') return actionError('Only the owner can change an admin role.');
  if (parsed.data.role === 'admin' && ctx.role !== 'owner') return actionError('Only the owner can grant the admin role.');
  if (row.user_id === ctx.user.id) return actionError('You cannot change your own role.');

  const { error } = await ctx.supabase.from('workspace_members').update({ role: parsed.data.role }).eq('id', row.id);
  if (error) return actionError(databaseErrorMessage(error));
  const admin = createSupabaseAdminClient();
  if (parsed.data.role === 'viewer') {
    await admin.from('managed_admins').delete().eq('workspace_id', ctx.workspace.id).eq('user_id', row.user_id);
  } else {
    await admin.from('managed_admins').upsert(
      { workspace_id: ctx.workspace.id, user_id: row.user_id, role: parsed.data.role, granted_by: ctx.user.id },
      { onConflict: 'workspace_id,user_id' },
    );
  }
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'member_role_updated',
    entity_type: 'member',
    entity_id: row.user_id,
    summary: `Changed member ${row.user_id} role to ${parsed.data.role}`,
  });
  revalidatePath('/members');
  return actionOk('Member role updated.');
}

export async function removeMemberAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/members');
  try {
    assertCan(ctx, 'members:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const memberId = formString(formData, 'member_id');
  if (!z.string().uuid().safeParse(memberId).success) return actionError('Invalid member.');
  const { data: member } = await ctx.supabase
    .from('workspace_members')
    .select('id, user_id, role')
    .eq('id', memberId)
    .eq('workspace_id', ctx.workspace.id)
    .maybeSingle();
  const row = member as { id: string; user_id: string; role: string } | null;
  if (!row) return actionError('Member not found in this workspace.');
  if (row.role === 'owner') return actionError('The workspace owner cannot be removed.');
  if (row.role === 'admin' && ctx.role !== 'owner') return actionError('Only the owner can remove an admin.');

  const { error } = await ctx.supabase.from('workspace_members').delete().eq('id', row.id).eq('workspace_id', ctx.workspace.id);
  if (error) return actionError(databaseErrorMessage(error));
  const admin = createSupabaseAdminClient();
  await admin.from('managed_admins').delete().eq('workspace_id', ctx.workspace.id).eq('user_id', row.user_id);
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'member_removed',
    entity_type: 'member',
    entity_id: row.user_id,
    summary: `Removed member ${row.user_id} from the workspace`,
  });
  revalidatePath('/members');
  return actionOk('Member removed.');
}
