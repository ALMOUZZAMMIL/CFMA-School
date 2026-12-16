'use strict';
// Administration: fingerprint scanners for teacher attendance.
//   /admin/scanner        set-up: devices, staff numbers, rules, USB file upload, test scans
//   /admin/scanner/board  today's lessons as the scans show them, plus what needs a decision
//   /admin/scanner/people people on the scanner, linked to the portal's teachers and staff
// Admin role is required (see index.js). Every decision needs a reason and is written to the
// audit log. Scans themselves can never be changed or deleted (database triggers).
const express = require('express');
const db = require('../../db');
const auth = require('../../auth');
const config = require('../../config');
const scanner = require('../../scanner');
const sync = require('../../scanner-sync');
const positions = require('../../positions');
const { int, str, isDate, isTime } = require('../../util');
const { back } = require('./shared');

const r = express.Router();
r.use('/admin', require('./shared').adminGuard);

const PIN = /^[0-9]{1,9}$/;
const IP = /^[0-9a-fA-F:.]{3,45}$/;
const RULES = {
  scanner_grace_min: [0, 60], scanner_late_limit_min: [1, 120], scanner_early_min: [0, 60],
  scanner_exit_wait_min: [5, 180], scanner_double_scan_min: [0, 10], scanner_back_to_back_min: [0, 30],
};
const testScansAllowed = () => !config.get().production || db.getSettings().demo_mode === '1';

function setupData() {
  const d = db.get();
  return {
    devices: d.prepare('SELECT * FROM scan_devices ORDER BY status = \'pending\' DESC, name').all(),
    // Every teacher, then the administration and bursar staff, including those without a portal
    // login: scanning does not need one.
    teachers: d.prepare(`SELECT u.id, u.full_name, u.role, u.scanner_pin, u.active, u.office_staff,
        (SELECT MAX(scanned_at) FROM scans WHERE user_id = u.id) AS last_scan
      FROM users u WHERE u.${scanner.STAFF_SQL} ORDER BY u.role != 'teacher', u.full_name`).all(),
    onScanner: sync.stateByTeacher(),
    hasActiveDevice: !!d.prepare("SELECT 1 FROM scan_devices WHERE status = 'active'").get(),
    unknownPins: d.prepare('SELECT pin, COUNT(*) n, MAX(scanned_at) last FROM scans WHERE user_id IS NULL GROUP BY pin ORDER BY last DESC LIMIT 20').all(),
    testAllowed: testScansAllowed(),
  };
}

r.get('/admin/scanner', (req, res) => {
  res.render('admin/scanner', { title: req.t('scanner.setupTitle'), ...setupData(), errors: [], log: '', uploadResult: null });
});

r.post('/admin/scanner/devices/:id', (req, res) => {
  const d = db.get();
  const dev = d.prepare('SELECT * FROM scan_devices WHERE id = ?').get(int(req.params.id));
  if (!dev) return auth.notFound(req, res);
  const action = str(req.body.action, 20);
  const next = { name: str(req.body.name, 60) || dev.name, allowed_ip: str(req.body.allowed_ip, 45) || null, status: dev.status };
  if (next.allowed_ip && !IP.test(next.allowed_ip)) return back(res, '/admin/scanner#devices', 'error', 'validation.checkFields');
  if (action === 'approve') next.status = 'active';
  else if (action === 'disable') next.status = 'disabled';
  d.transaction(() => {
    d.prepare('UPDATE scan_devices SET name = ?, allowed_ip = ?, status = ? WHERE id = ?').run(next.name, next.allowed_ip, next.status, dev.id);
    if (action === 'approve') {
      d.prepare("UPDATE scan_devices SET approved_by = ?, approved_at = datetime('now') WHERE id = ?").run(req.user.id, dev.id);
      // Lessons with no scan count as missed only from the day the first scanner was approved.
      if (!db.getSettings().scanner_start_date) db.setSetting('scanner_start_date', res.locals.today);
    }
    db.audit({ entity: 'scan_device', entityId: dev.id, action: action || 'update', userId: req.user.id,
      before: { name: dev.name, allowed_ip: dev.allowed_ip, status: dev.status }, after: next });
  })();
  if (action === 'approve') {
    scanner.recomputeDate(res.locals.today);
    // A newly approved scanner receives every teacher who already has a staff number.
    sync.sendTeachers({ deviceId: dev.id, by: req.user.id });
  }
  back(res, '/admin/scanner#devices', 'ok', 'common.saved');
});

