import Link from 'next/link';
import { requireWorkspace } from '@/lib/auth';
import { can } from '@/lib/roles';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, statusTone } from '@/components/ui';
import {
  connectBotAction,
  disableWebhookAction,
  enableWebhookAction,
  recheckBotAction,
  removeBotAction,
  setBotStatusAction,
} from '@/app/actions/bots';
import { formatDateTime, formatRelative } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Bots' };

interface BotRow {
  id: string;
  name: string;
  username: string | null;
  telegram_bot_id: number;
  status: string;
  last_verified_at: string | null;
  last_error: string | null;
  created_at: string;
}

interface WebhookRow {
  bot_id: string;
  url: string;
  status: string;
  last_received_at: string | null;
  last_error: string | null;
}

export default async function BotsPage() {
  const ctx = await requireWorkspace('/bots');
  const [{ data: botsData, error: botsError }, { data: webhooksData }] = await Promise.all([
    ctx.supabase
      .from('telegram_bots')
      .select('id, name, username, telegram_bot_id, status, last_verified_at, last_error, created_at')
      .eq('workspace_id', ctx.workspace.id)
      .order('created_at'),
    ctx.supabase.from('bot_webhooks').select('bot_id, url, status, last_received_at, last_error').eq('workspace_id', ctx.workspace.id),
  ]);
  const bots = (botsData ?? []) as BotRow[];
  const webhooks = new Map(((webhooksData ?? []) as WebhookRow[]).map((w) => [w.bot_id, w]));
  const canManage = can(ctx.role, 'bots:manage');

  return (
    <div>
      <PageHeader
        title="Telegram bots"
        description="Connect bots you control. Tokens are validated with Telegram, encrypted on the server and never shown again."
      />

      {botsError ? <Alert tone="red">Bots could not be loaded. Check the database connection and migrations.</Alert> : null}
      {!canManage ? <Alert tone="amber">Your role ({ctx.role}) can view bots but cannot add or change them.</Alert> : null}

      {canManage ? (
        <Card className="mb-6">
          <CardHeader
            title="Connect a bot"
            description="Create a bot with @BotFather in Telegram, copy its token, and paste it here. The token is sent only to this server."
          />
          <CardBody>
            <div className="grid gap-6 lg:grid-cols-2">
              <ActionForm action={connectBotAction}>
                <Field label="Bot token" htmlFor="token" hint="Format: 123456789:AA... (from @BotFather). The token is encrypted with AES-256-GCM.">
                  <Input id="token" name="token" type="password" autoComplete="off" required spellCheck={false} placeholder="123456789:AA..." />
                </Field>
                <SubmitButton>Validate and connect</SubmitButton>
              </ActionForm>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                <p className="font-medium text-slate-900">Required administrator permissions</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  <li>
                    <strong>Delete messages</strong> for moderation and message deletion.
                  </li>
                  <li>
                    <strong>Restrict members</strong> for mute, ban, unban and warnings.
                  </li>
                  <li>
                    <strong>Invite users</strong> to review join requests.
                  </li>
                  <li>
                    <strong>Pin messages</strong> to pin and unpin messages.
                  </li>
                  <li>
                    <strong>Change chat info</strong> to edit the title and description.
                  </li>
                  <li>
                    <strong>Post messages</strong> (channels) to publish and schedule posts.
                  </li>
                </ul>
                <p className="mt-2">
                  Add the bot to the group or channel yourself, then connect the chat from the <Link href="/chats">Chats</Link> page. TLManager never adds
                  the bot for you and never bypasses Telegram permissions.
                </p>
              </div>
            </div>
          </CardBody>
        </Card>
      ) : null}

      {bots.length === 0 ? (
        <EmptyState title="No bots connected" description="Connect your first bot above to get started." />
      ) : (
        <div className="space-y-4">
          {bots.map((bot) => {
            const webhook = webhooks.get(bot.id);
            const webhookActive = webhook?.status === 'active';
            return (
              <Card key={bot.id}>
                <CardHeader
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      <Link href={`/bots/${bot.id}`}>{bot.name}</Link>
                      {bot.username ? <span className="text-sm font-normal text-slate-500">@{bot.username}</span> : null}
                      <Badge tone={statusTone(bot.status)}>{bot.status}</Badge>
                    </span>
                  }
                  description={`Telegram bot ID ${bot.telegram_bot_id} · verified ${bot.last_verified_at ? formatDateTime(bot.last_verified_at) : 'never'}`}
                />
                <CardBody className="space-y-4">
                  {bot.last_error ? <Alert tone="red">Last error: {bot.last_error}</Alert> : null}
                  <div className="grid gap-2 text-sm sm:grid-cols-2">
                    <p>
                      <span className="text-slate-500">Webhook:</span>{' '}
                      <Badge tone={webhookActive ? 'green' : 'slate'}>{webhook?.status ?? 'not configured'}</Badge>
                    </p>
                    <p className="text-slate-600">
                      Last Telegram event: {webhook?.last_received_at ? formatRelative(webhook.last_received_at) : 'none received'}
                    </p>
                    {webhook?.last_error ? <p className="text-red-700 sm:col-span-2">Webhook error: {webhook.last_error}</p> : null}
                  </div>

                  {canManage ? (
                    <div className="flex flex-wrap items-start gap-3">
                      <ActionForm action={recheckBotAction} className="space-y-2">
                        <input type="hidden" name="bot_id" value={bot.id} />
                        <SubmitButton variant="secondary">Recheck bot and permissions</SubmitButton>
                      </ActionForm>

                      <ActionForm action={setBotStatusAction}>
                        <input type="hidden" name="bot_id" value={bot.id} />
                        <input type="hidden" name="status" value={bot.status === 'disabled' ? 'active' : 'disabled'} />
                        <SubmitButton variant="secondary">{bot.status === 'disabled' ? 'Enable bot' : 'Disable bot'}</SubmitButton>
                      </ActionForm>

                      {webhookActive ? (
                        <ActionForm action={disableWebhookAction} confirmMessage={`Remove the Telegram webhook for ${bot.name}? Moderation events and join requests will stop until you enable it again.`}>
                          <input type="hidden" name="bot_id" value={bot.id} />
                          <SubmitButton variant="secondary">Remove webhook</SubmitButton>
                        </ActionForm>
                      ) : (
                        <ActionForm action={enableWebhookAction}>
                          <input type="hidden" name="bot_id" value={bot.id} />
                          <SubmitButton variant="secondary" disabled={bot.status !== 'active'}>
                            Enable webhook
                          </SubmitButton>
                        </ActionForm>
                      )}
                    </div>
                  ) : null}

                  {canManage ? (
                    <div className="rounded-lg border border-red-200 bg-red-50/50 p-3">
                      <p className="text-sm font-medium text-red-900">Remove bot</p>
                      <p className="mb-2 text-xs text-red-800">
                        This deletes the bot, its stored token, its webhook record, connected chats, rules and queued messages from TLManager. The bot stays in
                        Telegram. Type <strong>REMOVE</strong> to confirm.
                      </p>
                      <ActionForm action={removeBotAction} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                        <input type="hidden" name="bot_id" value={bot.id} />
                        <div className="flex-1">
                          <label htmlFor={`remove_${bot.id}`} className="sr-only">
                            Type REMOVE
                          </label>
                          <Input id={`remove_${bot.id}`} name="confirmation" placeholder="Type REMOVE" autoComplete="off" required />
                        </div>
                        <SubmitButton variant="danger">Remove bot</SubmitButton>
                      </ActionForm>
                    </div>
                  ) : null}
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}

      <div className="mt-6 rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">
        <p className="font-medium text-slate-900">Token rotation</p>
        <p className="mt-1">
          To rotate a leaked or old token, open @BotFather, use <code>/revoke</code> for this bot, remove the bot here, then connect the new token. Old
          tokens stop working immediately after revocation.
        </p>
      </div>
    </div>
  );
}
