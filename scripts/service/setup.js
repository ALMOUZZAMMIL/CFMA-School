'use strict';
// Installs, upgrades or removes the app on a school computer. The installers (Windows .exe,
// macOS .pkg, Linux .deb / install.sh) run this file with the Node.js they carry; it can also be
// run by hand from an unpacked release:
//
//   install:    node scripts/service/setup.js install [--home <folder>] [--port 3000]
//   remove:     node scripts/service/setup.js uninstall [--home <folder>] [--delete-data]
//   status:     node scripts/service/setup.js status [--home <folder>]
//
// Needs administrator rights (Windows: "Run as administrator"; macOS/Linux: sudo), because it
// registers a program that starts with the computer and adds the app icon for every user.
//
// What "install" does:
//   1. copies this version into <install folder>/versions/<x.y.z> (and Node.js into runtime/);
//   2. writes the school's settings file .env (only if there is none: an upgrade keeps it);
//   3. registers service.js to start at boot and keep the app running (and updated);
//   4. adds a "<product name>" icon to the desktop and the applications menu, which opens the
//      app in its own window;
//   5. waits until the app answers, and says where to find it.
// Data in an existing installation (data/, backups/, .env) is never replaced.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync, spawnSync } = require('child_process');

// This file runs either from a version folder (scripts/service/setup.js) or as the copy kept in
// the install folder itself (used to remove the app), where it finds the current version.
const HERE_IS_HOME = fs.existsSync(path.join(__dirname, 'current.json'));
const APP_DIR = HERE_IS_HOME
  ? path.join(__dirname, 'versions', JSON.parse(fs.readFileSync(path.join(__dirname, 'current.json'), 'utf8')).version)
  : path.join(__dirname, '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
const PRODUCT = pkg.productName || 'CSMA School';
const SERVICE_ID = 'csma-school';
const MAC_LABEL = 'org.csma.school';
const LINUX_USER = 'csma-school';
const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';

function defaultHome() {
  if (HERE_IS_HOME) return __dirname;
  if (isWin) return path.join(process.env.ProgramData || 'C:\\ProgramData', PRODUCT);
  if (isMac) return path.join('/Library/Application Support', PRODUCT);
  return '/opt/csma-school';
}

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) { out[key] = next; i++; } else out[key] = true;
    } else out._.push(a);
  }
  return out;
}

function say(msg) { process.stdout.write(`${msg}\n`); }
function fail(msg) { process.stderr.write(`\nERROR: ${msg}\n`); process.exit(1); }

function run(cmd, cmdArgs, { allowFail = false, input } = {}) {
  const r = spawnSync(cmd, cmdArgs, { encoding: 'utf8', input, windowsHide: true });
  if (r.error) { if (allowFail) return r; fail(`could not run ${cmd}: ${r.error.message}`); }
  if (r.status !== 0 && !allowFail) fail(`${cmd} ${cmdArgs.join(' ')} failed:\n${r.stdout || ''}${r.stderr || ''}`);
  return r;
}

function powershell(script, opts) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], opts);
}
// Text inside single quotes for PowerShell.
function psq(s) { return `'${String(s).replace(/'/g, "''")}'`; }

function isAdmin() {
  if (isWin) return run('net', ['session'], { allowFail: true }).status === 0;
  return typeof process.getuid === 'function' && process.getuid() === 0;
}

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function writeJson(file, value) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

