'use strict';
// Administration > Teachers: add a teacher (with a scanner number, put on the scanner), build
// their week, take their fingerprint, and the by-section view of who teaches what.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { seededDb, startApp, Client } = require('./helpers');

let ctx; let dbInfo; let admin;
const q = (sql, ...a) => ctx.db.get().prepare(sql).get(...a);
before(async () => { dbInfo = seededDb(); ctx = await startApp(dbInfo.file); admin = await new Client(ctx.base).login('demo.admin'); });
after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(dbInfo.tmp, { recursive: true, force: true }); });

test('the list shows every teacher with hours, scanner number and fingerprint', async () => {
  const r = await admin.get('/admin/teachers');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /Prof-Maths/);
  assert.match(r.text, /id="add-teacher"/);
});

test('adding a teacher: only the name is needed; username and scanner number are made; the teacher goes on the scanner', async () => {
  ctx.db.get().prepare("INSERT INTO scan_devices (serial, name, status) VALUES ('TEST-K40', 'Bureau', 'active')").run();
  await admin.get('/admin/teachers');
  const r = await admin.post('/admin/teachers', { full_name: 'Ngono Marie-Claire', phone: '+237 690 00 00 00', pin: '' });
  assert.strictEqual(r.status, 200, r.text.slice(0, 300));
  const u = q("SELECT * FROM users WHERE full_name = 'Ngono Marie-Claire'");
  assert.strictEqual(u.role, 'teacher');
  assert.strictEqual(u.username, 'ngono.marie-claire');
  assert.ok(u.scanner_pin, 'scanner number given');
  assert.match(r.text, /ngono\.marie-claire/);
  assert.ok(q("SELECT 1 FROM scan_device_commands WHERE user_id = ? AND kind = 'user' AND status = 'queued'", u.id), 'queued for the scanner');
  // Same name again: another username; a taken scanner number is refused.
  await admin.get('/admin/teachers');
  const dup = await admin.post('/admin/teachers', { full_name: 'Someone Else', pin: u.scanner_pin });
  assert.strictEqual(dup.status, 400);
  const again = await admin.post('/admin/teachers', { full_name: 'Ngono Marie-Claire' });
  assert.strictEqual(again.status, 200);
  assert.ok(q("SELECT 1 FROM users WHERE username = 'ngono.marie-claire2'"));
});

test('their week: add a lesson for all terms (the class-subject link is made), clashes refused, remove a lesson', async () => {
  const u = q("SELECT * FROM users WHERE username = 'ngono.marie-claire'");
  const year = q('SELECT * FROM academic_years WHERE is_current = 1');
  const cls = q('SELECT id FROM classes WHERE year_id = ? ORDER BY id LIMIT 1', year.id);
  const subj = q('SELECT id FROM subjects WHERE active = 1 ORDER BY id LIMIT 1');
  const nTerms = q('SELECT COUNT(*) n FROM terms WHERE year_id = ?', year.id).n;
  await admin.get(`/admin/teachers/${u.id}`);
  // A free time: Saturday late afternoon.
  const add = await admin.post(`/admin/teachers/${u.id}/lessons`, { class_id: cls.id, subject_id: subj.id, term_id: 'all', day_of_week: 6, start_time: '16:00', end_time: '17:00', room: 'B2' });
  assert.strictEqual(add.status, 302);
  assert.strictEqual(admin.cookies.flash, 'ok|common.saved');
  const n = q(`SELECT COUNT(*) n FROM timetable_slots ts JOIN teaching_assignments ta ON ta.id = ts.assignment_id WHERE ta.teacher_id = ?`, u.id).n;
  assert.strictEqual(n, nTerms);
  const page = await admin.get(`/admin/teachers/${u.id}`);
  assert.match(page.text, /class="tt-grid"/);
  // Same class, overlapping time: refused.
  await admin.post(`/admin/teachers/${u.id}/lessons`, { class_id: cls.id, subject_id: subj.id, term_id: 'all', day_of_week: 6, start_time: '16:30', end_time: '17:30' });
  assert.strictEqual(admin.cookies.flash, 'error|admin.slotClash');
  const slot = q('SELECT ts.id FROM timetable_slots ts JOIN teaching_assignments ta ON ta.id = ts.assignment_id WHERE ta.teacher_id = ? LIMIT 1', u.id);
  await admin.post(`/admin/teachers/${u.id}/lessons/${slot.id}/delete`, {});
  assert.ok(!q('SELECT 1 FROM timetable_slots WHERE id = ?', slot.id));
});

