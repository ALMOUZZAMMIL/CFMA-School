'use strict';
// Administration: User accounts.
// Moved unchanged from the former src/routes/admin.js. Admin role is required (see index.js).
const express = require('express');
const db = require('../../db');
const auth = require('../../auth');
const guard = require('../../login-guard');
const positions = require('../../positions');
const { Validator, int, str } = require('../../util');
const { ROLES, back, tempPassword, createUser, validUsername, EMAIL, emailTaken } = require('./shared');

const r = express.Router();
r.use('/admin', require('./shared').adminGuard);
/* ---------- Users ---------- */

r.get('/admin/users', (req, res) => {
  const role = ROLES.includes(req.query.role) ? req.query.role : null;
  const q = str(req.query.q, 60);
  const rows = db.get().prepare(`SELECT id, username, full_name, role, language, phone, active, must_change_password, last_login_at, is_technical, position FROM users
    WHERE is_vacancy = 0 AND (@role IS NULL OR role = @role) AND (@q = '' OR full_name LIKE @like OR username LIKE @like) ORDER BY role, full_name LIMIT 500`)
    .all({ role, q, like: `%${q}%` });
  res.render('admin/users', { title: req.t('admin.users'), rows, role, q, roles: ROLES, created: null, errors: [], values: {} });
});

r.post('/admin/users', (req, res) => {
  const values = { username: str(req.body.username, 40).toLowerCase(), full_name: str(req.body.full_name, 120), role: str(req.body.role, 10), language: req.body.language === 'en' ? 'en' : 'fr', phone: str(req.body.phone, 30), email: str(req.body.email, 200).toLowerCase() };
  const v = new Validator().required(values.username, 'username').required(values.full_name, 'full_name').oneOf(values.role, ROLES, 'role').required(values.role, 'role');
  if (values.username) v.check(validUsername(values.username), 'username', 'admin.usernameFormat');
  if (values.phone) v.check(/^[+\d][\d\s-]{5,20}$/.test(values.phone), 'phone', 'validation.phone');
  if (values.email) v.check(EMAIL.test(values.email), 'email', 'validation.email');
  if (emailTaken(values.email)) v.errors.push({ field: 'email', key: 'admin.emailTaken' });
  if (v.ok && db.get().prepare('SELECT 1 FROM users WHERE username = ?').get(values.username)) v.errors.push({ field: 'username', key: 'admin.usernameTaken' });
  if (values.role === 'student') v.errors.push({ field: 'role', key: 'admin.createStudentsFromStudentsPage' });
  const rows = db.get().prepare('SELECT id, username, full_name, role, language, phone, active, must_change_password, last_login_at, is_technical FROM users WHERE is_vacancy = 0 ORDER BY role, full_name LIMIT 500').all();
  if (!v.ok) return res.status(400).render('admin/users', { title: req.t('admin.users'), rows, role: null, q: '', roles: ROLES, created: null, errors: v.errors, values });
  const { id, password } = createUser(values, req.user.id);
  const rows2 = db.get().prepare('SELECT id, username, full_name, role, language, phone, active, must_change_password, last_login_at, is_technical FROM users WHERE is_vacancy = 0 ORDER BY role, full_name LIMIT 500').all();
  res.render('admin/users', { title: req.t('admin.users'), rows: rows2, role: null, q: '', roles: ROLES, created: { id, username: values.username, password }, errors: [], values: {} });
});

// A school administrator cannot change, reset or switch off the technical manager's account.
const lockedFor = (me, u) => !!(u.is_technical && !me.is_technical);

// Who may give, change or take away positions: the technical manager and the Principal.
const givesPositions = (me) => !!(me.role === 'admin' && me.is_technical) || positions.positionOf(me) === 'principal';
const USER_FIELDS = 'id, username, full_name, role, language, phone, email, active, must_change_password, last_login_at, created_at, is_technical, position, position_section_id';
const sectionsList = () => db.get().prepare('SELECT id, name_en, name_fr FROM sections ORDER BY id').all();
function renderUser(req, res, u, reset = null) {
  const children = u.role === 'parent' ? db.get().prepare('SELECT st.*, g.relationship, g.id AS link_id FROM guardians g JOIN students st ON st.id = g.student_id WHERE g.parent_user_id = ?').all(u.id) : [];
  res.render('admin/user', {
    title: u.full_name, u, children, reset, positionList: positions.POSITIONS, sectionPositions: positions.SECTION_POSITIONS,
    sections: sectionsList(), canGivePosition: givesPositions(req.user) && u.id !== req.user.id && ['admin', 'teacher', 'bursar'].includes(u.role) && !lockedFor(req.user, u),
  });
}

r.get('/admin/users/:id', (req, res) => {
  const u = db.get().prepare(`SELECT ${USER_FIELDS} FROM users WHERE id = ? AND is_vacancy = 0`).get(int(req.params.id));
  if (!u) return auth.notFound(req, res);
  renderUser(req, res, u);
});

