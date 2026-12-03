'use strict';
// Two kinds of administrator: the school's administration runs the school; the technical
// manager (the person who maintains the app) alone installs updates and changes the logo and
// colours, and the school's administrators cannot change, reset or switch off that account.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { seededDb, startApp, Client } = require('./helpers');

let ctx; let dbInfo; let officeId; let techId;
before(async () => {
  dbInfo = seededDb(); ctx = await startApp(dbInfo.file);
  const d = ctx.db.get();
  const tech = d.prepare("SELECT id, password_hash FROM users WHERE username = 'demo.admin'").get();
  techId = tech.id;
  officeId = Number(d.prepare("INSERT INTO users (username, password_hash, full_name, role, language, must_change_password) VALUES ('secretariat', ?, 'Secrétariat', 'admin', 'fr', 0)").run(tech.password_hash).lastInsertRowid);
});
after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(dbInfo.tmp, { recursive: true, force: true }); });

const q = (sql, ...a) => ctx.db.get().prepare(sql).get(...a);

test('a school administrator runs the school but not the technical side', async () => {
  const office = await new Client(ctx.base).login('secretariat');
  const home = await office.get('/');
  assert.doesNotMatch(home.text, /href="\/admin\/updates"/, 'no Updates in the menu');
  assert.strictEqual((await office.get('/admin/updates')).status, 403);
  assert.strictEqual((await office.post('/admin/updates', { action: 'install' })).status, 403);
  // Everyday school pages still open.
  for (const p of ['/admin/users', '/admin/students', '/admin/structure', '/admin/timetable', '/admin/settings', '/calendar/events/new', '/admin/scanner']) {
    assert.strictEqual((await office.get(p)).status, 200, p);
  }
  // Settings: the school's details change, the logo colours do not.
  const settings = await office.get('/admin/settings');
  assert.doesNotMatch(settings.text, /name="brand_primary"/);
  const colour = q("SELECT value FROM settings WHERE key = 'brand_primary'").value;
  // Send back every setting as it is stored, changing only the name, and try to slip in a new colour.
  const fields = Object.fromEntries(ctx.db.get().prepare('SELECT key, value FROM settings').all().map((x) => [x.key, x.value]));
  const r = await office.post('/admin/settings', { ...fields, school_name: 'Collège Test', brand_primary: '#000000', show_attendance_to_parents: '1', parent_absence_alert: 'in_app' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(q("SELECT value FROM settings WHERE key = 'school_name'").value, 'Collège Test');
  assert.strictEqual(q("SELECT value FROM settings WHERE key = 'brand_primary'").value, colour);

  // The technical manager's account is out of reach.
  const page = await office.get(`/admin/users/${techId}`);
  assert.strictEqual(page.status, 200);
  assert.doesNotMatch(page.text, new RegExp(`action="/admin/users/${techId}`));
  assert.strictEqual((await office.post(`/admin/users/${techId}`, { full_name: 'Hacked', active: '0' })).status, 403);
  assert.strictEqual((await office.post(`/admin/users/${techId}/reset-password`)).status, 403);
  const t = q('SELECT full_name, active, must_change_password FROM users WHERE id = ?', techId);
  assert.deepStrictEqual([t.full_name, t.active, t.must_change_password], ['Admin DÉMO', 1, 0]);
  // ...and the school administrator cannot make themselves technical manager.
  await office.post(`/admin/users/${officeId}`, { full_name: 'Secrétariat', active: '1', is_technical: '1' });
  assert.strictEqual(q('SELECT is_technical FROM users WHERE id = ?', officeId).is_technical, 0);
});

test('the technical manager keeps the technical side and can hand it on', async () => {
  const tech = await new Client(ctx.base).login('demo.admin');
  assert.match((await tech.get('/')).text, /href="\/admin\/updates"/);
  assert.strictEqual((await tech.get('/admin/updates')).status, 200);
  assert.match((await tech.get('/admin/settings')).text, /name="brand_primary"/);
  assert.match((await tech.get(`/admin/users/${officeId}`)).text, /name="is_technical"/);
  await tech.post(`/admin/users/${officeId}`, { full_name: 'Secrétariat', active: '1', is_technical: '1' });
  assert.strictEqual(q('SELECT is_technical FROM users WHERE id = ?', officeId).is_technical, 1);
  await tech.post(`/admin/users/${officeId}`, { full_name: 'Secrétariat', active: '1' });
  assert.strictEqual(q('SELECT is_technical FROM users WHERE id = ?', officeId).is_technical, 0);
  assert.ok(q("SELECT 1 FROM audit_log WHERE entity = 'user' AND entity_id = ? AND action = 'update'", officeId));
});
