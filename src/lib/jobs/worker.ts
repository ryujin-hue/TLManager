import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { getServerEnv } from '@/lib/env';
import { decryptSecret, redactSecrets } from '@/lib/crypto';
import { TelegramApiError, createTelegramClient } from '@/lib/telegram/client';
import { jobPayloadSchemas, enqueueJob } from './queue';
import { decideJobRetry } from './backoff';
import { computeNextRun, type RecurrenceType } from '@/lib/scheduling/recurrence';
import { createNotification } from '@/lib/notifications';
import { errorMessage } from '@/lib/utils';

export interface ClaimedJob {
  id: string;
  workspace_id: string;
  type: string;
  payload: unknown;
  status: string;
  attempts: number;
  max_attempts: number;
}

export interface JobRunResult {
  skipped?: string;
  cancelled?: boolean;
  paused?: boolean;
  detail?: string;
}

export interface WorkerSummary {
  claimed: number;
  succeeded: number;
  retried: number;
  dead: number;
  cancelled: number;
}

interface ChatRow {
  id: string;
  workspace_id: string;
  bot_id: string;
  telegram_chat_id: number;
  title: string;
  status: string;
}

interface BotCredentialRow {
  id: string;
  workspace_id: string;
  telegram_bot_id: number;
  token_ciphertext: string;
  token_iv: string;
  token_tag: string;
}

