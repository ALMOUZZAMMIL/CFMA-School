'use strict';
// Used only by GitHub Actions: installs a freshly built installer on a real Windows, macOS or
// Linux computer, exactly as a school would, and checks that
//   - the app starts in the background and answers, with the first-start page;
//   - the desktop / applications-menu icon exists;
//   - the installed copy updates itself to a newer release (served from this computer);
//   - stopping and starting the service works, and removing the app keeps the school's data.
// Must run with administrator rights (sudo on macOS/Linux).
//
//   node scripts/ci/installer-e2e.js --installer <file> --next <csma-school-x.y.z.tar.gz>
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');

const PRODUCT = 'CSMA School';
const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const HOME = isWin ? path.join(process.env.ProgramData, PRODUCT) : isMac ? `/Library/Application Support/${PRODUCT}` : '/opt/csma-school';

function arg(name) { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; }
function step(msg) { console.log(`\n=== ${msg}`); }
function run(cmd, args) {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', windowsHide: true });
  if (r.status !== 0) throw new Error(`${cmd} exited with ${r.status}${r.error ? `: ${r.error.message}` : ''}`);
}
function ps(script) { run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]); }

function get(p) {
  return new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: 3000, path: p, timeout: 5000, agent: false }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: d }));
    }).on('error', () => resolve(null)).on('timeout', function () { this.destroy(); });
  });
}
async function until(what, fn, seconds = 180) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const v = await fn();
    if (v) { console.log(`ok: ${what}`); return v; }
    if (Date.now() > end) {
      try { console.log(fs.readFileSync(path.join(HOME, 'logs', 'school.log'), 'utf8').split('\n').slice(-60).join('\n')); } catch { /* none */ }
      try { console.log(fs.readFileSync(path.join(HOME, 'update-status.json'), 'utf8')); } catch { /* none */ }
      throw new Error(`timed out waiting for: ${what}`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
async function versionRunning() { const r = await get('/healthz'); try { return r && r.status === 200 && JSON.parse(r.body).version; } catch { return null; } }

function restartService() {
  if (isWin) ps(`Stop-ScheduledTask -TaskName '${PRODUCT}'; Start-Sleep -Seconds 3; Start-ScheduledTask -TaskName '${PRODUCT}'`);
  else if (isMac) run('launchctl', ['kickstart', '-k', 'system/org.csma.school']);
  else run('systemctl', ['restart', 'csma-school']);
}

async function main() {
  const installer = path.resolve(arg('installer'));
  const next = path.resolve(arg('next'));
  const nextVersion = /csma-school-(.+)\.tar\.gz$/.exec(next)[1];

  step(`Installing ${path.basename(installer)}`);
  if (isWin) {
    const r = spawnSync(installer, ['/S'], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`installer exited with ${r.status}`);
  } else if (isMac) run('installer', ['-pkg', installer, '-target', '/']);
  else if (installer.endsWith('.deb')) run('dpkg', ['-i', installer]);
  else {
    const dir = fs.mkdtempSync('/tmp/csma-setup-');
    run('tar', ['-xzf', installer, '-C', dir]);
    const sub = fs.readdirSync(dir)[0];
    run(path.join(dir, sub, 'install.sh'), []);
  }
  const first = await until('app answers after install', versionRunning);
  console.log(`running version ${first}`);

  step('First start: the computer itself is led to "create the administrator account"');
  const home = await get('/');
  if (home.status !== 302 || home.headers.location !== '/first-run') throw new Error(`expected a redirect to /first-run, got ${home.status} ${home.headers.location}`);

  step('App icon');
  const icon = isWin ? path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop', `${PRODUCT}.lnk`)
    : isMac ? `/Applications/${PRODUCT}.app/Contents/MacOS/open-app` : '/usr/share/applications/csma-school.desktop';
  if (!fs.existsSync(icon)) throw new Error(`missing: ${icon}`);
  console.log(`ok: ${icon}`);

  step('Service account');
  if (isWin) ps(`$t = Get-ScheduledTask -TaskName '${PRODUCT}'; $t.Principal.UserId; if ($t.Principal.UserId -notmatch 'LOCAL ?SERVICE') { throw 'not LocalService' }`);
  else if (!isMac) {
    // The main process of the service, and the account it runs under.
    const pid = execFileSync('systemctl', ['show', 'csma-school', '-p', 'MainPID', '--value'], { encoding: 'utf8' }).trim();
    const user = execFileSync('ps', ['-o', 'user:32=', '-p', pid], { encoding: 'utf8' }).trim();
    console.log(`service process ${pid} runs as ${user}`);
    if (user !== 'csma-school') throw new Error(`the service runs as ${user}, not csma-school`);
  }

  step(`Automatic update to ${nextVersion}`);
  const buf = fs.readFileSync(next);
  const name = path.basename(next);
  const sum = crypto.createHash('sha256').update(buf).digest('hex');
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    if (req.url === '/latest.json') return res.end(JSON.stringify({ tag_name: `v${nextVersion}`, body: 'Test release', assets: [{ name, browser_download_url: `${base}/${name}` }, { name: `${name}.sha256`, browser_download_url: `${base}/${name}.sha256` }] }));
    if (req.url === `/${name}`) return res.end(buf);
    if (req.url === `/${name}.sha256`) return res.end(`${sum}  ${name}\n`);
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(8765, '127.0.0.1', r));
  const envFile = path.join(HOME, '.env');
  fs.appendFileSync(envFile, '\nUPDATE_FEED=http://127.0.0.1:8765/latest.json\n');
  restartService();
  await until('app back after a service restart', versionRunning);
  // As if the administrator clicked "Install now".
  fs.writeFileSync(path.join(HOME, 'update-request'), 'install');
  if (!isWin) {
    const owner = fs.statSync(HOME).uid;
    fs.chownSync(path.join(HOME, 'update-request'), owner, fs.statSync(HOME).gid);
  }
  await until(`version ${nextVersion} running`, async () => (await versionRunning()) === nextVersion, 300);
  if (!fs.readdirSync(path.join(HOME, 'backups')).some((f) => f.startsWith('school-pre-update-'))) throw new Error('no backup before the update');
  console.log('ok: backup made before the update');
  server.close();

  step('Removing the app keeps the data');
  if (isWin) {
    const r = spawnSync(path.join(HOME, 'Uninstall.exe'), ['/S', `_?=${HOME}`], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`uninstaller exited with ${r.status}`);
  } else if (isMac) run(path.join(HOME, 'runtime', 'node'), [path.join(HOME, 'setup.js'), 'uninstall']);
  else if (installer.endsWith('.deb')) run('dpkg', ['-r', 'csma-school']);
  else run(path.join(HOME, 'runtime', 'node'), [path.join(HOME, 'setup.js'), 'uninstall']);
  await new Promise((r) => setTimeout(r, 5000));
  if (await get('/healthz')) throw new Error('the app still answers after removal');
  if (!fs.existsSync(path.join(HOME, 'data', 'school.db'))) throw new Error('the database was not kept');
  if (fs.existsSync(icon)) throw new Error('the app icon was not removed');
  console.log('ok: removed; data kept');
  console.log('\nAll installer checks passed.');
}

main().catch((e) => { console.error(`\nFAILED: ${e.message}`); process.exit(1); });
