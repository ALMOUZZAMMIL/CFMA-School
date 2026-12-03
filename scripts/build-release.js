'use strict';
// Builds the release files of the app (run by GitHub Actions when a version is published; it
// also works on any computer for a test):
//
//   node scripts/build-release.js [--out dist] [--version 1.2.3]
//
// Writes into the output folder:
//   csma-school-<version>.tar.gz         the complete app with its libraries, ready to run
//                                        (what installed copies download to update themselves)
//   csma-school-<version>.tar.gz.sha256  its SHA-256 fingerprint
//
// --version changes the version written inside the archive (used by the automatic tests to
// make "newer" releases). Normally the version comes from package.json.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const tar = require('../src/updater/tar');

const ROOT = path.join(__dirname, '..');
// Files that are only for developers and never go to schools.
const SKIP = [/^test\//, /^\.github\//, /^vercel\.json$/, /^\.gitignore$/, /^scripts\/export-demo/, /^scripts\/demo-scans\.js$/];

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
}

function npm(args, cwd) {
  // npm is a .cmd file on Windows, which must be started through the command shell.
  const isWin = process.platform === 'win32';
  execFileSync(isWin ? 'npm.cmd' : 'npm', args, { cwd, stdio: 'inherit', shell: isWin });
}

function walk(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (e.isDirectory()) { out.push({ name: rel, type: 'dir' }); walk(full, base, out); }
    else if (e.isFile()) out.push({ name: rel, data: fs.readFileSync(full) });
    else throw new Error(`unexpected file type (link?) in the release: ${rel}`);
  }
  return out;
}

function build({ out = path.join(ROOT, 'dist'), version } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const v = version || pkg.version;
  const stage = path.join(out, `stage-${v}`);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });

  // 1. The app's own files, as recorded in git (so nothing private lying around is included).
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT }).toString('utf8').split('\0').filter(Boolean);
  for (const f of files) {
    if (SKIP.some((re) => re.test(f))) continue;
    const src = path.join(ROOT, f);
    if (!fs.existsSync(src)) continue; // deleted but not yet committed
    const dst = path.join(stage, f);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  if (version) {
    const p = JSON.parse(fs.readFileSync(path.join(stage, 'package.json'), 'utf8'));
    p.version = v;
    fs.writeFileSync(path.join(stage, 'package.json'), `${JSON.stringify(p, null, 2)}\n`);
  }

  // 2. The libraries the app needs to run (not the developer tools), exactly as locked.
  // No command shortcuts (node_modules/.bin): the app does not use them, and they are links
  // that do not travel well between Windows, macOS and Linux.
  npm(['ci', '--omit=dev', '--no-bin-links', '--no-audit', '--no-fund'], stage);

  // 3. One archive and its fingerprint.
  const archive = path.join(out, `csma-school-${v}.tar.gz`);
  const buf = tar.pack(walk(stage));
  fs.writeFileSync(archive, buf);
  const sum = crypto.createHash('sha256').update(buf).digest('hex');
  fs.writeFileSync(`${archive}.sha256`, `${sum}  ${path.basename(archive)}\n`);
  fs.rmSync(stage, { recursive: true, force: true });
  console.log(`Built ${path.relative(process.cwd(), archive)} (${(buf.length / 1048576).toFixed(1)} MB, sha256 ${sum})`);
  return { archive, sha256: sum, version: v };
}

if (require.main === module) build({ out: arg('out') && path.resolve(arg('out')), version: arg('version') });
module.exports = { build };
