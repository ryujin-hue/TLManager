import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createTelegramClient, TelegramApiError, chatTitle, type TelegramClient } from '@/lib/telegram/client';
import { extractRights, rightsToSnapshot } from '@/lib/telegram/permissions';
import type {
  ChatPermissions,
  TelegramChatJoinRequest,
  TelegramChatMemberUpdated,
  TelegramMessage,
  TelegramUpdate,
  TelegramUser,
} from '@/lib/telegram/types';
import {
  evaluateModeration,
  findMatchingKeyword,
  renderMessageTemplate,
  type KeywordRule,
  type ModerationAction,
  type ModerationRulesConfig,
} from '@/lib/moderation/rules';
import { createNotification, logActivity } from '@/lib/notifications';
import { escapeHtml, errorMessage } from '@/lib/utils';
import { decryptSecret, redactSecrets } from '@/lib/crypto';
import { getServerEnv } from '@/lib/env';

interface WebhookChatRow {
  id: string;
  workspace_id: string;
  bot_id: string;
  telegram_chat_id: number;
  title: string;
  type: string;
  status: string;
}

interface WebhookBotRow {
  id: string;
  workspace_id: string;
  telegram_bot_id: number;
  name: string;
  token_ciphertext: string;
  token_iv: string;
  token_tag: string;
}

interface WelcomeRow {
  welcome_enabled: boolean;
  welcome_text: string;
  goodbye_enabled: boolean;
  goodbye_text: string;
}

interface AutoReplyRow {
  id: string;
  trigger_text: string;
  match_type: 'contains' | 'exact' | 'startswith';
  reply_text: string;
}

