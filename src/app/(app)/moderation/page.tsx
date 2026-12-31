import Link from 'next/link';
import { requireWorkspace } from '@/lib/auth';
import { can } from '@/lib/roles';
import { ActionForm, SubmitButton } from '@/components/action-form';
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Select, Textarea } from '@/components/ui';
import {
  addAutoReplyAction,
  addKeywordAction,
  deleteAutoReplyAction,
  deleteKeywordAction,
  issueWarningAction,
  saveModerationRulesAction,
  saveWelcomeSettingsAction,
} from '@/app/actions/moderation';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Moderation' };

interface ChatRow {
  id: string;
  title: string;
  type: string;
  status: string;
}

interface RulesRow {
  anti_spam_enabled: boolean;
  flood_enabled: boolean;
  flood_max_messages: number;
  flood_window_seconds: number;
  links_enabled: boolean;
  link_action: string;
  keywords_enabled: boolean;
  keyword_action: string;
  warn_threshold: number;
  warn_action: string;
  mute_duration_seconds: number;
}

interface KeywordRow {
  id: string;
  term: string;
  match_type: string;
  enabled: boolean;
}

interface WelcomeRow {
  welcome_enabled: boolean;
  welcome_text: string;
  goodbye_enabled: boolean;
  goodbye_text: string;
}

interface AutoReplyRow {
  id: string;
  trigger_text: string;
  match_type: string;
  reply_text: string;
  enabled: boolean;
}

const ACTION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'delete', label: 'Delete message' },
  { value: 'warn', label: 'Warn member' },
  { value: 'mute', label: 'Mute member' },
  { value: 'ban', label: 'Ban member' },
];

