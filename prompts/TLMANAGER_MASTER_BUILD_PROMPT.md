# TLManager — Master Build Specification

> Repository: https://github.com/ryujin-hue/TLManager  
> Target branch: `main`  
> Product: owner-controlled Telegram group and channel management platform  
> Primary backend: Supabase (Cloudflare D1 is explicitly not used)

## 1. Mission

Build TLManager as a production-oriented, mobile-first web application that lets verified workspace owners manage Telegram groups and channels through Telegram bots that the owners have added and granted the required administrator permissions to.

The application must operate only on chats where the connected bot is legitimately present and authorized. Never attempt to bypass Telegram permissions, access private chats without authorization, evade Telegram platform limits, or automate actions beyond the permissions granted by Telegram.

Implement real end-to-end functionality. Do not produce a visual-only prototype.

## 2. Non-negotiable engineering rules

1. Audit the existing repository before editing. Read the current files, package scripts, configuration, workflows, and dependency versions.
2. Preserve any working functionality and conventions already present. Do not replace working code without a documented reason.
3. Work directly on `main`. Do not create a pull request or a feature branch.
4. Do not claim a feature is complete unless its implementation and relevant tests verify it.
5. No fake data presented as live data, fake success states, placeholder actions, mock API integrations in production paths, stubs, TODO/FIXME comments, or dead buttons.
6. Do not use TypeScript `any`. Prefer strict types, runtime validation, and explicit error handling.
7. Do not add dependencies unless they are necessary. Check compatibility and maintenance status before adding one.
8. Never expose bot tokens, service-role keys, webhook secrets, database credentials, or other secrets to the browser, logs, commits, or error messages.
9. Do not invent environment values. Provide an accurate `.env.example` containing names and safe placeholders only.
10. Make small, reviewable commits with descriptive messages. Do not overwrite user data or existing configuration without inspection.
11. If a requirement is blocked by Telegram API limitations, Supabase plan limits, missing credentials, or unavailable external configuration, document the exact blocker and implement the safe supported portion.
12. After each phase, run the relevant checks, fix regressions, and report actual results.

## 3. Target architecture and stack

Use the existing stack if it is already sound. Otherwise, implement:

- Next.js App Router
- TypeScript with strict compiler settings
- Tailwind CSS and shadcn/ui where suitable
- Supabase PostgreSQL as the primary database
- Supabase Auth for user authentication and sessions
- Supabase Row Level Security (RLS) for tenant and workspace isolation
- Supabase Storage only for files that genuinely need persistent storage
- Supabase Edge Functions only where they provide a clear benefit
- Telegram Bot API for bot and chat operations
- Telegram webhooks with secret-token verification; use polling only where intentionally selected and operationally justified
- A hosting/deployment setup compatible with the repository's selected platform. Cloudflare Pages/Workers may be used where supported, but Cloudflare D1 must not be introduced.

Keep Telegram bot tokens and privileged Supabase operations on trusted server-side code. Separate UI, domain logic, Telegram API adapters, database access, and background job processing.

## 4. Supabase database design

Design and apply versioned SQL migrations. Do not rely on manual dashboard-only schema changes. Add indexes, foreign keys, constraints, timestamps, and appropriate deletion behavior.

Create or adapt tables for these domains:

- `profiles`: user profile linked to Supabase Auth
- `workspaces`: owner-controlled management workspaces
- `workspace_members`: membership and role assignments
- `telegram_bots`: encrypted bot credentials, status, ownership, and metadata
- `telegram_chats`: groups, supergroups, and channels connected to a workspace
- `chat_permissions`: verified bot permission snapshots and check timestamps
- `chat_members`: member data only where Telegram exposes it and collection is permitted
- `managed_admins`: workspace-level administrators and their roles
- `join_requests`: join-request records and moderation decisions
- `moderation_rules`: enabled moderation policies per chat
- `moderation_logs`: actions and outcomes
- `warning_records`: user warning history
- `keyword_filters`: configured terms and matching policy
- `welcome_settings`: welcome and goodbye configuration
- `automatic_replies`: trigger and response rules
- `message_templates`: reusable message templates
- `scheduled_messages`: scheduled post/message records
- `recurring_tasks`: recurring jobs with explicit timezone handling
- `broadcast_campaigns`: campaign metadata and status
- `broadcast_recipients`: per-chat delivery state and results
- `bot_webhooks`: webhook configuration metadata; never store secrets in plaintext
- `activity_logs`: security-relevant and owner-visible activity
- `notification_records`: user notifications
- `system_settings`: scoped configuration
- `job_queue`: durable background work and retry state
- `subscription_usage`: usage counters and quota monitoring

