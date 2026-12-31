'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireWorkspace, assertCan, loadBotToken, type WorkspaceContext } from '@/lib/auth';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { actionError, actionOk, type ActionState } from '@/lib/action-state';
import { chatRefSchema, databaseErrorMessage, formError, formNumber, formString } from '@/lib/validation';
import { createTelegramClient, TelegramApiError, chatTitle, type TelegramClient } from '@/lib/telegram/client';
import { extractRights, missingRights, RIGHT_LABELS, rightsToSnapshot, type BotRights } from '@/lib/telegram/permissions';
import type { ChatPermissions } from '@/lib/telegram/types';
import { logActivity } from '@/lib/notifications';
import { errorMessage } from '@/lib/utils';

interface ChatRecord {
  id: string;
  workspace_id: string;
  bot_id: string;
  telegram_chat_id: number;
  title: string;
  type: 'group' | 'supergroup' | 'channel';
  status: string;
}

const MUTED: ChatPermissions = {
  can_send_messages: false,
  can_send_audios: false,
  can_send_documents: false,
  can_send_photos: false,
  can_send_videos: false,
  can_send_video_notes: false,
  can_send_voice_notes: false,
  can_send_polls: false,
  can_send_other_messages: false,
  can_add_web_page_previews: false,
};

const RESTORED: ChatPermissions = {
  can_send_messages: true,
  can_send_audios: true,
  can_send_documents: true,
  can_send_photos: true,
  can_send_videos: true,
  can_send_video_notes: true,
  can_send_voice_notes: true,
  can_send_polls: true,
  can_send_other_messages: true,
  can_add_web_page_previews: true,
  can_invite_users: true,
};

const numericId = z
  .string()
  .trim()
  .regex(/^\d{1,20}$/, 'Enter a numeric ID')
  .transform((value) => Number(value));

async function getChatForWorkspace(workspaceId: string, chatId: string): Promise<ChatRecord | null> {
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from('telegram_chats')
    .select('id, workspace_id, bot_id, telegram_chat_id, title, type, status')
    .eq('id', chatId)
    .eq('workspace_id', workspaceId)
    .maybeSingle();
  return (data as ChatRecord | null) ?? null;
}

async function getBotRightsForChat(ctx: WorkspaceContext, chat: ChatRecord): Promise<{ client: TelegramClient; rights: BotRights; botId: number } | null> {
  const loaded = await loadBotToken(chat.bot_id, ctx.workspace.id);
  if (!loaded) return null;
  const client = createTelegramClient(loaded.token);
  const member = await client.getChatMember(chat.telegram_chat_id, loaded.bot.telegram_bot_id);
  return { client, rights: extractRights(member), botId: loaded.bot.telegram_bot_id };
}

function telegramFailure(error: unknown): string {
  if (error instanceof TelegramApiError) return error.message;
  return errorMessage(error);
}

async function syncAdministrators(admin: SupabaseClient, client: TelegramClient, chat: ChatRecord): Promise<number> {
  try {
    const admins = await client.getChatAdministrators(chat.telegram_chat_id);
    for (const adminMember of admins) {
      if (adminMember.user.is_bot) continue;
      await admin.from('chat_members').upsert(
        {
          workspace_id: chat.workspace_id,
          chat_id: chat.id,
          telegram_user_id: adminMember.user.id,
          username: adminMember.user.username ?? null,
          first_name: [adminMember.user.first_name, adminMember.user.last_name].filter(Boolean).join(' '),
          status: adminMember.status,
          is_admin: true,
          collected_at: new Date().toISOString(),
        },
        { onConflict: 'chat_id,telegram_user_id' },
      );
    }
    return admins.length;
  } catch {
    // Telegram does not always expose the administrator list (e.g. missing rights).
    return 0;
  }
}

