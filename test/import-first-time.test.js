'use strict';
// A new install has no school year: importing a timetable file loads the school's own calendar,
// general timetable and progression sheets (shipped with the app) first, in the same step.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { seededDb, startApp, Client } = require('./helpers');

let ctx; let dbInfo; let admin;
const q = (sql, ...a) => ctx.db.get().prepare(sql).get(...a);
before(async () => { dbInfo = seededDb(); ctx = await startApp(dbInfo.file); admin = await new Client(ctx.base).login('demo.admin'); });
after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(dbInfo.tmp, { recursive: true, force: true }); });

test('first import on a computer with no school year: the school year comes with it', async () => {
  ctx.db.get().prepare('UPDATE academic_years SET is_current = 0').run();
  const general = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'school-data', 'timetable-2026-2027.json'), 'utf8'));
  const file = JSON.stringify({
    periods: general.periods,
    sections: [{ code: 'TECH', name_fr: 'Enseignement technique', name_en: 'Technical education' }],
    subjects: [{ code: 'TSTX', name_fr: 'Test X', name_en: 'Test X' }],
    retireClasses: ['A1'],
    classes: [{ name: 'A1 TEST', section: 'TECH', level: 'Année 1' }],
    teachers: [{ code: 'T95', name: 'Demo Premier' }],
    teacherNames: { T01: 'Nom Général Un' },
    entries: [{ teacher: 'T95', subject: 'TSTX', day: 1, periods: [1], classes: ['A1 TEST'] }, { teacher: null, subject: 'TSTX', day: 2, periods: [1], classes: ['A1 TEST'] }],
  });
  await admin.get('/admin/teachers/import');
  const check = await admin.post('/admin/teachers/import', { file, action: 'check' });
  assert.strictEqual(check.status, 200, check.text.slice(0, 400));
  assert.ok(!q('SELECT 1 FROM academic_years WHERE is_current = 1'), 'check saves nothing');
  await admin.get('/admin/teachers/import');
  const go = await admin.post('/admin/teachers/import', { file, action: 'import' });
  assert.strictEqual(go.status, 200, go.text.slice(0, 400));
  const year = q('SELECT * FROM academic_years WHERE is_current = 1');
  assert.ok(year, 'school year created');
  assert.ok(q("SELECT 1 FROM classes WHERE year_id = ? AND name = 'A1 TEST'", year.id));
  assert.ok(q("SELECT 1 FROM classes WHERE year_id = ? AND name = '6e'", year.id), 'general timetable loaded');
  assert.ok(!q("SELECT 1 FROM classes WHERE year_id = ? AND name = 'A1'", year.id), 'old class replaced');
  assert.ok(q("SELECT 1 FROM users WHERE full_name = 'Nom Général Un'"), 'names from the file used for general teachers');
  assert.ok(q('SELECT COUNT(*) n FROM plans WHERE year_id = ?', year.id).n > 0, 'progression sheets loaded');
});
