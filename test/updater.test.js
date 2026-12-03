'use strict';
// The automatic updater: release archives, version rules, and a full run of an installed copy
// that updates itself, then refuses a broken release and goes back to the working version
// with the school's data intact. Runs on Windows, macOS and Linux (see the GitHub workflow).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { fork, execFileSync } = require('child_process');
const tar = require('../src/updater/tar');
const version = require('../src/updater/version');
const { inHours } = require('../src/updater/launcher');
const feed = require('../src/updater/feed');

const ROOT = path.join(__dirname, '..');

// ---- small parts ---------------------------------------------------------------------------
test('release archives: files and folders come back exactly, long and accented names included', () => {
  const long = `${'dossier-'.repeat(15)}/fichier-très-long-${'x'.repeat(90)}.js`;
  const entries = [
    { name: 'a', type: 'dir' },
    { name: 'a/b.txt', data: Buffer.from('bonjour\n') },
    { name: long, data: crypto.randomBytes(5000) },
    { name: 'empty.txt', data: Buffer.alloc(0) },
  ];
  const out = path.join(ROOT, '.test-homes', `tar-${process.pid}`);
  fs.rmSync(out, { recursive: true, force: true });
  tar.extract(tar.pack(entries), out);
  try {
    assert.strictEqual(fs.readFileSync(path.join(out, 'a', 'b.txt'), 'utf8'), 'bonjour\n');
    assert.ok(fs.readFileSync(path.join(out, ...long.split('/'))).equals(entries[2].data));
    assert.strictEqual(fs.statSync(path.join(out, 'empty.txt')).size, 0);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('release archives: an entry that would land outside the folder is refused and nothing is kept', () => {
  for (const bad of ['../evil.js', '/etc/evil', 'C:/evil', 'a/../../evil']) {
    assert.throws(() => tar.safeRelative(bad), /unsafe path/, bad);
  }
  // A hand-made archive with "../" inside (the packer itself refuses to make one).
  const ok = tar.list(require('zlib').gunzipSync(tar.pack([{ name: 'x/evil.js', data: Buffer.from('1') }])));
  assert.strictEqual(ok.length, 1);
  const raw = require('zlib').gunzipSync(tar.pack([{ name: 'xx/evil.js', data: Buffer.from('1') }]));
  raw.write('../evil.js\0', 0, 'utf8'); // same length as "xx/evil.js"
  let sum = 0; for (let i = 0; i < 512; i++) sum += (i >= 148 && i < 156) ? 32 : raw[i];
  raw.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  const out = path.join(ROOT, '.test-homes', `tar-bad-${process.pid}`);
  assert.throws(() => tar.extract(require('zlib').gzipSync(raw), out), /unsafe path/);
  assert.ok(!fs.existsSync(out));
});

test('version numbers and Node.js requirements', () => {
  assert.ok(version.compare('1.10.0', '1.9.9') > 0);
  assert.ok(version.compare('v2.0.0', '2.0.0') === 0);
  assert.ok(version.compare('2.0.0-beta', '2.0.0') < 0);
  assert.ok(version.nodeSatisfies('>=22.15', 'v22.15.0'));
  assert.ok(version.nodeSatisfies('>=22.15', 'v24.1.0'));
  assert.ok(!version.nodeSatisfies('>=22.15', 'v22.14.9'));
  assert.ok(!version.nodeSatisfies('>=24', 'v22.20.0'));
});

test('quiet hours, including hours that run past midnight', () => {
  const at = (h) => new Date(2026, 0, 5, h, 30);
  assert.ok(inHours('19-6', at(22)) && inHours('19-6', at(3)) && !inHours('19-6', at(12)));
  assert.ok(inHours('8-17', at(9)) && !inHours('8-17', at(18)));
  assert.ok(!inHours('off', at(22)) && !inHours('', at(22)));
});

test('downloads must use https (plain http only for this computer itself)', () => {
  assert.throws(() => feed.checkUrl('http://example.com/x'), /insecure/);
  assert.ok(feed.checkUrl('https://github.com/x'));
  assert.ok(feed.checkUrl('http://127.0.0.1:9/x'));
});

// ---- a whole installed copy, updating itself ---------------------------------------------------
// The test copies have no libraries of their own: inside this project folder Node.js finds them
// in the project's node_modules. (The real release files include them; the GitHub workflow
// installs those on Windows, macOS and Linux.)
function appFiles() {
  return execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT }).toString('utf8').split('\0')
    .filter((f) => f && !/^(test|\.github)\//.test(f) && fs.existsSync(path.join(ROOT, f)));
}

function makeRelease(v, { broken = false } = {}) {
  const entries = [];
  for (const f of appFiles()) {
    let data = fs.readFileSync(path.join(ROOT, f));
    if (f === 'package.json') { const p = JSON.parse(data); p.version = v; data = Buffer.from(JSON.stringify(p, null, 2)); }
    if (broken && f === 'server.js') data = Buffer.from("console.error('this release is broken on purpose'); process.exit(3);\n");
    entries.push({ name: f, data });
  }
  return tar.pack(entries);
}

function feedServer() {
  const files = new Map();
  let latest = null;
  const server = http.createServer((req, res) => {
    if (req.url === '/latest.json') {
      if (!latest) { res.writeHead(404); return res.end(); }
      const base = `http://127.0.0.1:${server.address().port}`;
      const name = `csma-school-${latest}.tar.gz`;
      return res.end(JSON.stringify({ tag_name: `v${latest}`, body: `Notes for ${latest}`, assets: [
        { name, browser_download_url: `${base}/${name}` },
        { name: `${name}.sha256`, browser_download_url: `${base}/${name}.sha256` },
      ] }));
    }
    const f = files.get(req.url.slice(1));
    if (!f) { res.writeHead(404); return res.end(); }
    res.end(f);
  });
  return {
    server,
    publish(v, buf) {
      const name = `csma-school-${v}.tar.gz`;
      files.set(name, buf);
      files.set(`${name}.sha256`, `${crypto.createHash('sha256').update(buf).digest('hex')}  ${name}\n`);
      latest = v;
    },
  };
}

function health(port) {
  return new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port, path: '/healthz', timeout: 3000, agent: false }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve(null); } });
    }).on('error', () => resolve(null));
  });
}

