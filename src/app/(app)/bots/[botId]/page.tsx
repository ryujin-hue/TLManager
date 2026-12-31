import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireWorkspace } from '@/lib/auth';
import { getTelegramWebhookInfo } from '@/lib/telegram/webhook-info';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { Alert, Badge, Card, CardBody, CardHeader, DataTable, EmptyState, PageHeader, Td, Th, statusTone } from '@/components/ui';
import { recheckBotAction, setBotStatusAction } from '@/app/actions/bots';
import { FEATURES, findMissingForFeature, type ChatPermissionRow } from '@/lib/feature-status';
import { formatDateTime, formatRelative } from '@/lib/utils';

export const dynamic = 'force-dynamic';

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
  id: string;
  url: string;
  status: string;
  last_received_at: string | null;
  last_error: string | null;
}

interface ChatRow {
  id: string;
  title: string;
  type: string;
  status: string;
  chat_permissions: ChatPermissionRow | ChatPermissionRow[] | null;
}

interface ActivityRow {
  id: string;
  action: string;
  summary: string;
  created_at: string;
}

export default async function BotDetailPage({ params }: { params: Promise<{ botId: string }> }) {
  const { botId } = await params;
  const ctx = await requireWorkspace('/bots');
  const [{ data: botData }, { data: webhookData }, { data: chatsData }, { data: activityData }] = await Promise.all([
    ctx.supabase
      .from('telegram_bots')
      .select('id, name, username, telegram_bot_id, status, last_verified_at, last_error, created_at')
      .eq('id', botId)
      .eq('workspace_id', ctx.workspace.id)
      .maybeSingle(),
    ctx.supabase.from('bot_webhooks').select('id, url, status, last_received_at, last_error').eq('bot_id', botId).eq('workspace_id', ctx.workspace.id).maybeSingle(),
    ctx.supabase
      .from('telegram_chats')
      .select('id, title, type, status, chat_permissions(is_admin, can_delete_messages, can_restrict_members, can_pin_messages, can_change_info, can_invite_users, can_post_messages, can_edit_messages, can_manage_chat, can_promote_members, can_manage_video_chats, can_manage_topics)')
      .eq('bot_id', botId)
      .eq('workspace_id', ctx.workspace.id)
      .order('title'),
    ctx.supabase
      .from('activity_logs')
      .select('id, action, summary, created_at')
      .eq('workspace_id', ctx.workspace.id)
      .eq('entity_id', botId)
      .order('created_at', { ascending: false })
      .limit(15),
  ]);

  const bot = botData as BotRow | null;
  if (!bot) notFound();
  const webhook = webhookData as WebhookRow | null;
  const chats = ((chatsData ?? []) as ChatRow[]).map((chat) => {
    const perm = Array.isArray(chat.chat_permissions) ? chat.chat_permissions[0] : chat.chat_permissions;
    return { ...chat, permissions: perm ?? null };
  });
  const activity = (activityData ?? []) as ActivityRow[];
  const webhookInfo = webhook ? await getTelegramWebhookInfo(bot.id, ctx.workspace.id) : null;

  return (
    <div>
      <PageHeader
        title={`${bot.name}${bot.username ? ` (@${bot.username})` : ''}`}
        description={`Telegram bot ID ${bot.telegram_bot_id}. The stored token is encrypted and never displayed.`}
      />

      {bot.last_error ? (
        <div className="mb-4">
          <Alert tone="red">Last verification error: {bot.last_error}</Alert>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Connection" description="Bot identity verified with Telegram getMe." />
          <CardBody>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-slate-500">Status</dt>
                <dd>
                  <Badge tone={statusTone(bot.status)}>{bot.status}</Badge>
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Last verified</dt>
                <dd>{formatDateTime(bot.last_verified_at)}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Connected chats</dt>
                <dd>{chats.length}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Connected since</dt>
                <dd>{formatDateTime(bot.created_at)}</dd>
              </div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <ActionForm action={recheckBotAction}>
                <input type="hidden" name="bot_id" value={bot.id} />
                <SubmitButton variant="secondary">Recheck bot and all chat permissions</SubmitButton>
              </ActionForm>
              <ActionForm action={setBotStatusAction}>
                <input type="hidden" name="bot_id" value={bot.id} />
                <input type="hidden" name="status" value={bot.status === 'disabled' ? 'active' : 'disabled'} />
                <SubmitButton variant="secondary">{bot.status === 'disabled' ? 'Enable bot' : 'Disable bot'}</SubmitButton>
              </ActionForm>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Webhook health" description="Configuration stored in TLManager plus live Telegram webhook info." />
          <CardBody className="space-y-2 text-sm">
            {webhook ? (
              <>
                <p>
                  <span className="text-slate-500">Local status:</span> <Badge tone={webhook.status === 'active' ? 'green' : 'amber'}>{webhook.status}</Badge>
                </p>
                <p className="break-all text-xs text-slate-600">{webhook.url}</p>
                <p>
                  <span className="text-slate-500">Last event received:</span>{' '}
                  {webhook.last_received_at ? `${formatDateTime(webhook.last_received_at)} (${formatRelative(webhook.last_received_at)})` : 'never'}
                </p>
                {webhook.last_error ? <p className="text-red-700">Last processing error: {webhook.last_error}</p> : null}
                {webhookInfo ? (
                  <>
                    <p>
                      <span className="text-slate-500">Telegram pending updates:</span> {webhookInfo.pending}
                    </p>
                    {webhookInfo.lastError ? <p className="text-red-700">Telegram reports: {webhookInfo.lastError}</p> : null}
                  </>
                ) : (
                  <p className="text-xs text-slate-500">Telegram webhook info is unavailable (bot is disabled or Telegram did not respond).</p>
                )}
              </>
            ) : (
              <EmptyState title="No webhook registered" description="Enable the webhook on the Bots page to receive moderation events, join requests and permission change alerts." />
            )}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Feature availability per chat" description="Each feature is enabled only when Telegram reports the required bot rights." />
        <CardBody>
          {chats.length === 0 ? (
            <EmptyState title="No connected chats" description="Add the bot to a group or channel, then connect it on the Chats page." />
          ) : (
            <div className="space-y-5">
              {chats.map((chat) => {
                const rights = chat.permissions;
                return (
                  <div key={chat.id} className="rounded-lg border border-slate-200 p-3">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <Link href={`/chats/${chat.id}`} className="font-medium">
                        {chat.title}
                      </Link>
                      <Badge tone="slate">{chat.type}</Badge>
                      <Badge tone={chat.status === 'connected' ? 'green' : 'red'}>{chat.status}</Badge>
                    </div>
                    <DataTable caption={`Feature availability for ${chat.title}`}>
                      <thead>
                        <tr>
                          <Th>Feature</Th>
                          <Th>Status</Th>
                          <Th>Missing permission</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {FEATURES.filter((feature) => feature.chats.includes(chat.type as 'group' | 'supergroup' | 'channel')).map((feature) => {
                          const missing = rights ? findMissingForFeature(rights, feature) : ['Bot rights not verified'];
                          return (
                            <tr key={feature.key}>
                              <Td>{feature.label}</Td>
                              <Td>
                                <Badge tone={missing.length === 0 ? 'green' : 'red'}>{missing.length === 0 ? 'Available' : 'Unavailable'}</Badge>
                              </Td>
                              <Td>{missing.length === 0 ? '—' : missing.join(', ')}</Td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </DataTable>
                  </div>
                );
              })}
            </div>
          )}
        </CardBody>
      </Card>

      <Card className="mt-6">
        <CardHeader title="Bot activity" description="Audit entries for this bot." />
        <CardBody>
          {activity.length === 0 ? (
            <EmptyState title="No recorded activity for this bot" />
          ) : (
            <ul className="divide-y divide-slate-100">
              {activity.map((entry) => (
                <li key={entry.id} className="py-2">
                  <p className="text-sm text-slate-800">{entry.summary}</p>
                  <p className="text-xs text-slate-400">{formatDateTime(entry.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
