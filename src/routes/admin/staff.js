'use strict';
// Administration: Administration staff. The people of the school office (Principal, Censeur,
// Surveillant général, Secrétaire, Intendant, agents...), as the Teachers page does for teachers:
//
//   /admin/staff       everyone in the administration: job, rights in the portal, staff number,
//                      fingerprint, today's arrival and departure; "Add a staff member".
//   /admin/staff/:id   their details (name, job, position, phone, staff number), the fingerprint,
//                      and their arrivals and departures month by month.
//
// Who is listed: administrators and bursars, and teachers who also work in the office or hold a
// position. The technical manager's account and the "To be assigned" placeholder are not.
// New people are added switched off: they scan in and out but cannot sign in until an account
// is turned on in Accounts. Someone added with a job title and no position has no rights in the
// portal (see migration 15). Area 'accounts' (Principal); the fingerprint buttons also need
// the scanner set-up area.
const express = require('express');
const db = require('../../db');
const auth = require('../../auth');
const positions = require('../../positions');
const scanner = require('../../scanner');
const sync = require('../../scanner-sync');
const { Validator, int, str } = require('../../util');
const { back, createUser, usernameFor, pinFree, PIN, PHONE } = require('./shared');

const r = express.Router();
r.use('/admin', require('./shared').adminGuard);

const STAFF_WHERE = `(role IN ('admin', 'bursar') OR (role = 'teacher' AND (office_staff = 1 OR position IS NOT NULL)))
  AND COALESCE(is_technical, 0) = 0 AND is_vacancy = 0`;
const loadStaff = (id) => db.get().prepare(`SELECT * FROM users WHERE id = ? AND ${STAFF_WHERE}`).get(id);
const canScanner = (user) => positions.can(user, 'scannerSetup', 'full');
// Who may give positions (same rule as Accounts): the technical manager and the Principal.
const givesPositions = (me) => !!(me.role === 'admin' && me.is_technical) || positions.positionOf(me) === 'principal';
// Usual jobs in a Cameroonian secondary school, offered as suggestions (any text is accepted).
const JOB_SUGGESTIONS = ['Proviseur / Principal', 'Censeur', 'Surveillant général', 'Surveillant', 'Directeur des études', 'Chef des travaux',
  'Intendant(e)', 'Économe', 'Comptable', 'Secrétaire', 'Conseiller d’orientation', 'Bibliothécaire', 'Infirmier(e)', 'Agent d’entretien', 'Gardien', 'Chauffeur'];

function sections() { return db.get().prepare('SELECT * FROM sections ORDER BY id').all(); }

// Job, position and section from a form. The position is read only from someone allowed to give it.
function readStaff(req, current = null) {
  const b = req.body;
  const values = {
    full_name: str(b.full_name, 120), phone: str(b.phone, 30) || null, job_title: str(b.job_title, 80) || null,
    pin: str(b.pin, 9).replace(/^0+(?=\d)/, '') || null, teaches: b.teaches === '1',
    position: current ? current.position || null : null, position_section_id: current ? current.position_section_id || null : null,
  };
  const v = new Validator().required(values.full_name, 'full_name');
  if (values.full_name) v.check(values.full_name.length >= 3, 'full_name', 'validation.checkFields');
  if (values.phone) v.check(PHONE.test(values.phone), 'phone', 'validation.phone');
  if (values.pin) {
    v.check(PIN.test(values.pin), 'pin', 'scanner.pinInvalid');
    if (PIN.test(values.pin)) v.check(pinFree(values.pin, current ? current.id : 0), 'pin', 'scanner.pinDuplicate');
  }
  if (givesPositions(req.user) && !(current && current.id === req.user.id)) {
    const p = str(b.position, 30) || null;
    v.check(!p || positions.POSITIONS.includes(p), 'position', 'validation.checkFields');
    values.position = positions.POSITIONS.includes(p) ? p : null;
    values.position_section_id = positions.SECTION_POSITIONS.includes(values.position) ? int(b.position_section_id) || null : null;
    if (positions.SECTION_POSITIONS.includes(values.position)) {
      v.check(!!values.position_section_id && !!db.get().prepare('SELECT 1 FROM sections WHERE id = ?').get(values.position_section_id), 'position_section_id', 'positions.sectionRequired');
    }
  }
  // Without a job or a position nobody would know what this person does.
  v.check(!!(values.job_title || values.position || (current && current.role !== 'admin')), 'job_title', 'staff.needJob');
  return { values, errors: v.errors };
}

