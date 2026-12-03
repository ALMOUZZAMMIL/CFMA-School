'use strict';
// A scanner without the "Cloud Server" (ADMS) menu is used with a USB stick only: no device is
// ever approved in the portal, so the first uploaded file must start scanner attendance.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { seededDb, startApp, Client } = require('./helpers');

const esc = (t) => t.replace(/'/g, '&#39;');
const NO_DEVICE = esc(require('../locales/fr.json').scanner.noActiveDevice);

let ctx; let dbInfo; let scanner;
before(async () => { dbInfo = seededDb(); ctx = await startApp(dbInfo.file); scanner = require('../src/scanner'); });
after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(dbInfo.tmp, { recursive: true, force: true }); });

test('USB files only: the first upload starts scanner attendance, with no device approved', async () => {
  const d = ctx.db.get();
  d.prepare("DELETE FROM scans WHERE source = 'file'").run();
  d.prepare("UPDATE scan_devices SET status = 'pending'").run();
  ctx.db.setSetting('scanner_start_date', '');
  d.prepare("UPDATE users SET scanner_pin = '101' WHERE username = 'demo.prof.maths'").run();
  const teacher = d.prepare("SELECT id, scanner_pin FROM users WHERE username = 'demo.prof.maths'").get();
  const admin = await new Client(ctx.base).login('demo.admin');
  const today = scanner.nowIn(ctx.db.getSettings().timezone).date;
  assert.strictEqual(scanner.scannerInUse(teacher, today, ctx.db.getSettings()), false);
  const before = await admin.get('/admin/scanner/board');
  assert.ok(before.text.includes(NO_DEVICE), 'warns that no scanner is connected');

  await admin.get('/admin/scanner');
  const res = await admin.post('/admin/scanner/upload', { log: `101\t${today} 07:28:00\t0\t1\n` });
  assert.strictEqual(res.status, 200);
  const settings = ctx.db.getSettings();
  assert.strictEqual(settings.scanner_start_date, today);
  assert.strictEqual(scanner.scannerInUse(teacher, today, settings), true);
  const after = await admin.get('/admin/scanner/board');
  assert.ok(!after.text.includes(NO_DEVICE), 'no warning once USB files arrive');
});
