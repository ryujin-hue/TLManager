'use server';

import { revalidatePath } from 'next/cache';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requireWorkspace, assertCan } from '@/lib/auth';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { actionError, actionOk, type ActionState } from '@/lib/action-state';
import {
  broadcastSchema,
  databaseErrorMessage,
  formError,
  formNumber,
  formString,
  recurringTaskSchema,
  scheduledMessageSchema,
  templateSchema,
} from '@/lib/validation';
import { parseDateTimeLocal } from '@/lib/scheduling/timezones';
import { computeNextRun, type RecurrenceType } from '@/lib/scheduling/recurrence';
import { enqueueJob } from '@/lib/jobs/queue';
import { logActivity } from '@/lib/notifications';
import { errorMessage } from '@/lib/utils';

function revalidateMessaging(): void {
  revalidatePath('/templates');
  revalidatePath('/schedule');
  revalidatePath('/broadcasts');
  revalidatePath('/dashboard');
}

async function cancelQueuedJobsFor(prefix: string): Promise<void> {
  const admin = createSupabaseAdminClient();
  await admin
    .from('job_queue')
    .update({ status: 'cancelled', locked_at: null, locked_by: null, result: { cancelled: true } })
    .eq('status', 'queued')
    .like('idempotency_key', `${prefix}%`);
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------
export async function createTemplateAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/templates');
  try {
    assertCan(ctx, 'templates:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = templateSchema.safeParse({ name: formString(formData, 'name'), body: formString(formData, 'body') });
  if (!parsed.success) return actionError(formError(parsed.error));
  const { error } = await ctx.supabase.from('message_templates').insert({
    workspace_id: ctx.workspace.id,
    name: parsed.data.name,
    body: parsed.data.body,
    created_by: ctx.user.id,
  });
  if (error) {
    if (error.code === '23505') return actionError('A template with that name already exists.');
    return actionError(databaseErrorMessage(error));
  }
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'template_created',
    entity_type: 'template',
    summary: `Created message template "${parsed.data.name}"`,
  });
  revalidatePath('/templates');
  return actionOk('Template saved.');
}

export async function deleteTemplateAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/templates');
  try {
    assertCan(ctx, 'templates:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const id = formString(formData, 'template_id');
  if (!z.string().uuid().safeParse(id).success) return actionError('Invalid template.');
  const { error } = await ctx.supabase.from('message_templates').delete().eq('id', id).eq('workspace_id', ctx.workspace.id);
  if (error) return actionError(databaseErrorMessage(error));
  revalidatePath('/templates');
  return actionOk('Template deleted.');
}

// ---------------------------------------------------------------------------
// Scheduled messages
// ---------------------------------------------------------------------------
async function getConnectedChat(workspaceId: string, chatId: string): Promise<{ id: string; bot_id: string; title: string; status: string } | null> {
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from('telegram_chats')
    .select('id, bot_id, title, status')
    .eq('id', chatId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  return (data as { id: string; bot_id: string; title: string; status: string } | null) ?? null;
}

export async function scheduleMessageAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/schedule');
  try {
    assertCan(ctx, 'schedule:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = scheduledMessageSchema.safeParse({
    chat_id: formString(formData, 'chat_id'),
    message_text: formString(formData, 'message_text'),
    scheduled_at: formString(formData, 'scheduled_at'),
    timezone: formString(formData, 'timezone') || 'UTC',
  });
  if (!parsed.success) return actionError(formError(parsed.error));

  let scheduledFor: Date;
  try {
    scheduledFor = parseDateTimeLocal(parsed.data.scheduled_at, parsed.data.timezone);
  } catch (error) {
    return actionError(errorMessage(error));
  }
  if (scheduledFor.getTime() <= Date.now() + 5000) return actionError('Choose a time in the future.');

  const chat = await getConnectedChat(ctx.workspace.id, parsed.data.chat_id);
  if (!chat) return actionError('Chat not found in this workspace.');
  if (chat.status !== 'connected') return actionError('This chat is disconnected.');

  const admin = createSupabaseAdminClient();
  const messageId = randomUUID();
  const { error } = await admin.from('scheduled_messages').insert({
    id: messageId,
    workspace_id: ctx.workspace.id,
    chat_id: chat.id,
    bot_id: chat.bot_id,
    message_text: parsed.data.message_text,
    scheduled_for: scheduledFor.toISOString(),
    timezone: parsed.data.timezone,
    status: 'scheduled',
    created_by: ctx.user.id,
  });
  if (error) return actionError(databaseErrorMessage(error));

  try {
    await enqueueJob(admin, {
      workspaceId: ctx.workspace.id,
      type: 'send_scheduled_message',
      payload: { scheduledMessageId: messageId },
      idempotencyKey: `scheduled:${messageId}`,
      runAt: scheduledFor,
    });
  } catch (error) {
    await admin.from('scheduled_messages').update({ status: 'failed', error: errorMessage(error) }).eq('id', messageId);
    return actionError(`The message was saved but could not be queued: ${errorMessage(error)}`);
  }

  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'message_scheduled',
    entity_type: 'chat',
    entity_id: chat.id,
    summary: `Scheduled a message to "${chat.title}" for ${scheduledFor.toISOString()}`,
  });
  revalidateMessaging();
  return actionOk(`Message scheduled for "${chat.title}" at ${scheduledFor.toISOString().replace('T', ' ').slice(0, 16)} UTC.`);
}

