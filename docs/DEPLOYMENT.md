# Deployment

## 1. Supabase project

1. Create a Supabase project (the Free plan is enough to start; see `docs/SUPABASE_FREE_PLAN.md`).
2. In **Project Settings → API**, copy the project URL, the anon (publishable) key and the service-role key.
3. In **Authentication → Providers**, keep Email enabled. Set **Site URL** to your public app URL and add `https://<APP_URL>/auth/callback` to the redirect URLs.
4. In **Authentication → URL Configuration**, decide whether email confirmation is required. If it is on, users confirm by email before signing in.
5. Apply the migrations in order using the SQL editor or the Supabase CLI:
   - `supabase/migrations/0001_initial_schema.sql`
   - `supabase/migrations/0002_usage_functions.sql`

The migrations are idempotent only at a fresh install level: run them on an empty public schema. If you change the schema, add a new migration file instead of editing old ones.

## 2. Environment variables

Set these in your hosting provider (and in `.env.local` for local development). Never commit real values.

| Variable | Example / how to generate | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://xxxx.supabase.co` | Public |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key | Public; RLS applies |
| `SUPABASE_SERVICE_ROLE_KEY` | service-role key | Server only. Never prefix with `NEXT_PUBLIC_` |
| `BOT_TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32` | Must decode to 32 bytes. Server only |
| `APP_URL` | `https://tlmanager.example.com` | Public HTTPS URL, no trailing slash. Used for webhooks and auth redirects |
| `CRON_SECRET` | `openssl rand -hex 32` | Shared secret for the worker endpoint |

## 3. Hosting

The app is a standard Next.js 15 Node application. The production build must have the variables above available at build/runtime (the public ones are inlined into the client bundle at build time, so set them before building).

Example: Vercel

1. Import the repository, framework preset Next.js.
2. Add all environment variables for Production and Preview.
3. Deploy. The output URL is your `APP_URL`.
4. Configure a Vercel Cron Job in `vercel.json` (or the dashboard):

```json
{
  "crons": [{ "path": "/api/jobs/process", "schedule": "* * * * *" }]
}
```

Vercel Cron sends a GET request without the `Authorization` header by default on some plans; in that case use an external cron service (for example cron-job.org or GitHub Actions) that sends:

```bash
curl -fsS -X POST "https://<APP_URL>/api/jobs/process?limit=10" \
  -H "Authorization: Bearer $CRON_SECRET"
```

Any Node host (Render, Railway, Fly.io, a VPS with `npm run build && npm run start`) works the same way.

## 4. Local development

```bash
npm install
cp .env.example .env.local
# fill in real Supabase values
npm run dev
```

For webhooks locally, expose your dev server through an HTTPS tunnel and set `APP_URL` to the tunnel URL. Telegram always requires HTTPS for webhooks.

## 5. Post-deployment checklist

1. `GET /api/health` returns 200 with both env checks `configured`.
2. Sign up, create a workspace.
3. Connect a bot on **Bots**. The bot page shows the verified identity.
4. Enable the webhook on the bot page. The webhook badge turns active and `last_received_at` updates after the first Telegram event.
5. Add the bot as administrator in a test group/channel, connect the chat on **Chats**, and check the permission snapshot.
6. Create a scheduled message a few minutes ahead, confirm it is delivered, and check **Dashboard → Worker last activity**.
7. Run the worker manually once: `curl -X POST .../api/jobs/process -H "Authorization: Bearer $CRON_SECRET"`.
8. Send a test message that matches a moderation rule and check **Moderation history**.

## 6. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| “Server is not configured” on bot connect | `BOT_TOKEN_ENCRYPTION_KEY` missing or not 32 bytes. Generate with `openssl rand -base64 32` |
| “Telegram rejected the bot token” | Token is wrong or revoked. Copy a fresh token from @BotFather |
| Enable webhook says HTTPS is required | `APP_URL` must start with `https://` and point to the deployed app |
| Webhook 401 | The secret sent by Telegram does not match the stored hash. Disable and re-enable the webhook |
| Webhook 404 | Bot id in the URL is unknown or the bot was removed. Re-enable the webhook |
| Chat connect fails “not a member” | Add the bot to the chat first, then retry with the numeric chat ID |
| Actions are disabled | The bot lacks the administrator permission shown. Grant it in Telegram, then press **Refresh from Telegram** |
| Scheduled/broadcast messages stay queued | The worker is not running. Schedule `/api/jobs/process` and check `CRON_SECRET` |
| Jobs are “dead” | Telegram returned a permanent error (for example bot was removed or lacks rights). Check the job error in notifications and the bot/chat pages |
| Dashboard shows an error | Migrations are not applied or Supabase credentials are wrong |
| Sign-up succeeds but no session | Email confirmation is enabled. Confirm by email or disable confirmation for testing |
| Webhook events stop arriving | Bot was disabled or webhook removed. Re-enable; check `getWebhookInfo` on the bot page |