// Staff numbers: one field per teacher, "pin_<user id>".
r.post('/admin/scanner/pins', (req, res) => {
  const d = db.get();
  const teachers = d.prepare(`SELECT id, full_name, role, scanner_pin, office_staff FROM users WHERE ${scanner.STAFF_SQL}`).all();
  const wanted = new Map();
  for (const tch of teachers) {
    const v = str(req.body[`pin_${tch.id}`], 9).replace(/^0+(?=\d)/, '');
    if (v && !PIN.test(v)) return back(res, '/admin/scanner#pins', 'error', 'scanner.pinInvalid');
    if (v && [...wanted.values()].includes(v)) return back(res, '/admin/scanner#pins', 'error', 'scanner.pinDuplicate');
    wanted.set(tch.id, v || null);
  }
  for (const [id, pin] of wanted) {
    if (pin && d.prepare(`SELECT 1 FROM users WHERE scanner_pin = ? AND id != ? AND NOT (${scanner.STAFF_SQL})`).get(pin, id)) {
      return back(res, '/admin/scanner#pins', 'error', 'scanner.pinDuplicate');
    }
  }
  let changed = 0;
  const changedIds = [];
  d.transaction(() => {
    // A teacher who also works in the administration office: office arrival and departure are
    // counted too, separately from lessons.
    for (const tch of teachers) {
      if (tch.role !== 'teacher') continue;
      const office = req.body[`office_${tch.id}`] === '1' ? 1 : 0;
      if (office === tch.office_staff) continue;
      d.prepare('UPDATE users SET office_staff = ? WHERE id = ?').run(office, tch.id);
      db.audit({ entity: 'user', entityId: tch.id, action: 'office_staff', userId: req.user.id, before: { office_staff: tch.office_staff }, after: { office_staff: office } });
      changed++;
    }
    // Clear first, so two teachers can swap numbers in one save.
    for (const tch of teachers) if ((tch.scanner_pin || null) !== wanted.get(tch.id)) d.prepare('UPDATE users SET scanner_pin = NULL WHERE id = ?').run(tch.id);
    for (const tch of teachers) {
      const pin = wanted.get(tch.id);
      if ((tch.scanner_pin || null) === pin) continue;
      scanner.setPin(tch.id, pin);
      db.audit({ entity: 'user', entityId: tch.id, action: 'scanner_pin', userId: req.user.id, before: { scanner_pin: tch.scanner_pin }, after: { scanner_pin: pin } });
      changed++;
      if (pin) changedIds.push(tch.id);
    }
  })();
  if (changedIds.length) sync.sendTeachers({ userIds: changedIds, by: req.user.id });
  back(res, '/admin/scanner#pins', changed ? 'ok' : 'info', changed ? 'common.saved' : 'common.noChanges');
});

// Gives a staff number to every teacher who has none, and puts everyone on the scanners.
r.post('/admin/scanner/auto-pins', (req, res) => {
  sync.assignPins(req.user.id);
  const sent = sync.sendTeachers({ by: req.user.id });
  back(res, '/admin/scanner#pins', 'ok', sent ? 'scanner.sentToScanner' : 'scanner.pinsGiven');
});

// Puts every teacher with a staff number on every approved scanner again.
r.post('/admin/scanner/send-all', (req, res) => {
  const n = sync.sendTeachers({ by: req.user.id });
  back(res, '/admin/scanner#pins', n ? 'ok' : 'error', n ? 'scanner.sentToScanner' : 'scanner.nothingToSend');
});

// The scanner asks this teacher to press a finger.
r.post('/admin/scanner/enrol/:id', (req, res) => {
  const ok = sync.requestEnrol(int(req.params.id), { by: req.user.id });
  back(res, '/admin/scanner#pins', ok ? 'ok' : 'error', ok ? 'scanner.enrolRequested' : 'scanner.enrolImpossible');
});

/* ---------- People on the scanner but not in the portal ---------- */
const people = require('../../scanner-people');
const { createUser, usernameFor } = require('./shared');

r.get('/admin/scanner/people', (req, res) => {
  const rows = people.list();
  res.render('admin/scan-people', {
    title: req.t('scannerPeople.title'), rows, staff: people.people(), hasActiveDevice: setupData().hasActiveDevice,
    showAll: req.query.all === '1',
  });
});

// Asks the scanners to send the list of people registered on them.
r.post('/admin/scanner/people/ask', (req, res) => {
  const n = people.askDevices(req.user.id);
  back(res, '/admin/scanner/people', n ? 'ok' : 'error', n ? 'scannerPeople.asked' : 'scanner.nothingToSend');
});

