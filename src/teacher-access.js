'use strict';
// Two school-wide switches for teachers, in Administration > Settings:
//
//   teacher_signin  Teachers can sign in. Off: a teacher's account stays as it is (password,
//                   classes, history, fingerprint PIN) but they cannot sign in until it is
//                   turned back on. Their scans on the fingerprint scanner still count.
//   teacher_edits   Teachers can change their own progression sheets, lesson progress and
//                   lesson records. Off: they can look but not change anything; the
//                   administration (Director of studies, Principal...) does it for them.
//
// Only plain teachers are concerned. A teacher who holds a school position (Vice-principal,
// Director of studies...) or is the technical manager keeps signing in, and keeps the rights
// of that position.
const db = require('./db');

function on(key) {
  return db.getSettings()[key] === '1';
}

function concerned(user) {
  if (!user || user.role !== 'teacher' || user.is_technical) return false;
  return !require('./positions').positionOf(user);
}

function signInAllowed(user) {
  return !concerned(user) || on('teacher_signin');
}

// May a teacher change their own teaching records (sheets, progress, lessons)?
function teacherWrites() {
  return on('teacher_edits');
}

// While teacher changes are paused, a teacher who tries to change a lesson record, their lesson
// progress or a progression sheet is sent back to the page with a message. Routes check this
// again themselves (access.canManageAssignment, plan-lock state), so this is only the friendly
// first line. A teacher with a position keeps what that position allows.
const GUARDED = [
  { re: /^\/sessions(\/|$)/, area: 'teaching', need: 'full' },
  { re: /^\/progress(\/|$)/, area: 'plans', need: 'full' },
  { re: /^\/plans(\/|$)/, area: 'plans', need: 'approve' },
];

function backTo(p) {
  let m = p.match(/^\/(sessions|progress|plans)\/(\d+)/);
  if (m) return `/${m[1]}/${m[2]}`;
  m = p.match(/^\/(progress|plans)/);
  return m ? `/${m[1]}` : '/teaching';
}

function readOnlyGuard(req, res, next) {
  const u = req.user;
  if (!u || u.role !== 'teacher' || teacherWrites()) return next();
  const rule = GUARDED.find((g) => g.re.test(req.path));
  if (!rule || require('./positions').can(u, rule.area, rule.need)) return next();
  const writing = !['GET', 'HEAD'].includes(req.method) || /\/(new|edit)$/.test(req.path);
  if (!writing) return next();
  res.flash('info', 'teachers.readOnly');
  return res.redirect(backTo(req.path));
}

module.exports = { signInAllowed, teacherWrites, concerned, readOnlyGuard };
