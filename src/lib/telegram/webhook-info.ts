import 'server-only';
import { loadBotToken } from '@/lib/auth';
import { redactSecrets } from '@/lib/crypto';
import { createTelegramClient } from '@/lib/telegram/client';

/**
 * Read webhook health from Telegram for a bot that the caller has already
 * authorized for the given workspace.
 */
export async function getTelegramWebhookInfo(
  botId: string,
  workspaceId: string,
): Promise<{ url: string; pending: number; lastError: string | null } | null> {
  const loaded = await loadBotToken(botId, workspaceId);
  if (!loaded) return null;
  try {
    const info = await createTelegramClient(loaded.token).getWebhookInfo();
    return {
      url: info.url,
      pending: info.pending_update_count,
      lastError: info.last_error_message ? redactSecrets(info.last_error_message) : null,
    };
  } catch {
    return null;
  }
}
