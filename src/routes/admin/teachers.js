'use strict';
// Administration: Teachers. One place to add a teacher, build their weekly timetable and take
// their fingerprint on the scanner, without going through Accounts, Timetable and Scanner one
// after the other.
//
//   /admin/teachers       every teacher: classes, hours a week, staff number, fingerprint;
//                         "Add a teacher" (name, phone, staff number).
//   /admin/teachers/import  load a timetable file (several teachers and their weeks at once).
//   /admin/teachers/vacant  lessons with no teacher yet: give each one a teacher.
//   /admin/teachers/:id   their week, lessons to add or remove, their details, the fingerprint.
//
// Area 'timetable' (Principal, Director of studies...). The fingerprint buttons also need the
// scanner set-up area (scannerSetup), checked on each request.
const express = require('express');
const { groupByClassLevel } = require('../../class-groups');
const db = require('../../db');
const auth = require('../../auth');
const positions = require('../../positions');
const scanner = require('../../scanner');
const sync = require('../../scanner-sync');
const timetableGrid = require('../../timetable-grid');
const { Validator, int, str, isTime, minutesBetween } = require('../../util');
const { back, createUser, usernameFor, pinFree, PIN, PHONE } = require('./shared');
const schoolImport = require('../../school-import');
const vacancy = require('../../vacancy');

const r = express.Router();
r.use('/admin', require('./shared').adminGuard);


function currentTerm(yearId, today) {
  const terms = db.get().prepare('SELECT * FROM terms WHERE year_id = ? ORDER BY ordinal').all(yearId);
  return { terms, current: terms.find((t) => today >= t.start_date && today <= t.end_date) || terms.find((t) => t.start_date > today) || terms[terms.length - 1] };
}

const loadTeacher = (id) => db.get().prepare("SELECT * FROM users WHERE id = ? AND role = 'teacher' AND is_vacancy = 0").get(id);
const canScanner = (user) => positions.can(user, 'scannerSetup', 'full');

/* ---------- What a teacher teaches: section, subjects, classes ---------- */

const TEACH_ROWS = 4; // subject lines on the forms (each: one subject, one or more classes)

// Sections, classes (with their section) and subjects for the "What they teach" fields.
function teachChoices(yearId) {
  const d = db.get();
  return {
    sections: d.prepare("SELECT * FROM sections ORDER BY CASE code WHEN 'ANG' THEN 1 WHEN 'GEN' THEN 2 WHEN 'TECH' THEN 3 ELSE 4 END, id").all(),
    teachClasses: yearId ? d.prepare('SELECT id, name, section_id FROM classes WHERE year_id = ? ORDER BY name').all(yearId) : [],
    subjects: d.prepare('SELECT * FROM subjects WHERE active = 1 ORDER BY name_fr').all(),
    teachRows: TEACH_ROWS,
  };
}

// Reads the subject lines of a form: [{ subjectId, classIds }]. Lines left empty are skipped; a
// subject with no class, a class from another section or year, or an unknown subject is an error.
function readTeaching(body, yearId) {
  const d = db.get();
  const sectionId = int(body.section_id) || null;
  const lines = []; const errors = [];
  for (let i = 1; i <= TEACH_ROWS; i++) {
    const subjectId = int(body[`subject_${i}`]);
    const raw = body[`classes_${i}`];
    const classIds = [...new Set((Array.isArray(raw) ? raw : raw ? [raw] : []).map(int).filter(Boolean))];
    if (!subjectId && !classIds.length) continue;
    if (!subjectId || !d.prepare('SELECT 1 FROM subjects WHERE id = ?').get(subjectId)) { errors.push({ field: `subject_${i}`, key: 'teachers.teachNeedSubject' }); continue; }
    if (!classIds.length) { errors.push({ field: `classes_${i}`, key: 'teachers.teachNeedClass' }); continue; }
    const ok = classIds.every((cid) => {
      const c = d.prepare('SELECT section_id FROM classes WHERE id = ? AND year_id = ?').get(cid, yearId || 0);
      return c && (!sectionId || c.section_id === sectionId);
    });
    if (!ok) { errors.push({ field: `classes_${i}`, key: 'teachers.teachWrongClass' }); continue; }
    lines.push({ subjectId, classIds });
  }
  return { lines, errors, sectionId };
}

// Links the teacher to each class and subject (no timetable hours yet: those are added as lessons).
function saveTeaching(teacherId, lines, by) {
  const d = db.get();
  let added = 0;
  for (const l of lines) {
    for (const cid of l.classIds) {
      added += d.prepare('INSERT OR IGNORE INTO teaching_assignments (teacher_id, class_id, subject_id) VALUES (?, ?, ?)').run(teacherId, cid, l.subjectId).changes;
    }
  }
  if (added) db.audit({ entity: 'user', entityId: teacherId, action: 'teaching_assigned', userId: by, after: { lines } });
  return added;
}

