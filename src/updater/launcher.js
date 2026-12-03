'use strict';
// The updater: runs the school's web server and keeps it up to date.
//
// It is started by service.js (which the computer starts at boot) from the current version's
// folder. It:
//   1. starts the web server of the current version, and restarts it if it stops by accident;
//   2. every few hours asks GitHub whether a newer release exists;
//   3. downloads it, checks its fingerprint and unpacks it into a new folder under versions/;
//   4. at a quiet moment (evenings and nights, right after the computer starts, or when the
//      administrator clicks "Install now"):
//        - stops the server and writes a verified backup of the database,
//        - starts the NEW version (which upgrades the database if needed) and checks that it
//          answers correctly,
//        - if it does: records it as the current version and restarts itself on it;
//        - if it does not: stops it, puts the backup back, starts the old version again and
//          never tries that version again. The administrator sees what happened.
//
// The school's data (data/, backups/, .env) is never replaced by an update.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { fork } = require('child_process');
const home = require('./home');
const version = require('./version');
const feed = require('./feed');
const tar = require('./tar');

const RESTART_LAUNCHER = 75; // exit code that asks service.js to start the (new) updater again

function now() { return new Date(); }

// "19-6" -> true between 19:00 and 05:59. "0-24" -> always. "" or "off" -> never.
function inHours(spec, date = now()) {
  const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(String(spec || ''));
  if (!m) return false;
  const from = +m[1]; const to = +m[2]; const h = date.getHours();
  if (from === to) return false;
  return from < to ? (h >= from && h < to) : (h >= from || h < to);
}

function settingsFrom(env) {
  const int = (name, def, min, max) => {
    const n = Number(env[name]);
    return Number.isInteger(n) && n >= min && n <= max && env[name] !== '' && env[name] !== undefined ? n : def;
  };
  return {
    feedUrl: env.UPDATE_FEED || feed.DEFAULT_FEED,
    checkHours: int('UPDATE_CHECK_HOURS', 6, 0, 168),
    install: (env.UPDATE_INSTALL || 'auto') === 'ask' ? 'ask' : 'auto',
    quietHours: env.UPDATE_QUIET_HOURS === undefined ? '19-6' : env.UPDATE_QUIET_HOURS,
    // Minutes after the computer (and the app) starts during which an update may be installed.
    startupMinutes: int('UPDATE_AFTER_START_MINUTES', 15, 0, 240),
    healthTimeoutSeconds: int('UPDATE_HEALTH_TIMEOUT_SECONDS', 120, 10, 1800),
    port: int('PORT', 3000, 0, 65535),
  };
}

class Launcher {
  constructor({ home: homeDir, env = process.env, log = defaultLog, versionDir }) {
    this.p = home.paths(homeDir);
    this.log = log;
    this.versionDir = path.resolve(versionDir);
    this.currentVersion = home.readJson(path.join(this.versionDir, 'package.json'), {}).version;
    // The school's settings: the install folder's .env, then anything set for the service itself.
    this.env = { ...home.readEnv(this.p.env), ...pick(env) };
    this.settings = settingsFrom(this.env);
    this.child = null;
    this.childVersion = null;
    this.stopping = false;
    this.busy = false;
    this.startedAt = now();
    this.restartDelay = 5000;
    this.timers = [];
    this.status = home.readJson(this.p.status, {}) || {};
    this.ready = null; // { version, dir, notes } unpacked and waiting to be installed
  }

  // ---- status shown to the administrator ----------------------------------------------------
  setStatus(patch) {
    this.status = { ...this.status, ...patch, currentVersion: this.currentVersion, updatedAt: now().toISOString() };
    try { home.writeJson(this.p.status, this.status); } catch (err) { this.log('warn', 'could not write update status', { err: err.message }); }
  }

  addHistory(entry) {
    const history = [{ at: now().toISOString(), ...entry }, ...(this.status.history || [])].slice(0, 20);
    this.setStatus({ history });
  }

  // ---- the web server -------------------------------------------------------------------------
  serverEnv(extra = {}) {
    return {
      ...process.env,
      ...this.env,
      CSMA_HOME: this.p.home,
      DATABASE_FILE: this.env.DATABASE_FILE || this.p.database,
      BACKUP_DIR: this.env.BACKUP_DIR || this.p.backups,
      ...extra,
    };
  }