test('fingerprint: the scanner is asked to take the finger of this teacher', async () => {
  const u = q("SELECT * FROM users WHERE username = 'ngono.marie-claire'");
  await admin.get(`/admin/teachers/${u.id}`);
  await admin.post(`/admin/teachers/${u.id}/fingerprint`, { action: 'enrol' });
  assert.strictEqual(admin.cookies.flash, 'ok|scanner.enrolRequested');
  assert.ok(q("SELECT 1 FROM scan_device_commands WHERE user_id = ? AND kind = 'enroll' AND command LIKE 'ENROLL_FP PIN=' || ? || '%'", u.id, u.scanner_pin));
  assert.match((await admin.get('/admin/teachers')).text, /En attente de la pointeuse|Waiting for the scanner/);
});

test('by section: teachers with their hours, and classes with the subjects still missing a teacher', async () => {
  const section = q('SELECT id FROM sections ORDER BY id LIMIT 1');
  const r = await admin.get(`/admin/teachers/sections?section=${section.id}`);
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /aria-current="page"/);
  assert.match(r.text, /Qui enseigne quoi|Who teaches what/);
});

test('only a position with the timetable area may use it; a plain teacher may not', async () => {
  const c = await new Client(ctx.base).login('demo.prof.maths');
  assert.strictEqual((await c.get('/admin/teachers')).status, 403);
  assert.strictEqual((await c.post('/admin/teachers', { full_name: 'Intruder' })).status, 403);
});

test('a name written wrongly can be corrected: the scanner gets it, and the sign-in name can follow', async () => {
  const u = q("SELECT * FROM users WHERE username = 'ngono.marie-claire2'");
  ctx.db.get().prepare("UPDATE scan_device_commands SET status = 'sent' WHERE user_id = ?").run(u.id);
  const page = await admin.get(`/admin/teachers/${u.id}`);
  assert.match(page.text, /name="fix_username"/);
  // Name only: the sign-in name stays.
  await admin.post(`/admin/teachers/${u.id}`, { full_name: 'Ngono Marie Claire', phone: '', pin: u.scanner_pin });
  let now = q('SELECT * FROM users WHERE id = ?', u.id);
  assert.strictEqual(now.full_name, 'Ngono Marie Claire');
  assert.strictEqual(now.username, 'ngono.marie-claire2');
  assert.ok(q("SELECT 1 FROM scan_device_commands WHERE user_id = ? AND kind = 'user' AND status = 'queued' AND command LIKE '%Name=Ngono Marie Claire%'", u.id), 'new name sent to the scanner');
  // With the tick: the sign-in name follows the corrected name.
  await admin.get(`/admin/teachers/${u.id}`);
  await admin.post(`/admin/teachers/${u.id}`, { full_name: 'Ngono Mariette', phone: '', pin: u.scanner_pin, fix_username: '1' });
  assert.strictEqual(admin.cookies.flash, 'ok|teachers.renamed');
  now = q('SELECT * FROM users WHERE id = ?', u.id);
  assert.strictEqual(now.username, 'ngono.mariette');
  // Corrected from the account page: the scanner gets it as well.
  ctx.db.get().prepare("UPDATE scan_device_commands SET status = 'sent' WHERE user_id = ?").run(u.id);
  await admin.get(`/admin/users/${u.id}`);
  await admin.post(`/admin/users/${u.id}`, { full_name: 'Ngono Mariette B.', language: 'fr', active: '1' });
  assert.ok(q("SELECT 1 FROM scan_device_commands WHERE user_id = ? AND kind = 'user' AND status = 'queued' AND command LIKE '%Name=Ngono Mariette B.%'", u.id));
});

