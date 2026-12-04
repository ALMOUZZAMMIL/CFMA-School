'use strict';
// A school set up the real way (new installation, first administrator, the school's own data
// imported, teacher sign-ins still switched off): no page may show a drop-down list with
// nothing to choose in it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'school-lists-'));
process.env.NODE_ENV = 'test';
process.env.CSMA_HOME = tmp;
const { startApp, Client } = require('./helpers');
const { loadFolder, importAll } = require('../src/school-import');

const ROOT = path.join(__dirname, '..');
let ctx;
test.before(async () => { ctx = await startApp(path.join(tmp, 'school.db')); });
test.after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('every drop-down list has something to choose after the school data is imported', async () => {
  const c = new Client(ctx.base);
  await c.get('/first-run');
  await c.post('/first-run', { full_name: 'Head Teacher', username: 'head', password: 'a long password', confirm: 'a long password' });
  const d = ctx.db.get();
  importAll(d, loadFolder(path.join(ROOT, 'school-data')));
  const studentId = d.prepare("INSERT INTO students (student_number, full_name) VALUES ('S-1', 'First Pupil')").run().lastInsertRowid;

  const pages = new Set();
  for (const f of fs.readdirSync(path.join(ROOT, 'src', 'routes'), { recursive: true }).filter((x) => x.endsWith('.js'))) {
    for (const m of fs.readFileSync(path.join(ROOT, 'src', 'routes', f), 'utf8').matchAll(/\.get\('(\/[a-z/-]*)'/g)) pages.add(m[1]);
  }
  const classId = d.prepare('SELECT id FROM classes LIMIT 1').get().id;
  const teacherId = d.prepare("SELECT id FROM users WHERE role = 'teacher' LIMIT 1").get().id;
  const planId = d.prepare('SELECT id FROM plans LIMIT 1').get().id;
  for (const p of [`/admin/timetable?class_id=${classId}`, `/timetable?class_id=${classId}`, `/admin/users/${teacherId}`, `/admin/students/${studentId}`, `/plans/${planId}`, `/progress/${planId}`]) pages.add(p);

  const empty = [];
  for (const p of pages) {
    const r = await c.get(p);
    assert.ok(r.status < 500, `${p} opens`);
    if (r.status !== 200) continue;
    for (const m of r.text.matchAll(/<select([^>]*)>([\s\S]*?)<\/select>/g)) {
      const choices = [...m[2].matchAll(/<option([^>]*)>/g)].filter((o) => !/value=""/.test(o[1]));
      if (!choices.length) empty.push(`${p} ${(m[1].match(/name="([^"]+)"/) || [])[1]}`);
    }
  }
  assert.deepStrictEqual(empty, []);

  // Imported teachers (sign-in not switched on yet) can be given a class and subject.
  const tt = await c.get(`/admin/timetable?class_id=${classId}`);
  assert.match(tt.text, /pas de compte portail/);
});