  // Starts server.js of a version folder. Resolves with { child, port } once it listens.
  startServer(dir, { timeoutMs = this.settings.healthTimeoutSeconds * 1000 } = {}) {
    return new Promise((resolve, reject) => {
      const child = fork(path.join(dir, 'server.js'), [], {
        cwd: dir,
        env: this.serverEnv(),
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      });
      const tail = [];
      const keep = (chunk, stream) => {
        stream.write(chunk);
        for (const line of String(chunk).split(/\r?\n/)) if (line) { tail.push(line); if (tail.length > 30) tail.shift(); }
      };
      child.stdout.on('data', (c) => keep(c, process.stdout));
      child.stderr.on('data', (c) => keep(c, process.stderr));
      child.tail = tail;
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        this.killServer(child).then(() => reject(withTail(new Error('the server did not start in time'), tail)));
      }, timeoutMs);
      child.on('message', (msg) => {
        if (done || !msg || msg.type !== 'listening') return;
        done = true;
        clearTimeout(timer);
        resolve({ child, port: msg.port, reportedVersion: msg.version });
      });
      child.on('exit', (code, signal) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(withTail(new Error(`the server stopped while starting (exit code ${code}${signal ? `, ${signal}` : ''})`), tail));
      });
      child.on('error', (err) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  // Asks the server to finish its requests and close the database; forces it after 20 seconds.
  killServer(child, { graceMs = 20000 } = {}) {
    return new Promise((resolve) => {
      if (!child || child.exitCode !== null || child.signalCode !== null) return resolve();
      const force = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, graceMs);
      child.once('exit', () => { clearTimeout(force); resolve(); });
      try { child.send('shutdown'); } catch { try { child.kill('SIGTERM'); } catch { /* gone */ } }
    });
  }

