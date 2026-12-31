# Database

All schema changes live in versioned SQL files under `supabase/migrations/`. Do not change the schema only in the Supabase dashboard.

- `0001_initial_schema.sql` — tables, constraints, indexes, triggers, helper functions, RLS policies, column privileges, `claim_jobs` RPC
- `0002_usage_functions.sql` — `increment_usage` and `roll_usage_period` RPCs

Apply with the Supabase SQL editor (run each file in order) or with the Supabase CLI:

```bash
supabase db push   # after linking your project
```

## Tables

| Table | Purpose | Key notes |
| --- | --- | --- |
| `profiles` | User profile linked to `auth.users` | Created by trigger `handle_new_user` |
| `workspaces` | Owner-controlled workspace | `owner_id` references `auth.users` (delete restricted); trigger adds owner membership and usage row |
| `workspace_members` | Membership and role | Unique `(workspace_id, user_id)`; role check constraint; owner row protected by trigger |
| `managed_admins` | Non-owner admin/moderator grants by the owner | Mirrors `workspace_members` for admin/moderator roles |
| `telegram_bots` | Encrypted bot credentials and status | Unique `(workspace_id, telegram_bot_id)`; token columns revoked from client roles |
| `bot_webhooks` | Webhook URL, secret hash, health | Unique per bot; only the SHA-256 hash of the secret is stored |
| `telegram_chats` | Groups, supergroups, channels linked to a workspace | Unique `(bot_id, telegram_chat_id)`; `telegram_chat_id` is `bigint` |
| `chat_permissions` | Verified bot rights snapshot | Unique per chat; `checked_at` timestamp |
| `chat_members` | Administrators collected from Telegram | Unique `(chat_id, telegram_user_id)`; bots cannot list all members |
| `join_requests` | Join-request records and decisions | Status `pending/approved/declined` |
| `moderation_rules` | Per-chat moderation policy | Conservative defaults, all rules disabled |
| `keyword_filters` | Keyword list per chat | Unique `(chat_id, term)`, match types `contains/word/exact` |
| `warning_records` | Warning history per user/chat | 30-day default expiry |
| `moderation_logs` | Rule actions and outcomes | `executed/failed/skipped` |
| `moderation_message_events` | Durable flood window (1 day retention) | Unique `(chat_id, telegram_message_id)` for dedupe |
| `welcome_settings` | Welcome and goodbye messages | Unique per chat |
| `automatic_replies` | Trigger/reply rules | Match types `contains/startswith/exact` |
| `message_templates` | Reusable message bodies | Unique `(workspace_id, name)` |
| `scheduled_messages` | One-time scheduled messages | `timestamptz` + timezone; unique job idempotency key |
| `recurring_tasks` | Daily/weekly/monthly tasks | Check constraint enforces weekday/day-of-month fields |
| `broadcast_campaigns` | Campaign metadata and counters | `draft/queued/running/paused/completed/cancelled/failed` |
| `broadcast_recipients` | Per-chat delivery state | Unique `(campaign_id, chat_id)` |
| `activity_logs` | Owner-visible audit history | 90-day retention |
| `notification_records` | In-app notifications | `user_id` null = workspace-wide; 60-day retention for read rows |
| `system_settings` | Scoped JSON settings | Unique `(workspace_id, key)` |
| `job_queue` | Durable background jobs | Unique `idempotency_key`; indexes on `(status, run_at)` |
| `subscription_usage` | Usage counters per workspace | Updated via `increment_usage` |

Telegram identifiers use `bigint` so the full range fits safely.

## Deletion behavior

- Deleting a workspace cascades to all workspace-scoped tables (bots, chats, rules, templates, schedules, broadcasts, jobs, notifications, logs).
- Deleting a bot cascades to its webhook, chats, permissions, members, join requests, moderation config/logs, schedules and related recipients.
- Deleting a chat cascades to its permissions, members, join requests, moderation config/logs and schedules.
- Deleting a user cascades memberships, profile and owned notifications; the user's owned workspaces must be deleted first (`workspaces.owner_id` uses `ON DELETE RESTRICT`). The settings page deletes owned workspaces before the account.
- Deleting a template or keyword only removes that row.

## Row Level Security

RLS is enabled on every table. Helper functions are `SECURITY DEFINER` with `set search_path = public` and are revoked from `public`, granted to `authenticated`/`service_role`:

- `is_workspace_member(ws)` — caller is a member of the workspace
- `workspace_role(ws)` — caller's role in the workspace
- `has_workspace_role(ws, allowed[])` — role check
- `is_workspace_owner(ws)` — caller owns the workspace

Policy summary:

| Scope | Select | Insert / Update / Delete |
| --- | --- | --- |
| `workspaces` | Members | Owner/Admin update; Owner delete; insert only with `owner_id = auth.uid()` |
| `workspace_members` | Members | Owner/Admin write; owner row immutable (trigger) |
| `managed_admins` | Members | Owner only |
| `telegram_bots`, `bot_webhooks`, `job_queue`, `subscription_usage` | Members (limited columns where noted) | No client writes; service role only |
| `telegram_chats`, `chat_permissions`, `chat_members`, `message_templates`, `scheduled_messages`, `recurring_tasks`, `broadcast_*`, `system_settings` | Members | Owner/Admin |
| `join_requests`, `moderation_rules`, `keyword_filters`, `warning_records`, `moderation_logs`, `welcome_settings`, `automatic_replies`, `activity_logs` | Members | Owner/Admin/Moderator |
| `moderation_message_events` | Members | No client writes (webhook service role) |
| `profiles` | Own profile and co-members | Own update only |
| `notification_records` | Workspace-wide or own | Staff insert; own/workspace update |

Additional protections:

- `revoke select on telegram_bots` from `anon, authenticated` and grant only non-secret columns (`id, workspace_id, name, username, telegram_bot_id, status, last_verified_at, last_error, created_at, updated_at`).
- `revoke select on bot_webhooks` and grant only non-secret columns (no `secret_hash`).
- `claim_jobs` is executable only by `service_role`.

## Retention

The worker (`runRetentionCleanup`) deletes:

- `moderation_message_events` older than 1 day
- `activity_logs` older than 90 days
- `job_queue` rows in `succeeded`, `cancelled` or `dead` older than 30 days
- read `notification_records` older than 60 days

Bounded by the worker run; run it regularly (every minute) to keep the database small.

## Verification

`src/tests/rls.integration.test.ts` creates two users and two workspaces against a real Supabase project and proves that one workspace cannot read or mutate the other's data. See `docs/TESTING.md`.