test('import a timetable file: check first (nothing saved), then import; the same file again adds nothing', async () => {
  const periods = [{ n: 1, start: '07:30', end: '08:25' }, { n: 2, start: '08:25', end: '09:20' }];
  const file = JSON.stringify({
    source: 'Test file',
    periods,
    sections: [{ code: 'TECH', name_fr: 'Enseignement technique', name_en: 'Technical education' }],
    subjects: [{ code: 'TSTCOUPE', name_fr: 'Coupe et couture', name_en: 'Cutting and sewing' }],
    classes: [{ name: 'Test A9', section: 'TECH', level: 'Année 9' }],
    teachers: [{ code: 'T90', name: 'Demo Couture' }],
    entries: [{ teacher: 'T90', subject: 'TSTCOUPE', day: 2, periods: [1, 2], classes: ['Test A9'] }],
  });
  const page = await admin.get('/admin/teachers/import');
  assert.strictEqual(page.status, 200);
  const check = await admin.post('/admin/teachers/import', { file, action: 'check' });
  assert.strictEqual(check.status, 200, check.text.slice(0, 300));
  assert.match(check.text, /Demo Couture/);
  assert.ok(!q("SELECT 1 FROM users WHERE full_name = 'Demo Couture'"), 'check saves nothing');
  await admin.get('/admin/teachers/import');
  const go = await admin.post('/admin/teachers/import', { file, action: 'import' });
  assert.strictEqual(go.status, 200);
  const u = q("SELECT * FROM users WHERE full_name = 'Demo Couture'");
  assert.ok(u && u.role === 'teacher' && u.active === 0, 'teacher created, switched off');
  const slots = () => q('SELECT COUNT(*) n FROM timetable_slots ts JOIN teaching_assignments ta ON ta.id = ts.assignment_id WHERE ta.teacher_id = ?', u.id).n;
  const n = slots();
  assert.ok(n > 0);
  await admin.get('/admin/teachers/import');
  await admin.post('/admin/teachers/import', { file, action: 'import' });
  assert.strictEqual(slots(), n, 'no doubles');
  assert.strictEqual(q("SELECT COUNT(*) n FROM users WHERE full_name = 'Demo Couture'").n, 1);
  // Not a timetable: refused, nothing saved.
  await admin.get('/admin/teachers/import');
  const bad = await admin.post('/admin/teachers/import', { file: '{"hello": 1}', action: 'import' });
  assert.strictEqual(bad.status, 400);
});