/* ---------- List ---------- */

function renderList(req, res, { errors = [], values = {}, status = 200 } = {}) {
  const year = res.locals.year;
  const { current } = year ? currentTerm(year.id, res.locals.today) : {};
  const q = str(req.query.q, 80);
  const rows = db.get().prepare(`SELECT u.id, u.full_name, u.phone, u.scanner_pin, u.office_staff, u.position,
      (SELECT COUNT(DISTINCT ta.class_id) FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id WHERE ta.teacher_id = u.id AND c.year_id = @year) AS classes,
      (SELECT GROUP_CONCAT(DISTINCT se.id) FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id JOIN sections se ON se.id = c.section_id WHERE ta.teacher_id = u.id AND c.year_id = @year) AS section_ids,
      (SELECT GROUP_CONCAT(DISTINCT ta.subject_id) FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id WHERE ta.teacher_id = u.id AND c.year_id = @year) AS subject_ids,
      (SELECT COALESCE(SUM((CAST(substr(ts.end_time, 1, 2) AS INTEGER) * 60 + CAST(substr(ts.end_time, 4, 2) AS INTEGER))
        - (CAST(substr(ts.start_time, 1, 2) AS INTEGER) * 60 + CAST(substr(ts.start_time, 4, 2) AS INTEGER))), 0)
        FROM timetable_slots ts JOIN teaching_assignments ta ON ta.id = ts.assignment_id WHERE ta.teacher_id = u.id AND ts.term_id = @term) AS minutes
    FROM users u WHERE u.role = 'teacher' AND u.is_vacancy = 0 AND (@q = '' OR u.full_name LIKE '%' || @q || '%' OR u.scanner_pin = @q)
    ORDER BY u.full_name`).all({ year: year ? year.id : 0, term: current ? current.id : 0, q });
  const state = sync.stateByTeacher();
  rows.forEach((x) => { x.fingerprint = (state[x.id] || {}).enroll || null; });
  const choices = teachChoices(year && year.id);
  const sectionById = new Map(choices.sections.map((x) => [x.id, x]));
  const subjectById = new Map(db.get().prepare('SELECT * FROM subjects').all().map((x) => [x.id, x]));
  const ids = (list) => String(list || '').split(',').map(Number).filter(Boolean);
  rows.forEach((x) => {
    x.sections = ids(x.section_ids).map((id) => sectionById.get(id)).filter(Boolean);
    x.subjects = ids(x.subject_ids).map((id) => subjectById.get(id)).filter(Boolean);
  });
  res.status(status).render('admin/teachers', {
    title: req.t('teachers.title'), rows, q, term: current || null, errors, vacantCount: vacantLines(year && year.id, 0).filter((l) => positions.sectionAllows(req.user, l.section_id)).length, values: { pin: sync.nextPin(), ...values }, ...choices,
  });
}

r.get('/admin/teachers', (req, res) => renderList(req, res));

// Add a teacher: only the name is needed. A username is made from the name; the teacher signs
// in only when the school allows teachers to (Settings > Teachers).
r.post('/admin/teachers', (req, res) => {
  const values = { full_name: str(req.body.full_name, 120), phone: str(req.body.phone, 30), pin: str(req.body.pin, 9).replace(/^0+(?=\d)/, ''), office: req.body.office === '1' };
  const v = new Validator().required(values.full_name, 'full_name');
  if (values.full_name) v.check(values.full_name.length >= 3, 'full_name', 'validation.checkFields');
  if (values.phone) v.check(PHONE.test(values.phone), 'phone', 'validation.phone');
  if (values.pin) {
    v.check(PIN.test(values.pin), 'pin', 'scanner.pinInvalid');
    if (PIN.test(values.pin)) v.check(pinFree(values.pin), 'pin', 'scanner.pinDuplicate');
  }
  const year = res.locals.year;
  const teach = readTeaching(req.body, year && year.id);
  const errors = [...v.errors, ...teach.errors];
  values.body = req.body;
  if (errors.length) return renderList(req, res, { errors, values, status: 400 });
  const username = usernameFor(values.full_name);
  let created;
  db.get().transaction(() => {
    created = createUser({ username, full_name: values.full_name, role: 'teacher', language: res.locals.lang || 'fr', phone: values.phone }, req.user.id);
    if (values.office) db.get().prepare('UPDATE users SET office_staff = 1 WHERE id = ?').run(created.id);
    const pin = values.pin || sync.nextPin();
    scanner.setPin(created.id, pin);
    db.audit({ entity: 'user', entityId: created.id, action: 'scanner_pin', userId: req.user.id, after: { scanner_pin: pin } });
    saveTeaching(created.id, teach.lines, req.user.id);
  })();
  // Put the new teacher on the scanners straight away (their name and number).
  sync.sendTeachers({ userIds: [created.id], by: req.user.id });
  renderTeacher(req, res, loadTeacher(created.id), { created: { username, password: created.password } });
});