async function refreshChatRecord(admin: SupabaseClient, client: TelegramClient, chat: ChatRecord, botTelegramId: number): Promise<{ rights: BotRights }> {
  const [tgChat, member, count] = await Promise.all([
    client.getChat(chat.telegram_chat_id),
    client.getChatMember(chat.telegram_chat_id, botTelegramId),
    client.getChatMemberCount(chat.telegram_chat_id).catch(() => null),
  ]);
  const rights = extractRights(member);
  await admin
    .from('telegram_chats')
    .update({
      title: chatTitle(tgChat),
      username: tgChat.username ?? null,
      description: tgChat.description ?? null,
      member_count: count ?? null,
      status: 'connected',
      last_synced_at: new Date().toISOString(),
    })
    .eq('id', chat.id);
  await admin
    .from('chat_permissions')
    .upsert({ ...rightsToSnapshot(chat.workspace_id, chat.id, rights), checked_at: new Date().toISOString() }, { onConflict: 'chat_id' });
  await syncAdministrators(admin, client, chat);
  return { rights };
}

export async function connectChatAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/chats');
  try {
    assertCan(ctx, 'chats:connect');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = z
    .object({ bot_id: z.string().uuid('Select a bot'), chat_ref: chatRefSchema })
    .safeParse({ bot_id: formString(formData, 'bot_id'), chat_ref: formString(formData, 'chat_ref') });
  if (!parsed.success) return actionError(formError(parsed.error));

  const loaded = await loadBotToken(parsed.data.bot_id, ctx.workspace.id);
  if (!loaded) return actionError('Bot not found in this workspace.');
  if (loaded.bot.status !== 'active') return actionError('This bot is disabled. Enable it before connecting chats.');
  const client = createTelegramClient(loaded.token);
  const ref = parsed.data.chat_ref;

  let tgChat;
  try {
    tgChat = await client.getChat(/^-?\d+$/.test(ref) ? Number(ref) : ref);
  } catch (error) {
    if (error instanceof TelegramApiError && error.code === 400) {
      return actionError('Telegram could not find that chat for this bot. Add the bot to the group or channel first, then try again.');
    }
    return actionError(telegramFailure(error));
  }
  if (tgChat.type !== 'group' && tgChat.type !== 'supergroup' && tgChat.type !== 'channel') {
    return actionError('Only groups, supergroups and channels can be connected.');
  }

  let member;
  try {
    member = await client.getChatMember(tgChat.id, loaded.bot.telegram_bot_id);
  } catch {
    return actionError('The bot is not a member of that chat. Add the bot to the chat first.');
  }
  if (member.status === 'left' || member.status === 'kicked') {
    return actionError('The bot is not in that chat. Add the bot to the chat first, then connect it.');
  }

  const admin = createSupabaseAdminClient();
  const { data: inserted, error } = await admin
    .from('telegram_chats')
    .insert({
      workspace_id: ctx.workspace.id,
      bot_id: loaded.bot.id,
      telegram_chat_id: tgChat.id,
      type: tgChat.type,
      title: chatTitle(tgChat),
      username: tgChat.username ?? null,
      description: tgChat.description ?? null,
      status: 'connected',
      last_synced_at: new Date().toISOString(),
    })
    .select('id, workspace_id, bot_id, telegram_chat_id, title, type, status')
    .single();
  if (error || !inserted) {
    if (error?.code === '23505') return actionError('This chat is already connected with this bot.');
    return actionError(databaseErrorMessage(error));
  }
  const chat = inserted as ChatRecord;
  const rights = extractRights(member);
  await admin
    .from('chat_permissions')
    .upsert({ ...rightsToSnapshot(chat.workspace_id, chat.id, rights), checked_at: new Date().toISOString() }, { onConflict: 'chat_id' });

  let memberCount: number | null = null;
  try {
    memberCount = await client.getChatMemberCount(tgChat.id);
  } catch {
    memberCount = null;
  }
  if (memberCount !== null) {
    await admin.from('telegram_chats').update({ member_count: memberCount }).eq('id', chat.id);
  }
  await syncAdministrators(admin, client, chat);
  await admin.rpc('increment_usage', { p_workspace: ctx.workspace.id, p_bots: 0, p_chats: 1, p_messages: 0, p_jobs: 0 });
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'chat_connected',
    entity_type: 'chat',
    entity_id: chat.id,
    summary: `Connected ${chat.type} "${chatTitle(tgChat)}" with bot ${loaded.bot.name}`,
  });

  const missing = missingRights(rights, ['canDeleteMessages', 'canRestrictMembers', 'canPinMessages', 'canChangeInfo', 'canInviteUsers']);
  revalidatePath('/chats');
  revalidatePath('/dashboard');
  return actionOk(
    rights.isAdmin
      ? `Connected "${chatTitle(tgChat)}". Bot is an administrator.${missing.length > 0 ? ` Missing rights: ${missing.map((key) => RIGHT_LABELS[key]).join(', ')}.` : ''}`
      : `Connected "${chatTitle(tgChat)}". The bot is not an administrator, so management actions are disabled until you grant admin rights.`,
  );
}

