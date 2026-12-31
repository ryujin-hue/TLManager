# Versioning, releases and auto-update

## Version source

`version.properties` is the single source of truth:

```
VERSION_NAME=0.1.0
VERSION_CODE=1
```

`scripts/version.mjs` keeps `version.properties`, `package.json` and `package-lock.json` in sync, and the Android Gradle build reads the same file.

| Command | Effect |
| --- | --- |
| `npm run version:current` | Print the current version |
| `npm run version:next` | Print the next version from commits since the last `v*` tag |
| `node scripts/version.mjs set 1.2.3` | Set an explicit version and increment the Android version code |

Bump rules for commits since the last `v*` tag:

- `BREAKING CHANGE:` in the body or `type:` with `!` (for example `feat!:`) → major
- `feat:` → minor
- anything else → patch
- only `chore(release):` commits since the tag → no release

Use [Conventional Commits](https://www.conventionalcommits.org/) prefixes (`feat:`, `fix:`, `docs:`, `chore:`) so the automatic bump matches the change.

## Workflows

| File | Trigger | What it does |
| --- | --- | --- |
| `.github/workflows/release.yml` | Push to `main`, manual dispatch | Runs typecheck, lint and tests; builds the OpenNext Cloudflare bundle with placeholder values; computes the next version; commits the version bump and pushes a `v<version>` tag; builds the Android APK; creates a GitHub Release with the APK and its SHA-256; deploys to Cloudflare Workers and sets Worker secrets when Cloudflare credentials are present |
| `.github/workflows/worker-cron.yml` | Every 5 minutes, manual dispatch | Calls `POST <APP_URL>/api/jobs/process` with `Authorization: Bearer <CRON_SECRET>` |
| `.github/workflows/ci.yml` | Pull requests, manual dispatch | Runs checks, Cloudflare bundle build, and an Android debug APK build |

Release commits use the message `chore(release): v<version> [skip ci]`. The `[skip ci]` marker and the fact that pushes made with the default `GITHUB_TOKEN` do not trigger new workflow runs prevent release loops.

The release job runs with `permissions: contents: write`. If your organization restricts workflow permissions, allow write access under **Settings → Actions → General → Workflow permissions**.

## GitHub configuration

Repository variables (**Settings → Secrets and variables → Actions → Variables**):

| Variable | Used by | Notes |
| --- | --- | --- |
| `APP_URL` | Release, worker cron, Android build | Public HTTPS URL of the deployed app, no trailing slash. Used as the WebView start URL and for webhooks/auth redirects |

Repository secrets (**Settings → Secrets and variables → Actions → Secrets**):

| Secret | Used by | Required for |
| --- | --- | --- |
| `CRON_SECRET` | Worker cron, Cloudflare deploy | Worker authentication (same value as the runtime env) |
| `NEXT_PUBLIC_SUPABASE_URL` | Cloudflare deploy | Build and runtime env |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Cloudflare deploy | Build and runtime env |
| `SUPABASE_SERVICE_ROLE_KEY` | Cloudflare deploy | Runtime secret |
| `BOT_TOKEN_ENCRYPTION_KEY` | Cloudflare deploy | Runtime secret |
| `CLOUDFLARE_API_TOKEN` | Cloudflare deploy | Worker deployment and secret upload |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare deploy | Worker deployment |
| `ANDROID_KEYSTORE_BASE64` | Android release build | Release signing; without it a debug APK is built |
| `ANDROID_KEYSTORE_PASSWORD` | Android release build | Release signing |
| `ANDROID_KEY_ALIAS` | Android release build | Release signing |
| `ANDROID_KEY_PASSWORD` | Android release build | Release signing |

If Cloudflare or Android signing values are missing, the workflow still runs checks, versioning and the remaining steps. When `APP_URL` is missing, the Android build and GitHub Release are skipped with a workflow warning, because an APK without a server URL is not useful. Set `APP_URL` before the first release.

## Auto-update chain

1. A push to `main` produces a new `v<version>` tag and a GitHub Release with `tlmanager-android-v<version>.apk` and a `.sha256` file.
2. The installed Android app reads `/releases/latest` on GitHub and compares the tag with its own `versionName`.
3. If newer, it downloads the APK, verifies the GitHub asset SHA-256 digest when present, and opens the Android installer.

See `docs/ANDROID.md` for the app side and signing requirements.

## Cloudflare deployment from the release workflow

When `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` and the app secrets are present, the release job:

1. Rebuilds the OpenNext bundle with the real public Supabase values.
2. Deploys the Worker (`tlmanager`) with `wrangler deploy`.
3. Uploads `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `BOT_TOKEN_ENCRYPTION_KEY`, `APP_URL` and `CRON_SECRET` as Worker secrets.

Without the Cloudflare token, the deploy step is skipped and the release is still created.

## Manual release

```bash
# Run checks first
npm run check

# Bump and tag manually if needed
node scripts/version.mjs set 0.2.0
git add package.json package-lock.json version.properties
git commit -m "chore(release): v0.2.0 [skip ci]"
git tag v0.2.0
git push origin main --tags
```

Create the GitHub Release from the tag, or let the next push to `main` compute the bump automatically.