export async function cancelScheduledAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/schedule');
  try {
    assertCan(ctx, 'schedule:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const id = formString(formData, 'scheduled_message_id');
  if (!z.string().uuid().safeParse(id).success) return actionError('Invalid scheduled message.');
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from('scheduled_messages')
    .select('id, status')
    .eq('id', id)
    .eq('workspace_id', ctx.workspace.id)
    .maybeSingle();
  const row = data as { id: string; status: string } | null;
  if (!row) return actionError('Scheduled message not found.');
  if (row.status !== 'scheduled') return actionError(`This message is already ${row.status}.`);
  await cancelQueuedJobsFor(`scheduled:${id}`);
  const { error } = await admin.from('scheduled_messages').update({ status: 'cancelled' }).eq('id', id).eq('status', 'scheduled');
  if (error) return actionError(databaseErrorMessage(error));
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'message_cancelled',
    entity_type: 'scheduled_message',
    entity_id: id,
    summary: 'Cancelled a scheduled message',
  });
  revalidateMessaging();
  return actionOk('Scheduled message cancelled.');
}

// ---------------------------------------------------------------------------
// Recurring tasks
// ---------------------------------------------------------------------------
export async function createRecurringAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/schedule');
  try {
    assertCan(ctx, 'schedule:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const dayOfWeekRaw = formNumber(formData, 'day_of_week', -1);
  const dayOfMonthRaw = formNumber(formData, 'day_of_month', -1);
  const parsed = recurringTaskSchema.safeParse({
    chat_id: formString(formData, 'chat_id'),
    name: formString(formData, 'name'),
    message_text: formString(formData, 'message_text'),
    recurrence: formString(formData, 'recurrence'),
    time_of_day: formString(formData, 'time_of_day'),
    day_of_week: dayOfWeekRaw >= 0 ? dayOfWeekRaw : null,
    day_of_month: dayOfMonthRaw >= 0 ? dayOfMonthRaw : null,
    timezone: formString(formData, 'timezone') || 'UTC',
  });
  if (!parsed.success) return actionError(formError(parsed.error));

  const chat = await getConnectedChat(ctx.workspace.id, parsed.data.chat_id);
  if (!chat) return actionError('Chat not found in this workspace.');
  if (chat.status !== 'connected') return actionError('This chat is disconnected.');

  let nextRun: Date;
  try {
    nextRun = computeNextRun(
      {
        recurrence: parsed.data.recurrence,
        timeOfDay: parsed.data.time_of_day,
        dayOfWeek: parsed.data.day_of_week,
        dayOfMonth: parsed.data.day_of_month,
        timezone: parsed.data.timezone,
      },
      new Date(),
    );
  } catch (error) {
    return actionError(errorMessage(error));
  }

  const admin = createSupabaseAdminClient();
  const taskId = randomUUID();
  const { error } = await admin.from('recurring_tasks').insert({
    id: taskId,
    workspace_id: ctx.workspace.id,
    chat_id: chat.id,
    bot_id: chat.bot_id,
    name: parsed.data.name,
    message_text: parsed.data.message_text,
    recurrence: parsed.data.recurrence,
    time_of_day: parsed.data.time_of_day,
    day_of_week: parsed.data.recurrence === 'weekly' ? parsed.data.day_of_week : null,
    day_of_month: parsed.data.recurrence === 'monthly' ? parsed.data.day_of_month : null,
    timezone: parsed.data.timezone,
    enabled: true,
    next_run_at: nextRun.toISOString(),
    created_by: ctx.user.id,
  });
  if (error) return actionError(databaseErrorMessage(error));

  try {
    await enqueueJob(admin, {
      workspaceId: ctx.workspace.id,
      type: 'send_recurring_message',
      payload: { recurringTaskId: taskId, scheduledFor: nextRun.toISOString() },
      idempotencyKey: `recurring:${taskId}:${nextRun.toISOString()}`,
      runAt: nextRun,
    });
  } catch (enqueueError) {
    await admin.from('recurring_tasks').update({ enabled: false }).eq('id', taskId);
    return actionError(`The task was saved but could not be queued: ${errorMessage(enqueueError)}`);
  }

  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'recurring_created',
    entity_type: 'chat',
    entity_id: chat.id,
    summary: `Created recurring task "${parsed.data.name}" for "${chat.title}"`,
  });
  revalidateMessaging();
  return actionOk(`Recurring task created. Next run: ${nextRun.toISOString().replace('T', ' ').slice(0, 16)} UTC.`);
}