/* ---------- Import a timetable file ---------- */

// A timetable file (the same JSON as school-data/timetable-*.json, with each teacher's name) puts
// many teachers and their weeks in at once. "Check" runs the import and undoes it, to show what
// would change; "Import" keeps it. Running the same file again changes nothing (teachers are
// found again by their code, lessons are not doubled).
function readTimetable(text) {
  let tt;
  try { tt = JSON.parse(text); } catch { return { error: 'teachers.importBadJson' }; }
  if (!tt || typeof tt !== 'object' || !Array.isArray(tt.entries) || !Array.isArray(tt.teachers) || !Array.isArray(tt.periods)) return { error: 'teachers.importBadFile' };
  return { tt };
}

// The school's own data shipped with the app: calendar, general timetable, progression sheets.
const SCHOOL_DATA = require('path').join(__dirname, '..', '..', '..', 'school-data');

// Teacher names a file may carry ({ "T01": "Name" }), for the teachers it only lists by code.
function namesOf(tt) {
  const out = {};
  if (tt.teacherNames && typeof tt.teacherNames === 'object') {
    for (const [code, name] of Object.entries(tt.teacherNames)) if (typeof name === 'string' && name.trim()) out[code] = name.trim().slice(0, 120);
  }
  return out;
}

function runImport(tt, keep) {
  const d = db.get();
  // A computer with no school year yet (a new install): the school's calendar, general timetable
  // and progression sheets, shipped with the app, are loaded first, in the same step.
  const firstTime = !d.prepare('SELECT 1 FROM academic_years WHERE is_current = 1').get();
  const school = firstTime ? schoolImport.loadFolder(SCHOOL_DATA) : null;
  if (firstTime && !school.calendars.length) return { failedKey: 'teachers.importNoYear' };
  const data = firstTime
    ? { calendars: school.calendars, timetables: [...school.timetables, tt], programmes: school.programmes, teacherNames: namesOf(tt) }
    : { calendars: [], timetables: [tt], programmes: [], teacherNames: namesOf(tt) };
  const CHECK_ONLY = new Error('check only');
  let stats;
  try {
    // One transaction: kept for "Import", undone for "Check" (the import's own transaction nests).
    d.transaction(() => {
      stats = schoolImport.importAll(d, data);
      if (!keep) throw CHECK_ONLY;
    })();
  } catch (e) {
    if (e !== CHECK_ONLY) return { failed: String(e.message || e).slice(0, 300) };
  }
  return { stats, firstTime };
}

const importView = (req, res, extra = {}, status = 200) => res.status(status).render('admin/teachers-import', {
  title: req.t('teachers.importTitle'), text: '', result: null, failed: null, errors: [], kept: false, ...extra,
});

r.get('/admin/teachers/import', (req, res) => importView(req, res));

r.post('/admin/teachers/import', (req, res) => {
  const text = String(req.body.file || '').trim();
  if (!text) return importView(req, res, { errors: [{ key: 'teachers.importEmpty' }] }, 400);
  const { tt, error } = readTimetable(text);
  if (error) return importView(req, res, { text, errors: [{ key: error }] }, 400);
  const keep = req.body.action === 'import';
  const { stats, failed, failedKey, firstTime } = runImport(tt, keep);
  if (failedKey) return importView(req, res, { text, errors: [{ key: failedKey }] }, 400);
  if (failed) return importView(req, res, { text, failed }, 400);
  const teachers = tt.teachers.map((x) => ({ code: x.code, name: x.name || '', lessons: tt.entries.filter((e) => e.teacher === x.code).reduce((n, e) => n + (e.periods || []).length * (e.classes || []).length, 0) }));
  if (keep) {
    db.audit({ entity: 'timetable', action: 'import', userId: req.user.id, after: { source: String(tt.source || '').slice(0, 200), ...stats } });
    // New teachers have staff numbers only once given one; the scanner list is refreshed for all.
    sync.sendTeachers({ by: req.user.id });
  }
  importView(req, res, { text: keep ? '' : text, result: { stats, teachers, source: String(tt.source || ''), firstTime }, kept: keep });
});

/* ---------- Lessons without a teacher ---------- */

