# Features and status

Status labels: **Implemented** (code exists and unit tests or build checks cover it; live Telegram/Supabase behaviour needs real credentials to verify), **Needs owner setup**, **Blocked** (external limitation), **Not implemented**.

## Foundation

| Feature | Status | Notes |
| --- | --- | --- |
| Email/password sign-up, sign-in, sign-out, session refresh, protected routes | Implemented | Supabase Auth via `@supabase/ssr`, middleware refresh |
| First-run workspace setup | Implemented | `/onboarding` creates workspace; trigger adds owner membership and usage row |
| Multiple workspaces per user with switcher | Implemented | Active workspace stored in a cookie; membership verified on the server |
| Roles Owner / Admin / Moderator / Viewer | Implemented | Matrix in `src/lib/roles.ts`; enforced in actions and RLS |
| Workspace isolation with RLS | Implemented | Policies in `0001_initial_schema.sql`; optional integration test |
| Invitations by email link | Not implemented | Owner/admin can add an existing user by email; invite links and expiry/revocation are not implemented |
| Account and workspace deletion | Implemented | Typed confirmation; cascades; account deletion removes owned workspaces first |
| Activity history | Implemented | `activity_logs`, shown on dashboard and settings (latest 50) |

## Telegram bots

| Feature | Status | Notes |
| --- | --- | --- |
| Guided token onboarding | Implemented | Format validation, `getMe` verification, identity display without token |
| Encrypted token storage | Implemented | AES-256-GCM, server-side key, AAD = bot id; column privileges hide token columns |
| Bot status, reconnect (recheck), disable/enable, remove | Implemented | Disable also removes the Telegram webhook |
| Webhook registration with secret token | Implemented (Needs owner setup) | Requires HTTPS `APP_URL` |
| Webhook health and last-received events | Implemented | Stored metadata + live `getWebhookInfo` on bot page |
| Token rotation guidance | Implemented | Shown on Bots page; rotation means revoke + reconnect |

## Chats

| Feature | Status | Notes |
| --- | --- | --- |
| Connect multiple groups, supergroups, channels | Implemented | Verified with `getChat`, `getChatMember`, member count, admin list |
| Chat details and member count | Implemented | Values Telegram returns; “not exposed” shown honestly |
| Permission snapshot and live checks | Implemented | Stored snapshot for UI, live `getChatMember` before each action |
| Missing permission explanation | Implemented | Per-feature table on bot page, chat page and disabled controls |
| Member list | Blocked | Telegram does not expose full member lists to bots. Only administrators and join-request users are stored |
| Join request review | Implemented | Webhook stores requests; approve/decline with `approveChatJoinRequest` / `declineChatJoinRequest` |
| Ban / unban | Implemented | Requires Restrict members |
| Restrict (mute) / restore | Implemented | Groups and supergroups; restore grants standard send permissions |
| Pin / unpin message | Implemented | Groups need Pin messages; channels need post/edit rights |
| Delete message | Implemented | Requires Delete messages rights for others’ messages |
| Slow mode configuration | Blocked | Telegram Bot API has no method to change slow mode; explained in UI |
| Edit title and description | Implemented | Requires Change chat info |
| Manual warning | Implemented | Posts a warning from the bot and records it |

## Channels

| Feature | Status | Notes |
| --- | --- | --- |
| Connect multiple channels | Implemented | Same flow as groups |
| Publish text messages | Implemented | Through scheduled messages and broadcasts (requires Post messages) |
| Publish photo/video/document media | Not implemented | Message composer is text-only (up to 4096 characters) |
| Schedule posts | Implemented | Timezone-aware, worker-delivered |
| Edit / delete posts | Partial | Delete message works with rights; editing channel posts is not implemented |
| Pin / unpin posts | Implemented | |
| Channel administrator permissions | Implemented | Permission snapshot and feature table |
| Posting history and delivery outcomes | Partial | Scheduled message outcomes and per-chat broadcast results with Telegram message IDs; full channel post history is not fetched |
| Multi-channel publish with per-channel status | Implemented | Broadcast campaigns with per-recipient rows, partial success reporting |

## Moderation and safety

| Feature | Status | Notes |
| --- | --- | --- |
| Anti-spam master switch | Implemented | Off by default |
| Flood/rate detection | Implemented | Durable event window in `moderation_message_events`; mutes above threshold |
| Link filtering | Implemented | http(s), www, t.me, telegram.me, telegram.dog |
| Keyword filtering | Implemented | contains / whole word / exact; per-chat list |
| Configurable actions | Implemented | delete / warn / mute / ban per rule type |
| Warning system with threshold escalation | Implemented | 30-day warning history; threshold triggers escalation action |
| Welcome and goodbye messages | Implemented | Placeholders `{name}`, `{username}`, `{chat}`; requires webhook |
| Automatic replies | Implemented | contains / startswith / exact; one reply per message; skipped when a moderation action ran |
| Join verification / CAPTCHA | Not implemented | Only manual join-request review is provided |
| Suspicious activity indicators | Partial | Flood counts and moderation logs; no ML or risk scoring |
| Moderation audit log and manual review | Implemented | `moderation_logs` per chat; manual warning |
| Allowlists / exclusions | Not implemented | No per-user or per-chat-link allowlist |
| Reverse eligible actions | Partial | Unban and restore permissions are reversible manually; deleted messages cannot be restored |

Automated moderation cannot detect every harmful message. Rules are conservative and deterministic.

## Messaging, scheduling and automation

| Feature | Status | Notes |
| --- | --- | --- |
| Reusable message templates | Implemented | Create, list, delete; template picker in composers |
| Scheduled messages | Implemented | Per-chat, timezone-aware, cancel before send |
| Recurring messages | Implemented | Daily/weekly/monthly with timezone; pause, resume, delete |
| Broadcast campaigns | Implemented | Draft → preview → start; pause, resume, cancel; per-destination tracking |
| Preview and confirmation | Implemented | Preview page with exact text and explicit start confirmation |
| Bounded concurrency, per-chat ordering, `retry_after`, exponential backoff | Implemented | Worker batches of 3 destinations; retries scheduled durably |
| Idempotency and restart safety | Implemented | Unique idempotency keys, recipient state re-check, job state in DB |
| Permanent failure handling | Implemented | `dead` state and in-app notification; no infinite retry |
| Media messages | Not implemented | Text-only |

## Background jobs and monitoring

| Feature | Status | Notes |
| --- | --- | --- |
| Durable job queue with state machine, attempts, run_at, cancellation | Implemented | `job_queue` + `claim_jobs` |
| Retention cleanup | Implemented | Runs with each worker invocation |
| In-app notifications | Implemented | Bot errors, permission changes, join requests, failed jobs, campaign completion |
| Dashboard from real data | Implemented | Bots, chats, permission issues, jobs, moderation, schedules, broadcasts, usage |
| Supabase DB size / storage / egress metrics | Blocked | Not measurable from the app; shown in the Supabase dashboard and documented as external |
| Webhook health | Implemented | Local metadata + Telegram `getWebhookInfo` |
| Telegram API error summaries | Implemented | Redacted errors on bots, jobs, recipients, notifications |

## UI/UX

Mobile-first layout with a collapsible navigation on small screens and a sidebar on desktop, light canvas, sky-blue accents, slate neutrals, responsive tables with horizontal scroll, labels on form fields, focus rings, confirmation dialogs for destructive actions and explicit disabled states. No purple gradients, glow effects or fake numbers.
