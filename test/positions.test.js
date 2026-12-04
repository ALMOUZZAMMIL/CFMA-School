'use strict';
// School positions: each position opens only its own areas of the portal, on the server; a
// Vice-principal or Head of industrial works sees only their section; only the technical
// manager and the Principal give positions, never to themselves; one Principal at a time.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { seededDb, startApp, Client } = require('./helpers');
const positions = require('../src/positions');

let ctx; let dbInfo; const id = {};
const q = (sql, ...a) => ctx.db.get().prepare(sql).get(...a);
before(async () => {
  dbInfo = seededDb(); ctx = await startApp(dbInfo.file);
  const d = ctx.db.get();
  const pw = q("SELECT password_hash FROM users WHERE username = 'demo.admin'").password_hash;
  const add = (username, role, position, section) => {
    id[username] = Number(d.prepare(`INSERT INTO users (username, password_hash, full_name, role, language, must_change_password, position, position_section_id)
      VALUES (?, ?, ?, ?, 'fr', 0, ?, ?)`).run(username, pw, username, role, position, section || null).lastInsertRowid);
  };
  const sections = d.prepare('SELECT id FROM sections ORDER BY id').all().map((r) => r.id);
  id.sectionA = sections[0]; id.sectionB = sections[1];
  add('pos.studies', 'admin', 'studies_director');
  add('pos.vp', 'teacher', 'vice_principal', id.sectionA);
  add('pos.daf', 'bursar', 'daf');
  add('pos.principal', 'admin', 'principal');
  add('pos.secretary', 'admin', 'secretary');
});
after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(dbInfo.tmp, { recursive: true, force: true }); });

const status = async (c, p) => (await c.get(p)).status;

test('the table: levels per position', () => {
  const u = (role, position, extra = {}) => ({ role, position, ...extra });
  assert.ok(positions.can(u('admin', null), 'settings', 'full'), 'an administrator with no position is the Principal');
  assert.ok(positions.can(u('admin', 'principal'), 'accounts', 'full'));
  assert.ok(!positions.can(u('admin', 'studies_director'), 'accounts'));
  assert.ok(positions.can(u('admin', 'studies_director'), 'timetable', 'full'));
  assert.ok(positions.can(u('admin', 'studies_director'), 'plans', 'approve'));
  assert.ok(!positions.can(u('admin', 'studies_director'), 'plans', 'full'));
  assert.ok(positions.can(u('bursar', 'daf'), 'office'));
  assert.ok(!positions.can(u('bursar', 'daf'), 'scanner', 'approve'));
  assert.ok(!positions.can(u('parent', 'principal'), 'students'), 'a parent never holds a position');
  assert.ok(positions.can(u('admin', 'secretary', { is_technical: 1 }), 'settings', 'full'), 'the technical manager keeps everything');
  assert.strictEqual(positions.sectionLimit(u('teacher', 'vice_principal', { position_section_id: 7 })), 7);
  assert.strictEqual(positions.sectionLimit(u('admin', 'studies_director')), null);
});

test('Director of studies: pedagogy yes, accounts and settings no', async () => {
  const c = await new Client(ctx.base).login('pos.studies');
  for (const p of ['/admin/timetable', '/admin/structure', '/admin/scanner', '/admin/scanner/board', '/plans', '/progress', '/reports/hours', '/admin/students']) assert.strictEqual(await status(c, p), 200, p);
  for (const p of ['/admin/users', '/admin/settings', '/admin/audit', '/admin/scanner/office', '/admin/requests', '/admin/updates']) assert.strictEqual(await status(c, p), 403, p);
  // Students: view only.
  const st = q('SELECT id FROM students LIMIT 1');
  assert.strictEqual((await c.post(`/admin/students/${st.id}`, { full_name: 'X' })).status, 403);
  const home = await c.get('/');
  assert.doesNotMatch(home.text, /href="\/admin\/users"/, 'no Accounts in the menu');
  assert.match(home.text, /href="\/admin\/timetable"/);
});