// Lessons that are in the timetable but have no teacher yet (the "To be assigned" placeholder,
// see src/vacancy.js): one line per class and subject, with its times. Pick a teacher on any
// number of lines and save; "same teacher for every line shown" fills them all at once.
// Filters by section, class and subject keep the list short.
function vacantLines(yearId, termId, { section, cls, subject } = {}) {
  const d = db.get();
  const vid = vacancy.find(d);
  if (!vid || !yearId) return [];
  const lines = d.prepare(`SELECT ta.id, ta.class_id, ta.subject_id, c.name AS class_name, c.level, c.section_id, s.code AS subject_code,
      s.name_en AS subject_en, s.name_fr AS subject_fr
    FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id JOIN subjects s ON s.id = ta.subject_id
    WHERE ta.teacher_id = @vid AND c.year_id = @year AND (@section = 0 OR c.section_id = @section) AND (@cls = 0 OR c.id = @cls) AND (@subject = 0 OR s.id = @subject)
    ORDER BY c.name, s.name_fr`).all({ vid, year: yearId, section: section || 0, cls: cls || 0, subject: subject || 0 });
  const slots = d.prepare('SELECT day_of_week, start_time, end_time FROM timetable_slots WHERE assignment_id = @id AND (@term = 0 OR term_id = @term) ORDER BY day_of_week, start_time');
  for (const l of lines) {
    const seen = new Set();
    l.slots = slots.all({ id: l.id, term: termId || 0 }).filter((x) => { const k = `${x.day_of_week} ${x.start_time}`; if (seen.has(k)) return false; seen.add(k); return true; });
    l.minutes = l.slots.reduce((n, x) => n + minutesBetween(x.start_time, x.end_time), 0);
  }
  return lines;
}

function renderVacant(req, res, status = 200) {
  const year = res.locals.year;
  const d = db.get();
  const { current } = year ? currentTerm(year.id, res.locals.today) : {};
  const filter = { section: int(req.query.section) || 0, cls: int(req.query.class) || 0, subject: int(req.query.subject) || 0 };
  const all = vacantLines(year && year.id, current && current.id).filter((l) => positions.sectionAllows(req.user, l.section_id));
  const lines = all.filter((l) => (!filter.section || l.section_id === filter.section) && (!filter.cls || l.class_id === filter.cls) && (!filter.subject || l.subject_id === filter.subject));
  const pick = (key) => [...new Map(all.map((l) => [l[key], l])).values()];
  const teachers = d.prepare("SELECT u.id, u.full_name, u.active FROM users u WHERE u.role = 'teacher' AND u.is_vacancy = 0 ORDER BY u.full_name").all();
  res.status(status).render('admin/teachers-vacant', {
    title: req.t('vacant.title'), lines, total: all.length, filter, teachers,
    sections: d.prepare('SELECT * FROM sections ORDER BY id').all().filter((x) => all.some((l) => l.section_id === x.id)),
    classes: pick('class_id').sort((a, b) => a.class_name.localeCompare(b.class_name)),
    subjects: pick('subject_id').sort((a, b) => a.subject_fr.localeCompare(b.subject_fr)),
    query: req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '',
  });
}

r.get('/admin/teachers/vacant', (req, res) => renderVacant(req, res));