// One Principal at a time: giving the position takes it from whoever had it.
function applyPosition(d, userId, values, by) {
  if (values.position !== 'principal') return;
  for (const p of d.prepare("SELECT id FROM users WHERE position = 'principal' AND id != ?").all(userId)) {
    d.prepare('UPDATE users SET position = NULL, position_section_id = NULL WHERE id = ?').run(p.id);
    db.audit({ entity: 'user', entityId: p.id, action: 'position', userId: by, before: { position: 'principal' }, after: { position: null } });
  }
}

/* ---------- List ---------- */

function renderList(req, res, { errors = [], values = {}, status = 200 } = {}) {
  const d = db.get();
  const today = res.locals.today;
  const q = str(req.query.q, 80);
  const rows = d.prepare(`SELECT id, full_name, role, phone, job_title, position, position_section_id, scanner_pin, office_staff, active FROM users
    WHERE ${STAFF_WHERE} AND (@q = '' OR full_name LIKE '%' || @q || '%' OR job_title LIKE '%' || @q || '%' OR scanner_pin = @q) ORDER BY full_name`).all({ q });
  const state = sync.stateByTeacher();
  const sectionById = new Map(sections().map((x) => [x.id, x]));
  rows.forEach((x) => {
    x.fingerprint = (state[x.id] || {}).enroll || null;
    x.section = x.position_section_id ? sectionById.get(x.position_section_id) : null;
    x.today = scanner.officeDays(x.id, today, today)[0] || null;
  });
  res.status(status).render('admin/staff', {
    title: req.t('staff.title'), rows, q, errors, values: { pin: sync.nextPin(), ...values }, sections: sections(),
    positionList: positions.POSITIONS, sectionPositions: positions.SECTION_POSITIONS, givesPositions: givesPositions(req.user), jobs: JOB_SUGGESTIONS,
  });
}

r.get('/admin/staff', (req, res) => renderList(req, res));

r.post('/admin/staff', (req, res) => {
  const { values, errors } = readStaff(req);
  if (errors.length) return renderList(req, res, { errors, values, status: 400 });
  const d = db.get();
  const username = usernameFor(values.full_name);
  let created;
  d.transaction(() => {
    // Someone who also teaches is a teacher who works in the office; otherwise an administration
    // account. Either way it starts switched off (no sign-in) until turned on in Accounts.
    created = createUser({ username, full_name: values.full_name, role: values.teaches ? 'teacher' : 'admin', language: res.locals.lang || 'fr', phone: values.phone }, req.user.id);
    applyPosition(d, created.id, values, req.user.id);
    d.prepare('UPDATE users SET active = 0, office_staff = 1, job_title = ?, position = ?, position_section_id = ? WHERE id = ?')
      .run(values.job_title, values.position, values.position_section_id, created.id);
    const pin = values.pin || sync.nextPin();
    scanner.setPin(created.id, pin);
    db.audit({ entity: 'user', entityId: created.id, action: 'staff_added', userId: req.user.id, after: { job_title: values.job_title, position: values.position, scanner_pin: pin, teaches: values.teaches } });
  })();
  sync.sendTeachers({ userIds: [created.id], by: req.user.id });
  back(res, `/admin/staff/${created.id}`, 'ok', 'staff.added');
});

/* ---------- One person ---------- */

