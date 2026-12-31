'use server';

import { revalidatePath } from 'next/cache';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requireWorkspace, assertCan, loadBotToken } from '@/lib/auth';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { actionError, actionOk, type ActionState } from '@/lib/action-state';
import { botTokenSchema, databaseErrorMessage, formError, formString } from '@/lib/validation';
import { encryptSecret, generateWebhookSecret, redactSecrets, sha256Hex } from '@/lib/crypto';
import { getServerEnv } from '@/lib/env';
import { createTelegramClient, TelegramApiError } from '@/lib/telegram/client';
import { extractRights, rightsToSnapshot } from '@/lib/telegram/permissions';
import { WEBHOOK_ALLOWED_UPDATES } from '@/lib/telegram/webhook';
import { chatTitle } from '@/lib/telegram/client';
import { createNotification, logActivity } from '@/lib/notifications';
import { errorMessage } from '@/lib/utils';

const botIdSchema = z.string().uuid();

function safeTelegramMessage(error: unknown): string {
  if (error instanceof TelegramApiError) {
    if (error.code === 401 || error.code === 404) return 'Telegram rejected the bot token. Check the token and try again.';
    return redactSecrets(error.message);
  }
  return redactSecrets(errorMessage(error));
}

export async function connectBotAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/bots');
  try {
    assertCan(ctx, 'bots:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = botTokenSchema.safeParse(formString(formData, 'token'));
  if (!parsed.success) return actionError(formError(parsed.error));

  let encryptionKey: string;
  try {
    encryptionKey = getServerEnv().BOT_TOKEN_ENCRYPTION_KEY;
  } catch (error) {
    return actionError(`Server is not configured: ${errorMessage(error)}`);
  }

  const token = parsed.data;
  let botUser;
  try {
    botUser = await createTelegramClient(token).getMe();
  } catch (error) {
    return actionError(safeTelegramMessage(error));
  }
  if (!botUser.is_bot) return actionError('That token does not belong to a Telegram bot.');

  const admin = createSupabaseAdminClient();
  const botId = randomUUID();
  const encrypted = encryptSecret(token, encryptionKey, botId);
  const { error } = await admin.from('telegram_bots').insert({
    id: botId,
    workspace_id: ctx.workspace.id,
    name: botUser.first_name,
    username: botUser.username ?? null,
    telegram_bot_id: botUser.id,
    token_ciphertext: encrypted.ciphertext,
    token_iv: encrypted.iv,
    token_tag: encrypted.tag,
    status: 'active',
    last_verified_at: new Date().toISOString(),
    created_by: ctx.user.id,
  });
  if (error) {
    if (error.code === '23505') return actionError('This bot is already connected to this workspace.');
    return actionError(databaseErrorMessage(error));
  }
  await admin.rpc('increment_usage', { p_workspace: ctx.workspace.id, p_bots: 1, p_chats: 0, p_messages: 0, p_jobs: 0 });
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'bot_connected',
    entity_type: 'bot',
    entity_id: botId,
    summary: `Connected bot @${botUser.username ?? botUser.first_name} (ID ${botUser.id})`,
  });
  revalidatePath('/bots');
  revalidatePath('/dashboard');
  return actionOk(`Bot @${botUser.username ?? botUser.first_name} verified and connected. Next: add it to your group or channel, then connect the chat.`);
}

