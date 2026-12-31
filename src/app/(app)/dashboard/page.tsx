import Link from 'next/link';
import { requireWorkspace } from '@/lib/auth';
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState, PageHeader, Stat, statusTone } from '@/components/ui';
import { formatDateTime, formatRelative, truncate } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Dashboard' };

interface BotRow {
  id: string;
  name: string;
  username: string | null;
  status: string;
  last_verified_at: string | null;
  last_error: string | null;
}

interface ChatRow {
  id: string;
  title: string;
  type: string;
  status: string;
  member_count: number | null;
  last_synced_at: string | null;
  bot_id: string;
}

interface PermissionRow {
  chat_id: string;
  is_admin: boolean;
  can_delete_messages: boolean;
  can_restrict_members: boolean;
  can_pin_messages: boolean;
  can_change_info: boolean;
  can_invite_users: boolean;
  can_post_messages: boolean;
}

interface ActivityRow {
  id: string;
  summary: string;
  created_at: string;
  action: string;
}

interface ModerationLogRow {
  id: string;
  rule: string;
  action: string;
  outcome: string;
  detail: string | null;
  created_at: string;
}

interface ScheduledRow {
  id: string;
  scheduled_for: string;
  status: string;
  message_text: string;
}

interface CampaignRow {
  id: string;
  name: string;
  status: string;
  sent_count: number;
  failed_count: number;
  total_recipients: number;
  created_at: string;
}

interface WebhookRow {
  bot_id: string;
  status: string;
  last_received_at: string | null;
  last_error: string | null;
}

interface UsageRow {
  bots_count: number;
  chats_count: number;
  messages_sent_this_month: number;
  jobs_this_month: number;
  period_start: string;
}