export async function toggleRecurringAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/schedule');
  try {
    assertCan(ctx, 'schedule:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = z.object({ task_id: z.string().uuid(), enable: z.enum(['true', 'false']) }).safeParse({
    task_id: formString(formData, 'task_id'),
    enable: formString(formData, 'enable'),
  });
  if (!parsed.success) return actionError('Invalid task.');
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from('recurring_tasks')
    .select('id, workspace_id, chat_id, recurrence, time_of_day, day_of_week, day_of_month, timezone')
    .eq('id', parsed.data.task_id)
    .eq('workspace_id', ctx.workspace.id)
    .maybeSingle();
  const task = data as {
    id: string;
    workspace_id: string;
    chat_id: string;
    recurrence: RecurrenceType;
    time_of_day: string;
    day_of_week: number | null;
    day_of_month: number | null;
    timezone: string;
  } | null;
  if (!task) return actionError('Task not found.');

  if (parsed.data.enable === 'false') {
    await cancelQueuedJobsFor(`recurring:${task.id}:`);
    const { error } = await admin.from('recurring_tasks').update({ enabled: false }).eq('id', task.id);
    if (error) return actionError(databaseErrorMessage(error));
    revalidateMessaging();
    return actionOk('Recurring task paused.');
  }

  let nextRun: Date;
  try {
    nextRun = computeNextRun(
      { recurrence: task.recurrence, timeOfDay: task.time_of_day, dayOfWeek: task.day_of_week, dayOfMonth: task.day_of_month, timezone: task.timezone },
      new Date(),
    );
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const { error } = await admin.from('recurring_tasks').update({ enabled: true, next_run_at: nextRun.toISOString() }).eq('id', task.id);
  if (error) return actionError(databaseErrorMessage(error));
  await enqueueJob(admin, {
    workspaceId: ctx.workspace.id,
    type: 'send_recurring_message',
    payload: { recurringTaskId: task.id, scheduledFor: nextRun.toISOString() },
    idempotencyKey: `recurring:${task.id}:${nextRun.toISOString()}`,
    runAt: nextRun,
  });
  revalidateMessaging();
  return actionOk(`Recurring task resumed. Next run: ${nextRun.toISOString().replace('T', ' ').slice(0, 16)} UTC.`);
}

