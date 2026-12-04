'use strict';
// School calendar of activities: evaluations, deadlines, meetings, holidays. Everyone signed in
// reads it; the administration adds, changes and removes events and holidays here. The first
// content usually comes from the school-data import; a change made here is never undone by a
// later import (see migration 10).
const express = require('express');
const db = require('../db');
const auth = require('../auth');
const { int, str, isDate } = require('../util');
const { skipImport } = require('../school-import');

const r = express.Router();
const CATEGORIES = ['term', 'evaluation', 'deadline', 'meeting', 'week', 'celebration', 'tutorial', 'admin', 'holiday', 'other'];
// Deadlines and staff-only steps are not useful to parents and students.
const STAFF_ONLY = ['deadline', 'admin'];

r.get('/calendar', auth.requireLogin, (req, res) => {
  const year = res.locals.year;
  const today = res.locals.today;
  const staff = ['admin', 'teacher', 'bursar'].includes(req.user.role);
  if (!year) return res.render('calendar', { title: req.t('calendar.title'), months: [], next: null, staff, filter: '' });
  const filter = CATEGORIES.includes(req.query.show) ? req.query.show : '';
  const d = db.get();
  let events = d.prepare('SELECT * FROM school_events WHERE year_id = ? ORDER BY start_date, end_date, id').all(year.id);
  const closures = d.prepare('SELECT * FROM closures WHERE year_id = ? ORDER BY start_date').all(year.id).map((c) => {
    const [fr, en] = String(c.reason).split(' / ');
    return { id: `c${c.id}`, start_date: c.start_date, end_date: c.end_date, category: 'holiday', title_fr: fr, title_en: en || fr };
  });
  events = events.concat(closures).sort((a, b) => (a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : 0));
  if (!staff) events = events.filter((e) => !STAFF_ONLY.includes(e.category));
  if (filter) events = events.filter((e) => e.category === filter);
  events.forEach((e) => { e.state = e.end_date < today ? 'past' : e.start_date <= today ? 'now' : 'soon'; });
  const months = [];
  for (const e of events) {
    const key = e.start_date.slice(0, 7);
    let m = months[months.length - 1];
    if (!m || m.key !== key) { m = { key, events: [] }; months.push(m); }
    m.events.push(e);
  }
  const next = events.find((e) => e.state !== 'past') || null;
  const cats = CATEGORIES.filter((c) => staff || !STAFF_ONLY.includes(c));
  res.render('calendar', { title: req.t('calendar.title'), months, next, staff, filter, cats });
});

/* ---------- Exam timetable (administration) ----------
   Exam periods are calendar events of category 'evaluation'. For each one the administration
   says whether lessons stop during it: if they do, those days are skipped when lesson dates are
   worked out and are not counted when measuring how far behind a class is. */
r.get('/calendar/exams', auth.requireArea('calendar', 'full'), (req, res) => {
  const year = res.locals.year;
  if (!year) return res.redirect('/calendar');
  const exams = db.get().prepare("SELECT * FROM school_events WHERE year_id = ? AND category = 'evaluation' ORDER BY start_date, end_date").all(year.id);
  res.render('exams', { title: req.t('exams.title'), exams, today: res.locals.today });
});

r.post('/calendar/exams', auth.requireArea('calendar', 'full'), (req, res) => {
  const year = res.locals.year;
  if (!year) return res.redirect('/calendar');
  const v = {
    start_date: str(req.body.start_date, 10), end_date: str(req.body.end_date, 10) || str(req.body.start_date, 10),
    title_fr: str(req.body.title_fr, 200), title_en: str(req.body.title_en, 200), pauses: req.body.pauses_lessons === '1' ? 1 : 0,
  };
  if (!isDate(v.start_date) || !isDate(v.end_date) || v.end_date < v.start_date || !(v.title_fr || v.title_en)) {
    res.flash('error', 'validation.checkFields');
    return res.redirect('/calendar/exams');
  }
  const info = db.get().prepare(`INSERT INTO school_events (year_id, start_date, end_date, category, title_fr, title_en, pauses_lessons, source)
    VALUES (?, ?, ?, 'evaluation', ?, ?, ?, 'admin')`).run(year.id, v.start_date, v.end_date, v.title_fr || v.title_en, v.title_en || v.title_fr, v.pauses);
  db.audit({ entity: 'school_event', entityId: Number(info.lastInsertRowid), action: 'create', userId: req.user.id, after: v });
  res.flash('ok', 'common.saved');
  res.redirect('/calendar/exams');
});

function loadExam(id) {
  return db.get().prepare("SELECT * FROM school_events WHERE id = ? AND category = 'evaluation'").get(id);
}