function compareVersions(a, b) {
  const pa = String(a).split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

const ENV_TEMPLATE = (port) => `# Settings of this school's installation. Updates never replace this file.
# After a change, restart the computer (or the "${PRODUCT}" service).

# Port of the web server. Other computers and phones on the school network open
# http://<this computer's address>:${port}
PORT=${port}
HOST=0.0.0.0
# development = plain http on the school network (normal for a school computer).
# Set production only when the site is served over https (see DEPLOYMENT.md).
NODE_ENV=development

# --- Automatic updates ---
# Hours between checks for a new version (0 = never check)
UPDATE_CHECK_HOURS=6
# auto = install new versions by itself; ask = download, then wait for the administrator to
# click "Install now" (Administration > Updates)
UPDATE_INSTALL=auto
# Hours when an update may be installed automatically (evening and night), as from-to
UPDATE_QUIET_HOURS=19-6
# An update found in the first minutes after the computer starts is installed straight away
UPDATE_AFTER_START_MINUTES=15

# --- Backups (in the backups folder of the installation) ---
BACKUP_INTERVAL_HOURS=24
BACKUP_KEEP=14
LOG_LEVEL=info
`;

// ---------------------------------------------------------------------------------------------
function install(opt) {
  const home = path.resolve(opt.home || defaultHome());
  const port = String(opt.port || 3000);
  if (!/^\d+$/.test(port) || +port < 1 || +port > 65535) fail('--port must be a number between 1 and 65535');
  if (!opt['no-service'] && !isAdmin()) {
    fail(isWin ? 'please run the installer as administrator (right-click > Run as administrator).' : 'please run with sudo (administrator rights are needed).');
  }
  const version = pkg.version;
  say(`Installing ${PRODUCT} ${version} into ${home}`);

  for (const d of ['versions', 'data', 'backups', 'downloads', 'logs', 'runtime']) fs.mkdirSync(path.join(home, d), { recursive: true });

  // 1. This version's files.
  const target = path.join(home, 'versions', version);
  if (path.resolve(APP_DIR) !== target) {
    if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(APP_DIR, target, { recursive: true });
  }
  // Node.js: the installers carry their own copy (opt.runtime); otherwise the one running this.
  const nodeName = isWin ? 'node.exe' : 'node';
  const runtimeNode = path.join(home, 'runtime', nodeName);
  const sourceNode = path.resolve(opt.runtime || process.execPath);
  if (sourceNode !== runtimeNode) {
    if (!opt['no-service']) stopService(home); // the old runtime may be in use
    fs.copyFileSync(sourceNode, `${runtimeNode}.new`);
    fs.renameSync(`${runtimeNode}.new`, runtimeNode);
    if (!isWin) fs.chmodSync(runtimeNode, 0o755);
  }

  // 2. Settings and bookkeeping (kept on an upgrade).
  if (!fs.existsSync(path.join(home, 'install.json'))) writeJson(path.join(home, 'install.json'), { product: PRODUCT, installedAt: new Date().toISOString(), firstVersion: version });
  const envFile = path.join(home, '.env');
  if (!fs.existsSync(envFile)) fs.writeFileSync(envFile, ENV_TEMPLATE(port));
  if (opt.feed) appendSetting(envFile, 'UPDATE_FEED', opt.feed);
  const cur = readJson(path.join(home, 'current.json'));
  if (!cur || compareVersions(version, cur.version) >= 0 || !fs.existsSync(path.join(home, 'versions', cur.version))) {
    writeJson(path.join(home, 'current.json'), { version, previous: cur && cur.version !== version ? cur.version : null, updatedAt: new Date().toISOString() });
  } else {
    say(`A newer version (${cur.version}) is already installed; it stays in use.`);
  }
  for (const f of ['service.js', 'setup.js']) fs.copyFileSync(path.join(APP_DIR, 'scripts', 'service', f), path.join(home, f));
  for (const icon of ['app-icon.png', 'app-icon.ico', 'app-icon.icns']) {
    const src = path.join(APP_DIR, 'public', 'brand', icon);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(home, icon));
  }

  if (opt['no-service']) { say('Files are in place (no service registered, as asked).'); return; }

  // 3. Start with the computer, under a limited account.
  const realPort = readSetting(envFile, 'PORT') || port;
  stopService(home);
  if (isWin) installWindows(home, runtimeNode, realPort);
  else if (isMac) installMac(home, runtimeNode);
  else installLinux(home, runtimeNode);

  // 4. The app icon.
  if (!opt['no-shortcut']) {
    try { addShortcuts(home, realPort); } catch (err) { say(`Note: the app icon could not be added (${err.message}). Open http://localhost:${realPort} instead.`); }
  }

  // 5. Wait for the app.
  const ok = waitForApp(realPort, 90);
  say('');
  if (!ok) fail(`the app did not answer on port ${realPort} within 90 seconds. See ${path.join(home, 'logs', 'school.log')}.`);
  say(`${PRODUCT} ${version} is installed and running.`);
  say(`  On this computer: open "${PRODUCT}" from the desktop or the applications menu.`);
  for (const ip of lanAddresses()) say(`  From other computers and phones on the school network: http://${ip}:${realPort}`);
  say(`  Data, backups and settings: ${home}`);
  say('  It starts with the computer and installs new versions by itself when connected to the internet.');
}

