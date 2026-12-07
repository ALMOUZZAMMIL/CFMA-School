'use strict';
// Calculations for teaching hours and lesson progress. Kept separate from routes so they
// can be tested and reused by printable views and CSV exports.
const db = require('./db');
const schoolDays = require('./school-days');

// The school calendar changes rarely; keep it for a few seconds so a page listing hundreds of
// classes does not rebuild it for each one.
const calCache = new Map();
function schoolCalendar(yearId) {
  const hit = calCache.get(yearId);
  if (hit && Date.now() - hit.at < 5000) return hit.cal;
  const cal = schoolDays.calendar(yearId);
  calCache.set(yearId, { at: Date.now(), cal });
  return cal;
}
const { minutesBetween, weekday, eachDate } = require('./util');

function closedDates(yearId) {
  const set = new Set();
  for (const c of db.get().prepare('SELECT start_date, end_date FROM closures WHERE year_id = ?').all(yearId)) {
    eachDate(c.start_date, c.end_date, (d) => set.add(d));
  }
  return set;
}

// Every scheduled occurrence of a timetable slot between two dates (inclusive), skipping closures.
function slotOccurrences(slot, from, to, closed) {
  const out = [];
  const start = from > slot.term_start ? from : slot.term_start;
  const end = to < slot.term_end ? to : slot.term_end;
  if (start > end) return out;
  eachDate(start, end, (d) => { if (weekday(d) === slot.day_of_week && !closed.has(d)) out.push(d); });
  return out;
}

/**
 * Teaching-hours summary. Scheduled hours come from the timetable (minus closures) up to
 * `asOf`; held/missed/cancelled/make-up come from recorded class sessions.
 * Filters: yearId (required), termId, teacherId, classId, subjectId.
 */
function hoursSummary({ yearId, termId, teacherId, classId, subjectId, asOf, from: fromDate, to: toDate }) {
  const closed = closedDates(yearId);
  const where = ['c.year_id = @yearId', 'u.is_vacancy = 0']; // lessons with no teacher yet are not anyone's hours
  if (teacherId) where.push('ta.teacher_id = @teacherId');
  if (classId) where.push('ta.class_id = @classId');
  if (subjectId) where.push('ta.subject_id = @subjectId');
  const params = { yearId, termId, teacherId, classId, subjectId };

  const assignments = db.get().prepare(`SELECT ta.id, ta.teacher_id, ta.class_id, ta.subject_id, u.full_name AS teacher_name,
      c.name AS class_name, s.name_en AS subject_en, s.name_fr AS subject_fr
    FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id JOIN subjects s ON s.id = ta.subject_id
    JOIN users u ON u.id = ta.teacher_id WHERE ${where.join(' AND ')} ORDER BY u.full_name, c.name, s.name_en`).all(params);

  const term = termId ? db.get().prepare('SELECT * FROM terms WHERE id = ?').get(termId) : null;
  const year = db.get().prepare('SELECT * FROM academic_years WHERE id = ?').get(yearId);
  // An explicit period (day, week, month...) wins over the term or the whole year.
  const from = fromDate || (term ? term.start_date : year.start_date);
  const to = [toDate || (term ? term.end_date : year.end_date), asOf].filter(Boolean).sort()[0];

  const slotStmt = db.get().prepare(`SELECT ts.*, t.start_date AS term_start, t.end_date AS term_end FROM timetable_slots ts
    JOIN terms t ON t.id = ts.term_id WHERE ts.assignment_id = ? ${termId ? 'AND ts.term_id = ?' : ''}`);
  const sessStmt = db.get().prepare(`SELECT * FROM class_sessions WHERE assignment_id = ? AND date BETWEEN ? AND ?`);

  const rows = assignments.map((a) => {
    const slots = termId ? slotStmt.all(a.id, termId) : slotStmt.all(a.id);
    let scheduledMin = 0;
    let scheduledCount = 0;
    const scheduledKeys = new Set();
    for (const s of slots) {
      for (const d of slotOccurrences(s, from, to, closed)) {
        scheduledMin += minutesBetween(s.start_time, s.end_time);
        scheduledCount++;
        scheduledKeys.add(`${s.id}|${d}`);
      }
    }
    const sessions = sessStmt.all(a.id, from, to);
    const m = { held: 0, missed: 0, cancelled: 0, makeup: 0 };
    let recordedScheduled = 0;
    let makeupPending = 0;
    let scannedMin = 0;
    for (const s of sessions) {
      m[s.status] += minutesBetween(s.start_time, s.end_time);
      // Held lessons backed by a fingerprint scan (or a correction an admin approved).
      if (s.status === 'held' && s.source && s.source !== 'manual') scannedMin += minutesBetween(s.start_time, s.end_time);
      if (s.slot_id && scheduledKeys.has(`${s.slot_id}|${s.date}`)) recordedScheduled++;
      if ((s.status === 'missed' || s.status === 'cancelled') && s.makeup_status === 'planned') makeupPending++;
    }
    const h = (min) => Math.round((min / 60) * 10) / 10;
    return {
      ...a,
      scheduled: h(scheduledMin),
      held: h(m.held),
      scanned: h(scannedMin),
      missed: h(m.missed),
      cancelled: h(m.cancelled),
      makeup: h(m.makeup),
      delivered: h(m.held + m.makeup),
      notRecorded: scheduledCount - recordedScheduled,
      makeupPending,
      rate: scheduledMin ? Math.round(((m.held + m.makeup) / scheduledMin) * 100) : null,
    };
  });
  return { rows, from, to };
}

