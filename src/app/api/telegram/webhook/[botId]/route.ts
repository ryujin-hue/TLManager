import { NextResponse, type NextRequest } from 'next/server';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { envStatus } from '@/lib/env';
import { verifyWebhookSecret, WEBHOOK_SECRET_HEADER } from '@/lib/telegram/webhook';
import { parseTelegramUpdate } from '@/lib/telegram/client';
import { processTelegramUpdate } from '@/lib/telegram/webhook-processor';
import { redactSecrets } from '@/lib/crypto';
import { errorMessage } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest, context: { params: Promise<{ botId: string }> }): Promise<NextResponse> {
  const { botId } = await context.params;
  if (!UUID_PATTERN.test(botId)) {
    return NextResponse.json({ ok: false, error: 'invalid bot id' }, { status: 404 });
  }
  const status = envStatus();
  if (!status.publicOk || !status.serverOk) {
    return NextResponse.json({ ok: false, error: 'server not configured' }, { status: 503 });
  }

  const admin = createSupabaseAdminClient();
  const { data: webhookData } = await admin
    .from('bot_webhooks')
    .select('id, workspace_id, bot_id, url, secret_hash, status')
    .eq('bot_id', botId)
    .maybeSingle();
  const webhook = webhookData as { id: string; workspace_id: string; bot_id: string; secret_hash: string; status: string } | null;
  if (!webhook) {
    return NextResponse.json({ ok: false, error: 'webhook not registered' }, { status: 404 });
  }

  // Verify the Telegram secret token in constant time against the stored hash.
  const headerSecret = request.headers.get(WEBHOOK_SECRET_HEADER);
  if (!verifyWebhookSecret(headerSecret, webhook.secret_hash)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid JSON' }, { status: 400 });
  }
  const update = parseTelegramUpdate(body);
  if (!update) {
    return NextResponse.json({ ok: false, error: 'malformed update' }, { status: 400 });
  }

  const { data: botData } = await admin
    .from('telegram_bots')
    .select('id, workspace_id, telegram_bot_id, name, status, token_ciphertext, token_iv, token_tag')
    .eq('id', botId)
    .eq('workspace_id', webhook.workspace_id)
    .maybeSingle();
  const bot = botData as
    | {
        id: string;
        workspace_id: string;
        telegram_bot_id: number;
        name: string;
        status: string;
        token_ciphertext: string;
        token_iv: string;
        token_tag: string;
      }
    | null;
  if (!bot) {
    return NextResponse.json({ ok: false, error: 'bot not found' }, { status: 404 });
  }

  if (bot.status === 'disabled') {
    // Acknowledge so Telegram does not retry; the bot is intentionally paused.
    return NextResponse.json({ ok: true, handled: 'bot_disabled' });
  }

  try {
    const handled = await processTelegramUpdate(bot, update);
    await admin
      .from('bot_webhooks')
      .update({ last_received_at: new Date().toISOString(), last_error: null, status: 'active' })
      .eq('id', webhook.id);
    return NextResponse.json({ ok: true, handled });
  } catch (error) {
    await admin
      .from('bot_webhooks')
      .update({ last_error: redactSecrets(errorMessage(error)).slice(0, 500) })
      .eq('id', webhook.id);
    // Return 500 so Telegram retries a transient processing failure.
    return NextResponse.json({ ok: false, error: 'processing failed' }, { status: 500 });
  }
}
