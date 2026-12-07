'use strict';
// Administration > Administration staff: add a person (job, rights, staff number, scanner),
// modify them, and see their arrivals and departures. A job title with no position gives no rights.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { seededDb, startApp, Client } = require('./helpers');

let ctx; let dbInfo; let admin;
const q = (sql, ...a) => ctx.db.get().prepare(sql).get(...a);
before(async () => { dbInfo = seededDb(); ctx = await startApp(dbInfo.file); admin = await new Client(ctx.base).login('demo.admin'); });
after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(dbInfo.tmp, { recursive: true, force: true }); });

test('the list opens and has the add form', async () => {
  const r = await admin.get('/admin/staff');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /id="add-staff"/);
  assert.doesNotMatch(r.text, /À attribuer/);
});

test('add a staff member, then modify them; scans show as arrivals and departures', async () => {
  await admin.get('/admin/staff');
  const none = await admin.post('/admin/staff', { full_name: 'Sans Poste' });
  assert.strictEqual(none.status, 400, 'a job or rights is needed');
  await admin.get('/admin/staff');
  const r = await admin.post('/admin/staff', { full_name: 'Abena Joseph', job_title: 'Surveillant', phone: '+237 690 11 22 33', pin: '' });
  assert.strictEqual(r.status, 302, r.text.slice(0, 300));
  const u = q("SELECT * FROM users WHERE full_name = 'Abena Joseph'");
  assert.strictEqual(u.role, 'admin');
  assert.strictEqual(u.active, 0, 'cannot sign in until turned on');
  assert.strictEqual(u.job_title, 'Surveillant');
  assert.ok(u.scanner_pin, 'staff number given');
  assert.ok(q("SELECT 1 FROM scan_device_commands WHERE user_id = ? AND kind = 'user'", u.id) || !q("SELECT 1 FROM scan_devices WHERE status = 'active'"));
  assert.match((await admin.get('/admin/staff')).text, /Abena Joseph/);
  // Modify: name, job, rights.
  await admin.get(`/admin/staff/${u.id}`);
  const m = await admin.post(`/admin/staff/${u.id}`, { full_name: 'Abena Joseph B.', job_title: 'Surveillant général', position: 'discipline', phone: '', pin: u.scanner_pin });
  assert.strictEqual(m.status, 302);
  const u2 = q('SELECT * FROM users WHERE id = ?', u.id);
  assert.strictEqual(u2.full_name, 'Abena Joseph B.');
  assert.strictEqual(u2.position, 'discipline');
  // A scan in and out today.
  const today = new Date().toISOString().slice(0, 10);
  ctx.db.get().prepare("INSERT INTO scans (user_id, pin, scanned_at, source) VALUES (?, ?, ?, 'test'), (?, ?, ?, 'test')")
    .run(u.id, u.scanner_pin, `${today} 07:12:00`, u.id, u.scanner_pin, `${today} 15:40:00`);
  const page = await admin.get(`/admin/staff/${u.id}?month=${today.slice(0, 7)}`);
  assert.strictEqual(page.status, 200);
  assert.match(page.text, /07:12/);
  assert.match(page.text, /15:40/);
});

test('a staff member with a job title but no rights cannot use the administration pages', async () => {
  const auth = require('../src/auth');
  await admin.get('/admin/staff');
  await admin.post('/admin/staff', { full_name: 'Mballa Agent', job_title: "Agent d'entretien" });
  const u = q("SELECT * FROM users WHERE full_name = 'Mballa Agent'");
  ctx.db.get().prepare('UPDATE users SET active = 1, must_change_password = 0, password_hash = ? WHERE id = ?').run(auth.hashPassword('demo-password'), u.id);
  const c = await new Client(ctx.base).login(u.username);
  assert.strictEqual((await c.get('/admin/users')).status, 403);
  assert.strictEqual((await c.get('/admin/staff')).status, 403);
});
