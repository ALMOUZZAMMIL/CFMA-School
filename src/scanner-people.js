'use strict';
// People registered on a fingerprint scanner but not (yet) in the portal.
// The scanner reports the people it knows as lines "USER PIN=12<TAB>Name=NGONO M..." (push
// protocol, table OPERLOG or USERINFO), when someone is added on its keypad or when the portal
// asks for the list ("DATA QUERY USERINFO"). Only the number and the name are kept.
// The administrator then links each number to a teacher or staff member, or creates the teacher.
// Linking gives that person the scanner's number, so their past scans count straight away.
// Nothing here changes how scans are recorded or matched.
const db = require('./db');
const scanner = require('./scanner');

const PIN = /^[0-9]{1,9}$/;

// Reads the user lines a scanner sent; returns how many were kept.
function saveFromDevice(deviceId, body) {
  const d = db.get();
  const up = d.prepare(`INSERT INTO scan_device_users (device_id, pin, name, seen_at) VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT (device_id, pin) DO UPDATE SET name = excluded.name, seen_at = excluded.seen_at`);
  let n = 0;
  d.transaction(() => {
    for (const raw of String(body || '').split(/\r?\n/)) {
      const line = raw.trim();
      const m = /^(?:USER\s+)?(PIN=.*)$/.exec(line);
      if (!m || (!/^USER\s/.test(line) && !/\tName=/.test(line))) continue; // FP, BIODATA, OPLOG...: ignored
      const f = {};
      for (const part of m[1].split('\t')) { const k = part.indexOf('='); if (k > 0) f[part.slice(0, k).trim()] = part.slice(k + 1); }
      const pin = String(f.PIN || '').trim().replace(/^0+(?=\d)/, '');
      if (!PIN.test(pin)) continue;
      up.run(deviceId, pin, String(f.Name || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60) || null);
      n++;
    }
  })();
  return n;
}

// Asks every approved scanner to send the list of people it knows.
function askDevices(by) {
  const d = db.get();
  const devices = d.prepare("SELECT id FROM scan_devices WHERE status = 'active'").all();
  for (const dev of devices) {
    d.prepare("UPDATE scan_device_commands SET status = 'replaced' WHERE device_id = ? AND user_id IS NULL AND command = 'DATA QUERY USERINFO' AND status = 'queued'").run(dev.id);
    d.prepare("INSERT INTO scan_device_commands (device_id, user_id, kind, command, created_by) VALUES (?, NULL, 'user', 'DATA QUERY USERINFO', ?)").run(dev.id, by || null);
  }
  return devices.length;
}

// Every staff number known from a scanner's list or from scans, with who has it in the portal.
function list() {
  const d = db.get();
  const byPin = new Map();
  const get = (pin) => { if (!byPin.has(pin)) byPin.set(pin, { pin, names: [], scans: 0, lastScan: null, seenAt: null, user: null }); return byPin.get(pin); };
  for (const r of d.prepare('SELECT pin, name, MAX(seen_at) AS seen FROM scan_device_users GROUP BY pin, name').all()) {
    const p = get(r.pin);
    if (r.name && !p.names.includes(r.name)) p.names.push(r.name);
    if (!p.seenAt || r.seen > p.seenAt) p.seenAt = r.seen;
  }
  for (const r of d.prepare('SELECT pin, COUNT(*) AS n, MAX(scanned_at) AS last FROM scans WHERE user_id IS NULL GROUP BY pin').all()) {
    const p = get(r.pin); p.scans = r.n; p.lastScan = r.last;
  }
  const users = d.prepare(`SELECT id, full_name, role, scanner_pin, job_title FROM users WHERE ${scanner.STAFF_SQL} AND scanner_pin IS NOT NULL AND is_vacancy = 0`).all();
  const userByPin = new Map(users.map((u) => [u.scanner_pin, u]));
  for (const p of byPin.values()) p.user = userByPin.get(p.pin) || null;
  return [...byPin.values()].sort((a, b) => (!!a.user - !!b.user) || (Number(a.pin) - Number(b.pin)));
}

// Staff who can be linked: teachers and staff, those without a scanner number first.
function people() {
  return db.get().prepare(`SELECT id, full_name, role, scanner_pin FROM users WHERE ${scanner.STAFF_SQL} AND is_vacancy = 0
    ORDER BY scanner_pin IS NOT NULL, full_name`).all();
}

// Gives this scanner number to an existing person. Returns an error key, or null.
function link(pin, userId, by) {
  const d = db.get();
  if (!PIN.test(String(pin || ''))) return 'scanner.pinInvalid';
  const u = d.prepare(`SELECT * FROM users WHERE id = ? AND ${scanner.STAFF_SQL} AND is_vacancy = 0`).get(userId);
  if (!u) return 'scannerPeople.choosePerson';
  const holder = d.prepare('SELECT full_name FROM users WHERE scanner_pin = ? AND id != ?').get(pin, u.id);
  if (holder) return 'scanner.pinDuplicate';
  d.transaction(() => {
    scanner.setPin(u.id, pin);
    db.audit({ entity: 'user', entityId: u.id, action: 'scanner_pin', userId: by, before: { scanner_pin: u.scanner_pin }, after: { scanner_pin: pin, from: 'scanner_list' } });
  })();
  return null;
}

// The name a scanner shows for this number (first one found).
function nameOnDevice(pin) {
  const r = db.get().prepare("SELECT name FROM scan_device_users WHERE pin = ? AND name IS NOT NULL AND name != '' ORDER BY seen_at DESC LIMIT 1").get(pin);
  return r ? r.name : '';
}

module.exports = { saveFromDevice, askDevices, list, people, link, nameOnDevice, PIN };