const MUTED_PERMISSIONS: ChatPermissions = {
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

function userDisplayName(user: TelegramUser): string {
  const full = [user.first_name, user.last_name].filter(Boolean).join(' ');
  return full || (user.username ? `@${user.username}` : `User ${user.id}`);
}

function userMention(user: TelegramUser): string {
  if (user.username) return `<a href="https://t.me/${escapeHtml(user.username)}">${escapeHtml(userDisplayName(user))}</a>`;
  return `<a href="tg://user?id=${user.id}">${escapeHtml(userDisplayName(user))}</a>`;
}

interface ModerationContext {
  admin: SupabaseClient;
  client: TelegramClient;
  bot: WebhookBotRow;
  chat: WebhookChatRow;
  message: TelegramMessage;
  from: TelegramUser;
}

async function runModeration(ctx: ModerationContext): Promise<void> {
  const { admin, chat, message, from } = ctx;
  const text = message.text ?? message.caption ?? '';
  if (!text) return;

  const { data: rulesData } = await admin.from('moderation_rules').select('*').eq('chat_id', chat.id).maybeSingle();
  if (!rulesData) return;
  const rules = rulesData as ModerationRulesConfig;
  if (!rules.anti_spam_enabled) return;

  // Record the message event (dedupe by telegram message id) and count recent messages.
  const { error: eventError } = await admin.from('moderation_message_events').insert({
    workspace_id: chat.workspace_id,
    chat_id: chat.id,
    telegram_user_id: from.id,
    telegram_message_id: message.message_id,
  });
  if (eventError && eventError.code === '23505') return; // already processed

  let floodCount = 0;
  if (rules.flood_enabled) {
    const since = new Date(Date.now() - rules.flood_window_seconds * 1000).toISOString();
    const { count } = await admin
      .from('moderation_message_events')
      .select('id', { count: 'exact', head: true })
      .eq('chat_id', chat.id)
      .eq('telegram_user_id', from.id)
      .gte('created_at', since);
    floodCount = count ?? 0;
  }

  const { data: keywordsData } = await admin
    .from('keyword_filters')
    .select('term, match_type')
    .eq('chat_id', chat.id)
    .eq('enabled', true);
  const keywords = (keywordsData ?? []) as KeywordRule[];
  const matchedKeyword = rules.keywords_enabled ? findMatchingKeyword(keywords, text) : null;

  const { count: warningCount } = await admin
    .from('warning_records')
    .select('id', { count: 'exact', head: true })
    .eq('chat_id', chat.id)
    .eq('telegram_user_id', from.id)
    .gte('expires_at', new Date().toISOString());

  const decision = evaluateModeration({
    text,
    floodCount,
    rules,
    keywords: matchedKeyword ? [matchedKeyword] : [],
    recentWarnings: warningCount ?? 0,
    now: new Date(),
  });

  if (!decision.action) {
    await runAutoReplies(ctx, text);
    return;
  }

  const performed: string[] = [];

  if (decision.deleteMessage) {
    try {
      await ctx.client.deleteMessage(chat.telegram_chat_id, message.message_id);
      performed.push('deleted');
    } catch (error) {
      await logModeration(admin, chat, message, from, decision.trigger ?? 'moderation', 'delete', 'failed', errorMessage(error));
    }
  }

  if (decision.action === 'warn') {
    await admin.from('warning_records').insert({
      workspace_id: chat.workspace_id,
      chat_id: chat.id,
      telegram_user_id: from.id,
      reason: decision.ruleLabel,
    });
    try {
      await ctx.client.sendMessage(
        chat.telegram_chat_id,
        `Warning: ${userMention(from)} ${decision.explanation} (${decision.resultingWarnings}/${rules.warn_threshold} warnings)`,
        { parseMode: 'HTML' },
      );
      performed.push('warned');
    } catch (error) {
      await logModeration(admin, chat, message, from, decision.trigger ?? 'keyword', 'warn', 'failed', errorMessage(error));
    }
  } else if (decision.action === 'mute' && decision.muteUntil) {
    try {
      await ctx.client.restrictChatMember(chat.telegram_chat_id, from.id, MUTED_PERMISSIONS, Math.floor(decision.muteUntil.getTime() / 1000));
      await safeNotice(ctx, `Muted ${userMention(from)}: ${decision.explanation}`);
      performed.push('muted');
    } catch (error) {
      await logModeration(admin, chat, message, from, decision.trigger ?? 'flood', 'mute', 'failed', errorMessage(error));
    }
  } else if (decision.action === 'ban') {
    try {
      await ctx.client.banChatMember(chat.telegram_chat_id, from.id);
      await safeNotice(ctx, `Banned ${userMention(from)}: ${decision.explanation}`);
      performed.push('banned');
    } catch (error) {
      await logModeration(admin, chat, message, from, decision.trigger ?? 'flood', 'ban', 'failed', errorMessage(error));
    }
  }

  const outcome = performed.length > 0 ? 'executed' : decision.action === 'delete' ? 'failed' : 'executed';
  await logModeration(
    admin,
    chat,
    message,
    from,
    decision.trigger ?? 'moderation',
    decision.action,
    outcome,
    decision.escalated ? `${decision.explanation} (escalated)` : decision.explanation,
  );

  // Auto replies do not run when a moderation action was taken on the message.
}

async function safeNotice(ctx: ModerationContext, html: string): Promise<void> {
  try {
    await ctx.client.sendMessage(ctx.chat.telegram_chat_id, html, { parseMode: 'HTML' });
  } catch {
    // Notice delivery is best-effort and must not fail moderation.
  }
}

async function logModeration(
  admin: SupabaseClient,
  chat: WebhookChatRow,
  message: TelegramMessage,
  from: TelegramUser,
  rule: string,
  action: ModerationAction,
  outcome: 'executed' | 'failed' | 'skipped',
  detail: string,
): Promise<void> {
  await admin.from('moderation_logs').insert({
    workspace_id: chat.workspace_id,
    chat_id: chat.id,
    telegram_message_id: message.message_id,
    telegram_user_id: from.id,
    rule,
    action,
    outcome,
    detail: redactSecrets(detail).slice(0, 1000),
  });
}

async function runAutoReplies(ctx: ModerationContext, text: string): Promise<void> {
  const { admin, chat } = ctx;
  const { data } = await admin
    .from('automatic_replies')
    .select('id, trigger_text, match_type, reply_text')
    .eq('chat_id', chat.id)
    .eq('enabled', true)
    .order('created_at', { ascending: true })
    .limit(50);
  const replies = (data ?? []) as AutoReplyRow[];
  if (replies.length === 0) return;
  const normalized = text.replace(/\s+/g, ' ').trim().toLowerCase();
  const match = replies.find((reply) => {
    const trigger = reply.trigger_text.replace(/\s+/g, ' ').trim().toLowerCase();
    if (!trigger) return false;
    if (reply.match_type === 'exact') return normalized === trigger;
    if (reply.match_type === 'startswith') return normalized.startsWith(trigger);
    return normalized.includes(trigger);
  });
  if (!match) return;
  const replyText = renderMessageTemplate(match.reply_text, {
    name: userDisplayName(ctx.from),
    username: ctx.from.username,
    chat: chat.title,
  });
  try {
    await ctx.client.sendMessage(chat.telegram_chat_id, replyText, {
      disableNotification: false,
    });
  } catch (error) {
    await logActivity(admin, {
      workspace_id: chat.workspace_id,
      actor_user_id: null,
      action: 'auto_reply_failed',
      entity_type: 'chat',
      entity_id: chat.id,
      summary: `Auto-reply failed in ${chat.title}: ${redactSecrets(errorMessage(error))}`,
    });
  }
}

async function handleMessage(
  admin: SupabaseClient,
  client: TelegramClient,
  bot: WebhookBotRow,
  message: TelegramMessage,
): Promise<void> {
  const chatType = message.chat.type;
  if (chatType !== 'group' && chatType !== 'supergroup') return; // channel posts are not auto-moderated

  const { data: chatData } = await admin
    .from('telegram_chats')
    .select('id, workspace_id, bot_id, telegram_chat_id, title, type, status')
    .eq('bot_id', bot.id)
    .eq('telegram_chat_id', message.chat.id)
    .maybeSingle();
  if (!chatData) return;
  const chat = chatData as WebhookChatRow;

  // Service messages: welcome and goodbye.
  if (message.new_chat_members && message.new_chat_members.length > 0) {
    const { data: welcomeData } = await admin.from('welcome_settings').select('*').eq('chat_id', chat.id).maybeSingle();
    const welcome = welcomeData as WelcomeRow | null;
    if (welcome?.welcome_enabled && welcome.welcome_text.trim()) {
      for (const member of message.new_chat_members) {
        if (member.is_bot) continue;
        const text = renderMessageTemplate(welcome.welcome_text, {
          name: userDisplayName(member),
          username: member.username,
          chat: chat.title,
        });
        try {
          await client.sendMessage(chat.telegram_chat_id, text);
        } catch (error) {
          await logActivity(admin, {
            workspace_id: chat.workspace_id,
            actor_user_id: null,
            action: 'welcome_failed',
            entity_type: 'chat',
            entity_id: chat.id,
            summary: `Welcome message failed in ${chat.title}: ${redactSecrets(errorMessage(error))}`,
          });
        }
      }
    }
    return;
  }

  if (message.left_member) {
    const { data: welcomeData } = await admin.from('welcome_settings').select('*').eq('chat_id', chat.id).maybeSingle();
    const welcome = welcomeData as WelcomeRow | null;
    if (welcome?.goodbye_enabled && welcome.goodbye_text.trim()) {
      const text = renderMessageTemplate(welcome.goodbye_text, {
        name: userDisplayName(message.left_member),
        username: message.left_member.username,
        chat: chat.title,
      });
      try {
        await client.sendMessage(chat.telegram_chat_id, text);
      } catch (error) {
        await logActivity(admin, {
          workspace_id: chat.workspace_id,
          actor_user_id: null,
          action: 'goodbye_failed',
          entity_type: 'chat',
          entity_id: chat.id,
          summary: `Goodbye message failed in ${chat.title}: ${redactSecrets(errorMessage(error))}`,
        });
      }
    }
    return;
  }

  const from = message.from;
  if (!from || from.is_bot || from.id === bot.telegram_bot_id) return;
  if (message.sender_chat) return; // anonymous admins / channel-as-sender

  await runModeration({ admin, client, bot, chat, message, from });
}

async function syncChatFromTelegram(admin: SupabaseClient, client: TelegramClient, bot: WebhookBotRow, chat: WebhookChatRow): Promise<void> {
  try {
    const [tgChat, member, memberCount] = await Promise.all([
      client.getChat(chat.telegram_chat_id),
      client.getChatMember(chat.telegram_chat_id, bot.telegram_bot_id),
      client.getChatMemberCount(chat.telegram_chat_id).catch(() => null),
    ]);
    const rights = extractRights(member);
    await admin
      .from('telegram_chats')
      .update({
        title: chatTitle(tgChat),
        username: tgChat.username ?? null,
        description: tgChat.description ?? null,
        member_count: memberCount ?? null,
        status: 'connected',
        last_synced_at: new Date().toISOString(),
      })
      .eq('id', chat.id);
    await admin.from('chat_permissions').upsert({ ...rightsToSnapshot(chat.workspace_id, chat.id, rights), checked_at: new Date().toISOString() }, { onConflict: 'chat_id' });
  } catch (error) {
    await logActivity(admin, {
      workspace_id: chat.workspace_id,
      actor_user_id: null,
      action: 'permission_sync_failed',
      entity_type: 'chat',
      entity_id: chat.id,
      summary: `Permission refresh failed for ${chat.title}: ${redactSecrets(errorMessage(error))}`,
    });
  }
}

async function handleMyChatMember(
  admin: SupabaseClient,
  client: TelegramClient,
  bot: WebhookBotRow,
  update: TelegramChatMemberUpdated,
): Promise<void> {
  const { data: chatData } = await admin
    .from('telegram_chats')
    .select('id, workspace_id, bot_id, telegram_chat_id, title, type, status')
    .eq('bot_id', bot.id)
    .eq('telegram_chat_id', update.chat.id)
    .maybeSingle();
  if (!chatData) return;
  const chat = chatData as WebhookChatRow;
  const newStatus = update.new_chat_member.status;
  const oldRights = extractRights(update.old_chat_member);
  const newRights = extractRights(update.new_chat_member);

  if (newStatus === 'left' || newStatus === 'kicked') {
    await admin.from('telegram_chats').update({ status: 'disconnected' }).eq('id', chat.id);
    await createNotification(admin, {
      workspace_id: chat.workspace_id,
      type: 'bot_removed',
      title: 'Bot removed from a chat',
      body: `The bot was removed from "${chat.title}". Management actions are paused for this chat.`,
    });
    await logActivity(admin, {
      workspace_id: chat.workspace_id,
      actor_user_id: null,
      action: 'bot_removed_from_chat',
      entity_type: 'chat',
      entity_id: chat.id,
      summary: `Bot removed from ${chat.title}`,
    });
    return;
  }

  const changed = JSON.stringify(oldRights) !== JSON.stringify(newRights);
  if (changed) {
    await syncChatFromTelegram(admin, client, bot, chat);
    await createNotification(admin, {
      workspace_id: chat.workspace_id,
      type: 'permissions_changed',
      title: 'Bot permissions changed',
      body: `Administrator rights for the bot changed in "${chat.title}". Review the permission status.`,
    });
  }
}

async function handleJoinRequest(
  admin: SupabaseClient,
  bot: WebhookBotRow,
  request: TelegramChatJoinRequest,
): Promise<void> {
  const { data: chatData } = await admin
    .from('telegram_chats')
    .select('id, workspace_id, bot_id, telegram_chat_id, title, type, status')
    .eq('bot_id', bot.id)
    .eq('telegram_chat_id', request.chat.id)
    .maybeSingle();
  if (!chatData) return;
  const chat = chatData as WebhookChatRow;

  const { data: existing } = await admin
    .from('join_requests')
    .select('id, status')
    .eq('chat_id', chat.id)
    .eq('telegram_user_id', request.from.id)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  const existingRow = existing as { id: string; status: string } | null;

  if (!existingRow || existingRow.status !== 'pending') {
    await admin.from('join_requests').insert({
      workspace_id: chat.workspace_id,
      chat_id: chat.id,
      telegram_user_id: request.from.id,
      username: request.from.username ?? null,
      first_name: userDisplayName(request.from),
      bio: request.bio ?? null,
      invite_link_name: request.invite_link?.name ?? null,
      status: 'pending',
      telegram_date: new Date(request.date * 1000).toISOString(),
    });
    await createNotification(admin, {
      workspace_id: chat.workspace_id,
      type: 'join_request',
      title: 'New join request',
      body: `${userDisplayName(request.from)} requested to join "${chat.title}".`,
    });
  }
}

/**
 * Process a verified webhook update for a bot.
 * Never throws for malformed update shapes; returns a status string.
 */
export async function processTelegramUpdate(
  botRow: { id: string; workspace_id: string; telegram_bot_id: number; name: string; token_ciphertext: string; token_iv: string; token_tag: string },
  update: TelegramUpdate,
): Promise<string> {
  const admin = createSupabaseAdminClient();
  const bot: WebhookBotRow = {
    id: botRow.id,
    workspace_id: botRow.workspace_id,
    telegram_bot_id: botRow.telegram_bot_id,
    name: botRow.name,
    token_ciphertext: botRow.token_ciphertext,
    token_iv: botRow.token_iv,
    token_tag: botRow.token_tag,
  };
  const token = decryptSecret(
    { ciphertext: bot.token_ciphertext, iv: bot.token_iv, tag: bot.token_tag },
    getServerEnv().BOT_TOKEN_ENCRYPTION_KEY,
    bot.id,
  );
  const client = createTelegramClient(token);

  try {
    if (update.message) {
      await handleMessage(admin, client, bot, update.message);
      return 'message';
    }
    if (update.channel_post) return 'channel_post_ignored';
    if (update.edited_message) return 'edited_message_ignored';
    if (update.my_chat_member) {
      await handleMyChatMember(admin, client, bot, update.my_chat_member);
      return 'my_chat_member';
    }
    if (update.chat_join_request) {
      await handleJoinRequest(admin, bot, update.chat_join_request);
      return 'chat_join_request';
    }
    return 'ignored';
  } catch (error) {
    if (error instanceof TelegramApiError) {
      await logActivity(admin, {
        workspace_id: bot.workspace_id,
        actor_user_id: null,
        action: 'webhook_processing_error',
        entity_type: 'bot',
        entity_id: bot.id,
        summary: `Webhook processing error: ${redactSecrets(error.message)}`,
      });
      return 'error';
    }
    throw error;
  }
}