const PERIODS = ['day', 'week', 'month', 'term', 'year'];

/**
 * The dates covered by a period that contains `date`: the day itself, its week (Monday to
 * Sunday), its month, its term (or the chosen term), or the whole school year. `prev` and
 * `next` are dates in the previous and next period, for the arrows on the report.
 */
function periodRange({ period, date, yearId, termId }) {
  const year = db.get().prepare('SELECT * FROM academic_years WHERE id = ?').get(yearId);
  const { addDays } = require('./util');
  const pad = (n) => String(n).padStart(2, '0');
  if (period === 'day') return { from: date, to: date, prev: addDays(date, -1), next: addDays(date, 1) };
  if (period === 'week') {
    const from = addDays(date, 1 - weekday(date)); // weekday: Monday 1 ... Sunday 7
    return { from, to: addDays(from, 6), prev: addDays(from, -7), next: addDays(from, 7) };
  }
  if (period === 'month') {
    const [y, m] = date.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const from = `${y}-${pad(m)}-01`;
    const to = `${y}-${pad(m)}-${pad(last)}`;
    return { from, to, prev: addDays(from, -1), next: addDays(to, 1) };
  }
  if (period === 'term') {
    const terms = db.get().prepare('SELECT * FROM terms WHERE year_id = ? ORDER BY ordinal').all(yearId);
    const t = (termId && terms.find((x) => x.id === termId))
      || terms.find((x) => x.start_date <= date && x.end_date >= date)
      || terms.filter((x) => x.start_date <= date).pop() || terms[0];
    if (t) {
      const i = terms.indexOf(t);
      return { from: t.start_date, to: t.end_date, term: t, prevTerm: terms[i - 1] || null, nextTerm: terms[i + 1] || null };
    }
  }
  return { from: year.start_date, to: year.end_date };
}

/**
 * Hours taught (held + make-up) by each teacher on each day between two dates, from the
 * recorded lessons: { days: [dates with lessons], rows: [{ teacher_id, teacher_name, byDay, total }] }.
 */
function hoursByDay({ yearId, from, to, teacherId, classIds }) {
  const rows = db.get().prepare(`SELECT ta.teacher_id, u.full_name AS teacher_name, ta.class_id, cs.date, cs.start_time, cs.end_time
    FROM class_sessions cs JOIN teaching_assignments ta ON ta.id = cs.assignment_id JOIN classes c ON c.id = ta.class_id
    JOIN users u ON u.id = ta.teacher_id
    WHERE c.year_id = ? AND cs.date BETWEEN ? AND ? AND cs.status IN ('held', 'makeup') AND (? IS NULL OR ta.teacher_id = ?)
    ORDER BY u.full_name, cs.date`).all(yearId, from, to, teacherId || null, teacherId || null)
    .filter((x) => !classIds || classIds.has(x.class_id));
  const days = new Set();
  const byTeacher = new Map();
  for (const x of rows) {
    days.add(x.date);
    const t = byTeacher.get(x.teacher_id) || { teacher_id: x.teacher_id, teacher_name: x.teacher_name, byDay: {}, total: 0 };
    const h = minutesBetween(x.start_time, x.end_time) / 60;
    t.byDay[x.date] = (t.byDay[x.date] || 0) + h;
    t.total += h;
    byTeacher.set(x.teacher_id, t);
  }
  const r1 = (n) => Math.round(n * 10) / 10;
  return {
    days: [...days].sort(),
    rows: [...byTeacher.values()].map((t) => ({ ...t, total: r1(t.total), byDay: Object.fromEntries(Object.entries(t.byDay).map(([d, h]) => [d, r1(h)])) })),
  };
}

/**
 * Planned versus actual progress for one teaching assignment as of a date.
 * Planned position = last lesson whose planned_date is on or before the date.
 * Actual position = last lesson (in plan order) marked completed or in progress by that date.
 */
