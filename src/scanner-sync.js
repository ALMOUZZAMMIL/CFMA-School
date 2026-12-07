'use strict';
// Puts teachers on the fingerprint scanners from the portal, so nothing is typed on the
// scanner keypad (ZKTeco "push" protocol commands, collected by the scanner at /iclock/getrequest):
//   DATA UPDATE USERINFO PIN=101<TAB>Name=...   adds or updates the teacher (number and name)
//   ENROLL_FP PIN=101<TAB>FID=0<TAB>RETRY=3...   the scanner asks that teacher to press a finger
// The scanner answers at /iclock/devicecmd with "ID=<n>&Return=<code>"; 0 means it worked.
// Fingerprints stay on the scanner: the portal never asks for them and drops any it is sent.
const db = require('./db');

// Teachers, administration and bursar can all scan (see STAFF_ROLES in scanner.js).
const staffSql = () => require('./scanner').STAFF_SQL;

const FIRST_PIN = 101;
const MAX_SEND = 20; // instructions handed to a scanner per check-in

// Scanner names: letters, digits and simple punctuation, at most 24 characters (no tabs/newlines).
function scannerName(fullName) {
  return String(fullName || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 .'-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 24);
}

// Approved scanners, the one heard from most recently first.
function activeDevices() { return db.get().prepare("SELECT * FROM scan_devices WHERE status = 'active' ORDER BY last_seen_at DESC, id DESC").all(); }

function queue(deviceId, userId, kind, command, by) {
  const d = db.get();
  // A newer instruction of the same kind for the same teacher replaces one not yet collected.
  d.prepare("UPDATE scan_device_commands SET status = 'replaced' WHERE device_id = ? AND user_id = ? AND kind = ? AND status = 'queued'").run(deviceId, userId, kind);
  d.prepare('INSERT INTO scan_device_commands (device_id, user_id, kind, command, created_by) VALUES (?, ?, ?, ?, ?)').run(deviceId, userId, kind, command, by || null);
}

function userCommand(t) {
  return `DATA UPDATE USERINFO PIN=${t.scanner_pin}\tName=${scannerName(t.full_name)}\tPri=0\tPasswd=\tCard=\tGrp=1\tTZ=0000000000000000\tVerify=0`;
}

// Gives a staff number to every teacher and staff member who has none (101, 102...; numbers in use are skipped).
// Returns how many teachers got one.
function assignPins(by) {
  const d = db.get();
  const used = new Set(d.prepare('SELECT scanner_pin FROM users WHERE scanner_pin IS NOT NULL').all().map((r) => r.scanner_pin));
  // Teachers first (101, 102...), then the other staff after them.
  const without = d.prepare(`SELECT id FROM users WHERE ${staffSql()} AND (scanner_pin IS NULL OR scanner_pin = '')
    ORDER BY role != 'teacher', full_name`).all();
  let next = FIRST_PIN;
  for (const t of without) {
    while (used.has(String(next))) next++;
    const pin = String(next++);
    used.add(pin);
    require('./scanner').setPin(t.id, pin);
    db.audit({ entity: 'user', entityId: t.id, action: 'scanner_pin', userId: by, after: { scanner_pin: pin, automatic: true } });
  }
  return without.length;
}

// The lowest free staff number from 101 up.
function nextPin() {
  const used = new Set(db.get().prepare('SELECT scanner_pin FROM users WHERE scanner_pin IS NOT NULL').all().map((r) => r.scanner_pin));
  let n = FIRST_PIN;
  while (used.has(String(n))) n++;
  return String(n);
}

// Puts the given people (default: every teacher and staff member with a staff number) on every approved scanner.
function sendTeachers({ userIds = null, deviceId = null, by = null } = {}) {
  const d = db.get();
  const devices = deviceId ? activeDevices().filter((x) => x.id === deviceId) : activeDevices();
  if (!devices.length) return 0;
  let teachers = d.prepare(`SELECT id, full_name, scanner_pin FROM users WHERE ${staffSql()} AND scanner_pin IS NOT NULL`).all();
  if (userIds) teachers = teachers.filter((t) => userIds.includes(t.id));
  d.transaction(() => {
    for (const dev of devices) for (const t of teachers) queue(dev.id, t.id, 'user', userCommand(t), by);
  })();
  return teachers.length;
}

// Asks a scanner (the given one, or the one heard from most recently) to take this teacher's
// fingerprint. Returns false if impossible.
function requestEnrol(userId, { deviceId, by }) {
  const d = db.get();
  const t = d.prepare(`SELECT id, full_name, scanner_pin FROM users WHERE id = ? AND ${staffSql()}`).get(userId);
  const dev = activeDevices().find((x) => x.id === deviceId) || activeDevices()[0];
  if (!t || !t.scanner_pin || !dev) return false;
  d.transaction(() => {
    queue(dev.id, t.id, 'user', userCommand(t), by); // make sure the scanner knows the teacher first
    queue(dev.id, t.id, 'enroll', `ENROLL_FP PIN=${t.scanner_pin}\tFID=0\tRETRY=3\tOVERWRITE=1`, by);
    db.audit({ entity: 'user', entityId: t.id, action: 'fingerprint_enrol_requested', userId: by, after: { device: dev.serial } });
  })();
  return true;
}

// What a scanner collects when it checks in: "C:<id>:<command>" lines, oldest first.
function collect(deviceId) {
  const d = db.get();
  const rows = d.prepare("SELECT id, command FROM scan_device_commands WHERE device_id = ? AND status = 'queued' ORDER BY id LIMIT ?").all(deviceId, MAX_SEND);
  if (!rows.length) return null;
  const mark = d.prepare("UPDATE scan_device_commands SET status = 'sent', sent_at = datetime('now') WHERE id = ?");
  d.transaction(() => { for (const r of rows) mark.run(r.id); })();
  return rows.map((r) => `C:${r.id}:${r.command}`).join('\n');
}

// The scanner's report: lines like "ID=12&Return=0&CMD=DATA". Only its own instructions count.
function report(deviceId, body) {
  const d = db.get();
  let n = 0;
  for (const line of String(body || '').split(/\r?\n/)) {
    const p = new URLSearchParams(line.trim());
    const id = Number(p.get('ID'));
    const code = Number(p.get('Return'));
    if (!Number.isInteger(id) || !Number.isInteger(code)) continue;
    n += d.prepare("UPDATE scan_device_commands SET status = ?, return_code = ?, done_at = datetime('now') WHERE id = ? AND device_id = ? AND status = 'sent'")
      .run(code === 0 ? 'done' : 'failed', code, id, deviceId).changes;
  }
  return n;
}

// Latest state per teacher, for the set-up page: { [userId]: { user: status, enroll: status } }.
function stateByTeacher() {
  const rows = db.get().prepare(`SELECT c.user_id, c.kind, c.status, c.return_code, c.done_at, c.sent_at, c.created_at FROM scan_device_commands c
    WHERE c.id IN (SELECT MAX(id) FROM scan_device_commands WHERE user_id IS NOT NULL AND status != 'replaced' GROUP BY user_id, kind)`).all();
  const out = {};
  for (const r of rows) (out[r.user_id] = out[r.user_id] || {})[r.kind] = r;
  return out;
}

module.exports = { scannerName, nextPin, assignPins, sendTeachers, requestEnrol, collect, report, stateByTeacher, FIRST_PIN };
