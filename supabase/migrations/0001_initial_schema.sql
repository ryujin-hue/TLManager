-- ===========================================================================
-- TLManager - initial schema, indexes, helper functions and Row Level Security
-- PostgreSQL / Supabase. Never uses Cloudflare D1.
-- ===========================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Generic updated_at trigger
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Profiles (linked to Supabase Auth users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Workspaces and membership
-- ---------------------------------------------------------------------------
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  owner_id uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index workspaces_owner_idx on public.workspaces(owner_id);

create table public.workspace_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'moderator', 'viewer')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);
create index workspace_members_user_idx on public.workspace_members(user_id);
create index workspace_members_workspace_idx on public.workspace_members(workspace_id);

-- Workspace-level administrators / moderators explicitly granted by the owner.
-- Mirrors non-owner roles in workspace_members and keeps grant metadata.
create table public.managed_admins (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('admin', 'moderator')),
  granted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Telegram bots (encrypted credentials; never stored in plaintext)
-- ---------------------------------------------------------------------------
create table public.telegram_bots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  username text,
  telegram_bot_id bigint not null,
  token_ciphertext text not null,
  token_iv text not null,
  token_tag text not null,
  status text not null default 'active' check (status in ('active', 'disabled', 'error')),
  last_verified_at timestamptz,
  last_error text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, telegram_bot_id)
);
create index telegram_bots_workspace_idx on public.telegram_bots(workspace_id);

create table public.bot_webhooks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  bot_id uuid not null references public.telegram_bots(id) on delete cascade,
  url text not null,
  secret_hash text not null,
  status text not null default 'active' check (status in ('active', 'inactive', 'error')),
  last_received_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bot_id)
);
create index bot_webhooks_workspace_idx on public.bot_webhooks(workspace_id);

-- ---------------------------------------------------------------------------
-- Telegram chats connected to a workspace through a bot
-- ---------------------------------------------------------------------------
create table public.telegram_chats (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  bot_id uuid not null references public.telegram_bots(id) on delete cascade,
  telegram_chat_id bigint not null,
  type text not null check (type in ('group', 'supergroup', 'channel')),
  title text not null,
  username text,
  description text,
  member_count integer,
  status text not null default 'connected' check (status in ('connected', 'disconnected')),
  connected_at timestamptz not null default now(),
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bot_id, telegram_chat_id)
);
create index telegram_chats_workspace_idx on public.telegram_chats(workspace_id);
create index telegram_chats_bot_idx on public.telegram_chats(bot_id);

create table public.chat_permissions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  is_admin boolean not null default false,
  can_manage_chat boolean not null default false,
  can_delete_messages boolean not null default false,
  can_restrict_members boolean not null default false,
  can_promote_members boolean not null default false,
  can_change_info boolean not null default false,
  can_invite_users boolean not null default false,
  can_pin_messages boolean not null default false,
  can_post_messages boolean not null default false,
  can_edit_messages boolean not null default false,
  can_manage_video_chats boolean not null default false,
  can_manage_topics boolean not null default false,
  checked_at timestamptz not null default now(),
  unique (chat_id)
);

-- Member data only where Telegram exposes it and collection is permitted.
create table public.chat_members (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  telegram_user_id bigint not null,
  username text,
  first_name text,
  status text,
  is_admin boolean not null default false,
  collected_at timestamptz not null default now(),
  unique (chat_id, telegram_user_id)
);
create index chat_members_chat_idx on public.chat_members(chat_id);

create table public.join_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  telegram_user_id bigint not null,
  username text,
  first_name text,
  bio text,
  invite_link_name text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  telegram_date timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index join_requests_chat_status_idx on public.join_requests(chat_id, status);
create index join_requests_workspace_idx on public.join_requests(workspace_id);