function appendSetting(envFile, key, value) {
  const text = fs.readFileSync(envFile, 'utf8');
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  fs.writeFileSync(envFile, re.test(text) ? text.replace(re, line) : `${text.replace(/\n?$/, '\n')}${line}\n`);
}
function readSetting(envFile, key) {
  const m = new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*$`, 'm').exec(fs.readFileSync(envFile, 'utf8'));
  return m ? m[1] : null;
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

function waitForApp(port, seconds) {
  const script = `
    const http = require('http');
    const until = Date.now() + ${seconds * 1000};
    (function next() {
      http.get({ host: '127.0.0.1', port: ${Number(port)}, path: '/healthz', timeout: 3000 }, (res) => {
        res.resume();
        if (res.statusCode === 200) process.exit(0);
        retry();
      }).on('error', retry).on('timeout', function () { this.destroy(); });
      function retry() { if (Date.now() > until) process.exit(1); setTimeout(next, 1000); }
    })();`;
  return spawnSync(process.execPath, ['-e', script], { stdio: 'ignore' }).status === 0;
}

// ---- Windows: a scheduled task that starts at boot, as the limited LOCAL SERVICE account -------
function installWindows(home, node, port) {
  // The service account may change the install folder (versions, data, logs), nothing else.
  run('icacls', [home, '/grant', '*S-1-5-19:(OI)(CI)M', '/T', '/Q']);
  const service = path.join(home, 'service.js');
  powershell(`
    $ErrorActionPreference = 'Stop'
    $action = New-ScheduledTaskAction -Execute ${psq(node)} -Argument ${psq(`"${service}"`)} -WorkingDirectory ${psq(home)}
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\\LOCALSERVICE' -LogonType ServiceAccount -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName ${psq(PRODUCT)} -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Runs the school app and installs its updates.' -Force | Out-Null
    Get-NetFirewallRule -DisplayName ${psq(PRODUCT)} -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -DisplayName ${psq(PRODUCT)} -Direction Inbound -Protocol TCP -LocalPort ${Number(port)} -Action Allow -Profile Any | Out-Null
    Start-ScheduledTask -TaskName ${psq(PRODUCT)}
  `);
}

// ---- macOS: a launch daemon (starts at boot, before anyone signs in) ---------------------------
function macOwner() {
  // The person who is signed in at the screen (the installer itself runs as root).
  const r = run('stat', ['-f', '%Su', '/dev/console'], { allowFail: true });
  const name = (r.stdout || '').trim();
  return name && name !== 'root' ? name : (process.env.SUDO_USER || null);
}

function installMac(home, node) {
  const owner = macOwner();
  if (owner) run('chown', ['-R', owner, home]);
  const plist = `/Library/LaunchDaemons/${MAC_LABEL}.plist`;
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${MAC_LABEL}</string>
  <key>ProgramArguments</key><array><string>${esc(node)}</string><string>${esc(path.join(home, 'service.js'))}</string></array>
  <key>WorkingDirectory</key><string>${esc(home)}</string>
  <key>EnvironmentVariables</key><dict><key>CSMA_HOME</key><string>${esc(home)}</string></dict>
  ${owner ? `<key>UserName</key><string>${esc(owner)}</string>` : ''}
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>${esc(path.join(home, 'logs', 'service-errors.log'))}</string>
</dict>
</plist>
`);
  fs.chmodSync(plist, 0o644);
  run('launchctl', ['bootout', `system/${MAC_LABEL}`], { allowFail: true });
  run('launchctl', ['bootstrap', 'system', plist]);
  run('launchctl', ['enable', `system/${MAC_LABEL}`], { allowFail: true });
  run('launchctl', ['kickstart', '-k', `system/${MAC_LABEL}`], { allowFail: true });
}