// This scanner number belongs to an existing teacher or staff member.
r.post('/admin/scanner/people/link', (req, res) => {
  const pin = str(req.body.pin, 9).replace(/^0+(?=\d)/, '');
  const err = people.link(pin, int(req.body.user_id), req.user.id);
  back(res, '/admin/scanner/people', err ? 'error' : 'ok', err || 'scannerPeople.linked');
});

// Creates the teacher with this scanner number (their name as typed, corrected if needed).
r.post('/admin/scanner/people/create', (req, res) => {
  const pin = str(req.body.pin, 9).replace(/^0+(?=\d)/, '');
  const name = str(req.body.full_name, 120);
  if (!people.PIN.test(pin) || name.length < 3) return back(res, '/admin/scanner/people', 'error', 'validation.checkFields');
  if (db.get().prepare('SELECT 1 FROM users WHERE scanner_pin = ?').get(pin)) return back(res, '/admin/scanner/people', 'error', 'scanner.pinDuplicate');
  let created;
  db.get().transaction(() => {
    created = createUser({ username: usernameFor(name), full_name: name, role: 'teacher', language: res.locals.lang || 'fr' }, req.user.id);
    scanner.setPin(created.id, pin);
    db.audit({ entity: 'user', entityId: created.id, action: 'scanner_pin', userId: req.user.id, after: { scanner_pin: pin, from: 'scanner_list' } });
  })();
  back(res, `/admin/teachers/${created.id}`, 'ok', 'scannerPeople.created');
});

r.post('/admin/scanner/rules', (req, res) => {
  const before = db.getSettings();
  const next = {};
  for (const [key, [lo, hi]] of Object.entries(RULES)) {
    const v = int(req.body[key]);
    if (v === null || v < lo || v > hi) return back(res, '/admin/scanner#rules', 'error', 'validation.checkFields');
    next[key] = String(v);
  }
  next.scanner_lock_manual = req.body.scanner_lock_manual === '1' ? '1' : '0';
  db.get().transaction(() => {
    for (const [k, v] of Object.entries(next)) db.setSetting(k, v);
    const b = {}; for (const k of Object.keys(next)) b[k] = before[k];
    db.audit({ entity: 'settings', action: 'scanner_rules', userId: req.user.id, before: b, after: next });
  })();
  back(res, '/admin/scanner#rules', 'ok', 'common.saved');
});

// Attendance file copied from the device with a USB stick (1_attlog.dat), pasted or read by the page.
r.post('/admin/scanner/upload', (req, res) => {
  const text = String(req.body.log || '');
  const { scans, skipped } = scanner.parseLog(text);
  if (!scans.length) {
    return res.status(400).render('admin/scanner', { title: req.t('scanner.setupTitle'), ...setupData(), errors: [{ key: 'scanner.uploadEmpty' }], log: text.slice(0, 20000), uploadResult: null });
  }
  const result = scanner.addScans(scans, { source: 'file', receivedBy: req.user.id });
  // A school with no network link uses USB files only: the first upload starts scanner
  // attendance, as approving a device does (lessons with no scan count as missed from today).
  if (!db.getSettings().scanner_start_date) {
    db.setSetting('scanner_start_date', res.locals.today);
    scanner.recomputeDate(res.locals.today);
  }
  db.audit({ entity: 'scans', action: 'upload', userId: req.user.id, after: { lines: scans.length, added: result.added, duplicates: result.duplicates, skipped } });
  res.render('admin/scanner', { title: req.t('scanner.setupTitle'), ...setupData(), errors: [], log: '', uploadResult: { ...result, skipped } });
});

// A scan typed by hand, to try the portal before the device arrives. Not on a real school site.
r.post('/admin/scanner/test-scan', (req, res) => {
  if (!testScansAllowed()) return auth.forbidden(req, res);
  const pin = str(req.body.pin, 9);
  const date = str(req.body.date, 10);
  const time = str(req.body.time, 5);
  if (!PIN.test(pin) || !isDate(date) || !isTime(time)) return back(res, '/admin/scanner#test', 'error', 'validation.checkFields');
  const result = scanner.addScans([{ pin, scanned_at: `${date} ${time}:00` }], { source: 'test', receivedBy: req.user.id });
  db.audit({ entity: 'scans', action: 'test_scan', userId: req.user.id, after: { pin, at: `${date} ${time}` } });
  back(res, `/admin/scanner/board?date=${date}`, result.added ? 'ok' : 'info', result.added ? 'scanner.testAdded' : 'scanner.duplicate');
});

/* ---------- Board ---------- */

