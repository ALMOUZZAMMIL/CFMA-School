'use strict';
// The program the computer starts at boot (as a Windows scheduled task, a macOS launch daemon
// or a Linux systemd service). It stays deliberately small and only:
//   - starts the updater of the current version (versions/<x.y.z>/scripts/service/launcher.js),
//   - starts it again if it stops, with growing pauses,
//   - starts it again at once when it asks to (after installing an update),
//   - goes back to the previous version if the updater of a new version keeps failing,
//   - writes everything to logs/school.log (one file, renamed to .1, .2... when it grows).
// It uses only what is built into Node.js, and is copied into the install folder.
const fs = require('fs');
const path = require('path');
const { fork } = require('child_process');

const HOME = process.env.CSMA_HOME || __dirname;
const RESTART_LAUNCHER = 75;
const CURRENT = path.join(HOME, 'current.json');
const LOG_DIR = path.join(HOME, 'logs');
const LOG = path.join(LOG_DIR, 'school.log');
const LOG_MAX = 5 * 1024 * 1024;
const LOG_KEEP = 5;

process.umask(0o077);
fs.mkdirSync(LOG_DIR, { recursive: true });

let logFd = null;
function openLog() {
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > LOG_MAX) {
      if (logFd !== null) { fs.closeSync(logFd); logFd = null; }
      for (let i = LOG_KEEP - 1; i >= 1; i--) {
        const from = `${LOG}.${i}`;
        if (fs.existsSync(from)) fs.renameSync(from, `${LOG}.${i + 1}`);
      }
      fs.renameSync(LOG, `${LOG}.1`);
    }
    if (logFd === null) logFd = fs.openSync(LOG, 'a');
  } catch { /* logging must never stop the app */ }
}
function write(chunk) {
  openLog();
  try { if (logFd !== null) fs.writeSync(logFd, chunk); } catch { /* ignore */ }
  // Also on the console, where systemd/launchd keep their own copy.
  try { process.stdout.write(chunk); } catch { /* no console */ }
}
function note(level, msg, fields = {}) {
  write(`${JSON.stringify({ time: new Date().toISOString(), level, msg, source: 'service', ...fields })}\n`);
}

function readCurrent() {
  try { return JSON.parse(fs.readFileSync(CURRENT, 'utf8')); } catch { return null; }
}
function writeCurrent(value) {
  const tmp = `${CURRENT}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, CURRENT);
}

let child = null;
let stopping = false;
let quickFailures = 0;
let delay = 2000;

function start() {
  if (stopping) return;
  const cur = readCurrent();
  const launcher = cur && path.join(HOME, 'versions', cur.version, 'scripts', 'service', 'launcher.js');
  if (!launcher || !fs.existsSync(launcher)) {
    note('error', 'no installed version found; reinstall the app', { current: cur });
    setTimeout(start, 60000);
    return;
  }
  const startedAt = Date.now();
  child = fork(launcher, [], {
    cwd: path.dirname(launcher),
    env: { ...process.env, CSMA_HOME: HOME },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  child.stdout.on('data', write);
  child.stderr.on('data', write);
  child.on('exit', (code, signal) => {
    child = null;
    if (stopping) return;
    if (code === RESTART_LAUNCHER) { quickFailures = 0; delay = 2000; setImmediate(start); return; }
    const quick = Date.now() - startedAt < 120000;
    quickFailures = quick ? quickFailures + 1 : 0;
    note('error', 'the updater stopped', { code, signal, version: cur.version });
    // The updater of a newly installed version fails again and again: go back to the previous one.
    const now = readCurrent();
    if (quickFailures >= 3 && now && now.previous && fs.existsSync(path.join(HOME, 'versions', now.previous))) {
      note('error', 'going back to the previous version', { from: now.version, to: now.previous });
      writeCurrent({ version: now.previous, previous: null, updatedAt: new Date().toISOString(), rolledBackFrom: now.version });
      quickFailures = 0;
      delay = 2000;
    }
    setTimeout(start, delay);
    delay = Math.min(delay * 2, 60000);
  });
}

function stop(signal) {
  if (stopping) return;
  stopping = true;
  note('info', 'stopping', { signal });
  if (!child) process.exit(0);
  const force = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } process.exit(0); }, 30000);
  force.unref();
  child.once('exit', () => process.exit(0));
  try { child.send('shutdown'); } catch { child.kill('SIGTERM'); }
}

process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
process.on('message', (msg) => { if (msg === 'shutdown') stop('message'); });

note('info', 'starting', { home: HOME, node: process.version });
start();
