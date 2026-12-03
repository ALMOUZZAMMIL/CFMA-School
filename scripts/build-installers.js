'use strict';
// Builds the installers that a school double-clicks, each carrying its own copy of Node.js, so
// the school computer needs nothing installed beforehand. Run by GitHub Actions on a computer of
// the matching system (Windows for the .exe, macOS for the .pkg, Linux for the .deb):
//
//   node scripts/build-installers.js --os windows|macos|linux --app dist/csma-school-<v>.tar.gz [--out dist]
//
// Results (in the output folder):
//   windows: CSMA-School-Setup-<v>-windows-x64.exe          (built with NSIS: makensis)
//   macos:   CSMA-School-Setup-<v>-macos-arm64.pkg and -x64.pkg   (Apple silicon and Intel)
//   linux:   CSMA-School-Setup-<v>-linux-x64.deb and .tar.gz (the .tar.gz has install.sh)
//
// Every installer runs scripts/service/setup.js install (see that file for what it does).
// The Node.js copy is the official build from nodejs.org for the same version as the one
// running this script, checked against the SHA-256 list nodejs.org publishes.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const tar = require('../src/updater/tar');

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
}

const NODE_VERSION = arg('node', process.version);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'csma-installers-'));

async function fetchBuf(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'csma-school-build' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

let sums;
async function nodeFile(rel) {
  if (!sums) sums = (await fetchBuf(`https://nodejs.org/dist/${NODE_VERSION}/SHASUMS256.txt`)).toString('utf8');
  const line = sums.split('\n').find((l) => l.trim().endsWith(`  ${rel}`));
  if (!line) throw new Error(`nodejs.org lists no ${rel} for ${NODE_VERSION}`);
  const buf = await fetchBuf(`https://nodejs.org/dist/${NODE_VERSION}/${rel}`);
  const got = crypto.createHash('sha256').update(buf).digest('hex');
  if (got !== line.split(/\s+/)[0]) throw new Error(`checksum mismatch for ${rel}`);
  return buf;
}

// The node program for macOS or Linux, taken out of the official archive with the system tar.
async function unixNode(platform, arch) {
  const ext = platform === 'linux' ? 'tar.xz' : 'tar.gz';
  const base = `node-${NODE_VERSION}-${platform}-${arch}`;
  const archive = path.join(work, `${base}.${ext}`);
  fs.writeFileSync(archive, await nodeFile(`${base}.${ext}`));
  const dir = path.join(work, `${base}-x`);
  fs.mkdirSync(dir);
  execFileSync('tar', [platform === 'linux' ? '-xJf' : '-xzf', archive, '-C', dir, `${base}/bin/node`]);
  return path.join(dir, base, 'bin', 'node');
}

function sh(cmd, args, opts = {}) { execFileSync(cmd, args, { stdio: 'inherit', ...opts }); }

async function main() {
  const target = arg('os');
  const appArchive = path.resolve(arg('app'));
  const out = path.resolve(arg('out', path.join(__dirname, '..', 'dist')));
  fs.mkdirSync(out, { recursive: true });
  const m = /csma-school-(.+)\.tar\.gz$/.exec(appArchive);
  if (!m || !fs.existsSync(appArchive)) throw new Error('--app must be a built csma-school-<version>.tar.gz (see build-release.js)');
  const v = m[1];
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const PRODUCT = pkg.productName || 'CSMA School';
  const appBuf = fs.readFileSync(appArchive);
  const built = [];

  if (target === 'windows') {
    const payload = path.join(work, 'payload');
    tar.extract(appBuf, path.join(payload, 'app'));
    fs.writeFileSync(path.join(payload, 'node.exe'), await nodeFile('win-x64/node.exe'));
    const outFile = path.join(out, `CSMA-School-Setup-${v}-windows-x64.exe`);
    const icon = path.join(payload, 'app', 'public', 'brand', 'app-icon.ico');
    const nsi = path.join(work, 'installer.nsi');
    const key = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\CSMASchool';
    fs.writeFileSync(nsi, `Unicode true
!define PRODUCT "${PRODUCT}"
Name "\${PRODUCT} ${v}"
OutFile "${outFile}"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
Icon "${icon}"
UninstallIcon "${icon}"
ShowInstDetails show
ShowUninstDetails show
BrandingText "\${PRODUCT} ${v}"
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

Section "Install"
  SetShellVarContext all
  SetRegView 64
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\\payload"
  File /r "${payload}\\*.*"
  DetailPrint "Installing \${PRODUCT} ${v}..."
  nsExec::ExecToLog '"$PLUGINSDIR\\payload\\node.exe" "$PLUGINSDIR\\payload\\app\\scripts\\service\\setup.js" install --runtime "$PLUGINSDIR\\payload\\node.exe"'
  Pop $0
  SetOutPath "$TEMP"
  StrCmp $0 "0" installed
    MessageBox MB_ICONSTOP "The installation did not finish (code $0). The details above say why." /SD IDOK
    Abort
  installed:
  WriteUninstaller "$APPDATA\\\${PRODUCT}\\Uninstall.exe"
  WriteRegStr HKLM "${key}" "DisplayName" "\${PRODUCT}"
  WriteRegStr HKLM "${key}" "DisplayVersion" "${v}"
  WriteRegStr HKLM "${key}" "Publisher" "\${PRODUCT}"
  WriteRegStr HKLM "${key}" "DisplayIcon" "$APPDATA\\\${PRODUCT}\\app-icon.ico"
  WriteRegStr HKLM "${key}" "UninstallString" '"$APPDATA\\\${PRODUCT}\\Uninstall.exe"'
  WriteRegDWORD HKLM "${key}" "NoModify" 1
  WriteRegDWORD HKLM "${key}" "NoRepair" 1
  MessageBox MB_ICONINFORMATION "\${PRODUCT} is installed and running.$\\r$\\n$\\r$\\nOpen it with the \${PRODUCT} icon on the desktop. It starts with the computer and updates itself when connected to the internet." /SD IDOK
SectionEnd

Section "Uninstall"
  SetShellVarContext all
  SetRegView 64
  nsExec::ExecToLog '"$INSTDIR\\runtime\\node.exe" "$INSTDIR\\setup.js" uninstall'
  Pop $0
  DeleteRegKey HKLM "${key}"
  Delete "$INSTDIR\\Uninstall.exe"
  MessageBox MB_ICONINFORMATION "\${PRODUCT} was removed. The school's data and backups were kept in $INSTDIR." /SD IDOK
SectionEnd
`);
    const makensis = ['makensis', 'C:\\Program Files (x86)\\NSIS\\makensis.exe', 'C:\\Program Files\\NSIS\\makensis.exe']
      .find((p) => { try { execFileSync(p, ['/VERSION'], { stdio: 'ignore' }); return true; } catch { return false; } });
    if (!makensis) throw new Error('NSIS (makensis) is needed to build the Windows installer: https://nsis.sourceforge.io');
    sh(makensis, ['/V2', nsi]);
    built.push(outFile);
  } else if (target === 'macos') {
    for (const arch of ['arm64', 'x64']) {
      const stageDir = `/Library/Application Support/${PRODUCT}/.installer-${v}`;
      const root = path.join(work, `pkgroot-${arch}`);
      tar.extract(appBuf, path.join(root, 'app'));
      fs.copyFileSync(await unixNode('darwin', arch), path.join(root, 'node'));
      fs.chmodSync(path.join(root, 'node'), 0o755);
      const scripts = path.join(work, `scripts-${arch}`);
      fs.mkdirSync(scripts);
      fs.writeFileSync(path.join(scripts, 'postinstall'), `#!/bin/sh
DIR="${stageDir}"
"$DIR/node" "$DIR/app/scripts/service/setup.js" install --runtime "$DIR/node"
CODE=$?
rm -rf "$DIR"
exit $CODE
`, { mode: 0o755 });
      const outFile = path.join(out, `CSMA-School-Setup-${v}-macos-${arch}.pkg`);
      sh('pkgbuild', ['--root', root, '--install-location', stageDir, '--scripts', scripts, '--identifier', 'org.csma.school', '--version', v, outFile]);
      built.push(outFile);
    }
  } else if (target === 'linux') {
    const node = await unixNode('linux', 'x64');
    // .deb (Debian, Ubuntu, Linux Mint...)
    const deb = path.join(work, 'deb');
    const stage = path.join(deb, 'opt', 'csma-school', '.installer');
    tar.extract(appBuf, path.join(stage, 'app'));
    fs.copyFileSync(node, path.join(stage, 'node'));
    fs.chmodSync(path.join(stage, 'node'), 0o755);
    fs.mkdirSync(path.join(deb, 'DEBIAN'));
    fs.writeFileSync(path.join(deb, 'DEBIAN', 'control'), `Package: csma-school
Version: ${v}
Architecture: amd64
Maintainer: ${PRODUCT}
Depends: systemd
Section: education
Priority: optional
Description: ${PRODUCT} school app (runs in the background, updates itself)
 Bilingual school management: timetables, lessons, attendance, progress.
`);
    fs.writeFileSync(path.join(deb, 'DEBIAN', 'postinst'), `#!/bin/sh
set -e
if [ "$1" = "configure" ]; then
  /opt/csma-school/.installer/node /opt/csma-school/.installer/app/scripts/service/setup.js install --runtime /opt/csma-school/.installer/node
  rm -rf /opt/csma-school/.installer
fi
`, { mode: 0o755 });
    fs.writeFileSync(path.join(deb, 'DEBIAN', 'prerm'), `#!/bin/sh
if [ "$1" = "remove" ] && [ -x /opt/csma-school/runtime/node ]; then
  /opt/csma-school/runtime/node /opt/csma-school/setup.js uninstall || true
fi
exit 0
`, { mode: 0o755 });
    const debFile = path.join(out, `CSMA-School-Setup-${v}-linux-x64.deb`);
    sh('dpkg-deb', ['--root-owner-group', '--build', deb, debFile]);
    built.push(debFile);
    // .tar.gz with install.sh (any Linux with systemd)
    const name = `csma-school-setup-${v}`;
    const t = path.join(work, 'targz', name);
    tar.extract(appBuf, path.join(t, 'app'));
    fs.copyFileSync(node, path.join(t, 'node'));
    fs.chmodSync(path.join(t, 'node'), 0o755);
    fs.writeFileSync(path.join(t, 'install.sh'), `#!/bin/sh
# Installs ${PRODUCT}. Run:  sudo ./install.sh
cd "$(dirname "$0")" && exec ./node app/scripts/service/setup.js install --runtime ./node "$@"
`, { mode: 0o755 });
    const tgz = path.join(out, `CSMA-School-Setup-${v}-linux-x64.tar.gz`);
    sh('tar', ['-czf', tgz, '-C', path.join(work, 'targz'), name]);
    built.push(tgz);
  } else {
    throw new Error('--os must be windows, macos or linux');
  }
  for (const f of built) {
    const sum = crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    fs.writeFileSync(`${f}.sha256`, `${sum}  ${path.basename(f)}\n`);
    console.log(`Built ${path.basename(f)}  (${(fs.statSync(f).size / 1048576).toFixed(1)} MB)`);
  }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => fs.rmSync(work, { recursive: true, force: true }));