function progressFor(a, asOf) {
  const plan = db.get().prepare(`SELECT * FROM plans WHERE year_id = ? AND section_id = ? AND level = ? AND subject_id = ?`)
    .get(a.year_id, a.section_id, a.level, a.subject_id);
  if (!plan) return { plan: null, lessons: [], chapters: [] };
  const chapters = db.get().prepare('SELECT * FROM plan_chapters WHERE plan_id = ? ORDER BY ordinal').all(plan.id);
  const lessons = db.get().prepare(`SELECT l.*, ch.title AS chapter_title, ch.ordinal AS chapter_ordinal FROM plan_lessons l
    JOIN plan_chapters ch ON ch.id = l.chapter_id WHERE ch.plan_id = ? ORDER BY ch.ordinal, l.ordinal`).all(plan.id);
  const latest = db.get().prepare(`SELECT p.* FROM progress_entries p WHERE p.assignment_id = ? AND p.date <= ?
    AND p.id = (SELECT p2.id FROM progress_entries p2 WHERE p2.assignment_id = p.assignment_id AND p2.lesson_id = p.lesson_id
      AND p2.date <= ? ORDER BY p2.date DESC, p2.id DESC LIMIT 1)`).all(a.id, asOf, asOf);
  const byLesson = new Map(latest.map((p) => [p.lesson_id, p]));

  let plannedIndex = -1;
  let actualIndex = -1;
  let completed = 0;
  lessons.forEach((l, i) => {
    l.progress = byLesson.get(l.id) || null;
    l.isLate = !!(l.planned_date && l.planned_date <= asOf && (!l.progress || l.progress.status !== 'completed'));
    if (l.planned_date && l.planned_date <= asOf) plannedIndex = i;
    if (l.progress && (l.progress.status === 'completed' || l.progress.status === 'in_progress')) actualIndex = i;
    if (l.progress && l.progress.status === 'completed') completed++;
  });
  const plannedToDate = plannedIndex + 1;
  // The oldest lesson that was due by asOf and is not finished: how long the class has waited for it.
  const oldestLate = lessons.find((l) => l.isLate) || null;
  // Counted in school days: weekends, holidays and exam periods do not make a class later.
  const daysBehind = oldestLate ? schoolCalendar(a.year_id).between(oldestLate.planned_date, asOf) : 0;
  return {
    plan,
    chapters,
    lessons,
    total: lessons.length,
    completed,
    plannedToDate,
    plannedLesson: plannedIndex >= 0 ? lessons[plannedIndex] : null,
    actualLesson: actualIndex >= 0 ? lessons[actualIndex] : null,
    gap: completed - plannedToDate, // negative = behind the plan
    lateCount: lessons.filter((l) => l.isLate).length,
    oldestLate,
    daysBehind,
    // The lesson the class should be on now: the first unfinished lesson (late or next due).
    shouldBeOn: oldestLate || lessons.find((l) => !l.progress || l.progress.status !== 'completed') || null,
    pct: lessons.length ? Math.round((completed / lessons.length) * 100) : 0,
    plannedPct: lessons.length ? Math.round((plannedToDate / lessons.length) * 100) : 0,
  };
}

/**
 * Curriculum status of one progress result, from the school's settings:
 *   no_plan     no progression sheet for this class and subject
 *   not_submitted  the sheet is still a draft (not locked), so it cannot be tracked yet
 *   on_track    nothing overdue by more than progress_grace_days (school days)
 *   behind      the oldest unfinished lesson was due more than progress_grace_days ago
 *   far_behind  ... more than progress_alert_days ago
 *   ahead       more lessons completed than planned so far
 */
function curriculumStatus(p, settings) {
  if (!p.plan || !p.total) return 'no_plan';
  if (p.plan.status === 'draft') return 'not_submitted';
  const grace = Number(settings.progress_grace_days) || 5;
  const alert = Math.max(Number(settings.progress_alert_days) || 15, grace);
  if (p.daysBehind > alert) return 'far_behind';
  if (p.daysBehind > grace) return 'behind';
  if (p.gap > 0) return 'ahead';
  return 'on_track';
}

const STATUS_ORDER = { far_behind: 0, behind: 1, on_track: 2, ahead: 3, not_submitted: 4, no_plan: 5 };

// Students with repeated absences or lateness in the last `days` days.
function repeatedAbsences({ yearId, threshold, days, asOf, classId }) {
  const fromDate = new Date(`${asOf}T00:00:00Z`);
  fromDate.setUTCDate(fromDate.getUTCDate() - days + 1);
  const from = fromDate.toISOString().slice(0, 10);
  return db.get().prepare(`SELECT st.id, st.full_name, st.student_number, c.id AS class_id, c.name AS class_name,
      SUM(ar.status = 'absent') AS absent, SUM(ar.status = 'late') AS late, SUM(ar.status = 'excused') AS excused,
      MAX(CASE WHEN ar.status IN ('absent','late') THEN ar.date END) AS last_date
    FROM attendance_records ar JOIN students st ON st.id = ar.student_id JOIN classes c ON c.id = ar.class_id
    WHERE c.year_id = @yearId AND ar.date BETWEEN @from AND @asOf ${classId ? 'AND c.id = @classId' : ''}
    GROUP BY st.id, c.id HAVING (absent + late) >= @threshold ORDER BY (absent + late) DESC, st.full_name`)
    .all({ yearId, from, asOf, threshold, classId });
}

module.exports = { hoursSummary, progressFor, curriculumStatus, STATUS_ORDER, repeatedAbsences, slotOccurrences, closedDates, PERIODS, periodRange, hoursByDay };