r.post('/calendar/exams/:id/pause', auth.requireArea('calendar', 'full'), (req, res) => {
  const e = loadExam(int(req.params.id));
  if (!e) return auth.notFound(req, res);
  const pauses = req.body.pauses_lessons === '1' ? 1 : 0;
  db.get().prepare('UPDATE school_events SET pauses_lessons = ? WHERE id = ?').run(pauses, e.id);
  db.audit({ entity: 'school_event', entityId: e.id, action: 'pauses_lessons', userId: req.user.id, before: { pauses: e.pauses_lessons }, after: { pauses } });
  res.flash('ok', 'common.saved');
  res.redirect('/calendar/exams');
});

r.post('/calendar/exams/:id/delete', auth.requireArea('calendar', 'full'), (req, res) => {
  const e = loadExam(int(req.params.id));
  if (!e) return auth.notFound(req, res);
  if (e.source !== 'admin') { res.flash('error', 'exams.importedNoDelete'); return res.redirect('/calendar/exams'); }
  db.get().prepare('DELETE FROM school_events WHERE id = ?').run(e.id);
  db.audit({ entity: 'school_event', entityId: e.id, action: 'delete', userId: req.user.id, before: e });
  res.flash('ok', 'common.deleted');
  res.redirect('/calendar/exams');
});

/* ---------- Adding, changing and removing events (administration) ---------- */
function eventValues(body) {
  const v = {
    category: CATEGORIES.includes(body.category) && body.category !== 'holiday' ? body.category : 'other',
    start_date: str(body.start_date, 10),
    end_date: str(body.end_date, 10) || str(body.start_date, 10),
    title_fr: str(body.title_fr, 200), title_en: str(body.title_en, 200),
    audience_fr: str(body.audience_fr, 200) || null, audience_en: str(body.audience_en, 200) || null,
    venue: str(body.venue, 200) || null,
    pauses_lessons: body.pauses_lessons === '0' ? 0 : 1,
  };
  const ok = isDate(v.start_date) && isDate(v.end_date) && v.end_date >= v.start_date && (v.title_fr || v.title_en);
  v.title_fr = v.title_fr || v.title_en;
  v.title_en = v.title_en || v.title_fr;
  return ok ? v : null;
}
const eventCats = CATEGORIES.filter((c) => c !== 'holiday');
const formEvent = (res, req, ev, extra = {}) => res.render('calendar-event', { title: req.t(ev.id ? 'calendar.editEvent' : 'calendar.addEvent'), ev, cats: eventCats, holiday: false, ...extra });

r.get('/calendar/events/new', auth.requireArea('calendar', 'full'), (req, res) => {
  if (!res.locals.year) return res.redirect('/calendar');
  if (req.query.type === 'holiday') return res.render('calendar-event', { title: req.t('calendar.addHoliday'), ev: {}, cats: eventCats, holiday: true });
  formEvent(res, req, { category: eventCats.includes(req.query.type) ? req.query.type : 'other' });
});

r.post('/calendar/events', auth.requireArea('calendar', 'full'), (req, res) => {
  const year = res.locals.year;
  if (!year) return res.redirect('/calendar');
  const v = eventValues(req.body);
  if (!v) { res.flash('error', 'validation.checkFields'); return res.redirect('/calendar/events/new'); }
  const info = db.get().prepare(`INSERT INTO school_events (year_id, start_date, end_date, category, title_fr, title_en, audience_fr, audience_en, venue, pauses_lessons, source)
    VALUES (@year_id, @start_date, @end_date, @category, @title_fr, @title_en, @audience_fr, @audience_en, @venue, @pauses_lessons, 'admin')`).run({ year_id: year.id, ...v });
  db.audit({ entity: 'school_event', entityId: Number(info.lastInsertRowid), action: 'create', userId: req.user.id, after: v });
  res.flash('ok', 'common.saved');
  res.redirect(`/calendar#ev-${info.lastInsertRowid}`);
});

function loadEvent(id) { return db.get().prepare('SELECT * FROM school_events WHERE id = ?').get(id); }
const importKey = (e) => `${e.start_date}|${e.end_date}|${e.title_fr}`;

r.get('/calendar/events/:id', auth.requireArea('calendar', 'full'), (req, res) => {
  const ev = loadEvent(int(req.params.id));
  if (!ev) return auth.notFound(req, res);
  formEvent(res, req, ev);
});