export async function refreshChatAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/chats');
  try {
    assertCan(ctx, 'chats:operate');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsedId = z.string().uuid().safeParse(formString(formData, 'chat_id'));
  if (!parsedId.success) return actionError('Invalid chat.');
  const chat = await getChatForWorkspace(ctx.workspace.id, parsedId.data);
  if (!chat) return actionError('Chat not found in this workspace.');
  const loaded = await loadBotToken(chat.bot_id, ctx.workspace.id);
  if (!loaded) return actionError('Bot not found.');
  const client = createTelegramClient(loaded.token);
  const admin = createSupabaseAdminClient();
  let rights: BotRights;
  try {
    rights = (await refreshChatRecord(admin, client, chat, loaded.bot.telegram_bot_id)).rights;
  } catch (error) {
    if (error instanceof TelegramApiError && (error.code === 403 || error.code === 400)) {
      await admin.from('telegram_chats').update({ status: 'disconnected' }).eq('id', chat.id);
      return actionError('The bot can no longer access this chat. It may have been removed.');
    }
    return actionError(telegramFailure(error));
  }
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'chat_refreshed',
    entity_type: 'chat',
    entity_id: chat.id,
    summary: `Refreshed details and permissions for "${chat.title}"`,
  });
  revalidatePath(`/chats/${chat.id}`);
  revalidatePath('/chats');
  return actionOk(rights.isAdmin ? 'Chat details and permissions refreshed.' : 'Chat refreshed. The bot is not an administrator.');
}

export async function removeChatAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/chats');
  try {
    assertCan(ctx, 'chats:connect');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsedId = z.string().uuid().safeParse(formString(formData, 'chat_id'));
  if (!parsedId.success) return actionError('Invalid chat.');
  if (formString(formData, 'confirmation').trim() !== 'REMOVE') return actionError('Type REMOVE to confirm.');
  const chat = await getChatForWorkspace(ctx.workspace.id, parsedId.data);
  if (!chat) return actionError('Chat not found in this workspace.');
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from('telegram_chats').delete().eq('id', chat.id).eq('workspace_id', ctx.workspace.id);
  if (error) return actionError(databaseErrorMessage(error));
  await admin.rpc('increment_usage', { p_workspace: ctx.workspace.id, p_bots: 0, p_chats: -1, p_messages: 0, p_jobs: 0 });
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'chat_removed',
    entity_type: 'chat',
    entity_id: chat.id,
    summary: `Removed "${chat.title}" from the workspace (the bot stays in the Telegram chat)`,
  });
  revalidatePath('/chats');
  return actionOk('Chat removed from the workspace. The bot is still in the Telegram chat.');
}

async function withChatOperator(
  formData: FormData,
  permission: 'chats:operate',
): Promise<{ ok: true; ctx: WorkspaceContext; chat: ChatRecord; client: TelegramClient; rights: BotRights; admin: SupabaseClient; loadedBotId: number } | { ok: false; state: ActionState }> {
  const ctx = await requireWorkspace('/chats');
  try {
    assertCan(ctx, permission);
  } catch (error) {
    return { ok: false, state: actionError(errorMessage(error)) };
  }
  const parsedId = z.string().uuid().safeParse(formString(formData, 'chat_id'));
  if (!parsedId.success) return { ok: false, state: actionError('Invalid chat.') };
  const chat = await getChatForWorkspace(ctx.workspace.id, parsedId.data);
  if (!chat) return { ok: false, state: actionError('Chat not found in this workspace.') };
  if (chat.status !== 'connected') return { ok: false, state: actionError('This chat is disconnected. Refresh it after re-adding the bot.') };
  try {
    const result = await getBotRightsForChat(ctx, chat);
    if (!result) return { ok: false, state: actionError('Bot not found.') };
    return { ok: true, ctx, chat, client: result.client, rights: result.rights, admin: createSupabaseAdminClient(), loadedBotId: result.botId };
  } catch (error) {
    return { ok: false, state: actionError(`Could not verify bot permissions: ${telegramFailure(error)}`) };
  }
}

