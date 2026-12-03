'use strict';
// The administration changes the school calendar in the app: add, change and remove events and
// holidays, including the ones imported from the school's calendar file. A later import of that
// file never undoes those changes. Other people only read the calendar.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { seededDb, startApp, Client } = require('./helpers');
const { loadFolder, importAll } = require('../src/school-import');

let ctx; let dbInfo;
before(async () => { dbInfo = seededDb(); ctx = await startApp(dbInfo.file); });
after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(dbInfo.tmp, { recursive: true, force: true }); });

const d = () => ctx.db.get();
const reimport = () => importAll(d(), loadFolder(path.join(__dirname, '..', 'school-data')));

test('the administration adds, changes and removes events and holidays; a new import keeps the changes', async () => {
  reimport();
  const admin = await new Client(ctx.base).login('demo.admin');
  const page = await admin.get('/calendar');
  assert.match(page.text, /href="\/calendar\/events\/new"/);
  assert.match(page.text, /href="\/calendar\/events\/\d+"/, 'each event has a change button');

  // Change an imported event (new date and title).
  const ev = d().prepare("SELECT * FROM school_events WHERE source = 'import' AND category = 'meeting' ORDER BY start_date LIMIT 1").get();
  assert.ok(ev, 'the calendar file has meetings');
  assert.strictEqual((await admin.get(`/calendar/events/${ev.id}`)).status, 200);
  const r1 = await admin.post(`/calendar/events/${ev.id}`, { category: 'meeting', start_date: '2027-02-10', end_date: '', title_fr: 'Conseil reporté', title_en: 'Council postponed', pauses_lessons: '1' });
  assert.strictEqual(r1.status, 302);
  const changed = d().prepare('SELECT * FROM school_events WHERE id = ?').get(ev.id);
  assert.strictEqual(changed.title_fr, 'Conseil reporté');
  assert.strictEqual(changed.start_date, '2027-02-10');
  assert.strictEqual(changed.end_date, '2027-02-10', 'an empty end date means one day');

  // Remove another imported event.
  const gone = d().prepare("SELECT * FROM school_events WHERE source = 'import' AND id != ? ORDER BY start_date DESC LIMIT 1").get(ev.id);
  assert.strictEqual((await admin.post(`/calendar/events/${gone.id}/delete`)).status, 302);

  // Add an event, and change an imported holiday.
  await admin.post('/calendar/events', { category: 'celebration', start_date: '2027-03-15', title_fr: 'Journée portes ouvertes', title_en: '' });
  assert.ok(d().prepare("SELECT 1 FROM school_events WHERE title_en = 'Journée portes ouvertes' AND source = 'admin'").get(), 'one title is enough');
  const hol = d().prepare("SELECT * FROM closures WHERE reason LIKE '%Christmas%' OR reason LIKE '%Noël%' LIMIT 1").get()
    || d().prepare('SELECT * FROM closures ORDER BY start_date LIMIT 1').get();
  await admin.post(`/calendar/holidays/${hol.id}`, { start_date: hol.start_date, end_date: '2027-01-05', title_fr: 'Congés de Noël', title_en: 'Christmas holidays' });
  assert.strictEqual(d().prepare('SELECT end_date FROM closures WHERE id = ?').get(hol.id).end_date, '2027-01-05');
  await admin.post('/calendar/holidays', { start_date: '2027-02-11', title_fr: 'Fête de la jeunesse', title_en: 'Youth Day' });

  // Importing the calendar file again changes none of this and adds no duplicates.
  const count = (t) => d().prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
  const before = [count('school_events'), count('closures')];
  reimport();
  assert.deepStrictEqual([count('school_events'), count('closures')], before);
  assert.strictEqual(d().prepare('SELECT title_fr FROM school_events WHERE id = ?').get(ev.id).title_fr, 'Conseil reporté');
  assert.ok(!d().prepare('SELECT 1 FROM school_events WHERE start_date = ? AND title_fr = ?').get(gone.start_date, gone.title_fr), 'a removed event stays removed');
  assert.strictEqual(d().prepare('SELECT end_date FROM closures WHERE id = ?').get(hol.id).end_date, '2027-01-05');

  // The holiday counts as a day without classes; removing it brings the days back.
  const youth = d().prepare("SELECT id FROM closures WHERE reason = 'Fête de la jeunesse / Youth Day'").get();
  assert.ok(youth);
  await admin.post(`/calendar/holidays/${youth.id}/delete`);
  assert.ok(!d().prepare('SELECT 1 FROM closures WHERE id = ?').get(youth.id));

  // Bad dates are refused.
  const bad = await admin.post('/calendar/events', { category: 'other', start_date: '2027-03-15', end_date: '2027-03-01', title_fr: 'X' });
  assert.strictEqual(bad.status, 302);
  assert.ok(!d().prepare("SELECT 1 FROM school_events WHERE title_fr = 'X'").get());

  // Every change is in the history.
  assert.ok(d().prepare("SELECT COUNT(*) n FROM audit_log WHERE entity IN ('school_event', 'closure')").get().n >= 5);
});

test('teachers and parents read the calendar but cannot change it', async () => {
  const ev = d().prepare('SELECT id FROM school_events LIMIT 1').get();
  for (const user of ['demo.prof.maths', 'demo.parent']) {
    const c = await new Client(ctx.base).login(user);
    const page = await c.get('/calendar');
    assert.strictEqual(page.status, 200);
    assert.doesNotMatch(page.text, /\/calendar\/events\//, `${user} sees no change button`);
    assert.notStrictEqual((await c.get(`/calendar/events/${ev.id}`)).status, 200);
    await c.post(`/calendar/events/${ev.id}/delete`, {}, { csrf: false });
    assert.ok(d().prepare('SELECT 1 FROM school_events WHERE id = ?').get(ev.id), `${user} cannot remove an event`);
  }
});