// Gives the chosen teacher every lesson of each line. When that teacher already teaches the
// subject to the class, the lessons join that link; otherwise the line simply changes teacher.
r.post('/admin/teachers/vacant', (req, res) => {
  const d = db.get();
  const vid = vacancy.find(d);
  const back2 = `/admin/teachers/vacant${typeof req.body.query === 'string' && req.body.query.startsWith('?') ? req.body.query.slice(0, 300) : ''}`;
  if (!vid) return back(res, back2, 'error', 'vacant.nothingPicked');
  const isTeacher = d.prepare("SELECT id, full_name FROM users WHERE id = ? AND role = 'teacher' AND is_vacancy = 0");
  const loadLine = d.prepare('SELECT ta.*, c.section_id FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id WHERE ta.id = ? AND ta.teacher_id = ?');
  const picks = [];
  for (const [k, v] of Object.entries(req.body)) {
    const m = /^t_(\d+)$/.exec(k);
    const tid = int(Array.isArray(v) ? v[v.length - 1] : v);
    if (!m || !tid) continue;
    const line = loadLine.get(Number(m[1]), vid);
    const teacher = isTeacher.get(tid);
    if (line && teacher && positions.sectionAllows(req.user, line.section_id)) picks.push({ line, teacher });
  }
  if (!picks.length) return back(res, back2, 'error', 'vacant.nothingPicked');
  const findA = d.prepare('SELECT id FROM teaching_assignments WHERE teacher_id = ? AND class_id = ? AND subject_id = ?');
  const clashStmt = d.prepare(`SELECT 1 FROM timetable_slots a JOIN timetable_slots b ON b.term_id = a.term_id AND b.day_of_week = a.day_of_week
      AND b.start_time < a.end_time AND a.start_time < b.end_time AND b.id != a.id
    JOIN teaching_assignments tb ON tb.id = b.assignment_id
    WHERE a.assignment_id = ? AND tb.teacher_id = ? AND tb.id != ? LIMIT 1`);
  let clash = false;
  d.transaction(() => {
    for (const { line, teacher } of picks) {
      if (clashStmt.get(line.id, teacher.id, line.id)) clash = true;
      const ex = findA.get(teacher.id, line.class_id, line.subject_id);
      if (ex) {
        d.prepare('UPDATE timetable_slots SET assignment_id = ? WHERE assignment_id = ?').run(ex.id, line.id);
        d.prepare('UPDATE class_sessions SET assignment_id = ? WHERE assignment_id = ?').run(ex.id, line.id);
        d.prepare('DELETE FROM teaching_assignments WHERE id = ?').run(line.id);
      } else {
        d.prepare('UPDATE teaching_assignments SET teacher_id = ? WHERE id = ?').run(teacher.id, line.id);
      }
      db.audit({ entity: 'teaching_assignment', entityId: line.id, action: 'assign_teacher', userId: req.user.id, before: { teacher_id: vid }, after: { teacher_id: teacher.id, joined: ex ? ex.id : null } });
    }
  })();
  back(res, back2, clash ? 'info' : 'ok', clash ? 'vacant.savedClash' : 'vacant.saved');
});

/* ---------- By section ---------- */

// For one section: every teacher who teaches there (classes, subjects, hours a week there and
// in all), and every class with its hours a week and the subjects that still have no teacher
// (taught in another class of the same level of this section, but not in this one). This shows
// where a teacher is missing or overloaded.
r.get('/admin/teachers/sections', (req, res) => {
  const year = res.locals.year;
  const d = db.get();
  const sections = d.prepare('SELECT * FROM sections ORDER BY id').all();
  const sectionId = int(req.query.section) || (sections[0] && sections[0].id);
  const section = sections.find((x) => x.id === sectionId);
  const { current } = year ? currentTerm(year.id, res.locals.today) : {};
  if (!year || !section) return res.render('admin/teacher-sections', { title: req.t('teachers.bySection'), sections, section: null, teachers: [], classes: [], term: null });
  const termId = current ? current.id : 0;
  const mins = `COALESCE(SUM((CAST(substr(ts.end_time, 1, 2) AS INTEGER) * 60 + CAST(substr(ts.end_time, 4, 2) AS INTEGER))
    - (CAST(substr(ts.start_time, 1, 2) AS INTEGER) * 60 + CAST(substr(ts.start_time, 4, 2) AS INTEGER))), 0)`;
  const links = d.prepare(`SELECT ta.id, ta.teacher_id, ta.class_id, ta.subject_id, u.full_name, u.is_vacancy, c.name AS class_name, c.level,
      s.name_en AS subject_en, s.name_fr AS subject_fr,
      (SELECT ${mins} FROM timetable_slots ts WHERE ts.assignment_id = ta.id AND ts.term_id = @term) AS minutes
    FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id JOIN subjects s ON s.id = ta.subject_id JOIN users u ON u.id = ta.teacher_id
    WHERE c.year_id = @year AND c.section_id = @section ORDER BY u.full_name, c.name`).all({ year: year.id, section: section.id, term: termId });
  const totalOf = d.prepare(`SELECT ${mins} AS m FROM timetable_slots ts JOIN teaching_assignments ta ON ta.id = ts.assignment_id
    JOIN classes c ON c.id = ta.class_id WHERE ta.teacher_id = ? AND ts.term_id = ? AND c.year_id = ?`);
  const h = (m) => Math.round((m / 60) * 10) / 10;
  const teachers = new Map();
  for (const l of links) {
    if (l.is_vacancy) continue;
    const x = teachers.get(l.teacher_id) || { id: l.teacher_id, full_name: l.full_name, classes: new Set(), subjects: new Map(), minutes: 0 };
    x.classes.add(l.class_name);
    x.subjects.set(l.subject_id, l);
    x.minutes += l.minutes;
    teachers.set(l.teacher_id, x);
  }
  const teacherRows = [...teachers.values()].map((x) => ({
    id: x.id, full_name: x.full_name, classes: [...x.classes], subjects: [...x.subjects.values()],
    hours: h(x.minutes), allHours: h(totalOf.get(x.id, termId, year.id).m),
  }));
  const classes = d.prepare('SELECT id, name, level FROM classes WHERE year_id = ? AND section_id = ? ORDER BY level, name').all(year.id, section.id);
  const classRows = classes.map((c) => {
    const mine = links.filter((l) => l.class_id === c.id);
    const have = new Set(mine.map((l) => l.subject_id));
    // Subjects taught in another class of the same level here, missing in this class.
    const missing = new Map();
    for (const l of links) if (l.level === c.level && l.class_id !== c.id && !have.has(l.subject_id)) missing.set(l.subject_id, l);
    return {
      ...c, links: mine, hours: h(mine.reduce((n, l) => n + l.minutes, 0)),
      noSlots: mine.filter((l) => !l.minutes), missing: [...missing.values()],
    };
  });
  res.render('admin/teacher-sections', { title: req.t('teachers.bySection'), sections, section, teachers: teacherRows, classes: classRows, term: current || null });
});

