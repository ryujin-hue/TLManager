'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireWorkspace, assertCan, loadBotToken } from '@/lib/auth';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { actionError, actionOk, type ActionState } from '@/lib/action-state';
import {
  autoReplySchema,
  databaseErrorMessage,
  formBoolean,
  formError,
  formNumber,
  formString,
  keywordSchema,
  moderationRulesSchema,
  welcomeSettingsSchema,
} from '@/lib/validation';
import { createTelegramClient } from '@/lib/telegram/client';
import { logActivity } from '@/lib/notifications';
import { errorMessage } from '@/lib/utils';

async function chatBelongsToWorkspace(workspaceId: string, chatId: string): Promise<{ id: string; bot_id: string; telegram_chat_id: number; title: string } | null> {
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from('telegram_chats')
    .select('id, bot_id, telegram_chat_id, title')
    .eq('id', chatId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  return (data as { id: string; bot_id: string; telegram_chat_id: number; title: string } | null) ?? null;
}

function revalidateChatPaths(chatId: string): void {
  revalidatePath('/moderation');
  revalidatePath(`/chats/${chatId}`);
}

export async function saveModerationRulesAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/moderation');
  try {
    assertCan(ctx, 'moderation:configure');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const chatId = formString(formData, 'chat_id');
  if (!z.string().uuid().safeParse(chatId).success) return actionError('Select a chat.');
  const chat = await chatBelongsToWorkspace(ctx.workspace.id, chatId);
  if (!chat) return actionError('Chat not found in this workspace.');

  const parsed = moderationRulesSchema.safeParse({
    anti_spam_enabled: formBoolean(formData.get('anti_spam_enabled')),
    flood_enabled: formBoolean(formData.get('flood_enabled')),
    flood_max_messages: formNumber(formData, 'flood_max_messages', 8),
    flood_window_seconds: formNumber(formData, 'flood_window_seconds', 30),
    links_enabled: formBoolean(formData.get('links_enabled')),
    link_action: formString(formData, 'link_action') || 'delete',
    keywords_enabled: formBoolean(formData.get('keywords_enabled')),
    keyword_action: formString(formData, 'keyword_action') || 'warn',
    warn_threshold: formNumber(formData, 'warn_threshold', 3),
    warn_action: formString(formData, 'warn_action') || 'mute',
    mute_duration_seconds: formNumber(formData, 'mute_duration_seconds', 3600),
  });
  if (!parsed.success) return actionError(formError(parsed.error));

  const { error } = await ctx.supabase
    .from('moderation_rules')
    .upsert(
      { workspace_id: ctx.workspace.id, chat_id: chat.id, ...parsed.data, updated_by: ctx.user.id },
      { onConflict: 'chat_id' },
    );
  if (error) return actionError(databaseErrorMessage(error));
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'moderation_rules_updated',
    entity_type: 'chat',
    entity_id: chat.id,
    summary: `Updated moderation rules for "${chat.title}"`,
  });
  revalidateChatPaths(chat.id);
  return actionOk('Moderation rules saved.');
}

export async function addKeywordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/moderation');
  try {
    assertCan(ctx, 'moderation:configure');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const chatId = formString(formData, 'chat_id');
  const parsed = keywordSchema.safeParse({ term: formString(formData, 'term'), match_type: formString(formData, 'match_type') || 'contains' });
  if (!parsed.success) return actionError(formError(parsed.error));
  const chat = await chatBelongsToWorkspace(ctx.workspace.id, chatId);
  if (!chat) return actionError('Chat not found in this workspace.');

  const { error } = await ctx.supabase.from('keyword_filters').insert({
    workspace_id: ctx.workspace.id,
    chat_id: chat.id,
    term: parsed.data.term,
    match_type: parsed.data.match_type,
    created_by: ctx.user.id,
  });
  if (error) {
    if (error.code === '23505') return actionError('That keyword already exists for this chat.');
    return actionError(databaseErrorMessage(error));
  }
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'keyword_added',
    entity_type: 'chat',
    entity_id: chat.id,
    summary: `Added keyword "${parsed.data.term}" in "${chat.title}"`,
  });
  revalidateChatPaths(chat.id);
  return actionOk(`Keyword "${parsed.data.term}" added.`);
}

export async function deleteKeywordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/moderation');
  try {
    assertCan(ctx, 'moderation:configure');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = z.object({ keyword_id: z.string().uuid(), chat_id: z.string().uuid() }).safeParse({
    keyword_id: formString(formData, 'keyword_id'),
    chat_id: formString(formData, 'chat_id'),
  });
  if (!parsed.success) return actionError('Invalid keyword.');
  const { data: existing } = await ctx.supabase
    .from('keyword_filters')
    .select('id, term')
    .eq('id', parsed.data.keyword_id)
    .eq('workspace_id', ctx.workspace.id)
    .eq('chat_id', parsed.data.chat_id)
    .maybeSingle();
  if (!existing) return actionError('Keyword not found.');
  const { error } = await ctx.supabase.from('keyword_filters').delete().eq('id', parsed.data.keyword_id).eq('workspace_id', ctx.workspace.id);
  if (error) return actionError(databaseErrorMessage(error));
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'keyword_deleted',
    entity_type: 'chat',
    entity_id: parsed.data.chat_id,
    summary: 'Removed a keyword filter',
  });
  revalidateChatPaths(parsed.data.chat_id);
  return actionOk('Keyword removed.');
}