function requireRight(rights: BotRights, keys: Array<keyof BotRights>, explanation: string): string | null {
  const missing = keys.filter((key) => !rights[key]);
  if (missing.length === 0) return null;
  return `Missing bot permission: ${missing.map((key) => RIGHT_LABELS[key]).join(', ')}. ${explanation}`;
}

export async function banMemberAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const op = await withChatOperator(formData, 'chats:operate');
  if (!op.ok) return op.state;
  const userId = numericId.safeParse(formString(formData, 'user_id'));
  if (!userId.success) return actionError('Enter the numeric Telegram user ID.');
  const denied = requireRight(op.rights, ['canRestrictMembers'], 'Grant the bot the "Restrict members" administrator right.');
  if (denied) return actionError(denied);
  try {
    await op.client.banChatMember(op.chat.telegram_chat_id, userId.data);
  } catch (error) {
    return actionError(telegramFailure(error));
  }
  await logActivity(op.ctx.supabase, {
    workspace_id: op.ctx.workspace.id,
    actor_user_id: op.ctx.user.id,
    action: 'member_banned',
    entity_type: 'chat',
    entity_id: op.chat.id,
    summary: `Banned user ${userId.data} in "${op.chat.title}"`,
  });
  revalidatePath(`/chats/${op.chat.id}`);
  return actionOk(`User ${userId.data} was banned from "${op.chat.title}".`);
}

export async function unbanMemberAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const op = await withChatOperator(formData, 'chats:operate');
  if (!op.ok) return op.state;
  const userId = numericId.safeParse(formString(formData, 'user_id'));
  if (!userId.success) return actionError('Enter the numeric Telegram user ID.');
  const denied = requireRight(op.rights, ['canRestrictMembers'], 'Grant the bot the "Restrict members" administrator right.');
  if (denied) return actionError(denied);
  try {
    await op.client.unbanChatMember(op.chat.telegram_chat_id, userId.data);
  } catch (error) {
    return actionError(telegramFailure(error));
  }
  await logActivity(op.ctx.supabase, {
    workspace_id: op.ctx.workspace.id,
    actor_user_id: op.ctx.user.id,
    action: 'member_unbanned',
    entity_type: 'chat',
    entity_id: op.chat.id,
    summary: `Unbanned user ${userId.data} in "${op.chat.title}"`,
  });
  revalidatePath(`/chats/${op.chat.id}`);
  return actionOk(`User ${userId.data} can join "${op.chat.title}" again.`);
}

export async function restrictMemberAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const op = await withChatOperator(formData, 'chats:operate');
  if (!op.ok) return op.state;
  const userId = numericId.safeParse(formString(formData, 'user_id'));
  if (!userId.success) return actionError('Enter the numeric Telegram user ID.');
  const minutes = formNumber(formData, 'minutes', 60);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 43_200) return actionError('Duration must be between 1 and 43200 minutes.');
  const denied = requireRight(op.rights, ['canRestrictMembers'], 'Grant the bot the "Restrict members" administrator right.');
  if (denied) return actionError(denied);
  try {
    await op.client.restrictChatMember(op.chat.telegram_chat_id, userId.data, MUTED, Math.floor(Date.now() / 1000) + Math.round(minutes * 60));
  } catch (error) {
    return actionError(telegramFailure(error));
  }
  await logActivity(op.ctx.supabase, {
    workspace_id: op.ctx.workspace.id,
    actor_user_id: op.ctx.user.id,
    action: 'member_restricted',
    entity_type: 'chat',
    entity_id: op.chat.id,
    summary: `Muted user ${userId.data} for ${minutes} minute(s) in "${op.chat.title}"`,
  });
  revalidatePath(`/chats/${op.chat.id}`);
  return actionOk(`User ${userId.data} was muted for ${minutes} minute(s).`);
}