async function until(what, fn, seconds = 90) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

test('an installed copy updates itself, keeps the data, and undoes a broken release', { timeout: 300000 }, async (t) => {
  const homeDir = path.join(ROOT, '.test-homes', `home-${process.pid}`);
  fs.rmSync(homeDir, { recursive: true, force: true });
  const feedSrv = feedServer();
  await new Promise((r) => feedSrv.server.listen(0, '127.0.0.1', r));
  const feedUrl = `http://127.0.0.1:${feedSrv.server.address().port}/latest.json`;
  let svc;
  t.after(async () => {
    if (svc && svc.exitCode === null) {
      await new Promise((r) => {
        const force = setTimeout(() => { try { svc.kill('SIGKILL'); } catch { /* gone */ } r(); }, 30000);
        svc.once('exit', () => { clearTimeout(force); r(); });
        svc.send('shutdown');
      });
    }
    feedSrv.server.close();
    feedSrv.server.closeAllConnections();
    // Windows may hold a file a moment longer after a process ends.
    if (process.env.KEEP_TEST_HOME) return;
    for (let i = 0; i < 10; i++) { try { fs.rmSync(homeDir, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  });

  // Install version 1.0.0 the way the installers do (without registering a system service).
  const unpacked = path.join(ROOT, '.test-homes', `unpacked-${process.pid}`);
  fs.rmSync(unpacked, { recursive: true, force: true });
  tar.extract(makeRelease('1.0.0'), unpacked);
  execFileSync(process.execPath, [path.join(unpacked, 'scripts', 'service', 'setup.js'), 'install', '--no-service', '--home', homeDir, '--feed', feedUrl], { stdio: 'pipe' });
  fs.rmSync(unpacked, { recursive: true, force: true });
  const envFile = path.join(homeDir, '.env');
  fs.writeFileSync(envFile, fs.readFileSync(envFile, 'utf8')
    .replace(/^PORT=.*$/m, 'PORT=0').replace(/^HOST=.*$/m, 'HOST=127.0.0.1').replace(/^UPDATE_CHECK_HOURS=.*$/m, 'UPDATE_CHECK_HOURS=0')
    .replace(/^LOG_LEVEL=.*$/m, 'LOG_LEVEL=info'));
  assert.ok(fs.existsSync(path.join(homeDir, 'versions', '1.0.0', 'server.js')));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(homeDir, 'current.json'), 'utf8')).version, '1.0.0');

  svc = fork(path.join(homeDir, 'service.js'), [], { env: { ...process.env, CSMA_HOME: homeDir, NODE_ENV: '' }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const statusFile = path.join(homeDir, 'update-status.json');
  const status = () => { try { return JSON.parse(fs.readFileSync(statusFile, 'utf8')); } catch { return {}; } };
  const running = async (v) => { const s = status(); if (!s.port) return false; const h = await health(s.port); return h && h.version === v && h; };
  await until('version 1.0.0 running', () => running('1.0.0'));

  // The school's data: an account created in version 1.0.0.
  execFileSync(process.execPath, [path.join(homeDir, 'versions', '1.0.0', 'scripts', 'create-admin.js'), 'head.teacher', 'Head Teacher'], { stdio: 'pipe', env: { ...process.env, NODE_ENV: '' } });
  const Database = require('../src/sqlite');
  const accounts = () => {
    const d = new Database(path.join(homeDir, 'data', 'school.db'), { readonly: true });
    try { return d.prepare('SELECT username FROM users').all().map((r) => r.username); } finally { d.close(); }
  };
  assert.deepStrictEqual(accounts(), ['head.teacher']);

  // 1.0.1 is published; the administrator clicks "Install now".
  feedSrv.publish('1.0.1', makeRelease('1.0.1'));
  fs.writeFileSync(path.join(homeDir, 'update-request'), 'install');
  await until('version 1.0.1 running', () => running('1.0.1'));
  await until('status updated', () => status().state === 'updated');
  const cur = JSON.parse(fs.readFileSync(path.join(homeDir, 'current.json'), 'utf8'));
  assert.deepStrictEqual([cur.version, cur.previous], ['1.0.1', '1.0.0']);
  assert.deepStrictEqual(accounts(), ['head.teacher'], 'data kept through the update');
  assert.ok(fs.readdirSync(path.join(homeDir, 'backups')).some((f) => f.startsWith('school-pre-update-v1.0.0-to-v1.0.1-')), 'backup before the update');
  assert.strictEqual(status().history[0].ok, true);

  // 1.0.2 is broken: it is tried, fails its checks, and 1.0.1 comes back with the data.
  feedSrv.publish('1.0.2', makeRelease('1.0.2', { broken: true }));
  fs.writeFileSync(path.join(homeDir, 'update-request'), 'install');
  await until('broken release undone', () => status().state === 'failed', 120);
  assert.ok(status().failedVersions.includes('1.0.2'));
  assert.match(status().message, /1\.0\.2 failed its checks and was undone/);
  await until('version 1.0.1 running again', () => running('1.0.1'));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(homeDir, 'current.json'), 'utf8')).version, '1.0.1');
  assert.ok(!fs.existsSync(path.join(homeDir, 'versions', '1.0.2')));
  assert.deepStrictEqual(accounts(), ['head.teacher'], 'data kept after the failed update');

  // Checking again does not retry the broken version.
  fs.writeFileSync(path.join(homeDir, 'update-request'), 'install');
  await until('broken version skipped', () => status().state === 'skipped');
  assert.ok(fs.readFileSync(path.join(homeDir, 'logs', 'school.log'), 'utf8').includes('update installed'));
});
