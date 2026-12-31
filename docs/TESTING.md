# Testing

## Commands

```bash
npm run typecheck   # tsc --noEmit (strict, no any)
npm run lint        # eslint . (next/core-web-vitals + next/typescript)
npm run test        # vitest run
npm run build       # next build (set env vars first, see below)
npm run check       # typecheck + lint + test
```

## Unit tests (no external services)

| File | Covers |
| --- | --- |
| `src/tests/crypto.test.ts` | AES-256-GCM round trip, wrong key/AAD, IV uniqueness, key length validation, constant-time digest comparison, webhook secret format, token redaction |
| `src/tests/moderation.test.ts` | Link detection, keyword match types, master switch, link action, warning threshold escalation, flood threshold, strongest-action precedence, template rendering |
| `src/tests/scheduling.test.ts` | Timezone validation, wall-time to UTC conversion (standard time and DST), impossible dates, datetime-local formatting, daily/weekly/monthly recurrence, recurrence validation |
| `src/tests/jobs.test.ts` | Exponential backoff and cap, `retry_after` precedence, retry decision at attempt limits, permanent vs transient errors, job payload validation |
| `src/tests/telegram.test.ts` | Telegram adapter against a mocked `fetch` (request shape, 429 retry_after, permanent 4xx, network error, no token leakage, malformed response), webhook secret verification, malformed update rejection, permission extraction and missing-right explanations |
| `src/tests/validation.test.ts` | Role permission matrix, bot token/chat reference/message length validation, recurrence and moderation rule validation, form helpers, feature status computation |

Telegram API tests use controlled test doubles (a stubbed `fetch`). No real Telegram network calls are made by unit tests.

## RLS integration test (needs a real Supabase project)

`src/tests/rls.integration.test.ts` runs only when these variables are set:

```bash
SUPABASE_TEST_URL=https://<project>.supabase.co
SUPABASE_TEST_SERVICE_ROLE_KEY=<service role key>
npm run test
```

The test:

1. Creates two confirmed users with the admin API and signs both in with the anon key.
2. Creates one workspace per user (through RLS as each user).
3. Inserts a message template as user A.
4. Proves user B cannot read user A's workspace, cannot read/update/delete user A's template, and cannot insert a template into user A's workspace.
5. Cleans up workspaces and users.

Requirements: migrations applied to the test project and Email provider enabled with password sign-in. If the variables are missing, the suite is skipped and reported as skipped.

## What is not covered by automated tests

- Live Telegram Bot API behaviour (bot creation, webhook delivery, real chat actions) — requires a real bot and chat; verify manually with the checklist in `docs/DEPLOYMENT.md`.
- End-to-end browser click-through and visual checks — verify in a browser on mobile and desktop widths.
- Worker delivery against a real Supabase database — verified by the integration path and manual checklist; worker logic is split into pure retry/classification functions covered by unit tests, and Telegram calls are covered by adapter tests.

## Production build

`next build` runs with environment variables. To check the build without real Supabase credentials, provide safe placeholders:

```bash
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 \
NEXT_PUBLIC_SUPABASE_ANON_KEY=placeholder-anon-key-1234567890 \
SUPABASE_SERVICE_ROLE_KEY=placeholder-service-key-1234567890 \
BOT_TOKEN_ENCRYPTION_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))") \
APP_URL=http://localhost:3000 \
CRON_SECRET=placeholder-cron-secret-1234567890 \
npm run build
```

Build-time placeholders do not make Telegram or Supabase calls; every page that uses them is dynamic (`force-dynamic`).

## Cloudflare Worker build and local runtime check

```bash
# Same placeholder env as above
npm run cf:build                        # next build + OpenNext bundle in .open-next/
npx wrangler deploy --dry-run --outdir /tmp/wrangler-out   # validates the Worker bundle
# Create an untracked .dev.vars with local placeholder values, then:
npx wrangler dev --port 8787 --local
curl http://127.0.0.1:8787/api/health            # 200 when placeholder env is complete
curl http://127.0.0.1:8787/login                 # 200 HTML
curl -X POST http://127.0.0.1:8787/api/jobs/process  # 401 without CRON_SECRET header
```

## Android APK check

```bash
export JAVA_HOME=/path/to/jdk-17 ANDROID_HOME=/path/to/android-sdk
export TLMANAGER_APP_URL=https://your-app.example.com
node scripts/android-build.mjs --release   # needs ANDROID_KEYSTORE_* variables
aapt2 dump badging dist/tlmanager-android-v<version>.apk
apksigner verify --verbose --print-certs dist/tlmanager-android-v<version>.apk
```

Unit tests do not cover the Android app or GitHub Actions workflows. A device or emulator is required to test WebView loading and the update installer.
