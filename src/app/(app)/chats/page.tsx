import Link from 'next/link';
import { requireWorkspace } from '@/lib/auth';
import { can } from '@/lib/roles';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Select, statusTone } from '@/components/ui';
import { connectChatAction } from '@/app/actions/chats';
import { toRights, type ChatPermissionRow } from '@/lib/feature-status';
import { RIGHT_LABELS, type RightKey } from '@/lib/telegram/permissions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Chats' };

interface BotRow {
  id: string;
  name: string;
  username: string | null;
  status: string;
}

interface ChatRow {
  id: string;
  title: string;
  type: string;
  username: string | null;
  status: string;
  member_count: number | null;
  last_synced_at: string | null;
  telegram_bots: { name: string; username: string | null } | Array<{ name: string; username: string | null }> | null;
  chat_permissions: ChatPermissionRow | ChatPermissionRow[] | null;
}

const KEY_RIGHTS: RightKey[] = ['canDeleteMessages', 'canRestrictMembers', 'canInviteUsers', 'canPinMessages', 'canChangeInfo', 'canPostMessages'];

export default async function ChatsPage() {
  const ctx = await requireWorkspace('/chats');
  const [{ data: botsData }, { data: chatsData, error: chatsError }] = await Promise.all([
    ctx.supabase.from('telegram_bots').select('id, name, username, status').eq('workspace_id', ctx.workspace.id).order('name'),
    ctx.supabase
      .from('telegram_chats')
      .select(
        'id, title, type, username, status, member_count, last_synced_at, telegram_bots(name, username), chat_permissions(is_admin, can_delete_messages, can_restrict_members, can_pin_messages, can_change_info, can_invite_users, can_post_messages, can_edit_messages, can_manage_chat, can_promote_members, can_manage_video_chats, can_manage_topics)',
      )
      .eq('workspace_id', ctx.workspace.id)
      .order('created_at', { ascending: false }),
  ]);
  const bots = (botsData ?? []) as BotRow[];
  const chats = ((chatsData ?? []) as ChatRow[]).map((chat) => ({
    ...chat,
    bot: Array.isArray(chat.telegram_bots) ? chat.telegram_bots[0] ?? null : chat.telegram_bots,
    permissions: Array.isArray(chat.chat_permissions) ? chat.chat_permissions[0] ?? null : chat.chat_permissions,
  }));
  const canConnect = can(ctx.role, 'chats:connect');
  const activeBots = bots.filter((bot) => bot.status === 'active');

  return (
    <div>
      <PageHeader title="Chats" description="Groups, supergroups and channels where your bot is a member. TLManager only manages chats that the bot can already access." />

      {chatsError ? <Alert tone="red">Chats could not be loaded.</Alert> : null}

      {canConnect ? (
        <Card className="mb-6">
          <CardHeader
            title="Connect a chat"
            description="Add the bot to the group or channel in Telegram first. Then enter the chat ID (for example -1001234567890) or public @username."
          />
          <CardBody>
            {activeBots.length === 0 ? (
              <Alert tone="amber">
                Connect an active bot first on the <Link href="/bots">Bots</Link> page.
              </Alert>
            ) : (
              <ActionForm action={connectChatAction} className="grid gap-3 sm:grid-cols-3 sm:items-end">
                <Field label="Bot" htmlFor="bot_id">
                  <Select id="bot_id" name="bot_id" required>
                    {activeBots.map((bot) => (
                      <option key={bot.id} value={bot.id}>
                        {bot.name} {bot.username ? `(@${bot.username})` : ''}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Chat ID or @username" htmlFor="chat_ref" hint="Forward a message from the chat to @userinfobot to find its ID.">
                  <Input id="chat_ref" name="chat_ref" required placeholder="-1001234567890 or @mychannel" />
                </Field>
                <div>
                  <SubmitButton className="w-full">Connect chat</SubmitButton>
                </div>
              </ActionForm>
            )}
          </CardBody>
        </Card>
      ) : (
        <Alert tone="amber">Your role ({ctx.role}) cannot connect or remove chats.</Alert>
      )}

      {chats.length === 0 ? (
        <EmptyState title="No chats connected" description="Connect a bot, add it to a Telegram group or channel as administrator, then connect the chat here." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {chats.map((chat) => {
            const rights = toRights(chat.permissions);
            const missing = KEY_RIGHTS.filter((key) => !rights[key]);
            return (
              <Card key={chat.id}>
                <CardHeader
                  title={
                    <span className="flex flex-wrap items-center gap-2">
                      <Link href={`/chats/${chat.id}`}>{chat.title}</Link>
                      <Badge tone="slate">{chat.type}</Badge>
                      <Badge tone={statusTone(chat.status)}>{chat.status}</Badge>
                    </span>
                  }
                  description={
                    <>
                      {chat.bot ? `Bot: ${chat.bot.name}${chat.bot.username ? ` (@${chat.bot.username})` : ''}` : 'Bot: unknown'}
                      {chat.username ? ` · @${chat.username}` : ''}
                      {chat.member_count !== null ? ` · ${chat.member_count} members` : ''}
                    </>
                  }
                />
                <CardBody>
                  <div className="mb-2 flex items-center gap-2">
                    <Badge tone={rights.isAdmin ? 'green' : 'red'}>{rights.isAdmin ? 'Bot is administrator' : 'Bot is not administrator'}</Badge>
                    {rights.isAdmin && missing.length === 0 ? <Badge tone="green">All key permissions granted</Badge> : null}
                  </div>
                  {missing.length > 0 ? (
                    <p className="text-sm text-slate-600">
                      Missing permissions: {missing.map((key) => RIGHT_LABELS[key]).join(', ')}. Actions that need them are disabled.
                    </p>
                  ) : (
                    <p className="text-sm text-slate-600">All key management permissions are available.</p>
                  )}
                  <div className="mt-3">
                    <Link href={`/chats/${chat.id}`} className="text-sm font-medium">
                      Open chat controls →
                    </Link>
                  </div>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
