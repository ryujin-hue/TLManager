import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { redactSecrets } from '@/lib/crypto';
import { jobPayloadSchemas, type JobPayloadType } from './payloads';

export { jobPayloadSchemas };

export interface EnqueueJobInput {
  workspaceId: string;
  type: JobPayloadType;
  payload: Record<string, unknown>;
  idempotencyKey: string;
  runAt?: Date;
  maxAttempts?: number;
}

/**
 * Insert a durable job. Duplicate idempotency keys are ignored safely.
 * Returns the job id when created, or null when it already existed.
 */
export async function enqueueJob(admin: SupabaseClient, input: EnqueueJobInput): Promise<string | null> {
  const { data, error } = await admin
    .from('job_queue')
    .insert({
      workspace_id: input.workspaceId,
      type: input.type,
      payload: input.payload,
      idempotency_key: input.idempotencyKey,
      run_at: (input.runAt ?? new Date()).toISOString(),
      max_attempts: input.maxAttempts ?? 5,
      status: 'queued',
    })
    .select('id')
    .single();
  if (error) {
    if (error.code === '23505') return null;
    throw new Error(`Unable to enqueue job: ${redactSecrets(error.message)}`);
  }
  const row = data as { id: string };
  await admin.rpc('increment_usage', { p_workspace: input.workspaceId, p_bots: 0, p_chats: 0, p_messages: 0, p_jobs: 1 });
  return row.id;
}
