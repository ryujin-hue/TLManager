import { redactSecrets } from '@/lib/crypto';
import type {
  ChatPermissions,
  TelegramChat,
  TelegramChatJoinRequest,
  TelegramChatMember,
  TelegramChatMemberUpdated,
  TelegramChatType,
  TelegramMessage,
  TelegramMessageId,
  TelegramSentMessage,
  TelegramUpdate,
  TelegramUser,
  TelegramWebhookInfo,
} from './types';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const REQUEST_TIMEOUT_MS = 15_000;

interface TelegramErrorResponse {
  ok: false;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

export class TelegramApiError extends Error {
  readonly method: string;
  readonly code: number;
  readonly retryAfterSeconds: number | null;
  readonly retryable: boolean;

  constructor(method: string, code: number, description: string, retryAfterSeconds: number | null) {
    super(redactSecrets(`Telegram ${method} failed (${code}): ${description}`));
    this.name = 'TelegramApiError';
    this.method = method;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
    // 429 rate limits, 5xx server errors and network errors (code 0) are transient.
    this.retryable = code === 0 || code === 429 || code >= 500;
  }
}

async function callTelegram<T>(token: string, method: string, params: Record<string, unknown> = {}): Promise<T> {
  const url = `${TELEGRAM_API_BASE}/bot${token}/${method}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'NetworkError';
    throw new TelegramApiError(method, 0, `network error (${reason})`, null);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new TelegramApiError(method, response.status, 'invalid JSON response', null);
  }

  if (typeof body === 'object' && body !== null && 'ok' in body) {
    const record = body as { ok: boolean; result?: unknown } & Partial<TelegramErrorResponse>;
    if (record.ok) {
      return record.result as T;
    }
    const code = typeof record.error_code === 'number' ? record.error_code : response.status;
    const description = record.description ?? 'unknown error';
    const retryAfter = record.parameters?.retry_after ?? null;
    throw new TelegramApiError(method, code, description, retryAfter);
  }

  throw new TelegramApiError(method, response.status, 'unexpected response shape', null);
}

/** Typed adapter for the Telegram Bot API. Tokens stay on the server. */
export function createTelegramClient(token: string) {
  if (!token || token.includes(' ')) {
    throw new Error('Invalid Telegram bot token');
  }

  return {
    getMe: () => callTelegram<TelegramUser>(token, 'getMe'),

    getChat: (chatId: number | string) => callTelegram<TelegramChat>(token, 'getChat', { chat_id: chatId }),

    getChatMember: (chatId: number | string, userId: number) =>
      callTelegram<TelegramChatMember>(token, 'getChatMember', { chat_id: chatId, user_id: userId }),

    getChatAdministrators: (chatId: number | string) =>
      callTelegram<TelegramChatMember[]>(token, 'getChatAdministrators', { chat_id: chatId }),

    getChatMemberCount: (chatId: number | string) => callTelegram<number>(token, 'getChatMemberCount', { chat_id: chatId }),

    sendMessage: (chatId: number | string, text: string, options: { parseMode?: 'HTML'; disableNotification?: boolean } = {}) =>
      callTelegram<TelegramSentMessage>(token, 'sendMessage', {
        chat_id: chatId,
        text,
        ...(options.parseMode ? { parse_mode: options.parseMode } : {}),
        ...(options.disableNotification ? { disable_notification: true } : {}),
      }),

    deleteMessage: (chatId: number | string, messageId: number) =>
      callTelegram<boolean>(token, 'deleteMessage', { chat_id: chatId, message_id: messageId }),

    banChatMember: (chatId: number | string, userId: number, untilDate?: number) =>
      callTelegram<boolean>(token, 'banChatMember', {
        chat_id: chatId,
        user_id: userId,
        ...(untilDate ? { until_date: untilDate } : {}),
      }),

    unbanChatMember: (chatId: number | string, userId: number, onlyIfBanned = true) =>
      callTelegram<boolean>(token, 'unbanChatMember', { chat_id: chatId, user_id: userId, only_if_banned: onlyIfBanned }),

    restrictChatMember: (chatId: number | string, userId: number, permissions: ChatPermissions, untilDate?: number) =>
      callTelegram<boolean>(token, 'restrictChatMember', {
        chat_id: chatId,
        user_id: userId,
        permissions,
        ...(untilDate ? { until_date: untilDate } : {}),
      }),

    pinChatMessage: (chatId: number | string, messageId: number, disableNotification = true) =>
      callTelegram<boolean>(token, 'pinChatMessage', {
        chat_id: chatId,
        message_id: messageId,
        disable_notification: disableNotification,
      }),

    unpinChatMessage: (chatId: number | string, messageId?: number) =>
      callTelegram<boolean>(token, 'unpinChatMessage', {
        chat_id: chatId,
        ...(messageId ? { message_id: messageId } : {}),
      }),

    setChatTitle: (chatId: number | string, title: string) => callTelegram<boolean>(token, 'setChatTitle', { chat_id: chatId, title }),

    setChatDescription: (chatId: number | string, description: string) =>
      callTelegram<boolean>(token, 'setChatDescription', { chat_id: chatId, description }),

    approveChatJoinRequest: (chatId: number | string, userId: number) =>
      callTelegram<boolean>(token, 'approveChatJoinRequest', { chat_id: chatId, user_id: userId }),

    declineChatJoinRequest: (chatId: number | string, userId: number) =>
      callTelegram<boolean>(token, 'declineChatJoinRequest', { chat_id: chatId, user_id: userId }),

    setWebhook: (url: string, secretToken: string, allowedUpdates: string[]) =>
      callTelegram<boolean>(token, 'setWebhook', {
        url,
        secret_token: secretToken,
        allowed_updates: allowedUpdates,
      }),

    deleteWebhook: (dropPendingUpdates = false) =>
      callTelegram<boolean>(token, 'deleteWebhook', { drop_pending_updates: dropPendingUpdates }),

    getWebhookInfo: () => callTelegram<TelegramWebhookInfo>(token, 'getWebhookInfo'),
  };
}

export type TelegramClient = ReturnType<typeof createTelegramClient>;

/**
 * Narrow an unknown decoded JSON value to a TelegramUpdate.
 * Returns null for values that cannot be handled safely.
 */
export function parseTelegramUpdate(value: unknown): TelegramUpdate | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.update_id !== 'number') return null;
  return value as TelegramUpdate;
}

/** Type guard helpers used by the webhook handler. */
export function isGroupChatType(type: TelegramChatType | undefined): type is 'group' | 'supergroup' {
  return type === 'group' || type === 'supergroup';
}

export function chatTitle(chat: TelegramChat): string {
  return chat.title ?? (chat.username ? `@${chat.username}` : String(chat.id));
}

export type { TelegramChatJoinRequest, TelegramChatMemberUpdated, TelegramMessage, TelegramMessageId };