test('Vice-principal who teaches: own classes plus their section on the scanner board', async () => {
  const c = await new Client(ctx.base).login('pos.vp');
  assert.strictEqual(await status(c, '/admin/scanner/board'), 200);
  assert.strictEqual(await status(c, '/admin/scanner'), 403, 'no scanner set-up');
  assert.strictEqual(await status(c, '/admin/users'), 403);
  const home = await c.get('/');
  assert.match(home.text, /href="\/admin\/scanner\/calendar"/, 'administration group in the menu');
  // Section limit: a class of another section answers not found.
  const year = q('SELECT id FROM academic_years WHERE is_current = 1');
  const other = q('SELECT id FROM classes WHERE year_id = ? AND section_id != ? LIMIT 1', year.id, id.sectionA);
  if (other) assert.strictEqual(await status(c, `/timetable?class=${other.id}`), 404);
  const own = q('SELECT id FROM classes WHERE year_id = ? AND section_id = ? LIMIT 1', year.id, id.sectionA);
  if (own) assert.strictEqual(await status(c, `/timetable?class=${own.id}`), 200);
});

test('DAF: office attendance and hours, nothing to change in teaching', async () => {
  const c = await new Client(ctx.base).login('pos.daf');
  for (const p of ['/admin/scanner/office', '/admin/scanner/board', '/reports/hours']) assert.strictEqual(await status(c, p), 200, p);
  for (const p of ['/admin/scanner', '/admin/timetable', '/admin/users', '/plans']) assert.strictEqual(await status(c, p), 403, p);
});

test('Secretary: account requests and students, not accounts', async () => {
  const c = await new Client(ctx.base).login('pos.secretary');
  for (const p of ['/admin/requests', '/admin/students']) assert.strictEqual(await status(c, p), 200, p);
  for (const p of ['/admin/users', '/admin/settings', '/admin/scanner/board', '/reports/hours']) assert.strictEqual(await status(c, p), 403, p);
});

test('positions are given by the technical manager or the Principal, never to oneself', async () => {
  const tech = await new Client(ctx.base).login('demo.admin');
  const page = await tech.get(`/admin/users/${id['pos.studies']}`);
  assert.match(page.text, /name="position"/, 'the technical manager sees the Position drop-down');
  // The Director of studies becomes Head of industrial works: a section is required.
  let r = await tech.post(`/admin/users/${id['pos.studies']}/position`, { position: 'works_head' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(q('SELECT position FROM users WHERE id = ?', id['pos.studies']).position, 'studies_director', 'refused without a section');
  r = await tech.post(`/admin/users/${id['pos.studies']}/position`, { position: 'works_head', position_section_id: String(id.sectionB) });
  assert.deepStrictEqual({ ...q('SELECT position, position_section_id FROM users WHERE id = ?', id['pos.studies']) }, { position: 'works_head', position_section_id: id.sectionB });
  // One Principal at a time.
  await tech.post(`/admin/users/${id['pos.secretary']}/position`, { position: 'principal' });
  assert.strictEqual(q('SELECT position FROM users WHERE id = ?', id['pos.secretary']).position, 'principal');
  assert.strictEqual(q('SELECT position FROM users WHERE id = ?', id['pos.principal']).position, null, 'the previous Principal lost the position');
  // Nobody changes their own position; a Vice-principal gives none.
  const p = await new Client(ctx.base).login('pos.secretary');
  assert.strictEqual((await p.post(`/admin/users/${id['pos.secretary']}/position`, { position: 'daf' })).status, 403);
  assert.strictEqual((await p.post(`/admin/users/${id['pos.daf']}/position`, { position: 'secretary' })).status, 302, 'the Principal gives positions');
  const vp = await new Client(ctx.base).login('pos.vp');
  assert.strictEqual((await vp.post(`/admin/users/${id['pos.daf']}/position`, { position: 'principal' })).status, 403);
  // Every change is in the history.
  assert.ok(q("SELECT COUNT(*) n FROM audit_log WHERE entity = 'user' AND action = 'position'").n >= 4);
  // The technical manager's own title shows under their name.
  const home = await tech.get('/');
  assert.match(home.text, /Responsable technique|Technical manager/);
});
