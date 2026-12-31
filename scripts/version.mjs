#!/usr/bin/env node
// Single source of truth for the app version.
//
// Usage:
//   node scripts/version.mjs current
//   node scripts/version.mjs next            # derive bump from commits since last tag
//   node scripts/version.mjs set 1.2.3       # apply an explicit semver
//
// Reads and writes version.properties (Android + single source of truth) and
// keeps package.json and package-lock.json in sync.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const propsPath = join(root, 'version.properties');
const pkgPath = join(root, 'package.json');
const lockPath = join(root, 'package-lock.json');

function readProps() {
  const text = readFileSync(propsPath, 'utf8');
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z_]+)=(.*)$/.exec(line.trim());
    if (match) values[match[1]] = match[2];
  }
  const name = values.VERSION_NAME ?? '0.1.0';
  const code = Number.parseInt(values.VERSION_CODE ?? '1', 10);
  if (!/^\d+\.\d+\.\d+$/.test(name) || !Number.isInteger(code) || code < 1) {
    throw new Error('version.properties is invalid');
  }
  return { name, code };
}

function parseSemver(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value.trim());
  if (!match) throw new Error(`Invalid semantic version: ${value}`);
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

function bump(version, kind) {
  const parsed = parseSemver(version);
  if (kind === 'major') return `${parsed.major + 1}.0.0`;
  if (kind === 'minor') return `${parsed.major}.${parsed.minor + 1}.0`;
  return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
}

function git(args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

/** Determine the bump from conventional commits since the last release tag. */
function nextVersion(current) {
  const lastTag = git(['describe', '--tags', '--abbrev=0', '--match', 'v*']).replace(/^v/, '');
  const fromVersion = lastTag || current;
  const range = lastTag ? `${lastTag}..HEAD` : 'HEAD';
  const log = git(['log', range, '--pretty=format:%B%x1e']);
  if (!log) return { version: bump(fromVersion, 'patch'), from: fromVersion, kind: 'patch' };

  const subjects = git(['log', range, '--pretty=format:%s%x1e'])
    .split('\x1e')
    .map((s) => s.trim())
    .filter(Boolean);
  // Ignore the automated release commit itself.
  const meaningful = subjects.filter((s) => !/^chore\(release\):/i.test(s));
  if (meaningful.length === 0) return { version: fromVersion, from: fromVersion, kind: 'none' };

  let kind = 'patch';
  if (/(^|\n)BREAKING CHANGE:/.test(log) || /^[a-z]+(\([^)]+\))?!:/m.test(log)) kind = 'major';
  else if (/^feat(\([^)]+\))?:/m.test(log)) kind = 'minor';
  return { version: bump(fromVersion, kind), from: fromVersion, kind };
}

function apply(name) {
  const parsed = parseSemver(name);
  const normalized = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  const current = readProps();
  const code = current.code + 1;
  writeFileSync(propsPath, `VERSION_NAME=${normalized}\nVERSION_CODE=${code}\n`, 'utf8');

  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  pkg.version = normalized;
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  lock.version = normalized;
  if (lock.packages && lock.packages['']) lock.packages[''].version = normalized;
  writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`, 'utf8');
  return { name: normalized, code };
}

const [command, arg] = process.argv.slice(2);
if (command === 'current') {
  const current = readProps();
  process.stdout.write(`${current.name}\n`);
} else if (command === 'next') {
  const result = nextVersion(readProps().name);
  if (process.argv.includes('--github-output')) {
    const out = process.env.GITHUB_OUTPUT;
    if (out) {
      writeFileSync(out, `version=${result.version}\nbump=${result.kind}\nfrom=${result.from}\n`, { flag: 'a' });
    }
  }
  process.stdout.write(`${JSON.stringify(result)}\n`);
} else if (command === 'set' && arg) {
  const result = apply(arg);
  process.stdout.write(`${JSON.stringify(result)}\n`);
} else {
  process.stderr.write('Usage: version.mjs current | next [--github-output] | set <semver>\n');
  process.exit(1);
}
