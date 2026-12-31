# TLManager — Agent Execution Command

Repository: https://github.com/ryujin-hue/TLManager

Read and execute `prompts/TLMANAGER_MASTER_BUILD_PROMPT.md` completely.

Start with a full repository audit, then implement every phase in order. Use Supabase PostgreSQL/Auth/RLS as the backend (never Cloudflare D1) and Telegram Bot API only for bots/chats where the owner has granted the required permissions. Build real functionality, secure all credentials, add migrations, tests, and documentation, and fix all errors.

Commit directly to `main`; do not open a pull request or create a feature branch. Do not use fake data, placeholder actions, stubs, TODO/FIXME comments, or TypeScript `any`. Preserve existing working code. Run typecheck, lint, tests, and production build. Continue until all work is complete or a genuine external blocker remains.

At the end, report implemented features, changed files, migrations/RLS, required owner configuration, exact test results, verified deployment status, blockers, and commit SHA. Never claim completion without evidence.
