import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

/** Write an owner-visible activity log entry. Returns the error message if it fails. */
export async function logActivity(
  supabase: SupabaseClient,
  entry: {
    workspace_id: string;
    actor_user_id: string | null;
    action: string;
    entity_type?: string;
    entity_id?: string;
    summary: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await supabase.from('activity_logs').insert({
    workspace_id: entry.workspace_id,
    actor_user_id: entry.actor_user_id,
    action: entry.action,
    entity_type: entry.entity_type ?? null,
    entity_id: entry.entity_id ?? null,
    summary: entry.summary,
    metadata: entry.metadata ?? {},
  });
}

/** Create an in-app notification. user_id null means the whole workspace. */
export async function createNotification(
  supabase: SupabaseClient,
  entry: { workspace_id: string; user_id?: string | null; type: string; title: string; body: string },
): Promise<void> {
  await supabase.from('notification_records').insert({
    workspace_id: entry.workspace_id,
    user_id: entry.user_id ?? null,
    type: entry.type,
    title: entry.title,
    body: entry.body,
  });
}