  // Checks /healthz on this computer, and that the answering server is the expected version.
  async healthy(port, expectVersion) {
    const body = await new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: '/healthz', timeout: 10000 }, (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { data += c; });
        res.on('end', () => (res.statusCode === 200 ? resolve(data) : reject(new Error(`health check answered HTTP ${res.statusCode}`))));
      });
      req.on('timeout', () => req.destroy(new Error('health check timed out')));
      req.on('error', reject);
    });
    const h = JSON.parse(body);
    if (h.status !== 'ok' || h.database !== 'ok') throw new Error('health check did not report ok');
    if (expectVersion && h.version !== expectVersion) throw new Error(`health check reports version ${h.version}, expected ${expectVersion}`);
    return h;
  }

  // Keeps the current version's server running (restarts it with growing pauses if it stops).
  async runCurrent() {
    if (this.stopping) return;
    try {
      const { child, port } = await this.startServer(this.versionDir);
      this.child = child;
      this.childVersion = this.currentVersion;
      this.port = port;
      this.restartDelay = 5000;
      this.log('info', 'web server running', { version: this.currentVersion, port });
      this.setStatus({ port });
      child.once('exit', (code) => {
        if (this.child !== child) return; // stopped on purpose
        this.child = null;
        if (this.stopping) return;
        this.log('error', 'web server stopped unexpectedly; restarting', { code, inSeconds: this.restartDelay / 1000 });
        this.later(() => this.runCurrent(), this.restartDelay);
        this.restartDelay = Math.min(this.restartDelay * 2, 60000);
      });
    } catch (err) {
      this.log('error', 'web server could not start; trying again', { err: err.message, inSeconds: this.restartDelay / 1000 });
      this.later(() => this.runCurrent(), this.restartDelay);
      this.restartDelay = Math.min(this.restartDelay * 2, 60000);
    }
  }

  async stopCurrent() {
    const child = this.child;
    this.child = null;
    await this.killServer(child);
  }

  later(fn, ms) {
    const t = setTimeout(fn, ms);
    this.timers.push(t);
    return t;
  }

  // ---- checking and downloading ------------------------------------------------------------
  async check({ reason = 'schedule' } = {}) {
    this.setStatus({ state: 'checking', message: null, lastCheckAt: now().toISOString() });
    let rel;
    try {
      rel = await feed.latest(this.settings.feedUrl);
    } catch (err) {
      const noRelease = err.code === 'NO_RELEASE';
      this.setStatus({ state: noRelease ? 'up-to-date' : 'check-failed', message: noRelease ? null : err.message, lastCheckOk: noRelease });
      if (!noRelease) this.log('warn', 'update check failed (will try again later)', { err: err.message });
      return null;
    }
    const failed = this.status.failedVersions || [];
    const base = { lastCheckOk: true, latestVersion: rel.version, latestNotes: rel.notes, latestPublishedAt: rel.publishedAt };
    if (version.compare(rel.version, this.currentVersion) <= 0) {
      this.setStatus({ ...base, state: 'up-to-date', message: null });
      return null;
    }
    if (failed.includes(rel.version)) {
      this.setStatus({ ...base, state: 'skipped', message: `version ${rel.version} failed its checks here before and is skipped; a newer release will be tried` });
      return null;
    }
    this.log('info', 'a newer version is available', { current: this.currentVersion, latest: rel.version, reason });
    return this.prepare(rel);
  }

  // Downloads, checks and unpacks a release into versions/<x.y.z>; returns it when ready.
  async prepare(rel) {
    const dir = this.p.versionDir(rel.version);
    if (!fs.existsSync(path.join(dir, 'server.js'))) {
      this.setStatus({ state: 'downloading', message: null });
      let buf;
      try {
        buf = await feed.download(rel);
      } catch (err) {
        this.setStatus({ state: 'check-failed', message: `download of ${rel.version} failed: ${err.message}` });
        this.log('warn', 'download failed (will try again later)', { version: rel.version, err: err.message });
        return null;
      }
      const partial = `${dir}.partial`;
      fs.rmSync(partial, { recursive: true, force: true });
      try {
        tar.extract(buf, partial);
        const pkg = home.readJson(path.join(partial, 'package.json'), {});
        if (pkg.version !== rel.version || !fs.existsSync(path.join(partial, 'server.js'))) {
          throw new Error(`the release file does not contain version ${rel.version}`);
        }
        fs.rmSync(dir, { recursive: true, force: true });
        fs.renameSync(partial, dir);
      } catch (err) {
        fs.rmSync(partial, { recursive: true, force: true });
        this.setStatus({ state: 'check-failed', message: `release ${rel.version} could not be unpacked: ${err.message}` });
        this.log('error', 'release could not be unpacked', { version: rel.version, err: err.message });
        return null;
      }
    }
    const pkg = home.readJson(path.join(dir, 'package.json'), {});
    const needs = pkg.engines && pkg.engines.node;
    if (!version.nodeSatisfies(needs, process.version)) {
      this.setStatus({
        state: 'needs-node',
        message: `version ${rel.version} needs Node.js ${needs}; this computer has ${process.version}. Install the current LTS from https://nodejs.org, then restart the computer.`,
      });
      this.log('warn', 'newer version needs a newer Node.js', { version: rel.version, needs, have: process.version });
      return null;
    }
    this.ready = { version: rel.version, dir, notes: rel.notes };
    this.setStatus({ state: 'ready', readyVersion: rel.version, message: null });
    return this.ready;
  }

  mayInstallNow(force) {
    if (force) return true;
    if (this.settings.install === 'ask') return false;
    const sinceStart = (now() - this.startedAt) / 60000;
    return sinceStart <= this.settings.startupMinutes || inHours(this.settings.quietHours);
  }

  // ---- installing -----------------------------------------------------------------------------
  // Returns true if the new version now runs (the updater then restarts itself on it).
  async install(target, { by = 'automatic' } = {}) {
    const from = this.currentVersion;
    const to = target.version;
    const dbFile = this.serverEnv().DATABASE_FILE;
    this.setStatus({ state: 'installing', message: null });
    this.log('info', 'installing update', { from, to, by });

    await this.stopCurrent();

    // 1. A verified copy of the database, made while no server is using it.
    let backupFile = null;
    try {
      backupFile = this.backupDatabase(dbFile, from, to);
      if (backupFile) this.log('info', 'database backed up before the update', { backupFile });
    } catch (err) {
      this.log('error', 'backup before the update failed; update cancelled', { err: err.message });
      this.setStatus({ state: 'failed', message: `the update to ${to} was not installed because the database backup failed: ${err.message}` });
      this.addHistory({ from, to, ok: false, by, message: `backup failed: ${err.message}` });
      await this.runCurrent();
      return false;
    }

    // 2. Start the new version and check it.
    let started;
    try {
      started = await this.startServer(target.dir);
      await this.waitHealthy(started.port, to);
      // Still running a few seconds later (catches a crash right after start).
      await sleep(3000);
      if (started.child.exitCode !== null) throw withTail(new Error('the new version stopped right after starting'), started.child.tail);
      await this.healthy(started.port, to);
    } catch (err) {
      if (started) await this.killServer(started.child);
      return this.rollBack({ from, to, by, backupFile, dbFile, err });
    }

    // 3. It works: make it the current version, then restart the updater on the new code.
    await this.killServer(started.child);
    home.writeJson(this.p.current, { version: to, previous: from, updatedAt: now().toISOString() });
    // The new service.js is used from the next start of the computer (or of the service);
    // setup.js (kept in the install folder) is the one used to remove the app.
    for (const f of ['service.js', 'setup.js']) {
      try {
        const src = path.join(target.dir, 'scripts', 'service', f);
        const dst = path.join(this.p.home, f);
        if (fs.existsSync(src)) { fs.copyFileSync(src, `${dst}.new`); fs.renameSync(`${dst}.new`, dst); }
      } catch (err) { this.log('warn', `could not refresh ${f}`, { err: err.message }); }
    }
    this.status.failedVersions = (this.status.failedVersions || []).filter((v) => v !== to);
    this.currentVersion = to;
    this.setStatus({ state: 'updated', readyVersion: null, message: null, lastUpdate: { from, to, at: now().toISOString(), ok: true, by, backupFile } });
    this.addHistory({ from, to, ok: true, by, backupFile });
    this.log('info', 'update installed', { from, to });
    this.pruneVersions(to, from);
    return true;
  }

  async waitHealthy(port, expectVersion) {
    const until = Date.now() + this.settings.healthTimeoutSeconds * 1000;
    let last;
    while (Date.now() < until) {
      try { return await this.healthy(port, expectVersion); } catch (err) { last = err; }
      await sleep(1000);
    }
    throw last || new Error('health check failed');
  }

  async rollBack({ from, to, by, backupFile, dbFile, err }) {
    this.log('error', 'the new version failed its checks; going back to the previous version', { from, to, err: err.message, output: err.tail });
    let restored = false;
    if (backupFile) {
      try { this.restoreDatabase(backupFile, dbFile); restored = true; } catch (e) {
        this.log('error', 'could not put the database backup back', { backupFile, err: e.message });
      }
    }
    const failedVersions = [...new Set([...(this.status.failedVersions || []), to])];
    const message = `the update to ${to} failed its checks and was undone; version ${from} is running again${restored ? ' with the database as it was before the update' : ''}. Reason: ${err.message}`;
    this.ready = null;
    this.setStatus({ state: 'failed', readyVersion: null, failedVersions, message, lastUpdate: { from, to, at: now().toISOString(), ok: false, by, message: err.message, backupFile } });
    this.addHistory({ from, to, ok: false, by, message: err.message, backupFile });
    try { fs.rmSync(this.p.versionDir(to), { recursive: true, force: true }); } catch { /* kept for investigation */ }
    await this.runCurrent();
    return false;
  }

  // Uses the backup code of the CURRENT (working) version.
  backupDatabase(dbFile, from, to) {
    if (!fs.existsSync(dbFile)) return null;
    const backup = require(path.join(this.versionDir, 'src', 'backup.js'));
    const Database = require(path.join(this.versionDir, 'src', 'sqlite.js'));
    const d = new Database(dbFile, { fileMustExist: true });
    try {
      d.pragma('wal_checkpoint(TRUNCATE)');
      return backup.createBackup(d, { dir: this.serverEnv().BACKUP_DIR, label: `pre-update-v${from}-to-v${to}` });
    } finally { d.close(); }
  }

  restoreDatabase(backupFile, dbFile) {
    const backup = require(path.join(this.versionDir, 'src', 'backup.js'));
    backup.verifyBackup(backupFile);
    const tmp = `${dbFile}.restoring`;
    backup.privately(() => fs.copyFileSync(backupFile, tmp));
    backup.secureFile(tmp);
    for (const f of [`${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });
    fs.renameSync(tmp, dbFile);
    this.log('info', 'database put back as it was before the update', { backupFile });
  }

  // Keeps the running version and the one before it (for rollback); removes older ones.
  pruneVersions(...keep) {
    try {
      for (const name of fs.readdirSync(this.p.versions)) {
        if (keep.includes(name)) continue;
        fs.rmSync(path.join(this.p.versions, name), { recursive: true, force: true });
      }
    } catch (err) { this.log('warn', 'could not remove old versions', { err: err.message }); }
  }

  // ---- the main loop --------------------------------------------------------------------------
  // One round: check (if asked or due), and install if allowed. Never runs twice at once.
  async round({ check = false, force = false, by = 'automatic' } = {}) {
    if (this.busy || this.stopping) return false;
    this.busy = true;
    try {
      if (check || !this.ready) await this.check({ reason: by });
      if (this.ready && this.mayInstallNow(force)) {
        const ok = await this.install(this.ready, { by });
        if (ok) { this.exit(RESTART_LAUNCHER); return true; }
      }
      return false;
    } catch (err) {
      this.log('error', 'update round failed', { err: err.message });
      this.setStatus({ state: 'check-failed', message: err.message });
      return false;
    } finally {
      this.busy = false;
    }
  }

  // The administrator's button writes "check" or "install" into update-request.
  readRequest() {
    let text;
    try { text = fs.readFileSync(this.p.request, 'utf8').trim(); } catch { return null; }
    try { fs.unlinkSync(this.p.request); } catch { /* already removed */ }
    return text === 'install' ? 'install' : 'check';
  }

  async start() {
    for (const name of safeList(this.p.versions)) {
      if (name.endsWith('.partial')) fs.rmSync(path.join(this.p.versions, name), { recursive: true, force: true });
    }
    this.setStatus({ state: this.status.state === 'installing' ? 'idle' : (this.status.state || 'idle'), readyVersion: null });
    await this.runCurrent();

    // First check shortly after start, then every UPDATE_CHECK_HOURS.
    if (this.settings.checkHours > 0) {
      this.later(() => this.round({ by: 'automatic' }), 20000);
      const every = setInterval(() => this.round({ check: true, by: 'automatic' }), this.settings.checkHours * 3600000);
      this.timers.push(every);
      // An update found at a busy moment is installed once the quiet hours start.
      this.timers.push(setInterval(() => { if (this.ready) this.round({ by: 'automatic' }); }, 10 * 60000));
    }
    this.timers.push(setInterval(() => {
      const req = this.readRequest();
      if (req) this.round({ check: true, force: req === 'install', by: 'administrator' });
    }, 3000));
  }

  async shutdown() {
    if (this.stopping) return;
    this.stopping = true;
    for (const t of this.timers) { clearTimeout(t); clearInterval(t); }
    await this.stopCurrent();
  }

  exit(code) {
    this.shutdown().then(() => process.exit(code));
  }
}

function pick(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (/^(UPDATE_|PORT$|HOST$|DATABASE_FILE$|BACKUP_DIR$|NODE_ENV$|LOG_LEVEL$)/.test(k)) out[k] = v;
  return out;
}

function safeList(dir) { try { return fs.readdirSync(dir); } catch { return []; } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function withTail(err, tail) { err.tail = (tail || []).slice(-15); return err; }

function defaultLog(level, msg, fields = {}) {
  const line = JSON.stringify({ time: new Date().toISOString(), level, msg, source: 'updater', ...fields });
  (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(`${line}\n`);
}

module.exports = { Launcher, inHours, settingsFrom, RESTART_LAUNCHER };