r.get('/admin/scanner/board', (req, res) => {
  const date = isDate(req.query.date) ? req.query.date : res.locals.today;
  if (date <= res.locals.today) scanner.recomputeDate(date);
  const d = db.get();
  // A Vice-principal or Head of industrial works: the lessons of their section only.
  const inSection = (x) => positions.sectionAllows(req.user, x.section_id);
  const rows = scanner.board(date).filter(inSection);
  const corrections = d.prepare(`SELECT sc.*, u.full_name, ts.start_time, ts.end_time, c.section_id, c.name AS class_name, s.name_en AS subject_en, s.name_fr AS subject_fr
    FROM scan_corrections sc JOIN users u ON u.id = sc.user_id JOIN timetable_slots ts ON ts.id = sc.slot_id
    JOIN teaching_assignments ta ON ta.id = ts.assignment_id JOIN classes c ON c.id = ta.class_id JOIN subjects s ON s.id = ta.subject_id
    WHERE sc.status = 'pending' ORDER BY sc.date, ts.start_time`).all().filter(inSection);
  const review = d.prepare(`SELECT sl.*, u.full_name, ts.start_time, ts.end_time, c.section_id, c.name AS class_name, s.name_en AS subject_en, s.name_fr AS subject_fr
    FROM scan_lessons sl JOIN users u ON u.id = sl.user_id JOIN timetable_slots ts ON ts.id = sl.slot_id
    JOIN teaching_assignments ta ON ta.id = ts.assignment_id JOIN classes c ON c.id = ta.class_id JOIN subjects s ON s.id = ta.subject_id
    WHERE sl.decision = 'auto' AND sl.state IN ('review','unconfirmed') AND sl.date <= ? ORDER BY sl.date DESC, ts.start_time LIMIT 100`).all(res.locals.today).filter(inSection);
  const devices = d.prepare("SELECT * FROM scan_devices WHERE status != 'disabled' ORDER BY name").all();
  const counts = {};
  for (const row of rows) counts[row.state] = (counts[row.state] || 0) + 1;
  res.render('admin/scan-board', {
    title: req.t('scanner.boardTitle'), date, rows, counts, corrections, review, unmatched: positions.sectionLimit(req.user) === null ? scanner.unmatched(date) : [],
    office: positions.can(req.user, 'office') ? scanner.officeDay(date) : [], devices, scansArriving: scanner.scansArriving(),
    rules: scanner.rules(),
  });
});

/* ---------- Administration office attendance ---------- */

// Office arrivals and departures of a month, per person. Separate from lessons and teaching hours.
r.get('/admin/scanner/office', (req, res) => {
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month || '') ? req.query.month : res.locals.today.slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const shift = (n) => { const x = new Date(Date.UTC(y, m - 1 + n, 1)); return x.toISOString().slice(0, 7); };
  res.render('admin/scan-office', { title: req.t('scanner.officeTitle'), month, rows: scanner.officeMonth(month), prevMonth: shift(-1), nextMonth: shift(1) });
});

/* ---------- Class day calendar ---------- */

// The school day as a calendar: one column per class, lessons placed at their hours, each
// showing its teacher and what the scans say (not started, in class, finished...).
// Positions use 5-minute rows and CSS classes (the security policy forbids inline styles).
r.get('/admin/scanner/calendar', (req, res) => {
  const date = isDate(req.query.date) ? req.query.date : res.locals.today;
  if (date <= res.locals.today) scanner.recomputeDate(date);
  const year = res.locals.year;
  const mine = year ? positions.sectionClassIds(req.user, year.id) : null;
  const classes = (year ? db.get().prepare('SELECT id, name FROM classes WHERE year_id = ? ORDER BY name').all(year.id) : []).filter((c) => !mine || mine.has(c.id));
  const classId = int(req.query.class);
  const all = scanner.board(date).filter((x) => positions.sectionAllows(req.user, x.section_id));
  const rows = classId ? all.filter((x) => x.class_id === classId) : all;
  const toMin = scanner.toMin;
  const starts = rows.map((x) => toMin(x.start_time));
  const ends = rows.map((x) => toMin(x.end_time));
  const dayStart = rows.length ? Math.floor(Math.min(...starts) / 30) * 30 : 7 * 60;
  const dayEnd = rows.length ? Math.ceil(Math.max(...ends) / 60) * 60 : 16 * 60;
  const ROW = 5;
  const rowOf = (min) => Math.max(2, Math.round((min - dayStart) / ROW) + 2);
  const columns = [];
  for (const c of classes) {
    const lessons = rows.filter((x) => x.class_id === c.id);
    if (classId ? c.id === classId : lessons.length) {
      columns.push({ ...c, lessons: lessons.map((x) => ({ ...x, row: rowOf(toMin(x.start_time)), span: Math.max(1, rowOf(toMin(x.end_time)) - rowOf(toMin(x.start_time))) })) });
    }
  }
  const hours = [];
  for (let h = Math.ceil(dayStart / 60) * 60; h < dayEnd; h += 60) hours.push({ label: `${String(h / 60).padStart(2, '0')}:00`, row: rowOf(h) });
  const now = scanner.nowIn(db.getSettings().timezone);
  const nowMin = toMin(now.time);
  const { addDays } = require('../../util');
  res.render('admin/scan-calendar', {
    title: req.t('scanner.calendarTitle'), date, classes, classId, columns, hours, endRow: rowOf(dayEnd),
    nowRow: date === now.date && nowMin >= dayStart && nowMin <= dayEnd ? rowOf(nowMin) : null, nowLabel: now.time.slice(0, 5),
    prevDate: addDays(date, -1), nextDate: addDays(date, 1),
  });
});