test('a timetable file can replace old classes: unused slots and the class go, recorded ones stay', async () => {
  const d = ctx.db.get();
  const periods = [{ n: 1, start: '07:30', end: '08:25' }, { n: 2, start: '08:25', end: '09:20' }];
  const base = {
    periods,
    sections: [{ code: 'TECH', name_fr: 'Enseignement technique', name_en: 'Technical education' }],
    subjects: [{ code: 'TSTMACO', name_fr: 'Maçonnerie', name_en: 'Masonry' }],
    teachers: [{ code: 'T91', name: 'Demo Maçon' }],
  };
  const send = async (tt) => { await admin.get('/admin/teachers/import'); return admin.post('/admin/teachers/import', { file: JSON.stringify(tt), action: 'import' }); };
  await send({ ...base, classes: [{ name: 'Old Z1', section: 'TECH', level: 'Année 1' }, { name: 'Old Z2', section: 'TECH', level: 'Année 2' }],
    entries: [{ teacher: 'T91', subject: 'TSTMACO', day: 3, periods: [1], classes: ['Old Z1'] }, { teacher: 'T91', subject: 'TSTMACO', day: 4, periods: [2], classes: ['Old Z2'] }] });
  const year = q('SELECT id FROM academic_years WHERE is_current = 1');
  const z2slot = q("SELECT ts.* FROM timetable_slots ts JOIN teaching_assignments ta ON ta.id = ts.assignment_id JOIN classes c ON c.id = ta.class_id WHERE c.name = 'Old Z2'");
  // A lesson already recorded on Old Z2 must never be lost.
  d.prepare("INSERT INTO class_sessions (assignment_id, slot_id, date, start_time, end_time, status, recorded_by) VALUES (?, ?, '2026-10-01', ?, ?, 'held', 1)").run(z2slot.assignment_id, z2slot.id, z2slot.start_time, z2slot.end_time);
  const res = await send({ ...base, retireClasses: ['Old Z1', 'Old Z2'], classes: [{ name: 'New Z1 MACO', section: 'TECH', level: 'Année 1' }],
    entries: [{ teacher: 'T91', subject: 'TSTMACO', day: 3, periods: [1], classes: ['New Z1 MACO'] }] });
  assert.strictEqual(res.status, 200);
  assert.ok(!q("SELECT 1 FROM classes WHERE year_id = ? AND name = 'Old Z1'", year.id), 'unused old class removed');
  assert.ok(q("SELECT 1 FROM classes WHERE year_id = ? AND name = 'Old Z2'", year.id), 'class with a recorded lesson kept');
  assert.ok(q('SELECT 1 FROM timetable_slots WHERE id = ?', z2slot.id), 'recorded slot kept');
  assert.ok(q("SELECT 1 FROM timetable_slots ts JOIN teaching_assignments ta ON ta.id = ts.assignment_id JOIN classes c ON c.id = ta.class_id WHERE c.name = 'New Z1 MACO'"));
  assert.match(res.text, /1 old lesson slot\(s\) kept|1 ancien\(s\) créneau\(x\) gardé/);
});

test('lessons with no teacher are imported, listed, and given a teacher in one go', async () => {
  const periods = [{ n: 1, start: '07:30', end: '08:25' }, { n: 2, start: '08:25', end: '09:20' }];
  const file = JSON.stringify({
    periods,
    sections: [{ code: 'TECH', name_fr: 'Enseignement technique', name_en: 'Technical education' }],
    subjects: [{ code: 'TSTEPS', name_fr: 'EPS test', name_en: 'PE test' }],
    classes: [{ name: 'Vac Y1', section: 'TECH', level: 'Année 1' }, { name: 'Vac Y2', section: 'TECH', level: 'Année 1' }],
    teachers: [{ code: 'T92', name: 'Demo Sport' }],
    entries: [{ teacher: null, subject: 'TSTEPS', day: 2, periods: [1], classes: ['Vac Y1', 'Vac Y2'] }],
  });
  await admin.get('/admin/teachers/import');
  const go = await admin.post('/admin/teachers/import', { file, action: 'import' });
  assert.strictEqual(go.status, 200, go.text.slice(0, 300));
  const vac = q('SELECT * FROM users WHERE is_vacancy = 1');
  assert.ok(vac && vac.active === 0, 'placeholder exists and is switched off');
  const lines = () => ctx.db.get().prepare("SELECT ta.* FROM teaching_assignments ta JOIN classes c ON c.id = ta.class_id WHERE c.name LIKE 'Vac Y%'").all();
  assert.ok(lines().length === 2 && lines().every((l) => l.teacher_id === vac.id));
  // Never listed as a teacher or an account; cannot sign in.
  const list = await admin.get('/admin/teachers');
  assert.ok(!list.text.includes('À attribuer · To be assigned'));
  assert.match(list.text, /\/admin\/teachers\/vacant/);
  assert.ok(!(await admin.get('/admin/users')).text.includes('a-attribuer.vacant'));
  assert.strictEqual((await admin.get(`/admin/teachers/${vac.id}`)).status, 404);
  // The list, then one teacher for every line.
  const page = await admin.get('/admin/teachers/vacant');
  assert.strictEqual(page.status, 200);
  assert.match(page.text, /Vac Y1/);
  assert.match(page.text, /Vac Y2/);
  const sport = q("SELECT id FROM users WHERE full_name = 'Demo Sport'");
  const body = { query: '' };
  for (const l of lines()) body[`t_${l.id}`] = String(sport.id);
  const saved = await admin.post('/admin/teachers/vacant', body);
  assert.strictEqual(saved.status, 302);
  assert.ok(lines().every((l) => l.teacher_id === sport.id), 'both lines now taught by the teacher');
  const slots = q('SELECT COUNT(*) n FROM timetable_slots ts JOIN teaching_assignments ta ON ta.id = ts.assignment_id WHERE ta.teacher_id = ?', sport.id).n;
  assert.ok(slots >= 2);
  assert.doesNotMatch((await admin.get('/admin/teachers/vacant')).text, /Vac Y1/);
  // Nothing chosen: refused.
  await admin.get('/admin/teachers/vacant');
  const none = await admin.post('/admin/teachers/vacant', { query: '' });
  assert.strictEqual(none.status, 302);
});