export async function restoreMemberAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const op = await withChatOperator(formData, 'chats:operate');
  if (!op.ok) return op.state;
  const userId = numericId.safeParse(formString(formData, 'user_id'));
  if (!userId.success) return actionError('Enter the numeric Telegram user ID.');
  const denied = requireRight(op.rights, ['canRestrictMembers'], 'Grant the bot the "Restrict members" administrator right.');
  if (denied) return actionError(denied);
  try {
    await op.client.restrictChatMember(op.chat.telegram_chat_id, userId.data, RESTORED);
  } catch (error) {
    return actionError(telegramFailure(error));
  }
  await logActivity(op.ctx.supabase, {
    workspace_id: op.ctx.workspace.id,
    actor_user_id: op.ctx.user.id,
    action: 'member_restored',
    entity_type: 'chat',
    entity_id: op.chat.id,
    summary: `Restored permissions for user ${userId.data} in "${op.chat.title}"`,
  });
  revalidatePath(`/chats/${op.chat.id}`);
  return actionOk(`User ${userId.data} has standard permissions again.`);
}

function canPin(rights: BotRights, chat: ChatRecord): string | null {
  if (rights.canPinMessages) return null;
  if (chat.type === 'channel' && (rights.canPostMessages || rights.canEditMessages)) return null;
  return 'Missing bot permission: Pin messages. Grant the bot the pin-messages right.';
}

export async function pinMessageAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const op = await withChatOperator(formData, 'chats:operate');
  if (!op.ok) return op.state;
  const messageId = numericId.safeParse(formString(formData, 'message_id'));
  if (!messageId.success) return actionError('Enter the numeric Telegram message ID.');
  const denied = canPin(op.rights, op.chat);
  if (denied) return actionError(denied);
  try {
    await op.client.pinChatMessage(op.chat.telegram_chat_id, messageId.data);
  } catch (error) {
    return actionError(telegramFailure(error));
  }
  await logActivity(op.ctx.supabase, {
    workspace_id: op.ctx.workspace.id,
    actor_user_id: op.ctx.user.id,
    action: 'message_pinned',
    entity_type: 'chat',
    entity_id: op.chat.id,
    summary: `Pinned message ${messageId.data} in "${op.chat.title}"`,
  });
  revalidatePath(`/chats/${op.chat.id}`);
  return actionOk(`Message ${messageId.data} pinned.`);
}

export async function unpinMessageAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const op = await withChatOperator(formData, 'chats:operate');
  if (!op.ok) return op.state;
  const messageId = numericId.safeParse(formString(formData, 'message_id'));
  if (!messageId.success) return actionError('Enter the numeric Telegram message ID.');
  const denied = canPin(op.rights, op.chat);
  if (denied) return actionError(denied);
  try {
    await op.client.unpinChatMessage(op.chat.telegram_chat_id, messageId.data);
  } catch (error) {
    return actionError(telegramFailure(error));
  }
  await logActivity(op.ctx.supabase, {
    workspace_id: op.ctx.workspace.id,
    actor_user_id: op.ctx.user.id,
    action: 'message_unpinned',
    entity_type: 'chat',
    entity_id: op.chat.id,
    summary: `Unpinned message ${messageId.data} in "${op.chat.title}"`,
  });
  revalidatePath(`/chats/${op.chat.id}`);
  return actionOk(`Message ${messageId.data} unpinned.`);
}

export async function deleteMessageAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const op = await withChatOperator(formData, 'chats:operate');
  if (!op.ok) return op.state;
  const messageId = numericId.safeParse(formString(formData, 'message_id'));
  if (!messageId.success) return actionError('Enter the numeric Telegram message ID.');
  const denied = requireRight(op.rights, ['canDeleteMessages'], 'Grant the bot the "Delete messages" administrator right.');
  if (denied) return actionError(denied);
  try {
    await op.client.deleteMessage(op.chat.telegram_chat_id, messageId.data);
  } catch (error) {
    return actionError(telegramFailure(error));
  }
  await logActivity(op.ctx.supabase, {
    workspace_id: op.ctx.workspace.id,
    actor_user_id: op.ctx.user.id,
    action: 'message_deleted',
    entity_type: 'chat',
    entity_id: op.chat.id,
    summary: `Deleted message ${messageId.data} in "${op.chat.title}"`,
  });
  revalidatePath(`/chats/${op.chat.id}`);
  return actionOk(`Message ${messageId.data} deleted.`);
}

