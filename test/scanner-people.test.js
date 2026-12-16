'use strict';
// Pointeuse > Personnes sur la pointeuse: people registered on the scanner's keypad (number and
// name) are listed; the admin links a number to a teacher or creates the teacher, and the scans
// already made under that number then count. Fingerprints are never stored.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { seededDb, startApp, Client } = require('./helpers');

let ctx; let dbInfo; let admin;
const q = (sql, ...a) => ctx.db.get().prepare(sql).get(...a);
before(async () => { dbInfo = seededDb(); ctx = await startApp(dbInfo.file); admin = await new Client(ctx.base).login('demo.admin'); });
after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(dbInfo.tmp, { recursive: true, force: true }); });

const device = async (path, body) => {
  const res = await fetch(`${ctx.base}${path}`, { method: body == null ? 'GET' : 'POST', body, headers: { 'content-type': 'text/plain' } });
  return { status: res.status, text: await res.text() };
};

test('people on the scanner can be linked or created, and their scans then count', async () => {
  await device('/iclock/cdata?SN=PEOPLE0001');
  const dev = q("SELECT * FROM scan_devices WHERE serial = 'PEOPLE0001'");
  await admin.get('/admin/scanner');
  assert.strictEqual((await admin.post(`/admin/scanner/devices/${dev.id}`, { action: 'approve', name: 'Bureau', allowed_ip: '' })).status, 302);
  // Ask for the list: the scanner collects the request.
  await admin.get('/admin/scanner/people');
  assert.strictEqual((await admin.post('/admin/scanner/people/ask', {})).status, 302);
  let got = '';
  for (let i = 0; i < 5 && !got.includes('DATA QUERY USERINFO'); i++) got = (await device('/iclock/getrequest?SN=PEOPLE0001')).text;
  assert.match(got, /DATA QUERY USERINFO/);
  // The scanner sends its people; fingerprint lines are not kept.
  const r = await device('/iclock/cdata?SN=PEOPLE0001&table=OPERLOG', 'USER PIN=901\tName=MBARGA JEAN\tPri=0\tPasswd=\tCard=\tGrp=1\nUSER PIN=902\tName=ATANGANA ROSE\tPri=0\nFP PIN=901\tFID=0\tSize=1000\tValid=1\tTMP=SECRET==\n');
  assert.strictEqual(r.text, 'OK');
  assert.strictEqual(q('SELECT COUNT(*) n FROM scan_device_users WHERE device_id = ?', dev.id).n, 2);
  assert.ok(!JSON.stringify(ctx.db.get().prepare('SELECT * FROM scan_device_users').all()).includes('SECRET'));
  // Scans made under 901 before anyone has that number.
  await device('/iclock/cdata?SN=PEOPLE0001&table=ATTLOG', '901\t2026-01-05 07:02:00\t0\t1\t0\t0\n');
  assert.ok(q("SELECT 1 FROM scans WHERE pin = '901' AND user_id IS NULL"));
  const page = await admin.get('/admin/scanner/people');
  assert.strictEqual(page.status, 200);
  assert.match(page.text, /MBARGA JEAN/);
  assert.match(page.text, /ATANGANA ROSE/);
  // Link 901 to an existing teacher who has no number.
  const t = q("SELECT id FROM users WHERE role = 'teacher' AND is_vacancy = 0 ORDER BY id LIMIT 1");
  ctx.db.get().prepare('UPDATE users SET scanner_pin = NULL WHERE id = ?').run(t.id);
  assert.strictEqual((await admin.post('/admin/scanner/people/link', { pin: '901', user_id: t.id })).status, 302);
  assert.strictEqual(q('SELECT scanner_pin FROM users WHERE id = ?', t.id).scanner_pin, '901');
  assert.ok(q("SELECT 1 FROM scans WHERE pin = '901' AND user_id = ?", t.id), 'past scans now count');
  // The same number cannot go to someone else.
  const other = q("SELECT id FROM users WHERE role = 'teacher' AND is_vacancy = 0 AND id != ? ORDER BY id LIMIT 1", t.id);
  await admin.get('/admin/scanner/people');
  await admin.post('/admin/scanner/people/link', { pin: '901', user_id: other.id });
  assert.notStrictEqual(q('SELECT scanner_pin FROM users WHERE id = ?', other.id).scanner_pin, '901');
  // Create the teacher for 902.
  await admin.get('/admin/scanner/people');
  const c = await admin.post('/admin/scanner/people/create', { pin: '902', full_name: 'Atangana Rose' });
  assert.strictEqual(c.status, 302);
  const u = q("SELECT * FROM users WHERE full_name = 'Atangana Rose'");
  assert.strictEqual(u.role, 'teacher');
  assert.strictEqual(u.scanner_pin, '902');
  // Both are now linked: nothing left to link.
  assert.doesNotMatch((await admin.get('/admin/scanner/people')).text, /name="pin" value="90[12]"/);
});

test('teachers cannot open the page', async () => {
  const prof = await new Client(ctx.base).login('demo.prof.maths');
  assert.notStrictEqual((await prof.get('/admin/scanner/people')).status, 200);
});
