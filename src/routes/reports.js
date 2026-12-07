'use strict';
// School-wide reports: teaching hours, lesson progress and repeated absences, with print and CSV export.
const express = require('express');
const db = require('../db');
const auth = require('../auth');
const reports = require('../reports');
const positions = require('../positions');
const { int, isDate, toCsv } = require('../util');

const r = express.Router();
// Router-level guard (defence in depth): every path below also checks its role itself.
r.use('/reports', auth.requireTeacherOr('reports'));
r.use('/admin', require('./admin/shared').adminGuard);

// Period: a day, a week (Monday to Sunday), a month, a term or the whole school year, around
// the chosen date. Hours are counted up to today at most: lessons still to come are not
// "scheduled" yet. For a term or the year, the date also works as "as of" (as before).
function filters(req, res) {
  const year = res.locals.year;
  const today = res.locals.today;
  const teacherId = positions.wide(req.user, 'reports') ? int(req.query.teacher) : req.user.id;
  const termId = int(req.query.term);
  const period = reports.PERIODS.includes(req.query.period) ? req.query.period : (termId ? 'term' : 'week');
  const date = isDate(req.query.date) ? req.query.date : today;
  const range = reports.periodRange({ period, date, yearId: year.id, termId: period === 'term' ? termId : null });
  const longPeriod = period === 'term' || period === 'year';
  return {
    yearId: year.id,
    termId: range.term ? range.term.id : null,
    teacherId,
    classId: int(req.query.class),
    subjectId: int(req.query.subject),
    period,
    date,
    range,
    from: range.from,
    to: range.to,
    asOf: longPeriod ? (date < today ? date : today) : today,
  };
}

function groupRows(rows, by) {
  if (by === 'assignment') return rows;
  const keyOf = { teacher: (x) => x.teacher_id, class: (x) => x.class_id, subject: (x) => x.subject_id }[by];
  const map = new Map();
  for (const x of rows) {
    const k = keyOf(x);
    const g = map.get(k) || { ...x, scheduled: 0, held: 0, scanned: 0, missed: 0, cancelled: 0, makeup: 0, delivered: 0, notRecorded: 0, makeupPending: 0 };
    for (const f of ['scheduled', 'held', 'scanned', 'missed', 'cancelled', 'makeup', 'delivered', 'notRecorded', 'makeupPending']) g[f] = Math.round((g[f] + x[f]) * 10) / 10;
    map.set(k, g);
  }
  return [...map.values()].map((g) => ({ ...g, rate: g.scheduled ? Math.round((g.delivered / g.scheduled) * 100) : null }));
}

r.get('/reports/hours', auth.requireTeacherOr('reports'), (req, res) => {
  const year = res.locals.year;
  if (!year) return res.redirect('/');
  const f = filters(req, res);
  const by = ['assignment', 'teacher', 'class', 'subject'].includes(req.query.by) ? req.query.by : 'teacher';
  const { rows: all, from, to } = reports.hoursSummary(f);
  // A Vice-principal or Head of industrial works sees the classes of their section only.
  const mine = positions.wide(req.user, 'reports') ? positions.sectionClassIds(req.user, year.id) : null;
  const rows = mine ? all.filter((x) => mine.has(x.class_id)) : all;
  const grouped = groupRows(rows, by);
  // Day by day: hours each teacher taught on each day of the week or month.
  const daily = ['week', 'month'].includes(f.period) && to >= from
    ? reports.hoursByDay({ yearId: year.id, from, to, teacherId: f.teacherId, classIds: mine || (f.classId ? new Set([f.classId]) : null) })
    : null;
  const t = req.t;
  const ln = res.locals.ln;
  if (req.query.format === 'csv') {
    res.type('text/csv; charset=utf-8').attachment(`teaching-hours-${f.period}-${from}-${to}.csv`);
    return res.send(toCsv(
      [t('common.teacher'), t('common.class'), t('common.subject'), t('hours.scheduled'), t('hours.held'), t('hours.scanned'), t('hours.makeup'), t('hours.missed'), t('hours.cancelled'), t('hours.delivered'), t('hours.rate'), t('hours.notRecorded'), t('hours.makeupPending')],
      grouped.map((x) => [by === 'class' || by === 'subject' ? '' : x.teacher_name, by === 'teacher' || by === 'subject' ? '' : x.class_name, by === 'teacher' || by === 'class' ? '' : ln(x, 'subject'), x.scheduled, x.held, x.scanned, x.makeup, x.missed, x.cancelled, x.delivered, x.rate === null ? '' : `${x.rate}%`, x.notRecorded, x.makeupPending]),
    ));
  }
  const d = db.get();
  res.render('reports/hours', {
    title: t('hours.title'), rows: grouped, by, from, to, f, daily, periods: reports.PERIODS, print: req.query.print === '1',
    terms: d.prepare('SELECT * FROM terms WHERE year_id = ? ORDER BY ordinal').all(year.id),
    teachers: positions.wide(req.user, 'reports') ? d.prepare("SELECT id, full_name FROM users WHERE role = 'teacher' AND is_vacancy = 0 ORDER BY full_name").all() : [],
    classes: d.prepare('SELECT id, name FROM classes WHERE year_id = ? ORDER BY name').all(year.id).filter((c) => !mine || mine.has(c.id)),
    subjects: d.prepare('SELECT * FROM subjects ORDER BY name_en').all(),
  });
});