export async function recheckBotAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/bots');
  try {
    assertCan(ctx, 'bots:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsedId = botIdSchema.safeParse(formString(formData, 'bot_id'));
  if (!parsedId.success) return actionError('Invalid bot.');
  const loaded = await loadBotToken(parsedId.data, ctx.workspace.id);
  if (!loaded) return actionError('Bot not found in this workspace.');
  const admin = createSupabaseAdminClient();
  const client = createTelegramClient(loaded.token);

  try {
    const me = await client.getMe();
    await admin
      .from('telegram_bots')
      .update({ name: me.first_name, username: me.username ?? null, status: 'active', last_verified_at: new Date().toISOString(), last_error: null })
      .eq('id', loaded.bot.id);
  } catch (error) {
    const message = safeTelegramMessage(error);
    await admin.from('telegram_bots').update({ status: 'error', last_error: message }).eq('id', loaded.bot.id);
    await createNotification(admin, {
      workspace_id: ctx.workspace.id,
      type: 'bot_error',
      title: 'Bot verification failed',
      body: `Bot "${loaded.bot.name}" failed verification: ${message}`,
    });
    return actionError(message);
  }

  const { data: chatsData } = await admin
    .from('telegram_chats')
    .select('id, workspace_id, telegram_chat_id, title')
    .eq('bot_id', loaded.bot.id)
    .eq('workspace_id', ctx.workspace.id);
  const chats = (chatsData ?? []) as Array<{ id: string; workspace_id: string; telegram_chat_id: number; title: string }>;
  let refreshed = 0;
  let disconnected = 0;
  for (const chat of chats) {
    try {
      const [tgChat, member, count] = await Promise.all([
        client.getChat(chat.telegram_chat_id),
        client.getChatMember(chat.telegram_chat_id, loaded.bot.telegram_bot_id),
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
      refreshed += 1;
    } catch (error) {
      if (error instanceof TelegramApiError && (error.code === 403 || error.code === 400)) {
        await admin.from('telegram_chats').update({ status: 'disconnected' }).eq('id', chat.id);
        disconnected += 1;
      }
    }
  }

  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'bot_rechecked',
    entity_type: 'bot',
    entity_id: loaded.bot.id,
    summary: `Rechecked bot "${loaded.bot.name}" and ${refreshed} chat(s)`,
  });
  revalidatePath('/bots');
  revalidatePath('/chats');
  return actionOk(`Bot verified. Refreshed ${refreshed} chat(s)${disconnected > 0 ? `, ${disconnected} chat(s) no longer reachable` : ''}.`);
}

export async function setBotStatusAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/bots');
  try {
    assertCan(ctx, 'bots:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsed = z.object({ bot_id: z.string().uuid(), status: z.enum(['active', 'disabled']) }).safeParse({
    bot_id: formString(formData, 'bot_id'),
    status: formString(formData, 'status'),
  });
  if (!parsed.success) return actionError('Invalid request.');
  const loaded = await loadBotToken(parsed.data.bot_id, ctx.workspace.id);
  if (!loaded) return actionError('Bot not found in this workspace.');
  const admin = createSupabaseAdminClient();

  if (parsed.data.status === 'disabled') {
    try {
      await createTelegramClient(loaded.token).deleteWebhook(true);
    } catch {
      // Removing the webhook is best-effort; the bot is still disabled locally.
    }
    await admin.from('bot_webhooks').update({ status: 'inactive' }).eq('bot_id', loaded.bot.id);
  }
  const { error } = await admin.from('telegram_bots').update({ status: parsed.data.status }).eq('id', loaded.bot.id);
  if (error) return actionError(databaseErrorMessage(error));
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: parsed.data.status === 'disabled' ? 'bot_disabled' : 'bot_enabled',
    entity_type: 'bot',
    entity_id: loaded.bot.id,
    summary: `${parsed.data.status === 'disabled' ? 'Disabled' : 'Enabled'} bot "${loaded.bot.name}"`,
  });
  revalidatePath('/bots');
  return actionOk(parsed.data.status === 'disabled' ? 'Bot disabled and webhook removed.' : 'Bot enabled. Re-enable the webhook to receive events again.');
}

