import { safeEqualHex, sha256Hex } from '@/lib/crypto';

export const WEBHOOK_SECRET_HEADER = 'x-telegram-bot-api-secret-token';

/** Updates covered by the webhook subscription. */
export const WEBHOOK_ALLOWED_UPDATES = [
  'message',
  'edited_message',
  'channel_post',
  'my_chat_member',
  'chat_join_request',
];

/**
 * Verify the webhook secret token sent by Telegram using constant-time comparison
 * of SHA-256 digests. Only the hash of the secret is stored server-side.
 */
export function verifyWebhookSecret(headerValue: string | null, storedHash: string | null): boolean {
  if (!headerValue || !storedHash) return false;
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(headerValue)) return false;
  return safeEqualHex(sha256Hex(headerValue), storedHash);
}

export function webhookPath(botId: string): string {
  return `/api/telegram/webhook/${botId}`;
}
