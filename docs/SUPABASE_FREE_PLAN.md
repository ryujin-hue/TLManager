# Supabase Free plan efficiency

These were the planning targets supplied for this project. Provider limits change; verify current numbers in the official Supabase pricing documentation and the project dashboard before relying on them.

| Resource | Planning target |
| --- | --- |
| PostgreSQL database | 500 MB |
| Monthly active users | 50,000 |
| File storage | 1 GB |
| Egress | 5 GB |
| Cached egress | 5 GB |

TLManager does not use Supabase Storage for bot data or media, because it does not store uploaded files. All state is in PostgreSQL.

## How TLManager keeps usage low

- **Selective columns**: pages and actions select explicit columns. Secret columns are not even readable by the client role.
- **Bounded queries**: lists use `limit` (for example 50 recent campaigns, 100 notifications, 15 logs on chat pages). Dashboard uses counts with `head: true` where full rows are not needed.
- **Indexes**: every workspace-scoped table has a workspace index and common access paths (status + run_at for jobs, campaign + status for recipients, chat + created_at for logs) are indexed.
- **No polling or realtime subscriptions**: the app uses server-rendered pages and form actions. No websocket channels or realtime subscriptions are opened.
- **Durable queue with bounded batches**: the worker claims at most 25 jobs per call (default 10) and broadcasts process 3 destinations per batch.
- **No artificial traffic**: nothing pings the project to keep it awake. Free projects can be paused by Supabase after inactivity; the first request after a pause can be slow. TLManager documents this and does not try to work around it.
- **Retention cleanup**: the worker deletes moderation flood events after 1 day, activity logs after 90 days, finished job rows after 30 days and read notifications after 60 days.
- **No file uploads**: there is no Supabase Storage bucket requirement, so storage and cached egress stay at zero from TLManager.
- **Redacted, compact errors**: error text is truncated and redacted before storage.

## Measured values vs provider metrics

The app can measure workspace counters (`subscription_usage`): bots, chats, messages sent this month and jobs queued this month. It cannot measure database size, exact egress, cached egress or MAU from inside the app. Those numbers are shown in the Supabase dashboard and are described as external in the UI.

## Operational notes

- Egress is mostly API responses and database result transfer. Large exports or wide queries would increase it; keep list pages paginated and avoid adding unbounded queries.
- The service-role client bypasses RLS, so performance and safety depend on explicit workspace filters in server code; every action includes `workspace_id` filters.
- If the database approaches the 500 MB target, run the worker regularly (retention) and check `job_queue` / `activity_logs` / `moderation_logs` sizes first.
- First-run workspace creation and sign-up require Email auth; Supabase Auth MAU counts every distinct user who authenticates in a month.