const boardUrl = (date) => `/admin/scanner/board?date=${isDate(date) ? date : ''}`;

r.post('/admin/scanner/lessons/decide', (req, res) => {
  const slotId = int(req.body.slot_id);
  const date = str(req.body.date, 10);
  const decision = str(req.body.decision, 10);
  const reason = str(req.body.reason, 500);
  const slot = slotId && scanner.slotById(slotId);
  if (slot && !positions.sectionAllows(req.user, (db.get().prepare('SELECT section_id FROM classes WHERE id = ?').get(slot.class_id) || {}).section_id)) return auth.notFound(req, res);
  if (!slot || !isDate(date) || date > res.locals.today || !['approved', 'rejected'].includes(decision)) return back(res, boardUrl(date), 'error', 'validation.checkFields');
  if (!reason) return back(res, boardUrl(date), 'error', 'scanner.reasonRequired');
  scanner.decide({ slotId, date, decision, reason, adminId: req.user.id });
  back(res, boardUrl(date), 'ok', decision === 'approved' ? 'scanner.approvedFlash' : 'scanner.rejectedFlash');
});

r.post('/admin/scanner/scans/:id/dismiss', (req, res) => {
  const scan = db.get().prepare('SELECT * FROM scans WHERE id = ?').get(int(req.params.id));
  if (!scan) return auth.notFound(req, res);
  const date = scan.scanned_at.slice(0, 10);
  const reason = str(req.body.reason, 300);
  if (!reason) return back(res, boardUrl(date), 'error', 'scanner.reasonRequired');
  db.get().prepare('INSERT OR IGNORE INTO scan_dismissals (scan_id, user_id, reason) VALUES (?, ?, ?)').run(scan.id, req.user.id, reason);
  db.audit({ entity: 'scan', entityId: scan.id, action: 'dismiss', userId: req.user.id, reason });
  back(res, boardUrl(date), 'ok', 'common.saved');
});

r.post('/admin/scanner/corrections/:id', (req, res) => {
  const d = db.get();
  const c = d.prepare('SELECT * FROM scan_corrections WHERE id = ?').get(int(req.params.id));
  const cSlot = c && scanner.slotById(c.slot_id);
  if (!c || (cSlot && !positions.sectionAllows(req.user, (d.prepare('SELECT section_id FROM classes WHERE id = ?').get(cSlot.class_id) || {}).section_id))) return auth.notFound(req, res);
  const url = boardUrl(c.date);
  if (c.status !== 'pending') return back(res, url, 'info', 'scanner.alreadyHandled');
  const decision = str(req.body.decision, 10);
  const note = str(req.body.admin_note, 500);
  if (!['approved', 'rejected'].includes(decision)) return back(res, url, 'error', 'validation.checkFields');
  if (decision === 'rejected' && !note) return back(res, url, 'error', 'scanner.reasonRequired');
  d.transaction(() => {
    d.prepare("UPDATE scan_corrections SET status = ?, admin_note = ?, handled_by = ?, handled_at = datetime('now') WHERE id = ?").run(decision, note || null, req.user.id, c.id);
    db.audit({ entity: 'scan_correction', entityId: c.id, action: decision, userId: req.user.id, reason: note || c.reason });
    if (decision === 'approved') {
      scanner.decide({ slotId: c.slot_id, date: c.date, decision: 'approved', reason: `${req.t('scanner.correctionBy')}: ${c.reason}${note ? ` (${note})` : ''}`.slice(0, 500), adminId: req.user.id, source: 'correction' });
    }
  })();
  back(res, url, 'ok', decision === 'approved' ? 'scanner.approvedFlash' : 'scanner.rejectedFlash');
});

module.exports = r;
