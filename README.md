# TLManager

Owner-controlled Telegram group and channel management platform. TLManager lets a verified workspace owner connect Telegram bots they control, link the groups and channels where those bots are administrators, and manage them from a mobile-first web app.

TLManager works only with chats where the bot is already present and authorized by Telegram. It never bypasses Telegram permissions, never adds bots to chats on its own, and never fabricates data.

## Stack

- Next.js 15 (App Router) with React 19 and strict TypeScript
- Tailwind CSS with lightweight local UI components
- Supabase PostgreSQL, Supabase Auth, Row Level Security (RLS)
- Telegram Bot API (server-side adapter)
- Durable job queue in PostgreSQL processed by `/api/jobs/process`
- Vitest unit tests

Cloudflare D1 is not used.

## Features

- Email/password authentication, first-run workspace onboarding, workspace switcher
- Roles: Owner, Admin, Moderator, Viewer (server checks + RLS)
- Encrypted bot onboarding (AES-256-GCM), bot health, webhook registration and health
- Chat connection for groups, supergroups and channels with live permission snapshots
- Group controls: ban, unban, mute, restore, pin, unpin, delete message, edit title/description, manual warnings, join request review
- Channel posting through scheduled messages and multi-channel broadcasts with per-chat results
- Moderation rules: flood control, link filter, keyword filter, warnings with escalation; welcome/goodbye and automatic replies
- Message templates, scheduled messages, recurring posts (timezone-aware), broadcast campaigns with pause/resume/cancel
- Durable queue with retries, exponential backoff, `retry_after` handling, idempotency keys and cancellation
- In-app notifications, audit history, measured usage counters and a real-data dashboard
- Retention cleanup for logs, job rows and old notifications

See [docs/FEATURES.md](docs/FEATURES.md) for the exact status of each capability and known limitations.

## Quick start

```bash
npm install
cp .env.example .env.local   # fill in real values (see docs/DEPLOYMENT.md)
# Apply SQL migrations in supabase/migrations to your Supabase project
npm run dev
```

Open http://localhost:3000, sign up, create a workspace, connect a bot token from @BotFather, and follow [docs/TELEGRAM_SETUP.md](docs/TELEGRAM_SETUP.md).

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Production build |
| `npm run start` | Start the production server |
| `npm run typecheck` | TypeScript check (`tsc --noEmit`) |
| `npm run lint` | ESLint (Next.js config) |
| `npm run test` | Vitest unit tests |
| `npm run check` | typecheck + lint + tests |

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — modules, data flow, trust boundaries
- [docs/DATABASE.md](docs/DATABASE.md) — tables, indexes, RLS policies, retention
- [docs/TELEGRAM_SETUP.md](docs/TELEGRAM_SETUP.md) — bot creation, permissions, webhook setup
- [docs/SECURITY.md](docs/SECURITY.md) — secrets, encryption, authorization, webhook verification
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — Supabase setup, migrations, hosting, worker schedule, troubleshooting
- [docs/FEATURES.md](docs/FEATURES.md) — implemented features and limitations
- [docs/TESTING.md](docs/TESTING.md) — tests and how to run them
- [docs/SUPABASE_FREE_PLAN.md](docs/SUPABASE_FREE_PLAN.md) — free plan efficiency and limits

## Environment variables

Names and safe placeholders are in `.env.example`: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `BOT_TOKEN_ENCRYPTION_KEY`, `APP_URL`, `CRON_SECRET`. Never commit real values.