/* ---------- One teacher ---------- */

function renderTeacher(req, res, t, { created = null, errors = [], values = {}, status = 200 } = {}) {
  const year = res.locals.year;
  const d = db.get();
  const { terms, current } = year ? currentTerm(year.id, res.locals.today) : { terms: [] };
  const termId = int(req.query.term) || (current && current.id) || null;
  const slots = termId ? d.prepare(`SELECT ts.*, ta.subject_id, ta.class_id, c.name AS class_name, s.name_en AS subject_en, s.name_fr AS subject_fr, u.full_name AS teacher_name
    FROM timetable_slots ts JOIN teaching_assignments ta ON ta.id = ts.assignment_id JOIN classes c ON c.id = ta.class_id
    JOIN subjects s ON s.id = ta.subject_id JOIN users u ON u.id = ta.teacher_id
    WHERE ta.teacher_id = ? AND ts.term_id = ? ORDER BY ts.day_of_week, ts.start_time`).all(t.id, termId) : [];
  let bell = null;
  try { bell = JSON.parse((d.prepare("SELECT value FROM settings WHERE key = 'bell_schedule'").get() || {}).value || 'null'); } catch { bell = null; }
  const classes = year ? d.prepare(`SELECT c.id, c.name, c.level, c.section_id, se.code AS section_code, se.name_en AS section_en, se.name_fr AS section_fr
    FROM classes c JOIN sections se ON se.id = c.section_id WHERE c.year_id = ?
    ORDER BY CASE se.code WHEN 'ANG' THEN 1 WHEN 'GEN' THEN 2 WHEN 'TECH' THEN 3 ELSE 4 END, c.name`).all(year.id) : [];
  const taught = year ? d.prepare(`SELECT ta.id, c.name AS class_name, s.name_en AS subject_en, s.name_fr AS subject_fr, se.name_en AS section_en, se.name_fr AS section_fr,
      (SELECT COUNT(*) FROM timetable_slots ts WHERE ts.assignment_id = ta.id) AS slots
    FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id JOIN subjects s ON s.id = ta.subject_id JOIN sections se ON se.id = c.section_id
    WHERE ta.teacher_id = ? AND c.year_id = ? ORDER BY se.id, s.name_fr, c.name`).all(t.id, year.id) : [];
  const minutes = slots.reduce((n, s) => n + minutesBetween(s.start_time, s.end_time), 0);
  const state = sync.stateByTeacher()[t.id] || {};
  const devices = d.prepare("SELECT id, name, serial, last_seen_at FROM scan_devices WHERE status = 'active' ORDER BY last_seen_at DESC").all();
  res.status(status).render('admin/teacher', {
    title: t.full_name, tch: t, created, errors, values, terms, termId, slots, grid: timetableGrid.build(slots, bell),
    groups: groupByClassLevel(classes), subjects: d.prepare('SELECT * FROM subjects WHERE active = 1 ORDER BY name_fr').all(),
    taught, hours: Math.round((minutes / 60) * 10) / 10, fingerprint: state, devices, canScanner: canScanner(req.user),
    ...teachChoices(year && year.id), subjects: d.prepare('SELECT * FROM subjects WHERE active = 1 ORDER BY name_fr').all(),
  });
}

r.get('/admin/teachers/:id', (req, res) => {
  const t = loadTeacher(int(req.params.id));
  if (!t) return auth.notFound(req, res);
  renderTeacher(req, res, t);
});