export async function saveWelcomeSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/moderation');
  try {
    assertCan(ctx, 'moderation:configure');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = welcomeSettingsSchema.safeParse({
    chat_id: formString(formData, 'chat_id'),
    welcome_enabled: formBoolean(formData.get('welcome_enabled')),
    welcome_text: formString(formData, 'welcome_text'),
    goodbye_enabled: formBoolean(formData.get('goodbye_enabled')),
    goodbye_text: formString(formData, 'goodbye_text'),
  });
  if (!parsed.success) return actionError(formError(parsed.error));
  if (parsed.data.welcome_enabled && !parsed.data.welcome_text.trim()) return actionError('Welcome text is required when welcome messages are enabled.');
  if (parsed.data.goodbye_enabled && !parsed.data.goodbye_text.trim()) return actionError('Goodbye text is required when goodbye messages are enabled.');
  const chat = await chatBelongsToWorkspace(ctx.workspace.id, parsed.data.chat_id);
  if (!chat) return actionError('Chat not found in this workspace.');

  const { error } = await ctx.supabase.from('welcome_settings').upsert(
    {
      workspace_id: ctx.workspace.id,
      chat_id: chat.id,
      welcome_enabled: parsed.data.welcome_enabled,
      welcome_text: parsed.data.welcome_text.trim(),
      goodbye_enabled: parsed.data.goodbye_enabled,
      goodbye_text: parsed.data.goodbye_text.trim(),
      updated_by: ctx.user.id,
    },
    { onConflict: 'chat_id' },
  );
  if (error) return actionError(databaseErrorMessage(error));
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'welcome_settings_updated',
    entity_type: 'chat',
    entity_id: chat.id,
    summary: `Updated welcome and goodbye messages for "${chat.title}"`,
  });
  revalidateChatPaths(chat.id);
  return actionOk('Welcome and goodbye settings saved.');
}

export async function addAutoReplyAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/moderation');
  try {
    assertCan(ctx, 'moderation:configure');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = autoReplySchema.safeParse({
    chat_id: formString(formData, 'chat_id'),
    trigger_text: formString(formData, 'trigger_text'),
    match_type: formString(formData, 'match_type') || 'contains',
    reply_text: formString(formData, 'reply_text'),
  });
  if (!parsed.success) return actionError(formError(parsed.error));
  const chat = await chatBelongsToWorkspace(ctx.workspace.id, parsed.data.chat_id);
  if (!chat) return actionError('Chat not found in this workspace.');

  const { error } = await ctx.supabase.from('automatic_replies').insert({
    workspace_id: ctx.workspace.id,
    chat_id: chat.id,
    trigger_text: parsed.data.trigger_text,
    match_type: parsed.data.match_type,
    reply_text: parsed.data.reply_text,
    created_by: ctx.user.id,
  });
  if (error) return actionError(databaseErrorMessage(error));
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'auto_reply_added',
    entity_type: 'chat',
    entity_id: chat.id,
    summary: `Added auto-reply for "${parsed.data.trigger_text}" in "${chat.title}"`,
  });
  revalidateChatPaths(chat.id);
  return actionOk('Auto-reply added.');
}

export async function deleteAutoReplyAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/moderation');
  try {
    assertCan(ctx, 'moderation:configure');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = z.object({ reply_id: z.string().uuid(), chat_id: z.string().uuid() }).safeParse({
    reply_id: formString(formData, 'reply_id'),
    chat_id: formString(formData, 'chat_id'),
  });
  if (!parsed.success) return actionError('Invalid auto-reply.');
  const { error } = await ctx.supabase
    .from('automatic_replies')
    .delete()
    .eq('id', parsed.data.reply_id)
    .eq('workspace_id', ctx.workspace.id)
    .eq('chat_id', parsed.data.chat_id);
  if (error) return actionError(databaseErrorMessage(error));
  revalidateChatPaths(parsed.data.chat_id);
  return actionOk('Auto-reply removed.');
}

export async function issueWarningAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/chats');
  try {
    assertCan(ctx, 'moderation:operate');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = z
    .object({
      chat_id: z.string().uuid(),
      user_id: z.string().trim().regex(/^\d{1,20}$/, 'Enter the numeric Telegram user ID'),
      reason: z.string().trim().min(1, 'Reason is required').max(300),
    })
    .safeParse({ chat_id: formString(formData, 'chat_id'), user_id: formString(formData, 'user_id'), reason: formString(formData, 'reason') });
  if (!parsed.success) return actionError(formError(parsed.error));
  const chat = await chatBelongsToWorkspace(ctx.workspace.id, parsed.data.chat_id);
  if (!chat) return actionError('Chat not found in this workspace.');
  const loaded = await loadBotToken(chat.bot_id, ctx.workspace.id);
  if (!loaded) return actionError('Bot not found.');
  const userId = Number(parsed.data.user_id);

  try {
    await createTelegramClient(loaded.token).sendMessage(
      chat.telegram_chat_id,
      `<a href="tg://user?id=${userId}">User ${userId}</a> received a manual warning: ${parsed.data.reason.replace(/[<>&]/g, '')}`,
      { parseMode: 'HTML' },
    );
  } catch (error) {
    return actionError(`Could not send the warning: ${errorMessage(error)}`);
  }
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from('warning_records').insert({
    workspace_id: ctx.workspace.id,
    chat_id: chat.id,
    telegram_user_id: userId,
    reason: parsed.data.reason,
    issued_by: ctx.user.id,
  });
  if (error) return actionError(databaseErrorMessage(error));
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'manual_warning',
    entity_type: 'chat',
    entity_id: chat.id,
    summary: `Issued a manual warning to user ${userId} in "${chat.title}"`,
  });
  revalidatePath(`/chats/${chat.id}`);
  return actionOk(`Warning sent to user ${userId} and recorded.`);
}