export async function removeBotAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/bots');
  try {
    assertCan(ctx, 'bots:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsedId = botIdSchema.safeParse(formString(formData, 'bot_id'));
  if (!parsedId.success) return actionError('Invalid bot.');
  if (formString(formData, 'confirmation').trim() !== 'REMOVE') {
    return actionError('Type REMOVE to confirm removing the bot and all connected chats.');
  }
  const loaded = await loadBotToken(parsedId.data, ctx.workspace.id);
  if (!loaded) return actionError('Bot not found in this workspace.');
  const admin = createSupabaseAdminClient();
  try {
    await createTelegramClient(loaded.token).deleteWebhook(true);
  } catch {
    // Best-effort: the local bot record is still removed.
  }
  const { count: chatCount } = await admin
    .from('telegram_chats')
    .select('id', { count: 'exact', head: true })
    .eq('bot_id', loaded.bot.id)
    .eq('workspace_id', ctx.workspace.id);
  const { error } = await admin.from('telegram_bots').delete().eq('id', loaded.bot.id).eq('workspace_id', ctx.workspace.id);
  if (error) return actionError(databaseErrorMessage(error));
  await admin.rpc('increment_usage', { p_workspace: ctx.workspace.id, p_bots: -1, p_chats: -(chatCount ?? 0), p_messages: 0, p_jobs: 0 });
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'bot_removed',
    entity_type: 'bot',
    entity_id: loaded.bot.id,
    summary: `Removed bot "${loaded.bot.name}" and ${chatCount ?? 0} connected chat(s)`,
  });
  revalidatePath('/bots');
  revalidatePath('/chats');
  return actionOk('Bot removed from the workspace.');
}

export async function enableWebhookAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/bots');
  try {
    assertCan(ctx, 'bots:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsedId = botIdSchema.safeParse(formString(formData, 'bot_id'));
  if (!parsedId.success) return actionError('Invalid bot.');
  const loaded = await loadBotToken(parsedId.data, ctx.workspace.id);
  if (!loaded) return actionError('Bot not found in this workspace.');
  if (loaded.bot.status !== 'active') return actionError('Enable the bot before enabling its webhook.');

  let appUrl: string;
  try {
    appUrl = getServerEnv().APP_URL.replace(/\/+$/, '');
  } catch (error) {
    return actionError(`Server is not configured: ${errorMessage(error)}`);
  }
  if (!appUrl.startsWith('https://')) {
    return actionError('Telegram requires a public HTTPS URL. Set APP_URL to your deployed HTTPS URL, then try again.');
  }
  const url = `${appUrl}/api/telegram/webhook/${loaded.bot.id}`;
  const secret = generateWebhookSecret();
  try {
    await createTelegramClient(loaded.token).setWebhook(url, secret, WEBHOOK_ALLOWED_UPDATES);
  } catch (error) {
    return actionError(safeTelegramMessage(error));
  }
  const admin = createSupabaseAdminClient();
  const { error } = await admin.from('bot_webhooks').upsert(
    {
      workspace_id: ctx.workspace.id,
      bot_id: loaded.bot.id,
      url,
      secret_hash: sha256Hex(secret),
      status: 'active',
      last_error: null,
    },
    { onConflict: 'bot_id' },
  );
  if (error) return actionError(databaseErrorMessage(error));
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'webhook_enabled',
    entity_type: 'bot',
    entity_id: loaded.bot.id,
    summary: `Registered Telegram webhook for bot "${loaded.bot.name}"`,
  });
  revalidatePath('/bots');
  return actionOk('Webhook registered. Telegram events such as moderation triggers and join requests now reach TLManager.');
}

export async function disableWebhookAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const ctx = await requireWorkspace('/bots');
  try {
    assertCan(ctx, 'bots:manage');
  } catch (error) {
    return actionError(errorMessage(error));
  }
  const parsedId = botIdSchema.safeParse(formString(formData, 'bot_id'));
  if (!parsedId.success) return actionError('Invalid bot.');
  const loaded = await loadBotToken(parsedId.data, ctx.workspace.id);
  if (!loaded) return actionError('Bot not found in this workspace.');
  try {
    await createTelegramClient(loaded.token).deleteWebhook(false);
  } catch (error) {
    return actionError(safeTelegramMessage(error));
  }
  const admin = createSupabaseAdminClient();
  await admin.from('bot_webhooks').update({ status: 'inactive' }).eq('bot_id', loaded.bot.id);
  await logActivity(ctx.supabase, {
    workspace_id: ctx.workspace.id,
    actor_user_id: ctx.user.id,
    action: 'webhook_disabled',
    entity_type: 'bot',
    entity_id: loaded.bot.id,
    summary: `Removed Telegram webhook for bot "${loaded.bot.name}"`,
  });
  revalidatePath('/bots');
  return actionOk('Webhook removed from Telegram.');
}

