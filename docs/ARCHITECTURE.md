# Architecture

## Overview

TLManager is a Next.js App Router application. UI, domain logic, Telegram adapters, database access and background job processing are separated:

```
Browser (React Server/Client Components)
   │  server actions + forms
   ▼
Next.js server (middleware, pages, server actions, API routes)
   ├── Supabase user client  ──► Supabase Postgres (RLS enforced, anon key + session)
   ├── Supabase admin client ──► Supabase Postgres (service role, explicit auth checks first)
   ├── Telegram adapter      ──► https://api.telegram.org/bot<token>/...
   └── Job module            ──► job_queue table (claim_jobs RPC)
Telegram ──► POST /api/telegram/webhook/[botId]  (secret token verified)
Scheduler/cron ──► POST /api/jobs/process (CRON_SECRET verified)
```

## Source layout

| Path | Responsibility |
| --- | --- |
| `src/app/(app)/*` | Protected workspace pages (dashboard, bots, chats, moderation, templates, schedule, broadcasts, members, notifications, settings) |
| `src/app/actions/*` | Server actions. Each action runs `requireWorkspace`, checks the role permission, validates input and writes an audit entry |
| `src/app/api/telegram/webhook/[botId]/route.ts` | Telegram webhook receiver. Verifies the secret-token header, rejects malformed payloads, calls the processor |
| `src/app/api/jobs/process/route.ts` | Durable worker trigger. Bearer `CRON_SECRET`, bounded batch size |
| `src/app/api/health/route.ts` | Configuration health probe (no secrets) |
| `src/app/auth/callback/route.ts` | Supabase email link / OAuth code exchange redirect |
| `src/middleware.ts` | Refreshes Supabase sessions and protects private routes |
| `src/lib/auth.ts` | Session/workspace context loading, role assertion, encrypted token loader |
| `src/lib/roles.ts` | Role permission matrix |
| `src/lib/crypto.ts` | AES-256-GCM encryption, hashing, constant-time comparison, redaction |
| `src/lib/telegram/*` | Telegram Bot API types, typed client, permission extraction, webhook verification and processor |
| `src/lib/moderation/rules.ts` | Pure moderation rule engine (links, keywords, flood, warning escalation) and template rendering |
| `src/lib/jobs/*` | Queue enqueue, payload schemas, retry/backoff logic, worker handlers |
| `src/lib/scheduling/*` | Timezone conversion and recurrence calculation (Intl-based, no dependency) |
| `src/lib/validation.ts` | Zod schemas and form helpers |
| `supabase/migrations/*` | Versioned SQL schema, functions, triggers, RLS policies and privileges |
| `src/tests/*` | Vitest unit tests and optional RLS integration test |

## Trust boundaries

- **Browser**: holds only the Supabase anon key and the user session. Never receives bot tokens, service-role keys or webhook secret hashes. Encrypted token columns and webhook secret hashes are revoked from `authenticated` by column-level privileges.
- **User-scoped server client**: all reads for pages go through RLS. Writes that touch secrets, job queue rows, usage counters or bot credentials use the service-role client only after an explicit server-side role check.
- **Service role**: used by the webhook handler, job worker, bot/chats/encryption writes and member email lookup. It is never imported into client components (`server-only`).
- **Telegram**: outgoing calls are JSON `POST` requests with a 15 s timeout. Errors are mapped to `TelegramApiError` with code, retryability and `retry_after`.

## Request flows

### Bot onboarding
1. User submits token to `connectBotAction` (role `bots:manage` required).
2. Server validates the token format, calls `getMe`, encrypts the token with AES-256-GCM (AAD = bot row id) and stores it via the admin client.
3. Audit log entry is written. The token is never returned to the browser.

### Chat connection
1. User submits bot + chat ID/@username (`chats:connect`).
2. Server calls `getChat`, `getChatMember` (bot), `getChatMemberCount`, `getChatAdministrators`.
3. Only if the bot is a member is the chat stored, with a `chat_permissions` snapshot. Administrators are stored in `chat_members` (bots cannot list all members).

### Chat operations
Each action re-checks the role, verifies the chat belongs to the active workspace, loads the decrypted token server-side, calls `getChatMember` for the bot to confirm the required right, then calls the Telegram method. Missing rights produce an explicit error; the UI also disables the control.

### Webhook processing
1. `POST /api/telegram/webhook/[botId]` loads the webhook row and verifies `X-Telegram-Bot-Api-Secret-Token` in constant time against the stored SHA-256 hash.
2. Malformed JSON or missing `update_id` returns 400; wrong secret returns 401.
3. Disabled bots are acknowledged without processing.
4. The processor handles messages (moderation, auto-replies, welcome/goodbye), `my_chat_member` (permission/bot-removal alerts) and `chat_join_request` (pending requests + notification).
5. `last_received_at` / `last_error` are recorded on `bot_webhooks`.

### Background jobs
- Scheduled messages, recurring posts and broadcasts are rows in `job_queue` with an idempotency key and a `run_at` time.
- The worker claims up to `limit` due jobs atomically with `claim_jobs` (`FOR UPDATE SKIP LOCKED`), executes them and records terminal or retry state.
- Retryable errors (429, 5xx, network, unknown) are retried with exponential backoff (30 s base, 1 h cap) capped by `max_attempts`. Telegram `retry_after` takes precedence. Permanent errors (400/403/404) go straight to `dead`.
- Broadcasts check pause/cancel status between every batch of 3 destinations and only mark a recipient `sent` after Telegram confirms. Pending recipients are retried; after the final attempt they are marked failed and the campaign completes with partial results.
- Recurring tasks schedule the next occurrence after each attempt so one failure does not stop the series.
- Each run also applies retention cleanup and rolls monthly usage counters.

### Deployment model
The app runs as a standard Next.js Node server (any Node host or Vercel) or as a Cloudflare Worker through the OpenNext adapter (`@opennextjs/cloudflare`, `wrangler.jsonc`, no D1). The webhook and worker are normal API routes. Supabase Edge Functions are not required. The worker is triggered by an external scheduler (GitHub Actions `worker-cron.yml` calls `/api/jobs/process` with `CRON_SECRET` every 5 minutes).

### Android client
The `android/` module is a native Java WebView shell (`com.tlmanager.app`). It loads `APP_URL` over HTTPS, keeps same-host navigation inside the WebView, opens other links externally, and contains no Telegram or Supabase logic. Auto-update reads the latest GitHub Release (`/releases/latest`) and downloads the APK asset through `UpdateManager`; release signing keys never ship in the app.