// Gives, changes or takes away a position (and the section of a Vice-principal or Head of
// industrial works). One Principal at a time; nobody changes their own position.
r.post('/admin/users/:id/position', (req, res) => {
  const u = db.get().prepare('SELECT * FROM users WHERE id = ? AND is_vacancy = 0').get(int(req.params.id));
  if (!u) return auth.notFound(req, res);
  if (!givesPositions(req.user) || u.id === req.user.id || lockedFor(req.user, u) || !['admin', 'teacher', 'bursar'].includes(u.role)) return auth.forbidden(req, res);
  const position = str(req.body.position, 30) || null;
  if (position && !positions.POSITIONS.includes(position)) return back(res, `/admin/users/${u.id}#position`, 'error', 'validation.checkFields');
  let sectionId = positions.SECTION_POSITIONS.includes(position) ? int(req.body.position_section_id) : null;
  if (sectionId && !db.get().prepare('SELECT 1 FROM sections WHERE id = ?').get(sectionId)) sectionId = null;
  if (positions.SECTION_POSITIONS.includes(position) && !sectionId) return back(res, `/admin/users/${u.id}#position`, 'error', 'positions.sectionRequired');
  const before = { position: u.position, position_section_id: u.position_section_id };
  const after = { position, position_section_id: sectionId };
  if (before.position === after.position && (before.position_section_id || null) === after.position_section_id) return back(res, `/admin/users/${u.id}#position`, 'info', 'common.noChanges');
  db.get().transaction(() => {
    if (position === 'principal') {
      for (const p of db.get().prepare("SELECT id FROM users WHERE position = 'principal' AND id != ?").all(u.id)) {
        db.get().prepare('UPDATE users SET position = NULL, position_section_id = NULL WHERE id = ?').run(p.id);
        db.audit({ entity: 'user', entityId: p.id, action: 'position', userId: req.user.id, before: { position: 'principal' }, after: { position: null } });
      }
    }
    db.get().prepare('UPDATE users SET position = ?, position_section_id = ? WHERE id = ?').run(position, sectionId, u.id);
    db.audit({ entity: 'user', entityId: u.id, action: 'position', userId: req.user.id, before, after });
    // The new limits apply at once: the person signs in again.
    db.get().prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  })();
  back(res, `/admin/users/${u.id}#position`, 'ok', 'positions.saved');
});

r.post('/admin/users/:id', (req, res) => {
  const u = db.get().prepare('SELECT * FROM users WHERE id = ? AND is_vacancy = 0').get(int(req.params.id));
  if (!u) return auth.notFound(req, res);
  if (lockedFor(req.user, u)) return auth.forbidden(req, res);
  const v = { full_name: str(req.body.full_name, 120), phone: str(req.body.phone, 30) || null, email: str(req.body.email, 200).toLowerCase() || null, language: req.body.language === 'en' ? 'en' : 'fr', active: req.body.active === '1' ? 1 : 0 };
  if (!v.full_name || (v.phone && !/^[+\d][\d\s-]{5,20}$/.test(v.phone)) || (v.email && !EMAIL.test(v.email))) return back(res, `/admin/users/${u.id}`, 'error', 'validation.checkFields');
  if (emailTaken(v.email, u.id)) return back(res, `/admin/users/${u.id}`, 'error', 'admin.emailTaken');
  if (u.id === req.user.id && !v.active) return back(res, `/admin/users/${u.id}`, 'error', 'admin.cannotDeactivateSelf');
  // Only a technical manager makes another administrator a technical manager; nobody removes their own mark.
  v.is_technical = u.is_technical;
  if (req.user.is_technical && u.role === 'admin' && u.id !== req.user.id) v.is_technical = req.body.is_technical === '1' ? 1 : 0;
  db.get().transaction(() => {
    db.get().prepare('UPDATE users SET full_name = @full_name, phone = @phone, email = @email, language = @language, active = @active, is_technical = @is_technical WHERE id = @id').run({ ...v, id: u.id });
    if (!v.active) {
      db.get().prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
      guard.revokeDevices(u.id);
    }
    db.audit({ entity: 'user', entityId: u.id, action: 'update', userId: req.user.id, before: { full_name: u.full_name, phone: u.phone, email: u.email, active: u.active, is_technical: u.is_technical }, after: v });
  })();
  // A corrected name goes to the fingerprint scanners too, so the screen shows it right.
  if (v.full_name !== u.full_name && u.scanner_pin) require('../../scanner-sync').sendTeachers({ userIds: [u.id], by: req.user.id });
  back(res, `/admin/users/${u.id}`, 'ok', 'common.saved');
});

r.post('/admin/users/:id/reset-password', (req, res) => {
  const u = db.get().prepare(`SELECT ${USER_FIELDS} FROM users WHERE id = ? AND is_vacancy = 0`).get(int(req.params.id));
  if (!u) return auth.notFound(req, res);
  if (lockedFor(req.user, u)) return auth.forbidden(req, res);
  const pw = tempPassword();
  db.get().prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(auth.hashPassword(pw), u.id);
  db.get().prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  guard.revokeDevices(u.id);
  db.audit({ entity: 'user', entityId: u.id, action: 'password_reset', userId: req.user.id });
  renderUser(req, res, u, pw);
});

module.exports = r;