// Name, phone, staff number, administration office.
r.post('/admin/teachers/:id', (req, res) => {
  const t = loadTeacher(int(req.params.id));
  if (!t) return auth.notFound(req, res);
  const values = { full_name: str(req.body.full_name, 120), phone: str(req.body.phone, 30) || null, pin: str(req.body.pin, 9).replace(/^0+(?=\d)/, '') || null, office: req.body.office === '1' ? 1 : 0 };
  const v = new Validator().required(values.full_name, 'full_name');
  if (values.phone) v.check(PHONE.test(values.phone), 'phone', 'validation.phone');
  if (values.pin) {
    v.check(PIN.test(values.pin), 'pin', 'scanner.pinInvalid');
    if (PIN.test(values.pin)) v.check(pinFree(values.pin, t.id), 'pin', 'scanner.pinDuplicate');
  }
  if (!v.ok) return renderTeacher(req, res, t, { errors: v.errors, values, status: 400 });
  // A corrected name can also give a matching sign-in name (first.last), when asked for.
  const username = req.body.fix_username === '1' && values.full_name !== t.full_name ? usernameFor(values.full_name, t.id) : t.username;
  const before = { full_name: t.full_name, username: t.username, phone: t.phone, scanner_pin: t.scanner_pin, office_staff: t.office_staff };
  db.get().transaction(() => {
    db.get().prepare('UPDATE users SET full_name = ?, username = ?, phone = ?, office_staff = ? WHERE id = ?').run(values.full_name, username, values.phone, values.office, t.id);
    if ((t.scanner_pin || null) !== values.pin) scanner.setPin(t.id, values.pin);
    db.audit({ entity: 'user', entityId: t.id, action: 'update', userId: req.user.id, before, after: { full_name: values.full_name, username, phone: values.phone, scanner_pin: values.pin, office_staff: values.office } });
  })();
  if (values.pin && (values.pin !== t.scanner_pin || values.full_name !== t.full_name)) sync.sendTeachers({ userIds: [t.id], by: req.user.id });
  back(res, `/admin/teachers/${t.id}`, 'ok', username !== t.username ? 'teachers.renamed' : 'common.saved');
});

// What they teach: section, then one or more subjects, each with its classes.
r.post('/admin/teachers/:id/teaching', (req, res) => {
  const t = loadTeacher(int(req.params.id));
  if (!t) return auth.notFound(req, res);
  const year = res.locals.year;
  const teach = readTeaching(req.body, year && year.id);
  if (teach.errors.length) return renderTeacher(req, res, t, { errors: teach.errors, values: { body: req.body }, status: 400 });
  if (!teach.lines.length) return back(res, `/admin/teachers/${t.id}#teaching`, 'error', 'teachers.teachNothing');
  saveTeaching(t.id, teach.lines, req.user.id);
  back(res, `/admin/teachers/${t.id}#teaching`, 'ok', 'common.saved');
});

// Remove a class-subject link that has no lessons in the timetable (those are removed first).
r.post('/admin/teachers/:id/teaching/:aid/delete', (req, res) => {
  const t = loadTeacher(int(req.params.id));
  if (!t) return auth.notFound(req, res);
  const d = db.get();
  const a = d.prepare('SELECT * FROM teaching_assignments WHERE id = ? AND teacher_id = ?').get(int(req.params.aid), t.id);
  if (!a) return auth.notFound(req, res);
  const used = d.prepare('SELECT 1 FROM timetable_slots WHERE assignment_id = ? LIMIT 1').get(a.id)
    || d.prepare('SELECT 1 FROM class_sessions WHERE assignment_id = ? LIMIT 1').get(a.id)
    || d.prepare('SELECT 1 FROM progress_entries WHERE assignment_id = ? LIMIT 1').get(a.id);
  if (used) return back(res, `/admin/teachers/${t.id}#teaching`, 'error', 'teachers.teachInUse');
  d.prepare('DELETE FROM teaching_assignments WHERE id = ?').run(a.id);
  db.audit({ entity: 'user', entityId: t.id, action: 'teaching_removed', userId: req.user.id, before: { class_id: a.class_id, subject_id: a.subject_id } });
  back(res, `/admin/teachers/${t.id}#teaching`, 'ok', 'common.saved');
});