Use UUIDs where appropriate. Store Telegram identifiers in a type that safely supports their full range. Add unique constraints to prevent duplicate bot/chat/workspace relationships. Avoid storing unnecessary personal information. Define retention and deletion behavior for member-related records.

## 5. Authentication, workspace ownership, and authorization

Implement:

- Supabase Auth sign-in, sign-out, session refresh, and protected routes.
- A first-run workspace setup and owner onboarding flow.
- Workspace roles: Owner, Admin, Moderator, and Viewer.
- Server-side authorization checks for every privileged operation.
- RLS policies that isolate every workspace's records from other workspaces.
- Role-based permission checks in addition to RLS.
- Invitations or controlled member addition, with safe expiry and revocation if implemented.
- Owner and administrator activity history.
- Account and workspace deletion flows with clear confirmation and safe cascading behavior.

A user must never gain control of a workspace, bot, group, or channel merely by guessing an identifier. Validate workspace membership and chat ownership on the server for every request.

## 6. Bot connection and security

Implement a guided bot onboarding flow:

1. User supplies a bot token through a secure form.
2. Validate the token server-side using Telegram's supported identity endpoint.
3. Show the bot identity returned by Telegram without revealing the token.
4. Guide the owner to add the bot to the intended group or channel.
5. Explain which administrator permissions are required for each feature.
6. Verify chat membership and actual permissions using Telegram API responses.
7. Save the bot-to-workspace association only after validation.
8. Provide reconnect, permission recheck, disable, and remove controls.

Protect stored bot tokens with authenticated encryption using a server-managed encryption key. Never return decrypted tokens to client code. Do not log request headers or payloads that may contain credentials. Verify webhook secret tokens using constant-time comparison where available. Validate webhook payloads and reject malformed or unauthorized requests.

Add token rotation guidance, secure error handling, and audit events for credential changes. Never ask users to paste Supabase service-role keys into client-side settings.

## 7. Dashboard and owner control

Create a useful dashboard based on real database and Telegram state:

- Overview of connected groups and channels
- Bot connection and health status
- Bot administrator permission status
- Recent management activity
- Scheduled messages and pending jobs
- Moderation summary
- Delivery and failure summaries
- Workspace members and roles
- Notifications
- Database and application usage indicators

Every metric must identify its source and handle unavailable data honestly. Use pagination and bounded queries. Provide clear loading, empty, error, stale-data, and success states.

## 8. Group management

Implement supported operations with server-side permission verification:

- Connect and manage multiple groups and supergroups
- View available chat details
- View member information only when Telegram provides it and the bot is permitted to access it
- Review and process join requests where supported
- Ban and unban members where authorized
- Restrict and restore member permissions where authorized
- Pin and unpin messages where authorized
- Delete messages where Telegram permissions and message constraints allow
- Configure slow mode where supported by the chat type and API
- Update group title, description, and other supported information
- Inspect bot administrator rights and explain missing permissions

Do not imply that bots can retrieve a complete member list or perform an operation when Telegram does not expose or permit it.

## 9. Channel management

Implement supported channel operations:

- Connect multiple channels
- Publish messages and supported media
- Schedule posts
- Edit or delete eligible posts
- Pin and unpin posts
- Review channel administrator permissions
- Show posting history and delivery outcomes
- Publish to multiple selected channels with per-channel status

