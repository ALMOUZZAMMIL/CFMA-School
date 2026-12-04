'use strict';
// Publishes a new version of the app, from your own computer, in one command:
//
//   npm run release -- patch      small fix              0.1.0 -> 0.1.1
//   npm run release -- minor      new feature            0.1.0 -> 0.2.0
//   npm run release -- major      big change             0.1.0 -> 1.0.0
//   npm run release -- 1.4.0      a version you choose
//
// Add  --notes "What changed, in one or two sentences"  or type it when asked: schools see it
// in Administration > Updates.
//
// What it does, in order (and stops at the first problem, changing nothing):
//   1. checks you are on the main branch, with everything committed and up to date with GitHub;
//   2. runs the translation check and all the automatic tests;
//   3. writes the new version number into package.json, commits it and tags it (v1.4.0);
//   4. sends both to GitHub.
// GitHub then tests the app again on Windows, macOS and Linux, builds the installers and the
// update file, and publishes the release. Every installed school copy finds it at its next check
// (within a few hours when connected to the internet) and installs it by itself.
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { npmCommand } = require('./npm-command');
const { execFileSync, spawnSync } = require('child_process');
const version = require('../src/updater/version');

const ROOT = path.join(__dirname, '..');

function fail(msg) { console.error(`\nStopped: ${msg}\nNothing was published.`); process.exit(1); }
function git(...args) { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim(); }
function step(msg) { console.log(`\n» ${msg}`); }
function npmRun(script) {
  const c = npmCommand(['run', script]);
  const r = spawnSync(c.file, c.args, { cwd: ROOT, stdio: 'inherit' });
  if (r.status !== 0) fail(`"npm run ${script}" did not pass. Fix the problem, commit, and try again.`);
}
function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); resolve(a.trim()); }));
}
function argValue(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function nextVersion(current, kind) {
  const v = version.parse(current);
  if (kind === 'patch') return `${v.major}.${v.minor}.${v.patch + 1}`;
  if (kind === 'minor') return `${v.major}.${v.minor + 1}.0`;
  if (kind === 'major') return `${v.major + 1}.0.0`;
  if (version.valid(kind)) return kind.replace(/^v/, '');
  return null;
}

async function main() {
  const kind = process.argv[2];
  const pkgFile = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  const next = kind && nextVersion(pkg.version, kind);
  if (!next) {
    console.log(`Current version: ${pkg.version}\nUsage: npm run release -- patch|minor|major|<x.y.z> [--notes "what changed"]`);
    process.exit(1);
  }
  if (version.compare(next, pkg.version) <= 0) fail(`${next} is not newer than the current version ${pkg.version}.`);

  step('Checking git');
  try { git('--version'); } catch { fail('git is not installed on this computer (https://git-scm.com).'); }
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
  if (branch !== 'main') fail(`you are on the branch "${branch}". Releases are made from main: run "git checkout main" first.`);
  if (git('status', '--porcelain')) fail('some changes are not committed yet. Commit them (or put them aside) first.');
  git('fetch', 'origin', 'main', '--tags');
  if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) fail('your main branch is not the same as GitHub\'s. Run "git pull" (and "git push" if you have new commits) first.');
  if (git('tag', '--list', `v${next}`)) fail(`version v${next} already exists.`);

  step('Running the checks and tests (this takes a minute)');
  npmRun('check-i18n');
  npmRun('test');

  let notes = argValue('notes');
  if (!notes) notes = await ask(`\nWhat changed in ${next}? (one or two sentences, shown to schools)\n> `);
  if (!notes) fail('please describe the changes (schools see this text).');

  step(`Publishing version ${next}`);
  pkg.version = next;
  fs.writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
  const lockFile = path.join(ROOT, 'package-lock.json');
  if (fs.existsSync(lockFile)) {
    const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    lock.version = next;
    if (lock.packages && lock.packages['']) lock.packages[''].version = next;
    fs.writeFileSync(lockFile, `${JSON.stringify(lock, null, 2)}\n`);
  }
  git('add', 'package.json', 'package-lock.json');
  git('commit', '-m', `Release ${next}`, '-m', notes);
  git('tag', '-a', `v${next}`, '-m', notes);
  try {
    git('push', 'origin', 'main');
    git('push', 'origin', `v${next}`);
  } catch (e) {
    fail(`sending to GitHub failed (${e.message.split('\n')[0]}). Your commit and tag are saved here: run "git push origin main" and "git push origin v${next}" when the connection works.`);
  }
  const remote = git('remote', 'get-url', 'origin').replace(/\.git$/, '').replace(/^git@github\.com:/, 'https://github.com/');
  console.log(`\nDone. GitHub is now testing and building version ${next} (about 15 minutes):`);
  console.log(`  progress: ${remote}/actions`);
  console.log(`  result:   ${remote}/releases/tag/v${next}`);
  console.log('Schools install it by themselves at their next check when connected to the internet.');
}

main();