r.get('/reports/absences', auth.requireTeacherOr('reports'), (req, res) => {
  const year = res.locals.year;
  if (!year) return res.redirect('/');
  const s = res.locals.settings;
  const threshold = int(req.query.threshold) || Number(s.repeat_absence_threshold);
  const days = int(req.query.days) || Number(s.repeat_absence_window_days);
  const asOf = isDate(req.query.date) ? req.query.date : res.locals.today;
  let classId = int(req.query.class);
  // Teachers only see the classes they teach.
  const wide = positions.wide(req.user, 'reports');
  const mine = wide ? positions.sectionClassIds(req.user, year.id) : null;
  const classes = wide
    ? db.get().prepare('SELECT id, name FROM classes WHERE year_id = ? ORDER BY name').all(year.id).filter((c) => !mine || mine.has(c.id))
    : db.get().prepare('SELECT DISTINCT c.id, c.name FROM classes c JOIN teaching_assignments ta ON ta.class_id = c.id WHERE ta.teacher_id = ? AND c.year_id = ? ORDER BY c.name').all(req.user.id, year.id);
  if ((!wide || mine) && classId && !classes.some((c) => c.id === classId)) return auth.notFound(req, res);
  let rows = reports.repeatedAbsences({ yearId: year.id, threshold, days, asOf, classId });
  if (!wide || mine) {
    const allowed = new Set(classes.map((c) => c.id));
    rows = rows.filter((x) => allowed.has(x.class_id));
  }
  res.render('reports/absences', { title: req.t('absences.title'), rows, threshold, days, asOf, classes, classId });
});

r.get('/admin/outbox', auth.requireArea('announcements', 'full'), (req, res) => {
  const rows = db.get().prepare(`SELECT m.*, u.full_name, u.phone FROM message_outbox m JOIN users u ON u.id = m.recipient_user_id ORDER BY m.id DESC LIMIT 300`).all();
  res.render('admin/outbox', { title: req.t('outbox.title'), rows });
});

r.get('/admin/audit', auth.requireArea('audit'), (req, res) => {
  const entity = typeof req.query.entity === 'string' && /^[a-z_]+$/.test(req.query.entity) ? req.query.entity : null;
  const rows = db.get().prepare(`SELECT al.*, u.full_name FROM audit_log al LEFT JOIN users u ON u.id = al.user_id
    WHERE (? IS NULL OR al.entity = ?) ORDER BY al.id DESC LIMIT 300`).all(entity, entity);
  const entities = db.get().prepare('SELECT DISTINCT entity FROM audit_log ORDER BY entity').all().map((x) => x.entity);
  res.render('admin/audit', { title: req.t('audit.title'), rows, entities, entity });
});

module.exports = r;
