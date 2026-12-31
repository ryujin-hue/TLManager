# Android app

TLManager includes an Android app under `android/`. It is a Java WebView shell that loads the deployed TLManager web app over HTTPS and adds update checking, update download and APK installation through GitHub Releases. All management features, authentication, and server checks live in the web app; the APK contains no Telegram or Supabase logic and no secrets.

Architecture note: the extended master prompt prefers native Kotlin + Jetpack Compose. This repository instead wraps the complete, mobile-first Next.js web app, because the app is server-rendered with server actions and the backend contracts stay in one place. Every platform flow (sign-in/logout, workspace selection, dashboard, bots, chats, moderation, composing, scheduling, broadcasts, notifications, account settings) is available in the WebView through the same server authorization and RLS rules. A separate native Compose client is **Not implemented**.

## Requirements

- Android 8.0+ (min SDK 26), target SDK 35
- JDK 17
- Android SDK with `platforms;android-35` and `build-tools;35.0.0`
- The web app must be deployed and reachable on an HTTPS URL (`APP_URL`)

## Build locally

```bash
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=/path/to/android-sdk
export TLMANAGER_APP_URL=https://your-app.example.com
export TLMANAGER_UPDATE_REPO=ryujin-hue/TLManager   # default; owner/repo for GitHub Releases

node scripts/android-build.mjs          # debug APK (com.tlmanager.app.debug)
node scripts/android-build.mjs --release # release APK, needs signing variables below
```

Output: `dist/tlmanager-android-v<version>.apk`. The version comes from `version.properties` (shared with the web app).

If `TLMANAGER_APP_URL` is missing or still points at `tlmanager.example.com`, the app shows a setup message instead of loading a URL. The build setting cannot be changed after the APK is built; rebuild with the real URL.

## Signing

Create a keystore once and keep it outside the repository:

```bash
keytool -genkeypair -keystore release.keystore -alias tlmanager \
  -keyalg RSA -keysize 2048 -validity 10000
```

Set these environment variables for release builds:

| Variable | Meaning |
| --- | --- |
| `ANDROID_KEYSTORE_FILE` | Path to the keystore file |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias |
| `ANDROID_KEY_PASSWORD` | Key password |

For the GitHub Actions release workflow, add these repository secrets instead:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 release.keystore` |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias |
| `ANDROID_KEY_PASSWORD` | Key password |

Without these secrets the release workflow builds a debug-signed APK. That APK installs for new users, but later in-app updates cannot replace it because Android requires the same signing key. Configure the secrets for production releases and keep the keystore safe; losing it means users must uninstall before installing a new release.

## Auto-update flow

1. About 1.5 seconds after launch, the app checks for updates if the last check was more than 6 hours ago. The **Check update** button in the top bar checks immediately.
2. It requests `https://api.github.com/repos/<TLMANAGER_UPDATE_REPO>/releases/latest`.
3. It compares the release tag (for example `v0.2.0`) with the installed `versionName` using semantic version numbers.
4. If the release is newer, the app shows the version, release notes, and a **Download and install** button.
5. It downloads the APK asset to the app-specific external download directory and shows progress.
6. It verifies the APK SHA-256 against the GitHub asset digest or, when that is absent, the published `.sha256` asset next to the APK. If no valid checksum can be obtained or the digest does not match, the download is deleted and installation is refused.
7. If Android has not allowed installs from TLManager, the app opens the system setting "Install unknown apps". After the owner grants it, the installer opens on return to the app.
8. The owner confirms installation in the Android package installer. The app does not install silently and does not bypass Android consent screens.

Notes and limits:

- The update check uses the unauthenticated GitHub API (60 requests per hour per IP). The 6-hour local throttle keeps normal use well below this.
- Only APK assets are considered. The release asset name is `tlmanager-android-v<version>.apk`.
- Auto-update only works for GitHub Releases on the configured repository. Private repositories are not supported by the unauthenticated API; this repository's releases are public.
- Android may block automatic updates if the new APK is signed with a different key than the installed one.

## WebView security settings

- HTTPS only for the app origin; cleartext HTTP traffic is disabled in the manifest.
- Links to the configured host stay in the WebView. Other HTTPS, HTTP, `mailto:` and `tel:` links open in the device's external app; unknown schemes are blocked.
- Mixed content is blocked, file and content access are disabled, and no JavaScript bridge is exposed to web pages.
- Third-party cookies are disabled; the first-party Supabase session cookies work normally.
- Android backup is disabled (`allowBackup=false`) so WebView session storage is not copied to cloud backup.
- Permissions: `INTERNET` and `REQUEST_INSTALL_PACKAGES` only. The install permission is used solely for self-updates and still needs the user's confirmation each time.

## Verification done in this repository

- Release APK built locally with JDK 17 and Android SDK 35 against a local test keystore (not committed), and verified with `aapt2 dump badging` and `apksigner verify`.
- `./gradlew lintDebug testDebugUnitTest` covers Android lint and unit tests for version comparison, checksum parsing and checksum verification.
- Debug and release builds both succeed locally via `scripts/android-build.mjs`.
- Not verified on a physical device or emulator: this environment has no emulator or device, and no real TLManager server URL exists yet. Test loading the app, login, back navigation, and a real GitHub Release update on a device after the owner sets `APP_URL` and publishes a release.
- The release APK attached to GitHub Releases needs the owner's signing secrets and `APP_URL`. Until then, no verified release APK URL exists.
