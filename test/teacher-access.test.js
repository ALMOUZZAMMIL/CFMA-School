'use strict';
// Teachers: the administration can pause their sign-in and their changes (Settings), and turn
// them back on. Teaching hours by day, week, month, term and year. A Print button everywhere.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { seededDb, startApp, Client } = require('./helpers');
const reports = require('../src/reports');

let ctx; let dbInfo;
const q = (sql, ...a) => ctx.db.get().prepare(sql).get(...a);
const set = (k, v) => ctx.db.setSetting(k, v);
before(async () => { dbInfo = seededDb(); ctx = await startApp(dbInfo.file); });
after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(dbInfo.tmp, { recursive: true, force: true }); });

const teacherId = () => q("SELECT id FROM users WHERE username = 'demo.prof.maths'").id;
const myAssignment = () => q('SELECT ta.id FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id WHERE ta.teacher_id = ? ORDER BY ta.id LIMIT 1', teacherId()).id;

test('a new school starts with teacher sign-in and teacher changes off', () => {
  const db = require('../src/db');
  assert.strictEqual(db.DEFAULT_SETTINGS.teacher_signin, '0');
  assert.strictEqual(db.DEFAULT_SETTINGS.teacher_edits, '0');
});

test('paused teacher sign-in: refused with a clear message, signed-in teachers are signed out, and it can be turned back on', async () => {
  set('teacher_signin', '1'); set('teacher_edits', '1');
  const signedIn = await new Client(ctx.base).login('demo.prof.maths');
  const admin = await new Client(ctx.base).login('demo.admin');
  await admin.get('/admin/settings');
  const all = Object.fromEntries(Object.entries(ctx.db.getSettings()).filter(([k]) => !k.startsWith('scanner_') && k !== 'demo_mode'));
  delete all.teacher_signin;
  const r = await admin.post('/admin/settings', { ...all, allow_account_requests: '1', teacher_edits: '1' });
  assert.strictEqual(r.status, 302, r.text.slice(0, 300));
  assert.strictEqual(ctx.db.getSettings().teacher_signin, '0');
  assert.strictEqual((await signedIn.get('/teaching')).status, 302, 'signed out');

  const c = new Client(ctx.base);
  await c.get('/login');
  const login = await c.post('/login', { username: 'demo.prof.maths', password: 'demo-password', next: '/' });
  assert.strictEqual(login.status, 403);
  assert.match(login.text, /suspendus|paused/);
  // A wrong password still gets the usual answer (nothing is revealed).
  const wrong = await c.post('/login', { username: 'demo.prof.maths', password: 'nope-nope', next: '/' });
  assert.strictEqual(wrong.status, 401);
  // The account itself is untouched.
  assert.strictEqual(q('SELECT active FROM users WHERE id = ?', teacherId()).active, 1);
  // The Accounts page says so.
  assert.match((await admin.get('/admin/users')).text, /admin\/settings#teachers/);

  set('teacher_signin', '1');
  await new Client(ctx.base).login('demo.prof.maths');
});

test('a teacher who holds a position still signs in while teachers are paused', async () => {
  const d = ctx.db.get();
  const pw = q("SELECT password_hash FROM users WHERE username = 'demo.admin'").password_hash;
  const section = q('SELECT id FROM sections ORDER BY id LIMIT 1').id;
  d.prepare(`INSERT INTO users (username, password_hash, full_name, role, language, must_change_password, position, position_section_id)
    VALUES ('vp.teacher', ?, 'VP', 'teacher', 'fr', 0, 'vice_principal', ?)`).run(pw, section);
  set('teacher_signin', '0');
  await new Client(ctx.base).login('vp.teacher');
  set('teacher_signin', '1');
});

test('paused teacher changes: the teacher reads but cannot record lessons, progress or sheets; the administration can', async () => {
  set('teacher_signin', '1'); set('teacher_edits', '0');
  const aid = myAssignment();
  const c = await new Client(ctx.base).login('demo.prof.maths');
  const page = await c.get(`/progress/${aid}`);
  assert.strictEqual(page.status, 200, 'can still look');
  assert.doesNotMatch(page.text, new RegExp(`action="/progress/${aid}"`), 'no form to record progress');
  assert.match(page.text, /administration/);
  const before = q('SELECT COUNT(*) n FROM class_sessions').n;
  const s = await c.post('/sessions', { assignment_id: aid, date: '2026-10-05', start_time: '08:00', end_time: '09:00', status: 'makeup' });
  assert.strictEqual(s.status, 302);
  assert.strictEqual(q('SELECT COUNT(*) n FROM class_sessions').n, before, 'nothing saved');
  assert.strictEqual(c.cookies.flash, 'info|teachers.readOnly');
  assert.strictEqual((await c.get(`/sessions/new?assignment=${aid}`)).status, 302);
  const lesson = q(`SELECT l.id FROM plan_lessons l JOIN plan_chapters ch ON ch.id = l.chapter_id JOIN plans p ON p.id = ch.plan_id
    JOIN classes cl ON cl.section_id = p.section_id AND cl.level = p.level JOIN teaching_assignments ta ON ta.class_id = cl.id AND ta.subject_id = p.subject_id
    WHERE ta.id = ? LIMIT 1`, aid);
  const nProg = q('SELECT COUNT(*) n FROM progress_entries').n;
  await c.post(`/progress/${aid}`, { lesson_id: lesson ? lesson.id : 1, date: '2026-10-05', status: 'completed' });
  assert.strictEqual(q('SELECT COUNT(*) n FROM progress_entries').n, nProg, 'progress not saved');
  // Sheets: the state says read-only for the teacher.
  const lock = require('../src/plan-lock');
  const plan = q("SELECT * FROM plans WHERE status = 'draft' LIMIT 1") || q('SELECT * FROM plans LIMIT 1');
  if (plan) {
    const u = q('SELECT * FROM users WHERE id = ?', teacherId());
    const st = lock.state(u, plan);
    assert.ok(!st.canEdit && !st.canRequest && !st.termIds.length);
  }
  // The administration records the lesson itself.
  const admin = await new Client(ctx.base).login('demo.admin');
  await admin.get(`/sessions/new?assignment=${aid}`);
  const ok = await admin.post('/sessions', { assignment_id: aid, date: '2026-10-05', start_time: '08:00', end_time: '09:00', status: 'makeup', client_uuid: 'admin-does-it' });
  assert.strictEqual(ok.status, 302);
  assert.ok(q("SELECT 1 FROM class_sessions WHERE client_uuid = 'admin-does-it'"));
  set('teacher_edits', '1');
});

test('periods: a day, a Monday-to-Sunday week, a month, a term and the year', () => {
  const year = q('SELECT * FROM academic_years WHERE is_current = 1');
  const d = '2026-10-07'; // a Wednesday
  assert.deepStrictEqual(reports.periodRange({ period: 'day', date: d, yearId: year.id }).from, d);
  const w = reports.periodRange({ period: 'week', date: d, yearId: year.id });
  assert.deepStrictEqual([w.from, w.to, w.prev, w.next], ['2026-10-05', '2026-10-11', '2026-09-28', '2026-10-12']);
  const m = reports.periodRange({ period: 'month', date: '2027-02-10', yearId: year.id });
  assert.deepStrictEqual([m.from, m.to], ['2027-02-01', '2027-02-28']);
  const t = reports.periodRange({ period: 'term', date: d, yearId: year.id });
  assert.ok(t.term && t.from <= d && t.to >= d);
  const y = reports.periodRange({ period: 'year', date: d, yearId: year.id });
  assert.deepStrictEqual([y.from, y.to], [year.start_date, year.end_date]);
});

test('the hours page shows each period, with a day-by-day table for a week or a month, and prints', async () => {
  const admin = await new Client(ctx.base).login('demo.admin');
  for (const p of ['day', 'week', 'month', 'term', 'year']) {
    const r = await admin.get(`/reports/hours?period=${p}&date=2026-10-07`);
    assert.strictEqual(r.status, 200, p);
    assert.match(r.text, /aria-current="page"/);
    assert.strictEqual(/id="daily"/.test(r.text), p === 'week' || p === 'month', p);
  }
  const csv = await fetch(`${ctx.base}/reports/hours?period=month&date=2026-10-07&format=csv`, { headers: { cookie: admin.header() } });
  assert.match(csv.headers.get('content-disposition') || '', /teaching-hours-month-2026-10-01/);
  // Every signed-in page has a Print button and a header for paper.
  for (const p of ['/', '/admin/users', '/plans', '/progress', '/attendance', '/admin/scanner/board']) {
    const r = await admin.get(p);
    assert.match(r.text, /class="iconbtn print-btn" data-print/, p);
    assert.match(r.text, /print-header/, p);
  }
});