r.post('/calendar/events/:id', auth.requireArea('calendar', 'full'), (req, res) => {
  const ev = loadEvent(int(req.params.id));
  if (!ev) return auth.notFound(req, res);
  const v = eventValues(req.body);
  if (!v) { res.flash('error', 'validation.checkFields'); return res.redirect(`/calendar/events/${ev.id}`); }
  db.get().transaction(() => {
    // Once changed here, the event belongs to the app: a later import leaves it alone.
    if (ev.source === 'import') skipImport(db.get(), 'event', importKey(ev));
    db.get().prepare(`UPDATE school_events SET start_date = @start_date, end_date = @end_date, category = @category, title_fr = @title_fr, title_en = @title_en,
      audience_fr = @audience_fr, audience_en = @audience_en, venue = @venue, pauses_lessons = @pauses_lessons, note = NULL, source = 'admin' WHERE id = @id`).run({ id: ev.id, ...v });
    db.audit({ entity: 'school_event', entityId: ev.id, action: 'update', userId: req.user.id, before: ev, after: v });
  })();
  res.flash('ok', 'common.saved');
  res.redirect(`/calendar#ev-${ev.id}`);
});

r.post('/calendar/events/:id/delete', auth.requireArea('calendar', 'full'), (req, res) => {
  const ev = loadEvent(int(req.params.id));
  if (!ev) return auth.notFound(req, res);
  db.get().transaction(() => {
    if (ev.source === 'import') skipImport(db.get(), 'event', importKey(ev));
    db.get().prepare('DELETE FROM school_events WHERE id = ?').run(ev.id);
    db.audit({ entity: 'school_event', entityId: ev.id, action: 'delete', userId: req.user.id, before: ev });
  })();
  res.flash('ok', 'common.deleted');
  res.redirect('/calendar');
});

/* Holidays and closures: days without classes. They live in their own table because lessons,
   attendance and the curriculum tracker skip them. */
function holidayValues(body) {
  const v = { start_date: str(body.start_date, 10), end_date: str(body.end_date, 10) || str(body.start_date, 10), title_fr: str(body.title_fr, 95), title_en: str(body.title_en, 95) };
  if (!isDate(v.start_date) || !isDate(v.end_date) || v.end_date < v.start_date || !(v.title_fr || v.title_en)) return null;
  v.reason = `${v.title_fr || v.title_en} / ${v.title_en || v.title_fr}`;
  return v;
}
function loadHoliday(id) {
  const c = db.get().prepare('SELECT * FROM closures WHERE id = ?').get(id);
  if (c) { const [fr, en] = String(c.reason).split(' / '); c.title_fr = fr; c.title_en = en || fr; c.category = 'holiday'; }
  return c;
}

r.post('/calendar/holidays', auth.requireArea('calendar', 'full'), (req, res) => {
  const year = res.locals.year;
  if (!year) return res.redirect('/calendar');
  const v = holidayValues(req.body);
  if (!v) { res.flash('error', 'validation.checkFields'); return res.redirect('/calendar/events/new?type=holiday'); }
  const info = db.get().prepare('INSERT INTO closures (year_id, start_date, end_date, reason) VALUES (?, ?, ?, ?)').run(year.id, v.start_date, v.end_date, v.reason);
  db.audit({ entity: 'closure', entityId: Number(info.lastInsertRowid), action: 'create', userId: req.user.id, after: v });
  res.flash('ok', 'common.saved');
  res.redirect(`/calendar#ev-c${info.lastInsertRowid}`);
});

r.get('/calendar/holidays/:id', auth.requireArea('calendar', 'full'), (req, res) => {
  const c = loadHoliday(int(req.params.id));
  if (!c) return auth.notFound(req, res);
  res.render('calendar-event', { title: req.t('calendar.editHoliday'), ev: c, cats: eventCats, holiday: true });
});

r.post('/calendar/holidays/:id', auth.requireArea('calendar', 'full'), (req, res) => {
  const c = loadHoliday(int(req.params.id));
  if (!c) return auth.notFound(req, res);
  const v = holidayValues(req.body);
  if (!v) { res.flash('error', 'validation.checkFields'); return res.redirect(`/calendar/holidays/${c.id}`); }
  db.get().transaction(() => {
    skipImport(db.get(), 'closure', `${c.start_date}|${c.end_date}`);
    db.get().prepare('UPDATE closures SET start_date = ?, end_date = ?, reason = ? WHERE id = ?').run(v.start_date, v.end_date, v.reason, c.id);
    db.audit({ entity: 'closure', entityId: c.id, action: 'update', userId: req.user.id, before: c, after: v });
  })();
  res.flash('ok', 'common.saved');
  res.redirect(`/calendar#ev-c${c.id}`);
});

r.post('/calendar/holidays/:id/delete', auth.requireArea('calendar', 'full'), (req, res) => {
  const c = loadHoliday(int(req.params.id));
  if (!c) return auth.notFound(req, res);
  db.get().transaction(() => {
    skipImport(db.get(), 'closure', `${c.start_date}|${c.end_date}`);
    db.get().prepare('DELETE FROM closures WHERE id = ?').run(c.id);
    db.audit({ entity: 'closure', entityId: c.id, action: 'delete', userId: req.user.id, before: c });
  })();
  res.flash('ok', 'common.deleted');
  res.redirect('/calendar');
});

module.exports = r;