Check Telegram API support and bot rights before enabling each action. Clearly report partial success when some destinations fail.

## 10. Moderation and safety controls

Build configurable moderation tools:

- Anti-spam rules
- Flood/rate detection
- Link filtering
- Keyword filtering
- Automatic moderation for configured conditions
- Warning system with configurable thresholds
- Join verification or CAPTCHA only where implemented through a safe, privacy-conscious flow
- Suspicious activity indicators based on observable events
- Moderation audit log and manual review controls

Use conservative defaults. Avoid false claims that automated moderation can identify every harmful message or user. Provide moderators with an explanation of the rule that triggered an action. Include allowlists, exclusions, and a way for authorized staff to reverse eligible actions.

## 11. Messaging, scheduling, and automation

Implement:

- Broadcast to selected authorized groups/channels
- Scheduled messages with timezone-aware display and storage
- Recurring messages with clear recurrence controls
- Welcome and goodbye messages
- Configurable automatic replies
- Reusable message templates
- Bulk announcements with per-destination delivery tracking
- Preview and confirmation before sending
- Pause, resume, and cancel for queued campaigns and jobs

Use bounded concurrency, per-chat ordering where needed, Telegram's returned `retry_after` guidance, exponential backoff for transient failures, and idempotency protection. Do not retry permanent failures indefinitely. Respect Telegram rate limits and bot permissions. Make job status durable across restarts.

## 12. Background jobs and reliability

Use a durable job queue for scheduling, broadcasts, retries, and recurring work. Jobs must include:

- Explicit state transitions
- Idempotency keys
- Attempt counters and retry classification
- Next-attempt timestamps
- Cancellation support
- Per-destination results
- Dead-letter or terminal-failure handling
- Structured, redacted logs

Prevent duplicate delivery when a worker restarts or a request is retried. Ensure cancellation is checked between safe work units. Never report a message as delivered until Telegram confirms the API request.

## 13. Notifications and monitoring

Implement:

- In-app notifications for bot disconnection, permission changes, failed jobs, and completed campaigns
- Webhook health and last-received timestamps
- Telegram API error summaries with sensitive values redacted
- Retry and queue health indicators
- Supabase connection and query error monitoring
- Database/storage/egress usage tracking where the relevant metrics are available
- Clear degraded-service states

Do not fabricate infrastructure metrics that cannot be obtained from the configured service. Distinguish measured values from estimates.

## 14. Supabase Free Plan efficiency

Initial design target supplied for this project:

- 500 MB PostgreSQL database
- 50,000 monthly active users
- 1 GB file storage
- 5 GB egress
- 5 GB cached egress

Treat these as planning targets, not guaranteed permanent quotas. Verify current provider limits in official documentation before making claims in product documentation.

Optimize through:

- Pagination and selective columns
- Appropriate indexes
- Avoiding repeated polling and unnecessary realtime subscriptions
- Batching where safe
- Retention/cleanup policies for logs and job records
- Avoiding unnecessary file storage
- Monitoring actual usage and warning before approaching limits

Do not generate artificial traffic or fake activity to keep a free project awake. Document provider inactivity/pause behavior and operational limitations accurately.

## 15. UI/UX direction

Create a clean, modern, Telegram-inspired SaaS interface:

- White/light primary canvas
- Sky-blue accents with slate neutrals
- Clear typography and restrained borders
- Mobile-first responsive layouts
- Navigation suitable for narrow phone screens
- Consistent spacing and reusable components
- Accessible contrast, keyboard navigation, labels, and focus states
- Tables that become usable cards or horizontally scrollable views on mobile
- Clear confirmation dialogs for destructive or high-impact actions

Avoid purple/neon gradients, glow effects, excessive animation, decorative stat cards, marketing filler, and fake dashboard numbers. Prioritize operational clarity over decoration.

All controls must work. Include loading, empty, error, disabled, permission-denied, and success states. Confirm destructive actions and show the exact target chat or workspace.