// ---- Linux: a systemd service under its own system account -------------------------------------
function installLinux(home, node) {
  if (run('systemctl', ['--version'], { allowFail: true }).status !== 0) fail('this Linux system has no systemd; see DEPLOYMENT.md to start the app another way.');
  if (run('id', ['-u', LINUX_USER], { allowFail: true }).status !== 0) {
    const nologin = ['/usr/sbin/nologin', '/sbin/nologin', '/bin/false'].find((f) => fs.existsSync(f)) || '/bin/false';
    run('useradd', ['--system', '--home-dir', home, '--no-create-home', '--shell', nologin, LINUX_USER]);
  }
  run('chown', ['-R', `${LINUX_USER}:${LINUX_USER}`, home]);
  fs.writeFileSync(`/etc/systemd/system/${SERVICE_ID}.service`, `[Unit]
Description=${PRODUCT} (school app, with automatic updates)
After=network-online.target
Wants=network-online.target

[Service]
User=${LINUX_USER}
Group=${LINUX_USER}
WorkingDirectory=${home}
Environment=CSMA_HOME=${home}
ExecStart=${node} ${path.join(home, 'service.js')}
Restart=always
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=40
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ReadWritePaths=${home}

[Install]
WantedBy=multi-user.target
`);
  run('systemctl', ['daemon-reload']);
  run('systemctl', ['enable', '--now', SERVICE_ID]);
}

function stopService(home) {
  if (isWin) {
    powershell(`
      Stop-ScheduledTask -TaskName ${psq(PRODUCT)} -ErrorAction SilentlyContinue
      # Anything left of the app (never this setup program itself).
      Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ProcessId -ne ${process.pid} -and $_.CommandLine -and $_.CommandLine.Contains(${psq(home)}) -and $_.CommandLine -notmatch 'setup\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    `, { allowFail: true });
  } else if (isMac) {
    run('launchctl', ['bootout', `system/${MAC_LABEL}`], { allowFail: true });
  } else if (fs.existsSync(`/etc/systemd/system/${SERVICE_ID}.service`)) {
    run('systemctl', ['stop', SERVICE_ID], { allowFail: true });
  }
}