export async function deleteRecurringAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/schedule');
  try {
    assertCan(ctx, 'schedule:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const id = formString(formData, 'task_id');
  if (!z.string().uuid().safeParse(id).success) return actionError('Invalid task.');
  await cancelQueuedJobsFor(`recurring:${id}:`);
  const { error } = await ctx.supabase.from('recurring_tasks').delete().eq('id', id).eq('workspace_id', ctx.workspace.id);
  if (error) return actionError(databaseErrorMessage(error));
  revalidateMessaging();
  return actionOk('Recurring task deleted.');
}

// ---------------------------------------------------------------------------
// Broadcasts
// ---------------------------------------------------------------------------
export async function createBroadcastAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/broadcasts');
  try {
    assertCan(ctx, 'broadcasts:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const chatIds = formData.getAll('chat_ids').filter((value): value is string => typeof value === 'string');
  const parsed = broadcastSchema.safeParse({
    name: formString(formData, 'name'),
    message_text: formString(formData, 'message_text'),
    chat_ids: chatIds,
  });
  if (!parsed.success) return actionError(formError(parsed.error));

  const admin = createSupabaseAdminClient();
  const { data: chatsData, error: chatError } = await admin
    .from('telegram_chats')
    .select('id, status, title')
    .in('id', parsed.data.chat_ids)
    .eq('workspace_id', ctx.workspace.id);
  if (chatError) return actionError(databaseErrorMessage(chatError));
  const chats = (chatsData ?? []) as Array<{ id: string; status: string; title: string }>;
  if (chats.length !== parsed.data.chat_ids.length) return actionError('One or more selected chats are not in this workspace.');
  const disconnected = chats.filter((chat) => chat.status !== 'connected');
  if (disconnected.length > 0) return actionError(`These chats are disconnected: ${disconnected.map((c) => c.title).join(', ')}`);

  const campaignId = randomUUID();
  const { error } = await admin.from('broadcast_campaigns').insert({
    id: campaignId,
    workspace_id: ctx.workspace.id,
    name: parsed.data.name,
    message_text: parsed.data.message_text,
    status: 'draft',
    total_recipients: chats.length,
    created_by: ctx.user.id,
  });
  if (error) return actionError(databaseErrorMessage(error));
  const { error: recipientError } = await admin.from('broadcast_recipients').insert(
    chats.map((chat) => ({
      workspace_id: ctx.workspace.id,
      campaign_id: campaignId,
      chat_id: chat.id,
      status: 'pending',
    })),
  );
  if (recipientError) {
    await admin.from('broadcast_campaigns').delete().eq('id', campaignId);
    return actionError(databaseErrorMessage(recipientError));
  }
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'broadcast_created',
    entity_type: 'broadcast',
    entity_id: campaignId,
    summary: `Created broadcast "${parsed.data.name}" for ${chats.length} chat(s)`,
  });
  revalidateMessaging();
  return actionOk('Campaign saved as a draft. Review the preview and press "Start campaign" to send.');
}

async function loadCampaign(workspaceId: string, campaignId: string): Promise<{ id: string; name: string; status: string; workspace_id: string } | null> {
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from('broadcast_campaigns')
    .select('id, name, status, workspace_id')
    .eq('id', campaignId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  return (data as { id: string; name: string; status: string; workspace_id: string } | null) ?? null;
}

export async function startBroadcastAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/broadcasts');
  try {
    assertCan(ctx, 'broadcasts:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const id = formString(formData, 'campaign_id');
  if (!z.string().uuid().safeParse(id).success) return actionError('Invalid campaign.');
  const campaign = await loadCampaign(ctx.workspace.id, id);
  if (!campaign) return actionError('Campaign not found.');
  if (campaign.status !== 'draft') return actionError(`Only drafts can be started (current status: ${campaign.status}).`);

  const admin = createSupabaseAdminClient();
  const { error } = await admin.from('broadcast_campaigns').update({ status: 'queued' }).eq('id', id).eq('status', 'draft');
  if (error) return actionError(databaseErrorMessage(error));
  await enqueueJob(admin, {
    workspaceId: ctx.workspace.id,
    type: 'run_broadcast',
    payload: { campaignId: id },
    idempotencyKey: `broadcast:${id}:start`,
  });
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'broadcast_started',
    entity_type: 'broadcast',
    entity_id: id,
    summary: `Started broadcast "${campaign.name}"`,
  });
  revalidateMessaging();
  return actionOk('Campaign queued. The worker delivers to each destination and records per-chat results.');
}

