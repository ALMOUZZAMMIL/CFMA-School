'use strict';
// A new installation: the first administrator is created in the app window on the school
// computer itself; then Administration > Updates shows the updater's status and passes on the
// "Check now" / "Install now" requests.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'school-first-run-'));
process.env.NODE_ENV = 'test';
process.env.CSMA_HOME = tmp; // as when the updater runs the server
const { startApp, Client } = require('./helpers');

let ctx;
test.before(async () => { ctx = await startApp(path.join(tmp, 'school.db')); });
test.after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('with no account yet, this computer is led to create the administrator', async () => {
  const c = new Client(ctx.base);
  const home = await c.get('/');
  assert.strictEqual(home.status, 302);
  assert.strictEqual(home.location, '/first-run');
  const page = await c.get('/first-run');
  assert.strictEqual(page.status, 200);
  const bad = await c.post('/first-run', { full_name: 'Head', username: 'h', password: 'short', confirm: 'other' });
  assert.strictEqual(bad.status, 400);
  const ok = await c.post('/first-run', { full_name: 'Head Teacher', username: 'Head.Teacher', password: 'a long password', confirm: 'a long password' });
  assert.strictEqual(ok.status, 302);
  assert.strictEqual(ok.location, '/admin/settings');
  const u = ctx.db.get().prepare('SELECT username, role, must_change_password FROM users').all();
  assert.deepStrictEqual(u, [{ username: 'head.teacher', role: 'admin', must_change_password: 0 }]);
  // Once an account exists, the page is gone for everyone.
  const later = await new Client(ctx.base).get('/first-run');
  assert.strictEqual(later.status, 302);
  assert.match(later.location, /^\/login/);
  assert.strictEqual((await new Client(ctx.base).post('/first-run', { full_name: 'X Y', username: 'intruder', password: '12345678', confirm: '12345678' }, { csrf: false })).status !== 302, true);
  assert.strictEqual(ctx.db.get().prepare('SELECT COUNT(*) n FROM users').get().n, 1);

  // Administration > Updates
  fs.writeFileSync(path.join(tmp, 'update-status.json'), JSON.stringify({ state: 'failed', message: 'the update to 9.9.9 failed its checks and was undone', latestVersion: '9.9.9', history: [{ at: new Date().toISOString(), from: '0.1.0', to: '9.9.9', ok: false }] }));
  const upd = await c.get('/admin/updates');
  assert.strictEqual(upd.status, 200);
  assert.match(upd.text, /9\.9\.9 failed its checks and was undone/);
  const r = await c.post('/admin/updates', { action: 'install' });
  assert.strictEqual(r.status, 302);
  assert.strictEqual(fs.readFileSync(path.join(tmp, 'update-request'), 'utf8'), 'install');
});