class JobError extends Error {
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | null;
  constructor(message: string, retryable: boolean, retryAfterSeconds: number | null = null) {
    super(message);
    this.retryable = retryable;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function classifyError(error: unknown): { retryable: boolean; retryAfterSeconds: number | null } {
  if (error instanceof TelegramApiError) {
    return { retryable: error.retryable, retryAfterSeconds: error.retryAfterSeconds };
  }
  if (error instanceof JobError) {
    return { retryable: error.retryable, retryAfterSeconds: error.retryAfterSeconds };
  }
  // Unknown errors (network hiccups, transient database issues) are retried with backoff.
  return { retryable: true, retryAfterSeconds: null };
}

async function loadChat(admin: SupabaseClient, chatId: string): Promise<ChatRow | null> {
  const { data } = await admin
    .from('telegram_chats')
    .select('id, workspace_id, bot_id, telegram_chat_id, title, status')
    .eq('id', chatId)
    .maybeSingle();
  return (data as ChatRow | null) ?? null;
}

async function loadBotToken(admin: SupabaseClient, botId: string): Promise<string> {
  const { data, error } = await admin
    .from('telegram_bots')
    .select('id, workspace_id, telegram_bot_id, token_ciphertext, token_iv, token_tag')
    .eq('id', botId)
    .maybeSingle();
  if (error || !data) throw new JobError('Bot not found for job', false);
  const row = data as BotCredentialRow;
  return decryptSecret(
    { ciphertext: row.token_ciphertext, iv: row.token_iv, tag: row.token_tag },
    getServerEnv().BOT_TOKEN_ENCRYPTION_KEY,
    row.id,
  );
}

async function sendToChat(admin: SupabaseClient, chatId: string, text: string): Promise<number> {
  const chat = await loadChat(admin, chatId);
  if (!chat) throw new JobError('Chat not found', false);
  if (chat.status !== 'connected') throw new JobError('Chat is disconnected', false);
  const token = await loadBotToken(admin, chat.bot_id);
  const client = createTelegramClient(token);
  const sent = await client.sendMessage(chat.telegram_chat_id, text);
  await admin.rpc('increment_usage', { p_workspace: chat.workspace_id, p_bots: 0, p_chats: 0, p_messages: 1, p_jobs: 0 });
  return sent.message_id;
}

function describeFailure(error: unknown): string {
  if (error instanceof TelegramApiError) {
    return redactSecrets(`Telegram ${error.method} (${error.code}): ${error.message}`);
  }
  return redactSecrets(errorMessage(error));
}

// ---------------------------------------------------------------------------
// Job handlers
// ---------------------------------------------------------------------------

async function handleScheduledMessage(admin: SupabaseClient, payload: { scheduledMessageId: string }, job: ClaimedJob): Promise<JobRunResult> {
  const { data } = await admin
    .from('scheduled_messages')
    .select('id, workspace_id, chat_id, message_text, status')
    .eq('id', payload.scheduledMessageId)
    .maybeSingle();
  if (!data) return { skipped: 'Scheduled message no longer exists' };
  const row = data as { id: string; workspace_id: string; chat_id: string; message_text: string; status: string };
  if (row.status !== 'scheduled') return { cancelled: true, detail: `Status is ${row.status}` };

  try {
    const messageId = await sendToChat(admin, row.chat_id, row.message_text);
    await admin
      .from('scheduled_messages')
      .update({ status: 'sent', sent_at: new Date().toISOString(), telegram_message_id: messageId, error: null })
      .eq('id', row.id)
      .eq('status', 'scheduled');
    return { detail: `Message ${messageId} sent` };
  } catch (error) {
    const classified = classifyError(error);
    if (classified.retryable && job.attempts < job.max_attempts) throw error;
    const message = describeFailure(error);
    await admin.from('scheduled_messages').update({ status: 'failed', error: message }).eq('id', row.id).eq('status', 'scheduled');
    await createNotification(admin, {
      workspace_id: row.workspace_id,
      type: 'scheduled_failed',
      title: 'Scheduled message failed',
      body: `A scheduled message could not be delivered: ${message}`,
    });
    return { detail: message };
  }
}

const BROADCAST_CONCURRENCY = 3;

async function handleBroadcast(admin: SupabaseClient, payload: { campaignId: string }, job: ClaimedJob): Promise<JobRunResult> {
  const { data: campaignData } = await admin
    .from('broadcast_campaigns')
    .select('id, workspace_id, name, message_text, status, started_at')
    .eq('id', payload.campaignId)
    .maybeSingle();
  if (!campaignData) return { skipped: 'Campaign no longer exists' };
  const campaign = campaignData as {
    id: string;
    workspace_id: string;
    name: string;
    message_text: string;
    status: string;
    started_at: string | null;
  };
  if (campaign.status === 'cancelled' || campaign.status === 'completed' || campaign.status === 'failed') {
    return { cancelled: true, detail: `Campaign status is ${campaign.status}` };
  }
  if (campaign.status === 'paused') return { paused: true };

  await admin
    .from('broadcast_campaigns')
    .update({ status: 'running', started_at: campaign.started_at ?? new Date().toISOString() })
    .eq('id', campaign.id)
    .in('status', ['queued', 'draft', 'running']);

  const { data: recipientData, error: recipientError } = await admin
    .from('broadcast_recipients')
    .select('id, chat_id')
    .eq('campaign_id', campaign.id)
    .eq('status', 'pending')
    .order('id', { ascending: true });
  if (recipientError) throw new Error('Unable to load broadcast recipients');
  const recipients = (recipientData ?? []) as Array<{ id: string; chat_id: string }>;

  let retryableFailure: { message: string; retryAfterSeconds: number | null } | null = null;

  for (let i = 0; i < recipients.length; i += BROADCAST_CONCURRENCY) {
    // Check pause/cancel between every safe work unit.
    const { data: current } = await admin.from('broadcast_campaigns').select('status').eq('id', campaign.id).maybeSingle();
    const currentStatus = (current as { status: string } | null)?.status;
    if (currentStatus === 'cancelled') return { cancelled: true, detail: 'Campaign cancelled during processing' };
    if (currentStatus === 'paused') return { paused: true };

    const batch = recipients.slice(i, i + BROADCAST_CONCURRENCY);
    const outcomes = await Promise.allSettled(
      batch.map(async (recipient) => {
        // Idempotency: re-read recipient state and only send if still pending.
        const { data: fresh } = await admin
          .from('broadcast_recipients')
          .select('status, attempts')
          .eq('id', recipient.id)
          .maybeSingle();
        const state = fresh as { status: string; attempts: number } | null;
        if (!state || state.status !== 'pending') return { id: recipient.id, kind: 'skipped' as const };
        try {
          const messageId = await sendToChat(admin, recipient.chat_id, campaign.message_text);
          await admin
            .from('broadcast_recipients')
            .update({ status: 'sent', telegram_message_id: messageId, attempts: state.attempts + 1, error: null })
            .eq('id', recipient.id)
            .eq('status', 'pending');
          return { id: recipient.id, kind: 'sent' as const };
        } catch (error) {
          const message = describeFailure(error);
          const classified = classifyError(error);
          await admin
            .from('broadcast_recipients')
            .update({ attempts: state.attempts + 1, error: message, status: classified.retryable ? 'pending' : 'failed' })
            .eq('id', recipient.id)
            .eq('status', 'pending');
          return { id: recipient.id, kind: classified.retryable ? ('retryable' as const) : ('failed' as const), message, retryAfterSeconds: classified.retryAfterSeconds };
        }
      }),
    );

    for (const outcome of outcomes) {
      if (outcome.status === 'fulfilled' && outcome.value.kind === 'retryable') {
        if (!retryableFailure) retryableFailure = { message: outcome.value.message, retryAfterSeconds: outcome.value.retryAfterSeconds ?? null };
      }
    }
    if (retryableFailure) break;
  }

  // Recompute counters from source rows (never trust in-memory counts).
  const { data: countsData } = await admin.from('broadcast_recipients').select('status').eq('campaign_id', campaign.id);
  const statuses = ((countsData ?? []) as Array<{ status: string }>).map((r) => r.status);
  const sentCount = statuses.filter((s) => s === 'sent').length;
  const failedCount = statuses.filter((s) => s === 'failed').length;
  const pendingCount = statuses.filter((s) => s === 'pending').length;

  if (retryableFailure && job.attempts < job.max_attempts) {
    await admin.from('broadcast_campaigns').update({ sent_count: sentCount, failed_count: failedCount }).eq('id', campaign.id);
    throw new JobError(retryableFailure.message, true, retryableFailure.retryAfterSeconds);
  }

  // Final attempt: remaining pending recipients are marked failed (no indefinite retries).
  if (pendingCount > 0) {
    await admin
      .from('broadcast_recipients')
      .update({ status: 'failed', error: retryableFailure?.message ?? 'Delivery failed after retries' })
      .eq('campaign_id', campaign.id)
      .eq('status', 'pending');
  }
  const finalFailed = failedCount + pendingCount;
  const finalStatus = sentCount === 0 && finalFailed > 0 ? 'failed' : 'completed';
  await admin
    .from('broadcast_campaigns')
    .update({
      sent_count: sentCount,
      failed_count: finalFailed,
      status: finalStatus,
      completed_at: new Date().toISOString(),
    })
    .eq('id', campaign.id);
  await createNotification(admin, {
    workspace_id: campaign.workspace_id,
    type: 'broadcast_completed',
    title: finalStatus === 'completed' ? 'Broadcast completed' : 'Broadcast failed',
    body: `Campaign "${campaign.name}" finished: ${sentCount} delivered, ${finalFailed} failed.`,
  });
  return { detail: `${sentCount} delivered, ${finalFailed} failed` };
}

interface RecurringRow {
  id: string;
  workspace_id: string;
  chat_id: string;
  name: string;
  message_text: string;
  recurrence: RecurrenceType;
  time_of_day: string;
  day_of_week: number | null;
  day_of_month: number | null;
  timezone: string;
  enabled: boolean;
  next_run_at: string | null;
}

async function handleRecurring(admin: SupabaseClient, payload: { recurringTaskId: string; scheduledFor: string }, job: ClaimedJob): Promise<JobRunResult> {
  const { data } = await admin
    .from('recurring_tasks')
    .select('id, workspace_id, chat_id, name, message_text, recurrence, time_of_day, day_of_week, day_of_month, timezone, enabled, next_run_at')
    .eq('id', payload.recurringTaskId)
    .maybeSingle();
  if (!data) return { skipped: 'Recurring task no longer exists' };
  const task = data as RecurringRow;
  if (!task.enabled) return { cancelled: true, detail: 'Task is disabled' };

  const occurrence = new Date(payload.scheduledFor);
  if (Number.isNaN(occurrence.getTime())) return { skipped: 'Invalid scheduledFor payload' };

  let outcome: string;
  let failureMessage: string | null = null;
  try {
    await sendToChat(admin, task.chat_id, task.message_text);
    outcome = 'sent';
  } catch (error) {
    const classified = classifyError(error);
    if (classified.retryable && job.attempts < job.max_attempts) throw error;
    failureMessage = describeFailure(error);
    outcome = 'failed';
    await createNotification(admin, {
      workspace_id: task.workspace_id,
      type: 'recurring_failed',
      title: 'Recurring message failed',
      body: `"${task.name}" could not be delivered: ${failureMessage}`,
    });
  }

  // Schedule the next occurrence so one failure does not stop the series.
  const after = occurrence.getTime() > Date.now() ? occurrence : new Date();
  const nextRun = computeNextRun(
    {
      recurrence: task.recurrence,
      timeOfDay: task.time_of_day,
      dayOfWeek: task.day_of_week,
      dayOfMonth: task.day_of_month,
      timezone: task.timezone,
    },
    after,
  );
  await admin
    .from('recurring_tasks')
    .update({ last_run_at: occurrence.toISOString(), next_run_at: nextRun.toISOString() })
    .eq('id', task.id);
  await enqueueJob(admin, {
    workspaceId: task.workspace_id,
    type: 'send_recurring_message',
    payload: { recurringTaskId: task.id, scheduledFor: nextRun.toISOString() },
    idempotencyKey: `recurring:${task.id}:${nextRun.toISOString()}`,
    runAt: nextRun,
  });
  return { detail: failureMessage ? `failed: ${failureMessage}` : outcome };
}

async function executeJob(admin: SupabaseClient, job: ClaimedJob): Promise<JobRunResult> {
  switch (job.type) {
    case 'send_scheduled_message': {
      const payload = jobPayloadSchemas.send_scheduled_message.safeParse(job.payload);
      if (!payload.success) throw new JobError('Invalid scheduled message payload', false);
      return handleScheduledMessage(admin, payload.data, job);
    }
    case 'run_broadcast': {
      const payload = jobPayloadSchemas.run_broadcast.safeParse(job.payload);
      if (!payload.success) throw new JobError('Invalid broadcast payload', false);
      return handleBroadcast(admin, payload.data, job);
    }
    case 'send_recurring_message': {
      const payload = jobPayloadSchemas.send_recurring_message.safeParse(job.payload);
      if (!payload.success) throw new JobError('Invalid recurring task payload', false);
      return handleRecurring(admin, payload.data, job);
    }
    default:
      throw new JobError(`Unknown job type: ${job.type}`, false);
  }
}

/** Claim and process due jobs. Bounded batch size. */
export async function processJobs(limit = 10, workerId?: string): Promise<WorkerSummary> {
  const admin = createSupabaseAdminClient();
  const safeLimit = Math.max(1, Math.min(Math.floor(limit), 25));
  const id = workerId ?? `worker-${process.pid}-${Date.now()}`;
  const summary: WorkerSummary = { claimed: 0, succeeded: 0, retried: 0, dead: 0, cancelled: 0 };

  const { data: claimed, error } = await admin.rpc('claim_jobs', { p_limit: safeLimit, p_worker: id });
  if (error) throw new Error(`Unable to claim jobs: ${redactSecrets(error.message)}`);
  const jobs = (claimed ?? []) as ClaimedJob[];
  summary.claimed = jobs.length;

  for (const job of jobs) {
    try {
      const result = await executeJob(admin, job);
      if (result.cancelled || result.paused) {
        summary.cancelled += 1;
        await admin
          .from('job_queue')
          .update({ status: 'cancelled', locked_at: null, locked_by: null, result: result as Record<string, unknown> })
          .eq('id', job.id);
      } else {
        summary.succeeded += 1;
        await admin
          .from('job_queue')
          .update({ status: 'succeeded', locked_at: null, locked_by: null, last_error: null, result: result as Record<string, unknown> })
          .eq('id', job.id);
      }
    } catch (error) {
      const classified = classifyError(error);
      const decision = decideJobRetry(classified, job.attempts, job.max_attempts);
      const message = describeFailure(error);
      if (decision.retry) {
        summary.retried += 1;
        await admin
          .from('job_queue')
          .update({
            status: 'queued',
            run_at: new Date(Date.now() + decision.delayMs).toISOString(),
            last_error: message,
            locked_at: null,
            locked_by: null,
          })
          .eq('id', job.id);
      } else {
        summary.dead += 1;
        await admin
          .from('job_queue')
          .update({ status: 'dead', last_error: message, locked_at: null, locked_by: null, result: { error: message } })
          .eq('id', job.id);
        await createNotification(admin, {
          workspace_id: job.workspace_id,
          type: 'job_failed',
          title: 'Background job failed',
          body: `Job ${job.type} stopped after ${job.attempts} attempt(s): ${message}`,
        });
      }
    }
  }
  return summary;
}

/** Retention cleanup to protect the Supabase free plan (bounded deletes). */
export async function runRetentionCleanup(): Promise<{ eventsDeleted: number; logsDeleted: number; jobsDeleted: number; notificationsDeleted: number }> {
  const admin = createSupabaseAdminClient();
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const logsCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const jobsCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const notificationsCutoff = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();

  const events = await admin.from('moderation_message_events').delete().lt('created_at', dayAgo).select('id');
  const logs = await admin.from('activity_logs').delete().lt('created_at', logsCutoff).select('id');
  const jobs = await admin
    .from('job_queue')
    .delete()
    .in('status', ['succeeded', 'cancelled', 'dead'])
    .lt('updated_at', jobsCutoff)
    .select('id');
  const notifications = await admin
    .from('notification_records')
    .delete()
    .not('read_at', 'is', null)
    .lt('created_at', notificationsCutoff)
    .select('id');
  await admin.rpc('roll_usage_period');
  return {
    eventsDeleted: (events.data ?? []).length,
    logsDeleted: (logs.data ?? []).length,
    jobsDeleted: (jobs.data ?? []).length,
    notificationsDeleted: (notifications.data ?? []).length,
  };
}
