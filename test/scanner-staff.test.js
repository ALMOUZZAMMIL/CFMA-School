'use strict';
// Administration and bursar staff scan too: they get numbers and are put on the scanner, their
// arrival and departure are shown, and their scans never become lessons or teaching hours.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { seededDb, startApp, Client } = require('./helpers');

let ctx; let dbInfo; let scanner; let sync;
before(async () => {
  dbInfo = seededDb(); ctx = await startApp(dbInfo.file);
  scanner = require('../src/scanner'); sync = require('../src/scanner-sync');
});
after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(dbInfo.tmp, { recursive: true, force: true }); });

test('staff who do not teach get numbers, reach the scanner, and their scans are not lessons', async () => {
  const d = ctx.db.get();
  const admin = d.prepare("SELECT id FROM users WHERE username = 'demo.admin'").get();
  const bursar = d.prepare("SELECT id FROM users WHERE role = 'bursar' LIMIT 1").get();
  d.prepare('UPDATE users SET scanner_pin = NULL WHERE id IN (?, ?)').run(admin.id, bursar.id);
  const parent = d.prepare("SELECT id FROM users WHERE role = 'parent' LIMIT 1").get();

  sync.assignPins(null);
  const pinOf = (id) => d.prepare('SELECT scanner_pin FROM users WHERE id = ?').get(id).scanner_pin;
  assert.ok(pinOf(admin.id) && pinOf(bursar.id), 'administration and bursar get a number');
  assert.strictEqual(pinOf(parent.id), null, 'parents never get one');
  const maxTeacher = Math.max(...d.prepare("SELECT scanner_pin p FROM users WHERE role = 'teacher' AND scanner_pin IS NOT NULL").all().map((r) => +r.p));
  assert.ok(+pinOf(admin.id) > maxTeacher && +pinOf(bursar.id) > maxTeacher, 'staff numbers come after the teachers');

  // Put on an approved scanner, and the scanner can be asked to take their finger.
  d.prepare("INSERT INTO scan_devices (serial, name, status) VALUES ('STAFFTEST1', 'Office', 'active')").run();
  const dev = d.prepare("SELECT id FROM scan_devices WHERE serial = 'STAFFTEST1'").get();
  sync.sendTeachers({ deviceId: dev.id });
  const cmds = d.prepare('SELECT command FROM scan_device_commands WHERE device_id = ?').all(dev.id).map((r) => r.command);
  assert.ok(cmds.some((c) => c.includes(`PIN=${pinOf(admin.id)}\t`)), 'administrator sent to the scanner');
  assert.ok(sync.requestEnrol(bursar.id, { deviceId: dev.id }), 'fingerprint enrolment possible for the bursar');

  // Scans: arrival and departure recorded, no lesson, no class session, not "unmatched".
  const today = scanner.nowIn(ctx.db.getSettings().timezone).date;
  const sessionsBefore = d.prepare('SELECT COUNT(*) n FROM class_sessions').get().n;
  scanner.addScans([
    { pin: pinOf(admin.id), scanned_at: `${today} 07:05:00` },
    { pin: pinOf(admin.id), scanned_at: `${today} 15:40:00` },
  ], { source: 'test' });
  const scans = d.prepare('SELECT user_id FROM scans WHERE pin = ?').all(pinOf(admin.id));
  assert.ok(scans.length === 2 && scans.every((s) => s.user_id === admin.id), 'scans linked to the administrator');
  assert.strictEqual(d.prepare('SELECT COUNT(*) n FROM scan_lessons WHERE user_id = ?').get(admin.id).n, 0);
  assert.strictEqual(d.prepare('SELECT COUNT(*) n FROM class_sessions').get().n, sessionsBefore, 'no teaching hours added');
  assert.ok(!scanner.unmatched(today).some((s) => s.user_id === admin.id), 'not listed as scans with no lesson');
  const row = scanner.officeDay(today).find((p) => p.id === admin.id);
  assert.strictEqual(row.first, `${today} 07:05:00`);
  assert.strictEqual(row.last, `${today} 15:40:00`);
  assert.ok(!scanner.board(today).some((x) => x.teacher_id === admin.id));

  // Pages show them.
  const web = await new Client(ctx.base).login('demo.admin');
  const setup = await web.get('/admin/scanner');
  assert.strictEqual(setup.status, 200);
  assert.ok(setup.text.includes(`name="pin_${admin.id}"`), 'set-up page lists administration staff');
  const board = await web.get(`/admin/scanner/board?date=${today}`);
  assert.strictEqual(board.status, 200);
  assert.ok(board.text.includes('id="office"') && board.text.includes('07:05') && board.text.includes('15:40'));
  const office = await web.get(`/admin/scanner/office?month=${today.slice(0, 7)}`);
  assert.strictEqual(office.status, 200);
  assert.ok(office.text.includes('07:05') && office.text.includes('15:40'), 'month page shows the day');
});

test('a teacher who also works in the office keeps lessons and gets office attendance', async () => {
  const d = ctx.db.get();
  const t = d.prepare("SELECT id, scanner_pin FROM users WHERE username = 'demo.prof.maths'").get();
  const today = scanner.nowIn(ctx.db.getSettings().timezone).date;
  assert.ok(!scanner.officeDay(today).some((p) => p.id === t.id), 'a plain teacher is not office staff');

  // Ticking "Administration office" on the set-up page.
  const web = await new Client(ctx.base).login('demo.admin');
  await web.get('/admin/scanner');
  const teachers = d.prepare("SELECT id, scanner_pin FROM users WHERE role IN ('teacher', 'admin', 'bursar')").all();
  const form = {};
  for (const x of teachers) form[`pin_${x.id}`] = x.scanner_pin || '';
  form[`office_${t.id}`] = '1';
  const res = await web.post('/admin/scanner/pins', form);
  assert.strictEqual(res.status, 302);
  assert.strictEqual(d.prepare('SELECT office_staff FROM users WHERE id = ?').get(t.id).office_staff, 1);

  scanner.addScans([{ pin: t.scanner_pin, scanned_at: `${today} 06:50:00` }, { pin: t.scanner_pin, scanned_at: `${today} 16:10:00` }], { source: 'test' });
  const row = scanner.officeDay(today).find((p) => p.id === t.id);
  assert.ok(row && row.first === `${today} 06:50:00` && row.last === `${today} 16:10:00`, 'office arrival and departure counted');
  assert.ok(!scanner.unmatched(today).some((s) => s.user_id === t.id), 'office scans are not listed as scans with no lesson');
  const month = scanner.officeMonth(today.slice(0, 7)).find((p) => p.id === t.id);
  assert.ok(month.present >= 1);
});