-- ---------------------------------------------------------------------------
-- Moderation
-- ---------------------------------------------------------------------------
create table public.moderation_rules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  anti_spam_enabled boolean not null default false,
  flood_enabled boolean not null default false,
  flood_max_messages integer not null default 8 check (flood_max_messages between 2 and 100),
  flood_window_seconds integer not null default 30 check (flood_window_seconds between 5 and 600),
  links_enabled boolean not null default false,
  link_action text not null default 'delete' check (link_action in ('delete', 'warn', 'mute', 'ban')),
  keywords_enabled boolean not null default false,
  keyword_action text not null default 'warn' check (keyword_action in ('delete', 'warn', 'mute', 'ban')),
  warn_threshold integer not null default 3 check (warn_threshold between 1 and 20),
  warn_action text not null default 'mute' check (warn_action in ('delete', 'warn', 'mute', 'ban')),
  mute_duration_seconds integer not null default 3600 check (mute_duration_seconds between 60 and 2592000),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (chat_id)
);

create table public.keyword_filters (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  term text not null check (char_length(term) between 1 and 200),
  match_type text not null default 'contains' check (match_type in ('contains', 'word', 'exact')),
  enabled boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (chat_id, term)
);
create index keyword_filters_chat_idx on public.keyword_filters(chat_id);

create table public.warning_records (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  telegram_user_id bigint not null,
  reason text not null,
  issued_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days')
);
create index warning_records_chat_user_idx on public.warning_records(chat_id, telegram_user_id, created_at desc);

create table public.moderation_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  telegram_message_id bigint,
  telegram_user_id bigint,
  rule text not null,
  action text not null,
  outcome text not null check (outcome in ('executed', 'failed', 'skipped')),
  detail text,
  created_at timestamptz not null default now()
);
create index moderation_logs_workspace_created_idx on public.moderation_logs(workspace_id, created_at desc);
create index moderation_logs_chat_created_idx on public.moderation_logs(chat_id, created_at desc);

-- Durable flood tracking window (service-role writes only; pruned by retention job).
create table public.moderation_message_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  telegram_user_id bigint not null,
  telegram_message_id bigint not null,
  created_at timestamptz not null default now(),
  unique (chat_id, telegram_message_id)
);
create index moderation_message_events_flood_idx on public.moderation_message_events(chat_id, telegram_user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Messaging and automation configuration
-- ---------------------------------------------------------------------------
create table public.welcome_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  welcome_enabled boolean not null default false,
  welcome_text text not null default '',
  goodbye_enabled boolean not null default false,
  goodbye_text text not null default '',
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (chat_id)
);

create table public.automatic_replies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  trigger_text text not null check (char_length(trigger_text) between 1 and 200),
  match_type text not null default 'contains' check (match_type in ('contains', 'exact', 'startswith')),
  reply_text text not null check (char_length(reply_text) between 1 and 4000),
  enabled boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index automatic_replies_chat_idx on public.automatic_replies(chat_id);

create table public.message_templates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  body text not null check (char_length(body) between 1 and 4096),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, name)
);

create table public.scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  bot_id uuid not null references public.telegram_bots(id) on delete cascade,
  message_text text not null check (char_length(message_text) between 1 and 4096),
  scheduled_for timestamptz not null,
  timezone text not null default 'UTC',
  status text not null default 'scheduled' check (status in ('scheduled', 'sent', 'failed', 'cancelled')),
  telegram_message_id bigint,
  error text,
  sent_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index scheduled_messages_workspace_idx on public.scheduled_messages(workspace_id, scheduled_for desc);
create index scheduled_messages_chat_idx on public.scheduled_messages(chat_id);

create table public.recurring_tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  bot_id uuid not null references public.telegram_bots(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  message_text text not null check (char_length(message_text) between 1 and 4096),
  recurrence text not null check (recurrence in ('daily', 'weekly', 'monthly')),
  time_of_day text not null check (time_of_day ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  day_of_week integer check (day_of_week between 0 and 6),
  day_of_month integer check (day_of_month between 1 and 28),
  timezone text not null default 'UTC',
  enabled boolean not null default true,
  next_run_at timestamptz,
  last_run_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (recurrence = 'daily')
    or (recurrence = 'weekly' and day_of_week is not null)
    or (recurrence = 'monthly' and day_of_month is not null)
  )
);
create index recurring_tasks_workspace_idx on public.recurring_tasks(workspace_id);
create index recurring_tasks_chat_idx on public.recurring_tasks(chat_id);