function renderOne(req, res, u, { errors = [], values = null, status = 200 } = {}) {
  const d = db.get();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(req.query.month || '') ? req.query.month : res.locals.today.slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const shift = (n) => new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
  const days = scanner.officeDays(u.id, `${month}-01`, `${month}-31`);
  res.status(status).render('admin/staff-one', {
    title: u.full_name, u, values: values || u, errors, month, prevMonth: shift(-1), nextMonth: shift(1), days,
    fingerprint: sync.stateByTeacher()[u.id] || {}, canScanner: canScanner(req.user),
    devices: d.prepare("SELECT id, name, serial, last_seen_at FROM scan_devices WHERE status = 'active' ORDER BY last_seen_at DESC").all(),
    sections: sections(), positionList: positions.POSITIONS, sectionPositions: positions.SECTION_POSITIONS,
    givesPositions: givesPositions(req.user) && u.id !== req.user.id, jobs: JOB_SUGGESTIONS,
  });
}

r.get('/admin/staff/:id', (req, res) => {
  const u = loadStaff(int(req.params.id));
  if (!u) return auth.notFound(req, res);
  renderOne(req, res, u);
});

// Modify: name, job, position, phone, staff number.
r.post('/admin/staff/:id', (req, res) => {
  const u = loadStaff(int(req.params.id));
  if (!u) return auth.notFound(req, res);
  const { values, errors } = readStaff(req, u);
  if (errors.length) return renderOne(req, res, u, { errors, values: { ...u, ...values }, status: 400 });
  const d = db.get();
  const username = req.body.fix_username === '1' && values.full_name !== u.full_name ? usernameFor(values.full_name, u.id) : u.username;
  const before = { full_name: u.full_name, username: u.username, phone: u.phone, job_title: u.job_title, position: u.position, position_section_id: u.position_section_id, scanner_pin: u.scanner_pin };
  d.transaction(() => {
    applyPosition(d, u.id, values, req.user.id);
    d.prepare('UPDATE users SET full_name = ?, username = ?, phone = ?, job_title = ?, position = ?, position_section_id = ? WHERE id = ?')
      .run(values.full_name, username, values.phone, values.job_title, values.position, values.position_section_id, u.id);
    if ((u.scanner_pin || null) !== values.pin) scanner.setPin(u.id, values.pin);
    db.audit({ entity: 'user', entityId: u.id, action: 'update', userId: req.user.id, before,
      after: { full_name: values.full_name, username, phone: values.phone, job_title: values.job_title, position: values.position, position_section_id: values.position_section_id, scanner_pin: values.pin } });
  })();
  // The scanner shows the name: send it again when the name or the number changed.
  if (values.pin && (values.pin !== u.scanner_pin || values.full_name !== u.full_name)) sync.sendTeachers({ userIds: [u.id], by: req.user.id });
  back(res, `/admin/staff/${u.id}`, 'ok', username !== u.username ? 'teachers.renamed' : 'common.saved');
});

// Fingerprint: put the person on the scanner, or ask the scanner to take their finger now.
r.post('/admin/staff/:id/fingerprint', (req, res) => {
  const u = loadStaff(int(req.params.id));
  if (!u) return auth.notFound(req, res);
  if (!canScanner(req.user)) return auth.forbidden(req, res);
  const url = `/admin/staff/${u.id}#fingerprint`;
  if (!u.scanner_pin) return back(res, url, 'error', 'teachers.needPin');
  if (req.body.action === 'enrol') {
    const ok = sync.requestEnrol(u.id, { deviceId: int(req.body.device_id), by: req.user.id });
    return back(res, url, ok ? 'ok' : 'error', ok ? 'scanner.enrolRequested' : 'scanner.enrolImpossible');
  }
  const n = sync.sendTeachers({ userIds: [u.id], by: req.user.id });
  back(res, url, n ? 'ok' : 'error', n ? 'scanner.sentToScanner' : 'scanner.nothingToSend');
});

module.exports = r;