test('adding a teacher with section, subjects and classes; changing what they teach on their page', async () => {
  const d = ctx.db.get();
  const year = q('SELECT * FROM academic_years WHERE is_current = 1');
  const sec = q('SELECT s.id FROM sections s JOIN classes c ON c.section_id = s.id AND c.year_id = ? GROUP BY s.id HAVING COUNT(*) >= 2 ORDER BY s.id LIMIT 1', year.id);
  const [c1, c2] = d.prepare('SELECT id FROM classes WHERE year_id = ? AND section_id = ? ORDER BY id LIMIT 2').all(year.id, sec.id);
  const other = q('SELECT id FROM classes WHERE year_id = ? AND section_id != ? LIMIT 1', year.id, sec.id);
  const [s1, s2] = d.prepare('SELECT id FROM subjects WHERE active = 1 ORDER BY id LIMIT 2').all();
  const page = await admin.get('/admin/teachers');
  assert.match(page.text, /name="subject_1"/);
  assert.match(page.text, /data-teach-section/);
  // A class from another section is refused, and nothing is created.
  if (other) {
    const bad = await admin.post('/admin/teachers', { full_name: 'Prof Section Test', section_id: sec.id, subject_1: s1.id, classes_1: [other.id] });
    assert.strictEqual(bad.status, 400);
    assert.ok(!q("SELECT 1 FROM users WHERE full_name = 'Prof Section Test'"));
    await admin.get('/admin/teachers');
  }
  // A subject with no class is refused.
  const none = await admin.post('/admin/teachers', { full_name: 'Prof Section Test', section_id: sec.id, subject_1: s1.id });
  assert.strictEqual(none.status, 400);
  await admin.get('/admin/teachers');
  const ok = await admin.post('/admin/teachers', { full_name: 'Prof Section Test', section_id: sec.id, subject_1: s1.id, classes_1: [c1.id, c2.id], subject_2: s2.id, classes_2: c1.id });
  assert.strictEqual(ok.status, 200, ok.text.slice(0, 300));
  const u = q("SELECT * FROM users WHERE full_name = 'Prof Section Test'");
  const links = () => d.prepare('SELECT class_id, subject_id, id FROM teaching_assignments WHERE teacher_id = ? ORDER BY id').all(u.id);
  assert.strictEqual(links().length, 3);
  const list = await admin.get('/admin/teachers');
  assert.match(list.text, /Prof Section Test/);
  // On their page: add one more, then remove a link that has no lessons.
  await admin.get(`/admin/teachers/${u.id}`);
  await admin.post(`/admin/teachers/${u.id}/teaching`, { section_id: sec.id, subject_1: s2.id, classes_1: c2.id });
  assert.strictEqual(admin.cookies.flash, 'ok|common.saved');
  assert.strictEqual(links().length, 4);
  const first = links()[0];
  await admin.post(`/admin/teachers/${u.id}/teaching/${first.id}/delete`, {});
  assert.strictEqual(links().length, 3);
});
