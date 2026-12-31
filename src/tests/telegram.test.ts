import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTelegramClient, TelegramApiError, parseTelegramUpdate } from '@/lib/telegram/client';
import { verifyWebhookSecret, WEBHOOK_SECRET_HEADER, webhookPath } from '@/lib/telegram/webhook';
import { sha256Hex } from '@/lib/crypto';
import { extractRights, missingRights, rightsForFeature, explainMissing, FEATURES } from '@/lib/telegram/permissions';

afterEach(() => {
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('Telegram client adapter (controlled fetch double)', () => {
  it('calls the Bot API with the method and payload', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true, result: { id: 42, is_bot: true, first_name: 'Bot' } }));
    vi.stubGlobal('fetch', fetchMock);
    const client = createTelegramClient('123456:TEST-TOKEN');
    const me = await client.getMe();
    expect(me.id).toBe(42);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.telegram.org/bot123456:TEST-TOKEN/getMe');
    expect(init.method).toBe('POST');
  });

  it('throws a retryable error on 429 with retry_after', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 7', parameters: { retry_after: 7 } }, 429)),
    );
    const client = createTelegramClient('123456:TEST-TOKEN');
    await expect(client.sendMessage(-100123, 'hi')).rejects.toMatchObject({
      name: 'TelegramApiError',
      code: 429,
      retryable: true,
      retryAfterSeconds: 7,
    });
  });

  it('marks 400 and 403 errors as permanent', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ ok: false, error_code: 403, description: 'Forbidden: bot is not a member' }, 403)));
    const client = createTelegramClient('123456:TEST-TOKEN');
    try {
      await client.deleteMessage(-100123, 5);
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(TelegramApiError);
      const apiError = error as TelegramApiError;
      expect(apiError.retryable).toBe(false);
      expect(apiError.code).toBe(403);
    }
  });

  it('marks network failures as retryable with code 0', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    const client = createTelegramClient('123456:TEST-TOKEN');
    await expect(client.getChat(-100123)).rejects.toMatchObject({ code: 0, retryable: true });
  });

  it('never leaks the token in error messages', async () => {
    const token = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ ok: false, error_code: 400, description: 'Bad Request: chat not found' }, 400)));
    const client = createTelegramClient(token);
    await expect(client.getChat(-1)).rejects.toSatisfy((error: unknown) => error instanceof Error && !error.message.includes(token));
  });

  it('rejects malformed responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json', { status: 502 })));
    const client = createTelegramClient('123456:TEST-TOKEN');
    await expect(client.getMe()).rejects.toMatchObject({ code: 502, retryable: true });
  });
});

describe('webhook verification', () => {
  const secret = 'abcdefghijklmnopqrstuvwxyz012345';
  const storedHash = sha256Hex(secret);

  it('accepts the matching secret token header', () => {
    expect(verifyWebhookSecret(secret, storedHash)).toBe(true);
    expect(WEBHOOK_SECRET_HEADER).toBe('x-telegram-bot-api-secret-token');
  });

  it('rejects wrong, missing, null and malformed secrets', () => {
    expect(verifyWebhookSecret('wrong-secret', storedHash)).toBe(false);
    expect(verifyWebhookSecret(null, storedHash)).toBe(false);
    expect(verifyWebhookSecret(secret, null)).toBe(false);
    expect(verifyWebhookSecret('has spaces', storedHash)).toBe(false);
    expect(verifyWebhookSecret('', storedHash)).toBe(false);
  });

  it('builds the webhook path', () => {
    expect(webhookPath('abc')).toBe('/api/telegram/webhook/abc');
  });
});

describe('update parsing', () => {
  it('accepts updates with a numeric update_id', () => {
    expect(parseTelegramUpdate({ update_id: 1, message: { message_id: 2 } })).toEqual({ update_id: 1, message: { message_id: 2 } });
  });

  it('rejects malformed payloads', () => {
    expect(parseTelegramUpdate(null)).toBeNull();
    expect(parseTelegramUpdate('text')).toBeNull();
    expect(parseTelegramUpdate({ update_id: '1' })).toBeNull();
    expect(parseTelegramUpdate({})).toBeNull();
  });
});

describe('permission extraction', () => {
  const user = { id: 1, is_bot: true, first_name: 'Bot' };

  it('grants all rights to the chat creator', () => {
    const rights = extractRights({ status: 'creator', user });
    expect(rights.isAdmin).toBe(true);
    expect(rights.canDeleteMessages).toBe(true);
    expect(rights.canRestrictMembers).toBe(true);
  });

  it('grants only explicit administrator flags', () => {
    const rights = extractRights({ status: 'administrator', user, can_delete_messages: true, can_pin_messages: true });
    expect(rights.canDeleteMessages).toBe(true);
    expect(rights.canPinMessages).toBe(true);
    expect(rights.canRestrictMembers).toBe(false);
    expect(missingRights(rights, ['canDeleteMessages', 'canRestrictMembers'])).toEqual(['canRestrictMembers']);
  });

  it('treats a plain member as non-admin', () => {
    const rights = extractRights({ status: 'member', user });
    expect(rights.isAdmin).toBe(false);
    expect(rights.canDeleteMessages).toBe(false);
  });

  it('explains missing rights for features', () => {
    const rights = extractRights({ status: 'member', user });
    expect(explainMissing(rights, 'delete_messages')).toEqual(['Delete messages']);
    expect(rightsForFeature('post_messages')).toEqual(['canPostMessages']);
    expect(FEATURES.some((feature) => feature.key === 'moderation')).toBe(true);
  });
});
