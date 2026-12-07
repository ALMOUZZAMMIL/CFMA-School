'use strict';
// School positions (Principal, Vice-principal, Director of studies...) and what each one may do.
//
// A position is set on an administration account (users.position) and, for the two positions
// tied to one section, the section too (users.position_section_id). It sits on top of the role:
// a teacher who is also Director of studies keeps their own classes as a teacher and gets the
// position's areas as well. An administrator with no position is the Principal (so a school
// that never sets positions works as before), and the technical manager can always do everything.
//
// Levels, lowest to highest: view (see), approve (see, and approve or refuse what teachers
// send), full (see and change). The routes check these on the server; the menu only mirrors them.
// The table follows the school's spec: "School positions and their limits".

const LEVELS = { none: 0, view: 1, approve: 2, full: 3 };

const POSITIONS = ['principal', 'vice_principal', 'studies_director', 'works_head', 'daf', 'discipline', 'secretary'];
// Positions limited to the classes of one section.
const SECTION_POSITIONS = ['vice_principal', 'works_head'];

const AREAS = ['accounts', 'requests', 'students', 'structure', 'settings', 'timetable', 'calendar', 'plans',
  'teaching', 'scanner', 'scannerSetup', 'office', 'attendance', 'announcements', 'reports', 'audit', 'finance'];

const F = 'full'; const A = 'approve'; const V = 'view';
const MATRIX = {
  principal: Object.fromEntries(AREAS.map((a) => [a, F])),
  vice_principal: { students: F, structure: V, timetable: V, calendar: F, plans: A, teaching: A, scanner: A, attendance: F, announcements: F, reports: V },
  studies_director: { students: V, structure: F, timetable: F, calendar: F, plans: A, teaching: A, scanner: A, scannerSetup: F, attendance: V, announcements: F, reports: V },
  works_head: { students: V, structure: V, timetable: F, calendar: V, plans: A, teaching: A, scanner: A, attendance: V, announcements: F, reports: V },
  daf: { students: V, calendar: V, teaching: V, scanner: V, office: V, announcements: F, reports: V, finance: F },
  discipline: { students: F, timetable: V, calendar: V, attendance: F, announcements: F, reports: V },
  secretary: { requests: F, students: F, structure: V, timetable: V, calendar: V, attendance: V, announcements: F },
};
// The Principal sees the finance pages and the audit log but does not change them.
MATRIX.principal.finance = V;
MATRIX.principal.audit = V;
MATRIX.principal.office = V;
MATRIX.principal.reports = V;
MATRIX.principal.plans = A;
MATRIX.principal.teaching = A;
MATRIX.principal.scanner = A;

const ADMIN_ROLES = ['admin', 'teacher', 'bursar'];

function positionOf(user) {
  if (!user) return null;
  if (user.position && POSITIONS.includes(user.position) && ADMIN_ROLES.includes(user.role)) return user.position;
  // Staff added in Administration staff with a job title but no position get no rights.
  if (user.role === 'admin') return user.job_title ? null : 'principal';
  return null;
}

// Highest level this user has on an area (0 = none).
function level(user, area) {
  if (!user) return 0;
  if (user.role === 'admin' && user.is_technical) return LEVELS.full;
  const p = positionOf(user);
  if (!p) return 0;
  // An administrator who is the Principal (or has no position) keeps every power of the
  // administrator role: approving is part of "full" for them.
  if (p === 'principal' && user.role === 'admin') return LEVELS.full;
  return LEVELS[(MATRIX[p] || {})[area] || 'none'];
}

function can(user, area, need = 'view') { return level(user, area) >= LEVELS[need]; }

// Does this user hold any administration area at all (so the administration menu shows)?
function hasAny(user) { return AREAS.some((a) => level(user, a) > 0); }

// Section this user is limited to for an area, or null for the whole school.
function sectionLimit(user) {
  const p = positionOf(user);
  if (!p || !SECTION_POSITIONS.includes(p)) return null;
  if (user.role === 'admin' && user.is_technical) return null;
  return user.position_section_id || -1; // -1: position needs a section but none is set, so nothing shows
}

// Can this user act on a class of this section (no limit, or the right section)?
function sectionAllows(user, sectionId) {
  const s = sectionLimit(user);
  return s === null || s === Number(sectionId);
}

module.exports = { LEVELS, POSITIONS, SECTION_POSITIONS, AREAS, MATRIX, positionOf, level, can, hasAny, sectionLimit, sectionAllows };

// Classes of a school year this user may see school-wide: null = all of them (no section limit),
// otherwise a Set of class ids of their section.
function sectionClassIds(user, yearId) {
  const s = sectionLimit(user);
  if (s === null) return null;
  const db = require('./db');
  return new Set(db.get().prepare('SELECT id FROM classes WHERE section_id = ? AND (? IS NULL OR year_id = ?)').all(s, yearId || null, yearId || null).map((r) => r.id));
}

// Is this a school-wide viewer of the area (a position holder), rather than someone limited to
// their own classes (a teacher)? Section limits still apply on top (sectionClassIds).
const wide = (user, area, need = 'view') => can(user, area, need);

module.exports.sectionClassIds = sectionClassIds;
module.exports.wide = wide;
