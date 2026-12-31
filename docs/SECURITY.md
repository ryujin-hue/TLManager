# Security

## Secrets and encryption

| Secret | Where it lives | Protection |
| --- | --- | --- |
| `SUPABASE_SERVICE_ROLE_KEY` | Server environment only | Never prefixed with `NEXT_PUBLIC_`; used only in `server-only` modules |
| `BOT_TOKEN_ENCRYPTION_KEY` | Server environment only | Must decode to 32 bytes (base64 or hex). AES-256-GCM encryption of bot tokens |
| Bot tokens | `telegram_bots` encrypted columns | AES-256-GCM with random 12-byte IV per token and AAD = bot id; decrypted only in server code |
| Webhook secret tokens | Telegram + SHA-256 hash in `bot_webhooks.secret_hash` | Plaintext is never stored or logged; verification uses constant-time comparison of SHA-256 digests |
| `CRON_SECRET` | Server environment + scheduler | Compared with a constant-time SHA-256 comparison on `/api/jobs/process` |
| User sessions | Supabase Auth cookies | Refreshed in middleware; httpOnly cookies managed by Supabase SSR |

- Encrypted token columns and `secret_hash` are removed from `authenticated`/`anon` reads by column-level privileges. Client code can select only non-secret columns.
- Bot token writes, webhook writes, job queue writes, usage counters and member email lookups use the service-role client only after `requireWorkspace` + `can()` check.
- `redactSecrets()` removes token-like patterns and bearer tokens from stored errors and notifications. Request bodies containing tokens are never logged.

## Authorization

- Every server action calls `requireWorkspace`, then checks the role with `can(role, action)`.
- Every chat/bot/record operation checks that the record belongs to the active workspace before doing anything (for example `telegram_chats.id = chatId AND workspace_id = active workspace`).
- Role matrix (`src/lib/roles.ts`):
  - Owner: all actions, including workspace deletion and granting admin.
  - Admin: bots, chats, moderation, messages, broadcasts, members (not admins) and settings.
  - Moderator: chat operations, moderation and join requests.
  - Viewer: read-only.
- RLS enforces workspace isolation at the database level for reads and writes made with user sessions.
- A user can never gain control of a workspace, bot or chat by guessing an identifier: the server validates membership for every request and the database rejects cross-workspace rows via RLS/with-check policies.
- The owner membership row cannot be changed or downgraded (database trigger). Ownership transfer is not supported.

## Webhook security

- Endpoint: `POST /api/telegram/webhook/[botId]`.
- Secret-token verification with the `X-Telegram-Bot-Api-Secret-Token` header, constant-time digest comparison; invalid requests return 401.
- Unknown bot/webhook returns 404. Malformed JSON or missing numeric `update_id` returns 400.
- Disabled bots are acknowledged with 200 and not processed.
- Processing errors update `bot_webhooks.last_error` (redacted) and return 500 so Telegram retries.

## Input validation

- Zod schemas in `src/lib/validation.ts` validate tokens, chat references, message lengths, timezones, numbers and enum values on the server.
- Job payloads are re-validated in the worker before use.
- Database constraints enforce ranges (moderation thresholds, mute durations, recurrence consistency).

## Known security considerations

- `NEXT_PUBLIC_*` variables are public by design (Supabase URL and anon key). All other variables stay server-side.
- The app uses the Supabase `service_role` key for webhook/worker and sensitive writes. Leaking it is critical, as with any Supabase project.
- Chat operations require live `getChatMember` verification in the action; the stored snapshot is only for display and UI enablement.
- Add rate limiting at your hosting/reverse-proxy layer if you expose the app to the public internet. TLManager relies on Telegram API throttling (`retry_after`) and bounded worker batches to protect Telegram, not on per-user HTTP rate limiting.

## Reporting and rotation

- Rotate `BOT_TOKEN_ENCRYPTION_KEY` by re-encrypting tokens during a maintenance window (currently the supported path is removing and re-connecting each bot after setting the new key, because old ciphertexts cannot be decrypted with a new key).
- Rotate bot tokens with @BotFather `/revoke` and reconnect the bot.
- Rotate `CRON_SECRET` in the environment and scheduler together.
- Rotate the Supabase service-role key in the Supabase dashboard and update the deployment secret.