create table public.broadcast_campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  message_text text not null check (char_length(message_text) between 1 and 4096),
  status text not null default 'draft' check (status in ('draft', 'queued', 'running', 'paused', 'completed', 'cancelled', 'failed')),
  total_recipients integer not null default 0,
  sent_count integer not null default 0,
  failed_count integer not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index broadcast_campaigns_workspace_idx on public.broadcast_campaigns(workspace_id, created_at desc);

create table public.broadcast_recipients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null references public.broadcast_campaigns(id) on delete cascade,
  chat_id uuid not null references public.telegram_chats(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'cancelled')),
  attempts integer not null default 0,
  telegram_message_id bigint,
  error text,
  updated_at timestamptz not null default now(),
  unique (campaign_id, chat_id)
);
create index broadcast_recipients_campaign_idx on public.broadcast_recipients(campaign_id, status);
create index broadcast_recipients_workspace_idx on public.broadcast_recipients(workspace_id);

-- ---------------------------------------------------------------------------
-- Activity, notifications, settings, jobs and usage
-- ---------------------------------------------------------------------------
create table public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text,
  entity_id text,
  summary text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index activity_logs_workspace_created_idx on public.activity_logs(workspace_id, created_at desc);

create table public.notification_records (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notification_records_workspace_created_idx on public.notification_records(workspace_id, created_at desc);
create index notification_records_user_idx on public.notification_records(user_id, read_at);

create table public.system_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  key text not null,
  value jsonb not null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, key)
);

create table public.job_queue (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'dead', 'cancelled')),
  idempotency_key text not null unique,
  attempts integer not null default 0,
  max_attempts integer not null default 5 check (max_attempts between 1 and 20),
  run_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index job_queue_status_run_idx on public.job_queue(status, run_at);
create index job_queue_workspace_idx on public.job_queue(workspace_id, created_at desc);