// Add a lesson to the teacher's week: class, subject, day and times, for one term or all of
// them. The class-subject link (teaching assignment) is made if it does not exist yet.
r.post('/admin/teachers/:id/lessons', (req, res) => {
  const t = loadTeacher(int(req.params.id));
  const year = res.locals.year;
  if (!t || !year) return auth.notFound(req, res);
  const v = {
    class_id: int(req.body.class_id), subject_id: int(req.body.subject_id), day_of_week: int(req.body.day_of_week),
    start_time: str(req.body.start_time, 5), end_time: str(req.body.end_time, 5), room: str(req.body.room, 40) || null,
  };
  const termSel = req.body.term_id === 'all' ? 'all' : int(req.body.term_id);
  const url = `/admin/teachers/${t.id}${typeof termSel === 'number' ? `?term=${termSel}` : ''}#week`;
  const d = db.get();
  const terms = d.prepare('SELECT * FROM terms WHERE year_id = ? ORDER BY ordinal').all(year.id);
  const termIds = termSel === 'all' ? terms.map((x) => x.id) : terms.filter((x) => x.id === termSel).map((x) => x.id);
  const valid = v.class_id && v.subject_id && termIds.length && v.day_of_week >= 1 && v.day_of_week <= 7
    && isTime(v.start_time) && isTime(v.end_time) && minutesBetween(v.start_time, v.end_time) > 0
    && d.prepare('SELECT 1 FROM classes WHERE id = ? AND year_id = ?').get(v.class_id, year.id)
    && d.prepare('SELECT 1 FROM subjects WHERE id = ?').get(v.subject_id);
  if (!valid) return back(res, url, 'error', 'validation.checkFields');
  // Same teacher or same class busy at an overlapping time in one of those terms.
  const clash = d.prepare(`SELECT c.name AS class_name, u.full_name FROM timetable_slots ts JOIN teaching_assignments ta ON ta.id = ts.assignment_id
    JOIN classes c ON c.id = ta.class_id JOIN users u ON u.id = ta.teacher_id
    WHERE ts.term_id IN (${termIds.join(',')}) AND ts.day_of_week = @day_of_week AND ts.start_time < @end_time AND ts.end_time > @start_time
    AND (ta.teacher_id = @teacher_id OR ta.class_id = @class_id) LIMIT 1`).get({ ...v, teacher_id: t.id });
  if (clash) return back(res, url, 'error', 'admin.slotClash');
  d.transaction(() => {
    d.prepare('INSERT OR IGNORE INTO teaching_assignments (teacher_id, class_id, subject_id) VALUES (?, ?, ?)').run(t.id, v.class_id, v.subject_id);
    const a = d.prepare('SELECT id FROM teaching_assignments WHERE teacher_id = ? AND class_id = ? AND subject_id = ?').get(t.id, v.class_id, v.subject_id);
    const ins = d.prepare('INSERT INTO timetable_slots (assignment_id, term_id, day_of_week, start_time, end_time, room) VALUES (?, ?, ?, ?, ?, ?)');
    for (const termId of termIds) {
      const info = ins.run(a.id, termId, v.day_of_week, v.start_time, v.end_time, v.room);
      db.audit({ entity: 'timetable_slot', entityId: Number(info.lastInsertRowid), action: 'create', userId: req.user.id, after: { ...v, assignment_id: a.id, term_id: termId } });
    }
  })();
  back(res, url, 'ok', 'common.saved');
});

r.post('/admin/teachers/:id/lessons/:sid/delete', (req, res) => {
  const t = loadTeacher(int(req.params.id));
  if (!t) return auth.notFound(req, res);
  const s = db.get().prepare(`SELECT ts.* FROM timetable_slots ts JOIN teaching_assignments ta ON ta.id = ts.assignment_id
    WHERE ts.id = ? AND ta.teacher_id = ?`).get(int(req.params.sid), t.id);
  if (!s) return auth.notFound(req, res);
  const url = `/admin/teachers/${t.id}?term=${s.term_id}#week`;
  // Recorded lessons keep pointing at the slot, so a slot already used stays.
  if (db.get().prepare('SELECT 1 FROM class_sessions WHERE slot_id = ?').get(s.id)) return back(res, url, 'error', 'admin.slotInUse');
  db.get().prepare('DELETE FROM timetable_slots WHERE id = ?').run(s.id);
  db.audit({ entity: 'timetable_slot', entityId: s.id, action: 'delete', userId: req.user.id, before: s });
  back(res, url, 'ok', 'common.deleted');
});

// Fingerprint: put the teacher on the scanner, or ask the scanner to take their finger now.
r.post('/admin/teachers/:id/fingerprint', (req, res) => {
  const t = loadTeacher(int(req.params.id));
  if (!t) return auth.notFound(req, res);
  if (!canScanner(req.user)) return auth.forbidden(req, res);
  const url = `/admin/teachers/${t.id}#fingerprint`;
  if (!t.scanner_pin) return back(res, url, 'error', 'teachers.needPin');
  if (req.body.action === 'enrol') {
    const ok = sync.requestEnrol(t.id, { deviceId: int(req.body.device_id), by: req.user.id });
    return back(res, url, ok ? 'ok' : 'error', ok ? 'scanner.enrolRequested' : 'scanner.enrolImpossible');
  }
  const n = sync.sendTeachers({ userIds: [t.id], by: req.user.id });
  back(res, url, n ? 'ok' : 'error', n ? 'scanner.sentToScanner' : 'scanner.nothingToSend');
});

module.exports = r;
