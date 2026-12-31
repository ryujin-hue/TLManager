import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireWorkspace } from '@/lib/auth';
import { can } from '@/lib/roles';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { Alert, Badge, Card, CardBody, CardHeader, DataTable, EmptyState, Input, PageHeader, Textarea, Td, Th, statusTone } from '@/components/ui';
import {
  banMemberAction,
  decideJoinRequestAction,
  deleteMessageAction,
  pinMessageAction,
  refreshChatAction,
  removeChatAction,
  restoreMemberAction,
  restrictMemberAction,
  unbanMemberAction,
  unpinMessageAction,
  updateChatInfoAction,
} from '@/app/actions/chats';
import { issueWarningAction } from '@/app/actions/moderation';
import { toRights, type ChatPermissionRow } from '@/lib/feature-status';
import { RIGHT_LABELS, type RightKey } from '@/lib/telegram/permissions';
import { formatDateTime, formatRelative } from '@/lib/utils';

export const dynamic = 'force-dynamic';

interface ChatRow {
  id: string;
  workspace_id: string;
  bot_id: string;
  telegram_chat_id: number;
  title: string;
  type: 'group' | 'supergroup' | 'channel';
  username: string | null;
  description: string | null;
  member_count: number | null;
  status: string;
  connected_at: string;
  last_synced_at: string | null;
  telegram_bots: { id: string; name: string; username: string | null } | Array<{ id: string; name: string; username: string | null }> | null;
  chat_permissions: ChatPermissionRow | ChatPermissionRow[] | null;
}

interface MemberRow {
  id: string;
  telegram_user_id: number;
  username: string | null;
  first_name: string | null;
  status: string | null;
}

interface JoinRequestRow {
  id: string;
  telegram_user_id: number;
  username: string | null;
  first_name: string | null;
  bio: string | null;
  created_at: string;
}

interface ModLogRow {
  id: string;
  rule: string;
  action: string;
  outcome: string;
  detail: string | null;
  telegram_user_id: number | null;
  created_at: string;
}

const PERMISSION_KEYS: RightKey[] = [
  'isAdmin',
  'canManageChat',
  'canDeleteMessages',
  'canRestrictMembers',
  'canPromoteMembers',
  'canChangeInfo',
  'canInviteUsers',
  'canPinMessages',
  'canPostMessages',
  'canEditMessages',
  'canManageVideoChats',
  'canManageTopics',
];