export async function updateChatInfoAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const op = await withChatOperator(formData, 'chats:operate');
  if (!op.ok) return op.state;
  const parsed = z
    .object({
      title: z.string().trim().min(1, 'Title is required').max(128),
      description: z.string().trim().max(255).optional(),
    })
    .safeParse({ title: formString(formData, 'title'), description: formString(formData, 'description') || undefined });
  if (!parsed.success) return actionError(formError(parsed.error));
  const denied = requireRight(op.rights, ['canChangeInfo'], 'Grant the bot the "Change chat info" administrator right.');
  if (denied) return actionError(denied);
  try {
    await op.client.setChatTitle(op.chat.telegram_chat_id, parsed.data.title);
    if (parsed.data.description !== undefined) {
      await op.client.setChatDescription(op.chat.telegram_chat_id, parsed.data.description);
    }
  } catch (error) {
    return actionError(telegramFailure(error));
  }
  await op.admin
    .from('telegram_chats')
    .update({ title: parsed.data.title, description: parsed.data.description ?? null })
    .eq('id', op.chat.id);
  await logActivity(op.ctx.supabase, {
    workspace_id: op.ctx.workspace.id,
    actor_user_id: op.ctx.user.id,
    action: 'chat_info_updated',
    entity_type: 'chat',
    entity_id: op.chat.id,
    summary: `Updated chat info for "${parsed.data.title}"`,
  });
  revalidatePath(`/chats/${op.chat.id}`);
  return actionOk('Chat title and description updated.');
}

export async function decideJoinRequestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/chats');
  try {
    assertCan(ctx, 'moderation:operate');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = z
    .object({ request_id: z.string().uuid(), decision: z.enum(['approve', 'decline']) })
    .safeParse({ request_id: formString(formData, 'request_id'), decision: formString(formData, 'decision') });
  if (!parsed.success) return actionError('Invalid request.');
  const admin = createSupabaseAdminClient();
  const { data } = await admin
    .from('join_requests')
    .select('id, workspace_id, chat_id, telegram_user_id, status')
    .eq('id', parsed.data.request_id)
    .eq('workspace_id', ctx.workspace.id)
    .maybeSingle();
  const request = data as { id: string; workspace_id: string; chat_id: string; telegram_user_id: number; status: string } | null;
  if (!request) return actionError('Join request not found in this workspace.');
  if (request.status !== 'pending') return actionError(`This request was already ${request.status}.`);
  const chat = await getChatForWorkspace(ctx.workspace.id, request.chat_id);
  if (!chat) return actionError('Chat not found.');

  let client: TelegramClient;
  let rights: BotRights;
  try {
    const result = await getBotRightsForChat(ctx, chat);
    if (!result) return actionError('Bot not found.');
    client = result.client;
    rights = result.rights;
  } catch (error) {
    return actionError(telegramFailure(error));
  }
  const denied = requireRight(rights, ['canInviteUsers'], 'Grant the bot the "Invite users" administrator right.');
  if (denied) return actionError(denied);

  try {
    if (parsed.data.decision === 'approve') {
      await client.approveChatJoinRequest(chat.telegram_chat_id, request.telegram_user_id);
    } else {
      await client.declineChatJoinRequest(chat.telegram_chat_id, request.telegram_user_id);
    }
  } catch (error) {
    return actionError(telegramFailure(error));
  }
  await admin
    .from('join_requests')
    .update({
      status: parsed.data.decision === 'approve' ? 'approved' : 'declined',
      decided_by: ctx.user.id,
      decided_at: new Date().toISOString(),
    })
    .eq('id', request.id)
    .eq('status', 'pending');
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'join_request_decided',
    entity_type: 'chat',
    entity_id: chat.id,
    summary: `${parsed.data.decision === 'approve' ? 'Approved' : 'Declined'} join request from user ${request.telegram_user_id} in "${chat.title}"`,
  });
  revalidatePath(`/chats/${chat.id}`);
  return actionOk(parsed.data.decision === 'approve' ? 'Join request approved.' : 'Join request declined.');
}