export default async function ModerationPage({ searchParams }: { searchParams: Promise<{ chat?: string }> }) {
  const params = await searchParams;
  const ctx = await requireWorkspace('/moderation');
  const canConfigure = can(ctx.role, 'moderation:configure');
  const canOperate = can(ctx.role, 'moderation:operate');

  const { data: chatsData } = await ctx.supabase
    .from('telegram_chats')
    .select('id, title, type, status')
    .eq('workspace_id', ctx.workspace.id)
    .order('title');
  const chats = (chatsData ?? []) as ChatRow[];
  const selected = chats.find((chat) => chat.id === params.chat) ?? chats[0] ?? null;

  if (!selected) {
    return (
      <div>
        <PageHeader title="Moderation" description="Configure automatic moderation rules per chat." />
        <EmptyState title="No chats connected" description="Connect a group or supergroup first, then come back to configure moderation." />
      </div>
    );
  }

  const [{ data: rulesData }, { data: keywordsData }, { data: welcomeData }, { data: repliesData }] = await Promise.all([
    ctx.supabase.from('moderation_rules').select('*').eq('chat_id', selected.id).eq('workspace_id', ctx.workspace.id).maybeSingle(),
    ctx.supabase.from('keyword_filters').select('id, term, match_type, enabled').eq('chat_id', selected.id).eq('workspace_id', ctx.workspace.id).order('term'),
    ctx.supabase
      .from('welcome_settings')
      .select('welcome_enabled, welcome_text, goodbye_enabled, goodbye_text')
      .eq('chat_id', selected.id)
      .eq('workspace_id', ctx.workspace.id)
      .maybeSingle(),
    ctx.supabase
      .from('automatic_replies')
      .select('id, trigger_text, match_type, reply_text, enabled')
      .eq('chat_id', selected.id)
      .eq('workspace_id', ctx.workspace.id)
      .order('created_at'),
  ]);

  const rules = (rulesData as RulesRow | null) ?? {
    anti_spam_enabled: false,
    flood_enabled: false,
    flood_max_messages: 8,
    flood_window_seconds: 30,
    links_enabled: false,
    link_action: 'delete',
    keywords_enabled: false,
    keyword_action: 'warn',
    warn_threshold: 3,
    warn_action: 'mute',
    mute_duration_seconds: 3600,
  };
  const keywords = (keywordsData ?? []) as KeywordRow[];
  const welcome = (welcomeData as WelcomeRow | null) ?? {
    welcome_enabled: false,
    welcome_text: '',
    goodbye_enabled: false,
    goodbye_text: '',
  };
  const replies = (repliesData ?? []) as AutoReplyRow[];
  const disabled = !canConfigure;

  return (
    <div>
      <PageHeader
        title="Moderation"
        description="Conservative defaults: every rule starts disabled. Rules run only for chats where the bot webhook is enabled and the bot has the needed rights."
      />

      <div className="mb-4">
        <label htmlFor="moderation-chat" className="text-sm font-medium text-slate-800">
          Chat
        </label>
        <div className="mt-1 flex flex-wrap gap-1">
          {chats.map((chat) => (
            <Link
              key={chat.id}
              href={`/moderation?chat=${chat.id}`}
              className={`rounded-full border px-3 py-1 text-sm ${
                chat.id === selected.id ? 'border-brand-500 bg-brand-50 text-brand-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
              aria-current={chat.id === selected.id ? 'page' : undefined}
            >
              {chat.title}
            </Link>
          ))}
        </div>
      </div>

      {!canConfigure ? <Alert tone="amber">Your role ({ctx.role}) can view moderation settings but cannot change them.</Alert> : null}
      {selected.type === 'channel' ? (
        <div className="mt-3">
          <Alert tone="blue">Automatic moderation applies to group and supergroup messages. Channel posts are not auto-moderated.</Alert>
        </div>
      ) : null}

      <Card className="mt-4">
        <CardHeader
          title="Automatic rules"
          description="Warnings add up over 30 days per member. When the threshold is reached, the escalation action runs."
          action={<Link href={`/chats/${selected.id}`} className="text-sm">Chat controls</Link>}
        />
        <CardBody>
          <ActionForm action={saveModerationRulesAction} className="space-y-4">
            <input type="hidden" name="chat_id" value={selected.id} />
            <fieldset disabled={disabled} className="space-y-4">
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="anti_spam_enabled" defaultChecked={rules.anti_spam_enabled} className="mt-1 h-4 w-4 rounded border-slate-300" />
                <span>
                  <span className="font-medium text-slate-900">Enable automatic moderation</span>
                  <span className="block text-xs text-slate-500">Master switch. No automatic action runs while this is off.</span>
                </span>
              </label>

              <div className="rounded-lg border border-slate-200 p-3">
                <label className="flex items-center gap-2 text-sm font-medium text-slate-900">
                  <input type="checkbox" name="flood_enabled" defaultChecked={rules.flood_enabled} className="h-4 w-4 rounded border-slate-300" />
                  Flood control
                </label>
                <p className="mt-1 text-xs text-slate-500">Mutes a member who sends more messages than allowed within the time window.</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <Field label="Max messages in window" htmlFor="flood_max_messages">
                    <Input id="flood_max_messages" name="flood_max_messages" type="number" min={2} max={100} defaultValue={rules.flood_max_messages} />
                  </Field>
                  <Field label="Window (seconds)" htmlFor="flood_window_seconds">
                    <Input id="flood_window_seconds" name="flood_window_seconds" type="number" min={5} max={600} defaultValue={rules.flood_window_seconds} />
                  </Field>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-3">
                <label className="flex items-center gap-2 text-sm font-medium text-slate-900">
                  <input type="checkbox" name="links_enabled" defaultChecked={rules.links_enabled} className="h-4 w-4 rounded border-slate-300" />
                  Link filter
                </label>
                <p className="mt-1 text-xs text-slate-500">Matches http(s) links, www addresses and t.me / telegram.me / telegram.dog links.</p>
                <div className="mt-2 max-w-xs">
                  <Field label="Action on links" htmlFor="link_action">
                    <Select id="link_action" name="link_action" defaultValue={rules.link_action}>
                      {ACTION_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-3">
                <label className="flex items-center gap-2 text-sm font-medium text-slate-900">
                  <input type="checkbox" name="keywords_enabled" defaultChecked={rules.keywords_enabled} className="h-4 w-4 rounded border-slate-300" />
                  Keyword filter
                </label>
                <p className="mt-1 text-xs text-slate-500">Uses the keyword list below for this chat.</p>
                <div className="mt-2 max-w-xs">
                  <Field label="Action on keywords" htmlFor="keyword_action">
                    <Select id="keyword_action" name="keyword_action" defaultValue={rules.keyword_action}>
                      {ACTION_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-3">
                <p className="text-sm font-medium text-slate-900">Warnings and escalation</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  <Field label="Warning threshold" htmlFor="warn_threshold">
                    <Input id="warn_threshold" name="warn_threshold" type="number" min={1} max={20} defaultValue={rules.warn_threshold} />
                  </Field>
                  <Field label="Action at threshold" htmlFor="warn_action">
                    <Select id="warn_action" name="warn_action" defaultValue={rules.warn_action}>
                      {ACTION_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Mute duration (seconds)" htmlFor="mute_duration_seconds">
                    <Input id="mute_duration_seconds" name="mute_duration_seconds" type="number" min={60} max={2592000} defaultValue={rules.mute_duration_seconds} />
                  </Field>
                </div>
              </div>

              <SubmitButton>Save rules</SubmitButton>
            </fieldset>
          </ActionForm>
            <p className="mt-2 text-xs text-slate-500">
              Automated moderation cannot detect every harmful message. Review the moderation log and use manual controls for edge cases.
            </p>
        </CardBody>
      </Card>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Keywords" description={`${keywords.length} keyword(s) for "${selected.title}".`} />
          <CardBody className="space-y-4">
            {keywords.length === 0 ? (
              <EmptyState title="No keywords yet" description="Add words or phrases to match with the keyword filter." />
            ) : (
              <ul className="divide-y divide-slate-100">
                {keywords.map((keyword) => (
                  <li key={keyword.id} className="flex items-center justify-between gap-2 py-2">
                    <span className="text-sm">
                      <span className="font-medium text-slate-900">{keyword.term}</span>{' '}
                      <Badge tone="slate">{keyword.match_type}</Badge>
                    </span>
                    {canConfigure ? (
                      <ActionForm action={deleteKeywordAction} confirmMessage={`Remove keyword "${keyword.term}"?`}>
                        <input type="hidden" name="keyword_id" value={keyword.id} />
                        <input type="hidden" name="chat_id" value={selected.id} />
                        <SubmitButton variant="ghost">Remove</SubmitButton>
                      </ActionForm>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {canConfigure ? (
              <ActionForm action={addKeywordAction} className="space-y-2 border-t border-slate-100 pt-3">
                <input type="hidden" name="chat_id" value={selected.id} />
                <div className="grid gap-2 sm:grid-cols-[1fr_140px]">
                  <div>
                    <label htmlFor="keyword_term" className="sr-only">
                      Keyword
                    </label>
                    <Input id="keyword_term" name="term" placeholder="Keyword or phrase" required maxLength={200} />
                  </div>
                  <div>
                    <label htmlFor="keyword_match" className="sr-only">
                      Match type
                    </label>
                    <Select id="keyword_match" name="match_type" defaultValue="contains">
                      <option value="contains">Contains</option>
                      <option value="word">Whole word</option>
                      <option value="exact">Exact message</option>
                    </Select>
                  </div>
                </div>
                <SubmitButton variant="secondary">Add keyword</SubmitButton>
              </ActionForm>
            ) : null}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Welcome and goodbye messages" description="Placeholders: {name}, {username}, {chat}. Requires the bot webhook to be enabled." />
          <CardBody>
            <ActionForm action={saveWelcomeSettingsAction} className="space-y-3">
              <input type="hidden" name="chat_id" value={selected.id} />
              <fieldset disabled={disabled} className="space-y-3">
                <label className="flex items-center gap-2 text-sm font-medium text-slate-900">
                  <input type="checkbox" name="welcome_enabled" defaultChecked={welcome.welcome_enabled} className="h-4 w-4 rounded border-slate-300" />
                  Send welcome message when a member joins
                </label>
                <div>
                  <label htmlFor="welcome_text" className="sr-only">
                    Welcome text
                  </label>
                  <Textarea id="welcome_text" name="welcome_text" defaultValue={welcome.welcome_text} maxLength={4096} placeholder="Welcome {name} to {chat}!" />
                </div>
                <label className="flex items-center gap-2 text-sm font-medium text-slate-900">
                  <input type="checkbox" name="goodbye_enabled" defaultChecked={welcome.goodbye_enabled} className="h-4 w-4 rounded border-slate-300" />
                  Send goodbye message when a member leaves
                </label>
                <div>
                  <label htmlFor="goodbye_text" className="sr-only">
                    Goodbye text
                  </label>
                  <Textarea id="goodbye_text" name="goodbye_text" defaultValue={welcome.goodbye_text} maxLength={4096} placeholder="Goodbye {name}." />
                </div>
                <SubmitButton>Save welcome settings</SubmitButton>
              </fieldset>
            </ActionForm>
          </CardBody>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader title="Automatic replies" description="The first matching enabled reply is sent once per message. Moderation actions suppress auto-replies for that message." />
        <CardBody className="space-y-4">
          {replies.length === 0 ? (
            <EmptyState title="No auto-replies yet" description="Add a trigger phrase and a reply. Placeholders: {name}, {username}, {chat}." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {replies.map((reply) => (
                <li key={reply.id} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm text-slate-900">
                      <span className="font-medium">{reply.trigger_text}</span> <Badge tone="slate">{reply.match_type}</Badge>{' '}
                      {!reply.enabled ? <Badge tone="amber">disabled</Badge> : null}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-xs text-slate-600">{reply.reply_text}</p>
                  </div>
                  {canConfigure ? (
                    <ActionForm action={deleteAutoReplyAction} confirmMessage="Remove this auto-reply?">
                      <input type="hidden" name="reply_id" value={reply.id} />
                      <input type="hidden" name="chat_id" value={selected.id} />
                      <SubmitButton variant="ghost">Remove</SubmitButton>
                    </ActionForm>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {canConfigure ? (
            <ActionForm action={addAutoReplyAction} className="space-y-2 border-t border-slate-100 pt-3">
              <input type="hidden" name="chat_id" value={selected.id} />
              <div className="grid gap-2 sm:grid-cols-[1fr_160px]">
                <div>
                  <label htmlFor="reply_trigger" className="sr-only">
                    Trigger text
                  </label>
                  <Input id="reply_trigger" name="trigger_text" placeholder="Trigger text (for example: rules)" required maxLength={200} />
                </div>
                <div>
                  <label htmlFor="reply_match" className="sr-only">
                    Match type
                  </label>
                  <Select id="reply_match" name="match_type" defaultValue="contains">
                    <option value="contains">Contains</option>
                    <option value="startswith">Starts with</option>
                    <option value="exact">Exact message</option>
                  </Select>
                </div>
              </div>
              <div>
                <label htmlFor="reply_text" className="sr-only">
                  Reply text
                </label>
                <Textarea id="reply_text" name="reply_text" placeholder="Reply text" required maxLength={4096} />
              </div>
              <SubmitButton variant="secondary">Add auto-reply</SubmitButton>
            </ActionForm>
          ) : null}
        </CardBody>
      </Card>

      {selected.type !== 'channel' && canOperate ? (
        <Card className="mt-6">
          <CardHeader title="Manual warning" description="Send a warning from the bot and add it to the member's 30-day warning history." />
          <CardBody>
            <ActionForm action={issueWarningAction} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <input type="hidden" name="chat_id" value={selected.id} />
              <div>
                <label htmlFor="manual_warn_user" className="text-sm font-medium text-slate-800">
                  Telegram user ID
                </label>
                <Input id="manual_warn_user" name="user_id" inputMode="numeric" placeholder="123456789" required />
              </div>
              <div>
                <label htmlFor="manual_warn_reason" className="text-sm font-medium text-slate-800">
                  Reason
                </label>
                <Input id="manual_warn_reason" name="reason" placeholder="Spam links" required maxLength={300} />
              </div>
              <SubmitButton variant="secondary">Warn member</SubmitButton>
            </ActionForm>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