export default async function DashboardPage() {
  const ctx = await requireWorkspace('/dashboard');
  const ws = ctx.workspace.id;
  const supabase = ctx.supabase;
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const [
    botsRes,
    chatsRes,
    permissionsRes,
    activityRes,
    modLogsRes,
    modCountRes,
    scheduledRes,
    campaignsRes,
    webhooksRes,
    usageRes,
    membersRes,
    jobsQueuedRes,
    jobsRunningRes,
    jobsDeadRes,
    jobsLastRes,
  ] = await Promise.all([
    supabase.from('telegram_bots').select('id, name, username, status, last_verified_at, last_error').eq('workspace_id', ws).order('created_at'),
    supabase.from('telegram_chats').select('id, title, type, status, member_count, last_synced_at, bot_id').eq('workspace_id', ws).order('title'),
    supabase.from('chat_permissions').select('chat_id, is_admin, can_delete_messages, can_restrict_members, can_pin_messages, can_change_info, can_invite_users, can_post_messages').eq('workspace_id', ws),
    supabase.from('activity_logs').select('id, summary, created_at, action').eq('workspace_id', ws).order('created_at', { ascending: false }).limit(8),
    supabase.from('moderation_logs').select('id, rule, action, outcome, detail, created_at').eq('workspace_id', ws).order('created_at', { ascending: false }).limit(5),
    supabase.from('moderation_logs').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).gte('created_at', weekAgo),
    supabase.from('scheduled_messages').select('id, scheduled_for, status, message_text').eq('workspace_id', ws).in('status', ['scheduled', 'failed']).order('scheduled_for', { ascending: true }).limit(5),
    supabase.from('broadcast_campaigns').select('id, name, status, sent_count, failed_count, total_recipients, created_at').eq('workspace_id', ws).order('created_at', { ascending: false }).limit(5),
    supabase.from('bot_webhooks').select('bot_id, status, last_received_at, last_error').eq('workspace_id', ws),
    supabase.from('subscription_usage').select('bots_count, chats_count, messages_sent_this_month, jobs_this_month, period_start').eq('workspace_id', ws).maybeSingle(),
    supabase.from('workspace_members').select('id', { count: 'exact', head: true }).eq('workspace_id', ws),
    supabase.from('job_queue').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).eq('status', 'queued'),
    supabase.from('job_queue').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).eq('status', 'running'),
    supabase.from('job_queue').select('id', { count: 'exact', head: true }).eq('workspace_id', ws).eq('status', 'dead'),
    supabase.from('job_queue').select('updated_at').eq('workspace_id', ws).in('status', ['succeeded', 'dead']).order('updated_at', { ascending: false }).limit(1).maybeSingle(),
  ]);

  const queryError = [botsRes.error, chatsRes.error, permissionsRes.error].find(Boolean);
  if (queryError) {
    return (
      <div>
        <PageHeader title="Dashboard" />
        <Alert tone="red">Dashboard data could not be loaded from the database. Check the Supabase connection and migrations, then reload.</Alert>
      </div>
    );
  }

  const bots = (botsRes.data ?? []) as BotRow[];
  const chats = (chatsRes.data ?? []) as ChatRow[];
  const permissions = (permissionsRes.data ?? []) as PermissionRow[];
  const activity = (activityRes.data ?? []) as ActivityRow[];
  const modLogs = (modLogsRes.data ?? []) as ModerationLogRow[];
  const scheduled = (scheduledRes.data ?? []) as ScheduledRow[];
  const campaigns = (campaignsRes.data ?? []) as CampaignRow[];
  const webhooks = (webhooksRes.data ?? []) as WebhookRow[];
  const usage = (usageRes.data as UsageRow | null) ?? null;
  const permissionByChat = new Map(permissions.map((p) => [p.chat_id, p]));
  const webhookByBot = new Map(webhooks.map((w) => [w.bot_id, w]));

  const connectedChats = chats.filter((c) => c.status === 'connected');
  const chatsWithoutAdmin = connectedChats.filter((c) => !permissionByChat.get(c.id)?.is_admin);
  const botsInError = bots.filter((b) => b.status === 'error');
  const lastWorkerRun = (jobsLastRes.data as { updated_at: string } | null)?.updated_at ?? null;

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description={`Live overview for "${ctx.workspace.name}". Every number comes from your workspace database and Telegram responses.`}
      />

      {bots.length === 0 ? (
        <div className="mb-6">
          <Alert tone="blue">
            Start by connecting a Telegram bot. <Link href="/bots">Go to Bots</Link> to add a token from @BotFather.
          </Alert>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <Stat label="Bots" value={bots.length} hint={`${bots.filter((b) => b.status === 'active').length} active`} />
        <Stat label="Connected chats" value={connectedChats.length} hint={`${chats.length} total linked`} />
        <Stat label="Workspace members" value={membersRes.count ?? 0} />
        <Stat label="Moderation actions (7 days)" value={modCountRes.count ?? 0} />
        <Stat label="Queued jobs" value={jobsQueuedRes.count ?? 0} hint={`${jobsRunningRes.count ?? 0} running, ${jobsDeadRes.count ?? 0} dead`} />
        <Stat label="Messages sent this month" value={usage?.messages_sent_this_month ?? 0} />
        <Stat label="Jobs this month" value={usage?.jobs_this_month ?? 0} />
        <Stat label="Worker last activity" value={lastWorkerRun ? formatRelative(lastWorkerRun) : 'Never'} hint="Updates when /api/jobs/process runs" />
      </div>

      {botsInError.length > 0 ? (
        <div className="mt-4">
          <Alert tone="red">
            {botsInError.length} bot(s) failed verification: {botsInError.map((b) => b.name).join(', ')}. <Link href="/bots">Review bots</Link>
          </Alert>
        </div>
      ) : null}
      {chatsWithoutAdmin.length > 0 ? (
        <div className="mt-4">
          <Alert tone="amber">
            {chatsWithoutAdmin.length} connected chat(s) do not have the bot as administrator, so management actions are disabled:{' '}
            {chatsWithoutAdmin.map((c) => c.title).join(', ')}.
          </Alert>
        </div>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Bot health" description="Verification status and webhook health from Telegram." action={<Link href="/bots" className="text-sm">Manage</Link>} />
          <CardBody>
            {bots.length === 0 ? (
              <EmptyState title="No bots connected" description="Connect a bot to see its health here." />
            ) : (
              <ul className="divide-y divide-slate-100">
                {bots.map((bot) => {
                  const webhook = webhookByBot.get(bot.id);
                  return (
                    <li key={bot.id} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <Link href={`/bots/${bot.id}`} className="font-medium">
                          {bot.name} {bot.username ? <span className="text-slate-500">@{bot.username}</span> : null}
                        </Link>
                        <p className="text-xs text-slate-500">
                          Verified {bot.last_verified_at ? formatRelative(bot.last_verified_at) : 'never'}
                          {webhook?.last_received_at ? ` · Webhook event ${formatRelative(webhook.last_received_at)}` : ' · No webhook events yet'}
                        </p>
                        {bot.last_error ? <p className="text-xs text-red-700">{bot.last_error}</p> : null}
                      </div>
                      <div className="flex gap-1">
                        <Badge tone={statusTone(bot.status)}>{bot.status}</Badge>
                        <Badge tone={webhook?.status === 'active' ? 'green' : 'slate'}>webhook: {webhook?.status ?? 'not set'}</Badge>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Connected chats" description="Groups, supergroups and channels linked to this workspace." action={<Link href="/chats" className="text-sm">Manage</Link>} />
          <CardBody>
            {chats.length === 0 ? (
              <EmptyState title="No chats connected" description="Add your bot to a group or channel, then connect it from the Chats page." />
            ) : (
              <ul className="divide-y divide-slate-100">
                {chats.map((chat) => {
                  const perm = permissionByChat.get(chat.id);
                  return (
                    <li key={chat.id} className="flex items-center justify-between gap-2 py-2">
                      <div className="min-w-0">
                        <Link href={`/chats/${chat.id}`} className="font-medium">
                          {chat.title}
                        </Link>
                        <p className="text-xs text-slate-500">
                          {chat.type}
                          {chat.member_count !== null ? ` · ${chat.member_count} members` : ' · member count unavailable'} · synced{' '}
                          {chat.last_synced_at ? formatRelative(chat.last_synced_at) : 'never'}
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <Badge tone={statusTone(chat.status)}>{chat.status}</Badge>
                        <Badge tone={perm?.is_admin ? 'green' : 'red'}>{perm?.is_admin ? 'admin' : 'not admin'}</Badge>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Scheduled messages" description="Upcoming and failed scheduled messages." action={<Link href="/schedule" className="text-sm">Schedule</Link>} />
          <CardBody>
            {scheduled.length === 0 ? (
              <EmptyState title="Nothing scheduled" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {scheduled.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm text-slate-800">{truncate(item.message_text, 70)}</p>
                      <p className="text-xs text-slate-500">{formatDateTime(item.scheduled_for)}</p>
                    </div>
                    <Badge tone={statusTone(item.status)}>{item.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Broadcasts" description="Recent campaigns and delivery results." action={<Link href="/broadcasts" className="text-sm">Broadcasts</Link>} />
          <CardBody>
            {campaigns.length === 0 ? (
              <EmptyState title="No broadcasts yet" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {campaigns.map((campaign) => (
                  <li key={campaign.id} className="flex items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <Link href={`/broadcasts/${campaign.id}`} className="font-medium">
                        {campaign.name}
                      </Link>
                      <p className="text-xs text-slate-500">
                        {campaign.sent_count} delivered · {campaign.failed_count} failed · {campaign.total_recipients} total
                      </p>
                    </div>
                    <Badge tone={statusTone(campaign.status)}>{campaign.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Recent moderation" description="Latest automatic and manual moderation outcomes." />
          <CardBody>
            {modLogs.length === 0 ? (
              <EmptyState title="No moderation activity yet" description="Enable rules in Moderation and register bot webhooks to receive events." />
            ) : (
              <ul className="divide-y divide-slate-100">
                {modLogs.map((log) => (
                  <li key={log.id} className="py-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm text-slate-800">
                        <span className="font-medium">{log.action}</span> via {log.rule}
                      </p>
                      <Badge tone={log.outcome === 'executed' ? 'green' : log.outcome === 'failed' ? 'red' : 'slate'}>{log.outcome}</Badge>
                    </div>
                    {log.detail ? <p className="text-xs text-slate-500">{log.detail}</p> : null}
                    <p className="text-xs text-slate-400">{formatDateTime(log.created_at)}</p>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Recent activity" description="Owner-visible audit history for this workspace." action={<Link href="/settings" className="text-sm">Details</Link>} />
          <CardBody>
            {activity.length === 0 ? (
              <EmptyState title="No activity recorded yet" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {activity.map((entry) => (
                  <li key={entry.id} className="py-2">
                    <p className="text-sm text-slate-800">{entry.summary}</p>
                    <p className="text-xs text-slate-400">{formatRelative(entry.created_at)}</p>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Workspace usage" description="Measured counters for this workspace. Provider-side limits are shown in the settings page and documentation." />
        <CardBody>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-slate-500">Bots (counter)</dt>
              <dd className="font-medium">{usage?.bots_count ?? bots.length}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Chats (counter)</dt>
              <dd className="font-medium">{usage?.chats_count ?? chats.length}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Messages sent (this period)</dt>
              <dd className="font-medium">{usage?.messages_sent_this_month ?? 0}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Usage period start</dt>
              <dd className="font-medium">{usage?.period_start ?? '—'}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-slate-500">
            Database size, storage and egress are measured by Supabase, not by this app. Check the Supabase dashboard for those metrics.
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
