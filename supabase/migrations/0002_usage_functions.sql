-- Usage counters and small atomic helpers (service_role writes for jobs).

create or replace function public.increment_usage(
  p_workspace uuid,
  p_bots integer default 0,
  p_chats integer default 0,
  p_messages integer default 0,
  p_jobs integer default 0
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.subscription_usage (workspace_id, bots_count, chats_count, messages_sent_this_month, jobs_this_month)
  values (p_workspace, greatest(p_bots, 0), greatest(p_chats, 0), greatest(p_messages, 0), greatest(p_jobs, 0))
  on conflict (workspace_id) do update set
    bots_count = greatest(public.subscription_usage.bots_count + p_bots, 0),
    chats_count = greatest(public.subscription_usage.chats_count + p_chats, 0),
    messages_sent_this_month = greatest(public.subscription_usage.messages_sent_this_month + p_messages, 0),
    jobs_this_month = greatest(public.subscription_usage.jobs_this_month + p_jobs, 0),
    period_start = date_trunc('month', now())::date,
    updated_at = now();
$$;

revoke all on function public.increment_usage(uuid, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.increment_usage(uuid, integer, integer, integer, integer) to service_role;

-- Reset monthly counters at the start of a new month (called by the worker).
create or replace function public.roll_usage_period()
returns void
language sql
security definer
set search_path = public
as $$
  update public.subscription_usage
  set messages_sent_this_month = 0,
      jobs_this_month = 0,
      period_start = date_trunc('month', now())::date,
      updated_at = now()
  where period_start < date_trunc('month', now())::date;
$$;

revoke all on function public.roll_usage_period() from public, anon, authenticated;
grant execute on function public.roll_usage_period() to service_role;
