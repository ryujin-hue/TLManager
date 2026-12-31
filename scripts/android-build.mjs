#!/usr/bin/env node
// Builds the Android WebView shell and copies the APK to dist/.
//
// Environment:
//   ANDROID_HOME / ANDROID_SDK_ROOT  Android SDK (platform 35 + build-tools 35.0.0)
//   JAVA_HOME                        JDK 17
//   TLMANAGER_APP_URL                HTTPS URL loaded by the app
//   TLMANAGER_UPDATE_REPO            GitHub "owner/repo" for release checks
//   ANDROID_KEYSTORE_FILE, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS, ANDROID_KEY_PASSWORD
//                                    Release signing (optional; without it a debug APK is built)
//
// Usage: node scripts/android-build.mjs [--release]

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const androidDir = join(root, 'android');
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
const hasKeystore = Boolean(process.env.ANDROID_KEYSTORE_FILE);
const forceRelease = process.argv.includes('--release');
const variant = hasKeystore || forceRelease ? 'Release' : 'Debug';

if (!sdk || !existsSync(sdk)) {
  process.stderr.write('ANDROID_HOME (or ANDROID_SDK_ROOT) must point to an installed Android SDK.\n');
  process.exit(1);
}
if (!process.env.JAVA_HOME && !process.env.JAVA_HOME_17_X64) {
  process.stderr.write('JAVA_HOME must point to a JDK 17 installation.\n');
  process.exit(1);
}
if (variant === 'Release' && !hasKeystore) {
  process.stderr.write('Release build needs ANDROID_KEYSTORE_FILE, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS and ANDROID_KEY_PASSWORD.\n');
  process.exit(1);
}

const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
const result = spawnSync(gradlew, [`assemble${variant}`, '--no-daemon'], {
  cwd: androidDir,
  stdio: 'inherit',
  env: process.env,
});
if (result.status !== 0) process.exit(result.status ?? 1);

const props = readFileSync(join(root, 'version.properties'), 'utf8');
const version = /VERSION_NAME=(.+)/.exec(props)?.[1]?.trim() ?? '0.0.0';
const source = join(androidDir, 'app', 'build', 'outputs', 'apk', variant.toLowerCase(),
  variant === 'Release' ? 'app-release.apk' : 'app-debug.apk');
if (!existsSync(source)) {
  process.stderr.write(`APK not found at ${source}\n`);
  process.exit(1);
}
const dist = join(root, 'dist');
mkdirSync(dist, { recursive: true });
const target = join(dist, `tlmanager-android-v${version}.apk`);
copyFileSync(source, target);
process.stdout.write(`APK: ${target}\n`);