## 16. Testing and quality gates

Add tests appropriate to the architecture:

- Unit tests for validation, permissions, scheduling, retry logic, and domain services
- Integration tests for database access and RLS behavior
- Tests proving one workspace cannot read or mutate another workspace's data
- Telegram API adapter tests using controlled test doubles only in test code
- Webhook verification and malformed-payload tests
- Job idempotency, retry, and cancellation tests
- UI tests for critical flows where practical

Run and fix:

- TypeScript type check
- Lint
- Unit tests
- Integration tests where credentials/environment permit
- Production build

Do not weaken or remove checks to obtain a green result. If a check cannot run because a secret or external service is unavailable, report that limitation precisely.

## 17. Documentation and setup

Create or update:

- `README.md` with product overview and setup
- `docs/ARCHITECTURE.md`
- `docs/DATABASE.md`
- `docs/TELEGRAM_SETUP.md`
- `docs/SECURITY.md`
- `docs/DEPLOYMENT.md`
- `docs/FEATURES.md`
- `docs/TESTING.md`
- `docs/SUPABASE_FREE_PLAN.md`
- `.env.example`

Document required Supabase configuration, Telegram bot creation and permission setup, webhook deployment, encryption key configuration, migrations, local development, production deployment, and troubleshooting. Never include real credentials.

## 18. Implementation phases

Complete the phases in order, but continue through all phases unless an actual external blocker prevents progress.

### Phase 0 — Audit and plan
Inspect the complete repository and report its current state. Identify the framework, existing code, branch, workflows, scripts, and missing infrastructure. Produce a concise implementation plan. Then proceed without waiting for approval unless a destructive or credential-dependent decision is unavoidable.

### Phase 1 — Foundation
Set up or repair the application structure, strict TypeScript, design system, Supabase clients, environment validation, migrations, authentication, workspace model, and RLS.

### Phase 2 — Telegram bot foundation
Implement secure bot onboarding, encrypted token handling, bot status, webhook verification, chat discovery/connection, and permission checks.

### Phase 3 — Group and channel management
Implement real supported group/channel operations and permission-aware UI.

### Phase 4 — Moderation
Implement moderation configuration, rules, warnings, logs, and supported automated actions.

### Phase 5 — Messaging and scheduling
Implement templates, scheduled and recurring messages, broadcast campaigns, durable queue processing, retries, and cancellation.

### Phase 6 — Dashboard and monitoring
Connect the dashboard to real data; implement notifications, health indicators, and usage monitoring.

### Phase 7 — Hardening and release readiness
Complete security review, RLS verification, tests, documentation, responsive/accessibility review, production build, and deployment configuration.

## 19. Acceptance criteria

The project is ready only when:

- A user can authenticate and create or access an isolated workspace.
- An owner can securely connect a Telegram bot.
- The app verifies the bot and its actual permissions.
- Authorized groups/channels can be connected and managed through real Telegram API operations.
- Unsupported operations are disabled or clearly explained.
- Moderation, messaging, scheduling, broadcasts, retries, and cancellation work end-to-end where supported.
- Jobs and audit history survive application restarts.
- RLS prevents cross-workspace access.
- Secrets are protected and never exposed to the browser or logs.
- The interface works on mobile and desktop.
- Type checks, lint, tests, and production build pass, or remaining external blockers are explicitly documented.
- Documentation accurately reflects implemented behavior.

## 20. Final report required from the agent

At completion, provide:

1. Repository audit findings
2. Files and major modules created or changed
3. Features implemented, grouped by phase
4. Database migrations and RLS policies added
5. Environment variables and external dashboard setup still required
6. Tests and commands run, with actual pass/fail results
7. Deployment status and verified URL only if confirmed by deployment output
8. Known limitations and blocked items
9. Commit SHA(s)

Use these status labels accurately: **Implemented**, **Configured**, **Needs owner setup**, **Blocked**, or **Not implemented**. Do not claim “100% complete” without evidence for every acceptance criterion.