// ---- The app icon: opens the app in its own window (no address bar) ---------------------------
function addShortcuts(home, port) {
  const url = `http://localhost:${port}/`;
  if (isWin) {
    const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
      .filter(Boolean).map((p) => path.join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find((f) => fs.existsSync(f));
    const target = edge || 'explorer.exe';
    const argsLine = edge ? `--app=${url}` : url;
    const icon = path.join(home, 'app-icon.ico');
    powershell(`
      $ErrorActionPreference = 'Stop'
      $shell = New-Object -ComObject WScript.Shell
      foreach ($dir in @([Environment]::GetFolderPath('CommonDesktopDirectory'), (Join-Path ([Environment]::GetFolderPath('CommonPrograms')) '')) ) {
        $lnk = $shell.CreateShortcut((Join-Path $dir ${psq(`${PRODUCT}.lnk`)}))
        $lnk.TargetPath = ${psq(target)}
        $lnk.Arguments = ${psq(argsLine)}
        $lnk.IconLocation = ${psq(icon)}
        $lnk.Description = ${psq(PRODUCT)}
        $lnk.Save()
      }
    `);
  } else if (isMac) {
    const app = `/Applications/${PRODUCT}.app`;
    fs.rmSync(app, { recursive: true, force: true });
    fs.mkdirSync(path.join(app, 'Contents', 'MacOS'), { recursive: true });
    fs.mkdirSync(path.join(app, 'Contents', 'Resources'), { recursive: true });
    fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>${PRODUCT}</string>
  <key>CFBundleDisplayName</key><string>${PRODUCT}</string>
  <key>CFBundleIdentifier</key><string>${MAC_LABEL}.window</string>
  <key>CFBundleVersion</key><string>${pkg.version}</string>
  <key>CFBundleShortVersionString</key><string>${pkg.version}</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>open-app</string>
  <key>CFBundleIconFile</key><string>app-icon</string>
  <key>LSUIElement</key><false/>
</dict>
</plist>
`);
    // Chrome, Edge or Brave open the app in its own window; otherwise the default browser.
    const launcherScript = path.join(app, 'Contents', 'MacOS', 'open-app');
    fs.writeFileSync(launcherScript, `#!/bin/sh
URL="${url}"
for b in "Google Chrome" "Microsoft Edge" "Brave Browser" "Chromium"; do
  if [ -d "/Applications/$b.app" ]; then
    exec open -na "$b" --args --app="$URL" --user-data-dir="$HOME/Library/Application Support/${PRODUCT}/window"
  fi
done
exec open "$URL"
`);
    fs.chmodSync(launcherScript, 0o755);
    const icns = path.join(home, 'app-icon.icns');
    if (fs.existsSync(icns)) fs.copyFileSync(icns, path.join(app, 'Contents', 'Resources', 'app-icon.icns'));
  } else {
    const iconDir = '/usr/share/icons/hicolor/256x256/apps';
    fs.mkdirSync(iconDir, { recursive: true });
    const png = path.join(home, 'app-icon.png');
    if (fs.existsSync(png)) fs.copyFileSync(png, path.join(iconDir, `${SERVICE_ID}.png`));
    const opener = path.join(home, 'open-app.sh');
    fs.writeFileSync(opener, `#!/bin/sh
URL="${url}"
for b in google-chrome google-chrome-stable chromium chromium-browser microsoft-edge brave-browser; do
  if command -v "$b" >/dev/null 2>&1; then exec "$b" --app="$URL" --user-data-dir="$HOME/.local/share/${SERVICE_ID}/window"; fi
done
exec xdg-open "$URL"
`);
    fs.chmodSync(opener, 0o755);
    fs.mkdirSync('/usr/share/applications', { recursive: true });
    fs.writeFileSync(`/usr/share/applications/${SERVICE_ID}.desktop`, `[Desktop Entry]
Type=Application
Name=${PRODUCT}
Comment=School app
Exec=${opener}
Icon=${SERVICE_ID}
Terminal=false
Categories=Education;Office;
`);
  }
}

function removeShortcuts() {
  if (isWin) {
    powershell(`
      foreach ($dir in @([Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('CommonPrograms'))) {
        Remove-Item -LiteralPath (Join-Path $dir ${psq(`${PRODUCT}.lnk`)}) -ErrorAction SilentlyContinue
      }
    `, { allowFail: true });
  } else if (isMac) {
    fs.rmSync(`/Applications/${PRODUCT}.app`, { recursive: true, force: true });
  } else {
    fs.rmSync(`/usr/share/applications/${SERVICE_ID}.desktop`, { force: true });
    fs.rmSync(`/usr/share/icons/hicolor/256x256/apps/${SERVICE_ID}.png`, { force: true });
  }
}

// ---------------------------------------------------------------------------------------------
function uninstall(opt) {
  const home = path.resolve(opt.home || defaultHome());
  if (!isAdmin()) fail(isWin ? 'please run as administrator.' : 'please run with sudo.');
  stopService(home);
  if (isWin) {
    powershell(`
      Unregister-ScheduledTask -TaskName ${psq(PRODUCT)} -Confirm:$false -ErrorAction SilentlyContinue
      Get-NetFirewallRule -DisplayName ${psq(PRODUCT)} -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    `, { allowFail: true });
  } else if (isMac) {
    fs.rmSync(`/Library/LaunchDaemons/${MAC_LABEL}.plist`, { force: true });
  } else {
    run('systemctl', ['disable', SERVICE_ID], { allowFail: true });
    fs.rmSync(`/etc/systemd/system/${SERVICE_ID}.service`, { force: true });
    run('systemctl', ['daemon-reload'], { allowFail: true });
  }
  removeShortcuts();
  if (opt['delete-data']) {
    fs.rmSync(home, { recursive: true, force: true });
    say(`${PRODUCT} was removed, with all its data.`);
  } else {
    say(`${PRODUCT} was removed. The school's data, backups and settings were kept in ${home}`);
    say('Installing again later uses them as they are.');
  }
}

function status(opt) {
  const home = path.resolve(opt.home || defaultHome());
  const cur = readJson(path.join(home, 'current.json'));
  if (!cur) { say(`${PRODUCT} is not installed in ${home}.`); process.exitCode = 1; return; }
  const st = readJson(path.join(home, 'update-status.json')) || {};
  say(`${PRODUCT} in ${home}`);
  say(`  running version: ${cur.version}${cur.previous ? ` (before: ${cur.previous})` : ''}`);
  say(`  updates: ${st.state || 'not checked yet'}${st.latestVersion ? `, newest published ${st.latestVersion}` : ''}${st.lastCheckAt ? `, last check ${st.lastCheckAt}` : ''}`);
  if (st.message) say(`  note: ${st.message}`);
}

function main() {
  const opt = args(process.argv.slice(2));
  const cmd = opt._[0];
  if (cmd === 'install') return install(opt);
  if (cmd === 'uninstall') return uninstall(opt);
  if (cmd === 'status') return status(opt);
  say('Usage: node scripts/service/setup.js install|uninstall|status [--home <folder>] [--port 3000]');
  process.exitCode = 1;
}

if (require.main === module) main();
module.exports = { defaultHome, ENV_TEMPLATE, compareVersions };