export default async function ChatDetailPage({ params }: { params: Promise<{ chatId: string }> }) {
  const { chatId } = await params;
  const ctx = await requireWorkspace('/chats');
  const ws = ctx.workspace.id;

  const [{ data: chatData }, { data: adminsData }, { data: requestsData }, { data: logsData }] = await Promise.all([
    ctx.supabase
      .from('telegram_chats')
      .select(
        'id, workspace_id, bot_id, telegram_chat_id, title, type, username, description, member_count, status, connected_at, last_synced_at, telegram_bots(id, name, username), chat_permissions(is_admin, can_delete_messages, can_restrict_members, can_pin_messages, can_change_info, can_invite_users, can_post_messages, can_edit_messages, can_manage_chat, can_promote_members, can_manage_video_chats, can_manage_topics)',
      )
      .eq('id', chatId)
      .eq('workspace_id', ws)
      .maybeSingle(),
    ctx.supabase
      .from('chat_members')
      .select('id, telegram_user_id, username, first_name, status')
      .eq('chat_id', chatId)
      .eq('workspace_id', ws)
      .eq('is_admin', true)
      .order('first_name'),
    ctx.supabase
      .from('join_requests')
      .select('id, telegram_user_id, username, first_name, bio, created_at')
      .eq('chat_id', chatId)
      .eq('workspace_id', ws)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(50),
    ctx.supabase
      .from('moderation_logs')
      .select('id, rule, action, outcome, detail, telegram_user_id, created_at')
      .eq('chat_id', chatId)
      .eq('workspace_id', ws)
      .order('created_at', { ascending: false })
      .limit(15),
  ]);

  const rawChat = chatData as ChatRow | null;
  if (!rawChat) notFound();
  const bot = Array.isArray(rawChat.telegram_bots) ? rawChat.telegram_bots[0] ?? null : rawChat.telegram_bots;
  const permRow = Array.isArray(rawChat.chat_permissions) ? rawChat.chat_permissions[0] ?? null : rawChat.chat_permissions;
  const rights = toRights(permRow);
  const admins = (adminsData ?? []) as MemberRow[];
  const joinRequests = (requestsData ?? []) as JoinRequestRow[];
  const logs = (logsData ?? []) as ModLogRow[];

  const canOperate = can(ctx.role, 'chats:operate');
  const canConfigure = can(ctx.role, 'chats:connect');
  const isChannel = rawChat.type === 'channel';
  const isGroup = !isChannel;
  const canPin = rights.canPinMessages || (isChannel && (rights.canPostMessages || rights.canEditMessages));
  const unavailableNote = 'Disabled: grant the bot this administrator permission in Telegram, then refresh.';

  return (
    <div>
      <PageHeader
        title={rawChat.title}
        description={`${rawChat.type} · Telegram ID ${rawChat.telegram_chat_id}${rawChat.username ? ` · @${rawChat.username}` : ''}`}
        actions={
          <>
            <Link href="/chats" className="text-sm">
              ← All chats
            </Link>
            <Link href={`/moderation?chat=${rawChat.id}`} className="text-sm font-medium">
              Moderation settings
            </Link>
          </>
        }
      />

      {rawChat.status !== 'connected' ? (
        <div className="mb-4">
          <Alert tone="red">
            This chat is disconnected. The bot may have been removed in Telegram. Add the bot back, then press “Refresh from Telegram”.
          </Alert>
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap gap-2">
        <ActionForm action={refreshChatAction}>
          <input type="hidden" name="chat_id" value={rawChat.id} />
          <SubmitButton variant="secondary">Refresh from Telegram</SubmitButton>
        </ActionForm>
      </div>

      {canConfigure ? (
        <Card className="mb-6 border-red-200">
          <CardHeader title="Remove chat from TLManager" description="The bot stays in the Telegram chat. Rules, requests, schedules and logs for this chat are deleted." />
          <CardBody>
            <ActionForm action={removeChatAction} className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <input type="hidden" name="chat_id" value={rawChat.id} />
              <div className="flex-1">
                <label htmlFor="remove_chat_confirmation" className="text-sm font-medium text-slate-800">
                  Type REMOVE to confirm
                </label>
                <Input id="remove_chat_confirmation" name="confirmation" placeholder="REMOVE" autoComplete="off" required />
              </div>
              <SubmitButton variant="danger">Remove chat</SubmitButton>
            </ActionForm>
          </CardBody>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Details" />
          <CardBody>
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Status</dt>
                <dd>
                  <Badge tone={statusTone(rawChat.status)}>{rawChat.status}</Badge>
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Bot</dt>
                <dd>{bot ? <Link href={`/bots/${bot.id}`}>{bot.name}</Link> : 'unknown'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Bot admin</dt>
                <dd>
                  <Badge tone={rights.isAdmin ? 'green' : 'red'}>{rights.isAdmin ? 'yes' : 'no'}</Badge>
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Members</dt>
                <dd>{rawChat.member_count !== null ? rawChat.member_count : 'not exposed'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Connected</dt>
                <dd>{formatDateTime(rawChat.connected_at)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Last synced</dt>
                <dd>{rawChat.last_synced_at ? formatRelative(rawChat.last_synced_at) : 'never'}</dd>
              </div>
            </dl>
            {rawChat.description ? (
              <div className="mt-3 rounded-md bg-slate-50 p-2 text-sm text-slate-700">
                <p className="text-xs font-medium text-slate-500">Description</p>
                {rawChat.description}
              </div>
            ) : null}
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Bot permissions" description="Snapshot from Telegram getChatMember. Refresh to verify the current rights." />
          <CardBody>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
              {PERMISSION_KEYS.map((key) => (
                <p key={key} className="flex items-center justify-between gap-2">
                  <span className="text-slate-600">{RIGHT_LABELS[key]}</span>
                  <Badge tone={rights[key] ? 'green' : 'slate'}>{rights[key] ? 'yes' : 'no'}</Badge>
                </p>
              ))}
            </div>
            {!rights.isAdmin ? (
              <div className="mt-3">
                <Alert tone="amber">
                  The bot is not an administrator in this chat. Grant administrator rights in Telegram, then refresh. Group and channel management actions stay
                  disabled until then.
                </Alert>
              </div>
            ) : null}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader
          title="Chat controls"
          description={
            isChannel
              ? 'Channel actions are enabled only when Telegram reports the required bot rights.'
              : 'Group actions are verified against live Telegram rights before every call.'
          }
        />
        <CardBody>
          {!canOperate ? <Alert tone="amber">Your role ({ctx.role}) cannot run chat operations.</Alert> : null}
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-2 rounded-lg border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-900">Ban a member</h3>
              <p className="text-xs text-slate-500">Works in groups, supergroups and channels. Requires “Restrict members”.</p>
              <ActionForm action={banMemberAction} confirmMessage={`Ban this user from "${rawChat.title}"?`} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <input type="hidden" name="chat_id" value={rawChat.id} />
                <div className="flex-1">
                  <label htmlFor="ban_user_id" className="sr-only">
                    Telegram user ID
                  </label>
                  <Input id="ban_user_id" name="user_id" inputMode="numeric" placeholder="Telegram user ID (numeric)" required />
                </div>
                <SubmitButton variant="danger" disabled={!canOperate || !rights.canRestrictMembers} title={rights.canRestrictMembers ? undefined : unavailableNote}>
                  Ban
                </SubmitButton>
              </ActionForm>
              {!rights.canRestrictMembers ? <p className="text-xs text-amber-700">{unavailableNote}</p> : null}
            </div>

            <div className="space-y-2 rounded-lg border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-900">Unban a member</h3>
              <p className="text-xs text-slate-500">Lets a banned user join again. Requires “Restrict members”.</p>
              <ActionForm action={unbanMemberAction} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <input type="hidden" name="chat_id" value={rawChat.id} />
                <div className="flex-1">
                  <label htmlFor="unban_user_id" className="sr-only">
                    Telegram user ID
                  </label>
                  <Input id="unban_user_id" name="user_id" inputMode="numeric" placeholder="Telegram user ID (numeric)" required />
                </div>
                <SubmitButton variant="secondary" disabled={!canOperate || !rights.canRestrictMembers} title={rights.canRestrictMembers ? undefined : unavailableNote}>
                  Unban
                </SubmitButton>
              </ActionForm>
            </div>

            {isGroup ? (
              <>
                <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                  <h3 className="text-sm font-semibold text-slate-900">Mute a member</h3>
                  <p className="text-xs text-slate-500">Restricts sending messages for a limited time. Groups and supergroups only.</p>
                  <ActionForm action={restrictMemberAction} className="grid gap-2 sm:grid-cols-[1fr_120px_auto] sm:items-end">
                    <input type="hidden" name="chat_id" value={rawChat.id} />
                    <div>
                      <label htmlFor="mute_user_id" className="sr-only">
                        Telegram user ID
                      </label>
                      <Input id="mute_user_id" name="user_id" inputMode="numeric" placeholder="Telegram user ID" required />
                    </div>
                    <div>
                      <label htmlFor="mute_minutes" className="sr-only">
                        Minutes
                      </label>
                      <Input id="mute_minutes" name="minutes" type="number" min={1} max={43200} defaultValue={60} required />
                    </div>
                    <SubmitButton variant="secondary" disabled={!canOperate || !rights.canRestrictMembers} title={rights.canRestrictMembers ? undefined : unavailableNote}>
                      Mute (min)
                    </SubmitButton>
                  </ActionForm>
                </div>

                <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                  <h3 className="text-sm font-semibold text-slate-900">Restore member permissions</h3>
                  <p className="text-xs text-slate-500">Lifts restrictions and gives standard send permissions back.</p>
                  <ActionForm action={restoreMemberAction} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <input type="hidden" name="chat_id" value={rawChat.id} />
                    <div className="flex-1">
                      <label htmlFor="restore_user_id" className="sr-only">
                        Telegram user ID
                      </label>
                      <Input id="restore_user_id" name="user_id" inputMode="numeric" placeholder="Telegram user ID" required />
                    </div>
                    <SubmitButton variant="secondary" disabled={!canOperate || !rights.canRestrictMembers} title={rights.canRestrictMembers ? undefined : unavailableNote}>
                      Restore
                    </SubmitButton>
                  </ActionForm>
                </div>

                <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                  <h3 className="text-sm font-semibold text-slate-900">Issue a manual warning</h3>
                  <p className="text-xs text-slate-500">The bot posts a warning and records it in the warning history.</p>
                  <ActionForm action={issueWarningAction} className="space-y-2">
                    <input type="hidden" name="chat_id" value={rawChat.id} />
                    <div className="grid gap-2 sm:grid-cols-[1fr_1fr]">
                      <div>
                        <label htmlFor="warn_user_id" className="sr-only">
                          Telegram user ID
                        </label>
                        <Input id="warn_user_id" name="user_id" inputMode="numeric" placeholder="Telegram user ID" required />
                      </div>
                      <div>
                        <label htmlFor="warn_reason" className="sr-only">
                          Reason
                        </label>
                        <Input id="warn_reason" name="reason" placeholder="Reason" required maxLength={300} />
                      </div>
                    </div>
                    <SubmitButton variant="secondary" disabled={!canOperate}>
                      Send warning
                    </SubmitButton>
                  </ActionForm>
                </div>

                <div className="space-y-2 rounded-lg border border-slate-200 p-3 sm:col-span-2">
                  <h3 className="text-sm font-semibold text-slate-900">Slow mode</h3>
                  <Alert tone="blue">
                    Telegram&apos;s Bot API has no method to change slow mode, so TLManager does not offer a control for it. Change slow mode in the Telegram app.
                  </Alert>
                </div>
              </>
            ) : null}

            <div className="space-y-2 rounded-lg border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-900">Pin a message</h3>
              <p className="text-xs text-slate-500">Requires pin rights (or post rights in channels).</p>
              <ActionForm action={pinMessageAction} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <input type="hidden" name="chat_id" value={rawChat.id} />
                <div className="flex-1">
                  <label htmlFor="pin_message_id" className="sr-only">
                    Message ID
                  </label>
                  <Input id="pin_message_id" name="message_id" inputMode="numeric" placeholder="Message ID" required />
                </div>
                <SubmitButton variant="secondary" disabled={!canOperate || !canPin} title={canPin ? undefined : unavailableNote}>
                  Pin
                </SubmitButton>
              </ActionForm>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-900">Unpin a message</h3>
              <ActionForm action={unpinMessageAction} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <input type="hidden" name="chat_id" value={rawChat.id} />
                <div className="flex-1">
                  <label htmlFor="unpin_message_id" className="sr-only">
                    Message ID
                  </label>
                  <Input id="unpin_message_id" name="message_id" inputMode="numeric" placeholder="Message ID" required />
                </div>
                <SubmitButton variant="secondary" disabled={!canOperate || !canPin} title={canPin ? undefined : unavailableNote}>
                  Unpin
                </SubmitButton>
              </ActionForm>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-900">Delete a message</h3>
              <p className="text-xs text-slate-500">Requires “Delete messages”. Bots can always delete their own recent messages.</p>
              <ActionForm action={deleteMessageAction} confirmMessage="Delete this message in Telegram?" className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <input type="hidden" name="chat_id" value={rawChat.id} />
                <div className="flex-1">
                  <label htmlFor="delete_message_id" className="sr-only">
                    Message ID
                  </label>
                  <Input id="delete_message_id" name="message_id" inputMode="numeric" placeholder="Message ID" required />
                </div>
                <SubmitButton variant="danger" disabled={!canOperate || !rights.canDeleteMessages} title={rights.canDeleteMessages ? undefined : unavailableNote}>
                  Delete
                </SubmitButton>
              </ActionForm>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-900">Edit title and description</h3>
              <p className="text-xs text-slate-500">Requires “Change chat info”. Leave the description empty to keep it unchanged.</p>
              <ActionForm action={updateChatInfoAction} className="space-y-2">
                <input type="hidden" name="chat_id" value={rawChat.id} />
                <div>
                  <label htmlFor="chat_title" className="sr-only">
                    Title
                  </label>
                  <Input id="chat_title" name="title" defaultValue={rawChat.title} maxLength={128} required />
                </div>
                <div>
                  <label htmlFor="chat_description" className="sr-only">
                    Description
                  </label>
                  <Textarea id="chat_description" name="description" defaultValue={rawChat.description ?? ''} maxLength={255} placeholder="Description (optional)" />
                </div>
                <SubmitButton variant="secondary" disabled={!canOperate || !rights.canChangeInfo} title={rights.canChangeInfo ? undefined : unavailableNote}>
                  Save chat info
                </SubmitButton>
              </ActionForm>
            </div>
          </div>
        </CardBody>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Pending join requests" description="Join requests arrive through the bot webhook. Review them here." />
          <CardBody>
            {joinRequests.length === 0 ? (
              <EmptyState title="No pending join requests" description={isGroup && rawChat.type === 'group' ? 'Join requests apply to supergroups and channels.' : undefined} />
            ) : (
              <ul className="divide-y divide-slate-100">
                {joinRequests.map((request) => (
                  <li key={request.id} className="space-y-1 py-3">
                    <p className="text-sm font-medium text-slate-900">
                      {request.first_name ?? 'User'} {request.username ? <span className="text-slate-500">@{request.username}</span> : null}
                    </p>
                    <p className="text-xs text-slate-500">
                      User ID {request.telegram_user_id} · requested {formatRelative(request.created_at)}
                    </p>
                    {request.bio ? <p className="text-xs text-slate-600">{request.bio}</p> : null}
                    {canOperate ? (
                      <div className="flex flex-wrap gap-2 pt-1">
                        <ActionForm action={decideJoinRequestAction}>
                          <input type="hidden" name="request_id" value={request.id} />
                          <input type="hidden" name="decision" value="approve" />
                          <SubmitButton variant="primary" disabled={!rights.canInviteUsers} title={rights.canInviteUsers ? undefined : unavailableNote}>
                            Approve
                          </SubmitButton>
                        </ActionForm>
                        <ActionForm action={decideJoinRequestAction} confirmMessage="Decline this join request?">
                          <input type="hidden" name="request_id" value={request.id} />
                          <input type="hidden" name="decision" value="decline" />
                          <SubmitButton variant="danger" disabled={!rights.canInviteUsers} title={rights.canInviteUsers ? undefined : unavailableNote}>
                            Decline
                          </SubmitButton>
                        </ActionForm>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Administrators" description="Collected from Telegram getChatAdministrators. Telegram does not expose full member lists to bots." />
          <CardBody>
            {admins.length === 0 ? (
              <EmptyState title="No administrator data collected" description="Refresh the chat after granting permissions, or Telegram did not expose the administrator list." />
            ) : (
              <ul className="divide-y divide-slate-100">
                {admins.map((admin) => (
                  <li key={admin.id} className="flex items-center justify-between py-2 text-sm">
                    <span>
                      {admin.first_name ?? 'Administrator'} {admin.username ? <span className="text-slate-500">@{admin.username}</span> : null}
                    </span>
                    <span className="text-xs text-slate-500">ID {admin.telegram_user_id}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Moderation history" description="Recent rule outcomes for this chat." action={<Link href={`/moderation?chat=${rawChat.id}`} className="text-sm">Edit rules</Link>} />
        <CardBody>
          {logs.length === 0 ? (
            <EmptyState title="No moderation actions yet" />
          ) : (
            <DataTable caption="Moderation history">
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Rule</Th>
                  <Th>Action</Th>
                  <Th>Outcome</Th>
                  <Th>User</Th>
                  <Th>Detail</Th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id}>
                    <Td className="whitespace-nowrap">{formatDateTime(log.created_at)}</Td>
                    <Td>{log.rule}</Td>
                    <Td>{log.action}</Td>
                    <Td>
                      <Badge tone={log.outcome === 'executed' ? 'green' : log.outcome === 'failed' ? 'red' : 'slate'}>{log.outcome}</Badge>
                    </Td>
                    <Td>{log.telegram_user_id ?? '—'}</Td>
                    <Td className="max-w-xs text-xs">{log.detail ?? '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