export async function pauseBroadcastAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/broadcasts');
  try {
    assertCan(ctx, 'broadcasts:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const id = formString(formData, 'campaign_id');
  if (!z.string().uuid().safeParse(id).success) return actionError('Invalid campaign.');
  const campaign = await loadCampaign(ctx.workspace.id, id);
  if (!campaign) return actionError('Campaign not found.');
  if (campaign.status !== 'queued' && campaign.status !== 'running') {
    return actionError(`Only queued or running campaigns can be paused (current status: ${campaign.status}).`);
  }
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from('broadcast_campaigns').update({ status: 'paused' }).eq('id', id);
  if (error) return actionError(databaseErrorMessage(error));
  await cancelQueuedJobsFor(`broadcast:${id}:`);
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'broadcast_paused',
    entity_type: 'broadcast',
    entity_id: id,
    summary: `Paused broadcast "${campaign.name}"`,
  });
  revalidateMessaging();
  return actionOk('Campaign paused. Pending destinations stay pending.');
}

export async function resumeBroadcastAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/broadcasts');
  try {
    assertCan(ctx, 'broadcasts:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const id = formString(formData, 'campaign_id');
  if (!z.string().uuid().safeParse(id).success) return actionError('Invalid campaign.');
  const campaign = await loadCampaign(ctx.workspace.id, id);
  if (!campaign) return actionError('Campaign not found.');
  if (campaign.status !== 'paused') return actionError(`Only paused campaigns can be resumed (current status: ${campaign.status}).`);
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from('broadcast_campaigns').update({ status: 'queued' }).eq('id', id).eq('status', 'paused');
  if (error) return actionError(databaseErrorMessage(error));
  await enqueueJob(admin, {
    workspaceId: ctx.workspace.id,
    type: 'run_broadcast',
    payload: { campaignId: id },
    idempotencyKey: `broadcast:${id}:resume:${randomUUID()}`,
  });
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'broadcast_resumed',
    entity_type: 'broadcast',
    entity_id: id,
    summary: `Resumed broadcast "${campaign.name}"`,
  });
  revalidateMessaging();
  return actionOk('Campaign resumed. Remaining pending destinations will be delivered.');
}

export async function cancelBroadcastAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/broadcasts');
  try {
    assertCan(ctx, 'broadcasts:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const id = formString(formData, 'campaign_id');
  if (!z.string().uuid().safeParse(id).success) return actionError('Invalid campaign.');
  const campaign = await loadCampaign(ctx.workspace.id, id);
  if (!campaign) return actionError('Campaign not found.');
  if (!['draft', 'queued', 'running', 'paused'].includes(campaign.status)) {
    return actionError(`This campaign is already ${campaign.status}.`);
  }
  const admin = createSupabaseAdminClient();
  await cancelQueuedJobsFor(`broadcast:${id}:`);
  await admin.from('broadcast_recipients').update({ status: 'cancelled' }).eq('campaign_id', id).eq('status', 'pending');
  const { error } = await admin
    .from('broadcast_campaigns')
    .update({ status: 'cancelled', completed_at: new Date().toISOString() })
    .eq('id', id);
  if (error) return actionError(databaseErrorMessage(error));
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'broadcast_cancelled',
    entity_type: 'broadcast',
    entity_id: id,
    summary: `Cancelled broadcast "${campaign.name}"`,
  });
  revalidateMessaging();
  return actionOk('Campaign cancelled. Pending destinations will not be sent.');
}