create table public.subscription_usage (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  period_start date not null default date_trunc('month', now())::date,
  bots_count integer not null default 0,
  chats_count integer not null default 0,
  messages_sent_this_month integer not null default 0,
  jobs_this_month integer not null default 0,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  tables text[] := array[
    'profiles', 'workspaces', 'workspace_members', 'managed_admins', 'telegram_bots',
    'bot_webhooks', 'telegram_chats', 'join_requests', 'moderation_rules', 'keyword_filters',
    'welcome_settings', 'automatic_replies', 'message_templates', 'scheduled_messages',
    'recurring_tasks', 'broadcast_campaigns', 'broadcast_recipients', 'system_settings',
    'job_queue', 'subscription_usage'
  ];
begin
  foreach t in array tables loop
    execute format('create trigger %I_set_updated_at before update on public.%I for each row execute function public.set_updated_at()', t, t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- New auth user -> profile
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, nullif(new.raw_user_meta_data ->> 'display_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Workspace creation -> owner membership + usage row
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_workspace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.workspace_members (workspace_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (workspace_id, user_id) do update set role = 'owner';
  insert into public.subscription_usage (workspace_id)
  values (new.id)
  on conflict (workspace_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_workspace_created on public.workspaces;
create trigger on_workspace_created
  after insert on public.workspaces
  for each row execute function public.handle_new_workspace();

-- ---------------------------------------------------------------------------
-- Access helper functions (security definer, safe search_path)
-- ---------------------------------------------------------------------------
create or replace function public.is_workspace_member(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = auth.uid()
  );
$$;

create or replace function public.workspace_role(ws uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select m.role from public.workspace_members m
  where m.workspace_id = ws and m.user_id = auth.uid()
  limit 1;
$$;

create or replace function public.has_workspace_role(ws uuid, allowed text[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.workspace_role(ws) = any(allowed), false);
$$;

create or replace function public.is_workspace_owner(ws uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.workspaces w
    where w.id = ws and w.owner_id = auth.uid()
  );
$$;

revoke all on function public.is_workspace_member(uuid) from public;
revoke all on function public.workspace_role(uuid) from public;
revoke all on function public.has_workspace_role(uuid, text[]) from public;
revoke all on function public.is_workspace_owner(uuid) from public;
grant execute on function public.is_workspace_member(uuid) to authenticated, service_role;
grant execute on function public.workspace_role(uuid) to authenticated, service_role;
grant execute on function public.has_workspace_role(uuid, text[]) to authenticated, service_role;
grant execute on function public.is_workspace_owner(uuid) to authenticated, service_role;

-- Protect the owner membership row and prevent privilege escalation to owner.
create or replace function public.protect_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  ws uuid;
begin
  ws := new.workspace_id;
  if old.role = 'owner' and (new.role <> 'owner' or new.user_id <> old.user_id or new.workspace_id <> old.workspace_id) then
    raise exception 'The workspace owner role cannot be changed';
  end if;
  if new.role = 'owner' and old.role <> 'owner' then
    raise exception 'Ownership transfer is not supported';
  end if;
  return new;
end;
$$;

create trigger workspace_members_protect_owner
  before update on public.workspace_members
  for each row execute function public.protect_owner_membership();

-- ---------------------------------------------------------------------------
-- Enable RLS on every table
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  tables text[] := array[
    'profiles', 'workspaces', 'workspace_members', 'managed_admins', 'telegram_bots',
    'bot_webhooks', 'telegram_chats', 'chat_permissions', 'chat_members', 'join_requests',
    'moderation_rules', 'keyword_filters', 'warning_records', 'moderation_logs',
    'moderation_message_events', 'welcome_settings', 'automatic_replies', 'message_templates',
    'scheduled_messages', 'recurring_tasks', 'broadcast_campaigns', 'broadcast_recipients',
    'activity_logs', 'notification_records', 'system_settings', 'job_queue', 'subscription_usage'
  ];
begin
  foreach t in array tables loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end;
$$;

-- Profiles: own row + workspace co-members.
create policy profiles_select on public.profiles for select to authenticated
  using (
    id = auth.uid()
    or exists (
      select 1 from public.workspace_members me
      join public.workspace_members other on other.workspace_id = me.workspace_id
      where me.user_id = auth.uid() and other.user_id = profiles.id
    )
  );
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Workspaces
create policy workspaces_select on public.workspaces for select to authenticated
  using (public.is_workspace_member(id));
create policy workspaces_insert on public.workspaces for insert to authenticated
  with check (owner_id = auth.uid());
create policy workspaces_update on public.workspaces for update to authenticated
  using (public.has_workspace_role(id, array['owner', 'admin']))
  with check (public.has_workspace_role(id, array['owner', 'admin']));
create policy workspaces_delete on public.workspaces for delete to authenticated
  using (owner_id = auth.uid());

-- Workspace members
create policy workspace_members_select on public.workspace_members for select to authenticated
  using (public.is_workspace_member(workspace_id));
create policy workspace_members_insert on public.workspace_members for insert to authenticated
  with check (public.has_workspace_role(workspace_id, array['owner', 'admin']));
create policy workspace_members_update on public.workspace_members for update to authenticated
  using (public.has_workspace_role(workspace_id, array['owner', 'admin']))
  with check (public.has_workspace_role(workspace_id, array['owner', 'admin']));
create policy workspace_members_delete on public.workspace_members for delete to authenticated
  using (public.has_workspace_role(workspace_id, array['owner', 'admin']));

-- Managed admins: owner-controlled.
create policy managed_admins_select on public.managed_admins for select to authenticated
  using (public.is_workspace_member(workspace_id));
create policy managed_admins_insert on public.managed_admins for insert to authenticated
  with check (public.is_workspace_owner(workspace_id));
create policy managed_admins_update on public.managed_admins for update to authenticated
  using (public.is_workspace_owner(workspace_id))
  with check (public.is_workspace_owner(workspace_id));
create policy managed_admins_delete on public.managed_admins for delete to authenticated
  using (public.is_workspace_owner(workspace_id));

-- ---------------------------------------------------------------------------
-- Standard workspace-scoped policies for remaining tables
-- ---------------------------------------------------------------------------
do $$
declare
  t text;
  -- tables where owner/admin may write
  owner_admin text[] := array[
    'telegram_chats', 'chat_permissions', 'chat_members', 'message_templates',
    'scheduled_messages', 'recurring_tasks', 'broadcast_campaigns', 'broadcast_recipients',
    'system_settings'
  ];
  -- tables where owner/admin/moderator may write
  staff text[] := array[
    'join_requests', 'moderation_rules', 'keyword_filters', 'warning_records',
    'moderation_logs', 'welcome_settings', 'automatic_replies', 'activity_logs'
  ];
  -- tables that are read-only for workspace members (server/service-role writes only)
  readonly_tables text[] := array[
    'telegram_bots', 'bot_webhooks', 'job_queue', 'subscription_usage'
  ];
begin
  foreach t in array owner_admin loop
    execute format('create policy %I on public.%I for select to authenticated using (public.is_workspace_member(workspace_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.has_workspace_role(workspace_id, array[''owner'', ''admin'']))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.has_workspace_role(workspace_id, array[''owner'', ''admin''])) with check (public.has_workspace_role(workspace_id, array[''owner'', ''admin'']))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.has_workspace_role(workspace_id, array[''owner'', ''admin'']))', t || '_delete', t);
  end loop;

  foreach t in array staff loop
    execute format('create policy %I on public.%I for select to authenticated using (public.is_workspace_member(workspace_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.has_workspace_role(workspace_id, array[''owner'', ''admin'', ''moderator'']))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.has_workspace_role(workspace_id, array[''owner'', ''admin'', ''moderator''])) with check (public.has_workspace_role(workspace_id, array[''owner'', ''admin'', ''moderator'']))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.has_workspace_role(workspace_id, array[''owner'', ''admin'', ''moderator'']))', t || '_delete', t);
  end loop;

  foreach t in array readonly_tables loop
    execute format('create policy %I on public.%I for select to authenticated using (public.is_workspace_member(workspace_id))', t || '_select', t);
  end loop;
end;
$$;

-- moderation_message_events: read for members, no authenticated writes (webhook uses service role).
create policy moderation_message_events_select on public.moderation_message_events for select to authenticated
  using (public.is_workspace_member(workspace_id));

-- Notification records: workspace-wide (user_id null) or own records are readable.
create policy notification_records_select on public.notification_records for select to authenticated
  using (public.is_workspace_member(workspace_id) and (user_id is null or user_id = auth.uid()));
create policy notification_records_update on public.notification_records for update to authenticated
  using (public.is_workspace_member(workspace_id) and (user_id is null or user_id = auth.uid()))
  with check (public.is_workspace_member(workspace_id) and (user_id is null or user_id = auth.uid()));
create policy notification_records_insert on public.notification_records for insert to authenticated
  with check (public.has_workspace_role(workspace_id, array['owner', 'admin', 'moderator']));

-- ---------------------------------------------------------------------------
-- Column-level privileges: keep encrypted credentials out of client reads
-- ---------------------------------------------------------------------------
revoke select, insert, update, delete on public.telegram_bots from anon, authenticated;
grant select (id, workspace_id, name, username, telegram_bot_id, status, last_verified_at, last_error, created_at, updated_at)
  on public.telegram_bots to authenticated;

revoke select, insert, update, delete on public.bot_webhooks from anon, authenticated;
grant select (id, workspace_id, bot_id, url, status, last_received_at, last_error, created_at, updated_at)
  on public.bot_webhooks to authenticated;

revoke insert, update, delete on public.job_queue from anon, authenticated;
revoke insert, update, delete on public.subscription_usage from anon, authenticated;
revoke insert, update, delete on public.moderation_message_events from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Worker RPC: claim due jobs atomically (service_role only)
-- ---------------------------------------------------------------------------
create or replace function public.claim_jobs(p_limit integer, p_worker text)
returns setof public.job_queue
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with due as (
    select j.id
    from public.job_queue j
    where j.status = 'queued' and j.run_at <= now()
    order by j.run_at asc
    for update skip locked
    limit greatest(0, least(p_limit, 50))
  )
  update public.job_queue j
  set status = 'running',
      attempts = j.attempts + 1,
      locked_at = now(),
      locked_by = p_worker,
      updated_at = now()
  from due
  where j.id = due.id
  returning j.*;
end;
$$;

revoke all on function public.claim_jobs(integer, text) from public, anon, authenticated;
grant execute on function public.claim_jobs(integer, text) to service_role;
