'use strict';
// Élèves > Importer une liste par classe: paste a list from Excel, check, import; loading the
// same list again adds nothing; a student of another class is not moved.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const { seededDb, startApp, Client } = require('./helpers');
const studentList = require('../src/student-list');

let ctx; let dbInfo; let admin;
const q = (sql, ...a) => ctx.db.get().prepare(sql).get(...a);
before(async () => { dbInfo = seededDb(); ctx = await startApp(dbInfo.file); admin = await new Client(ctx.base).login('demo.admin'); });
after(() => { ctx.server.close(); ctx.db.close(); fs.rmSync(dbInfo.tmp, { recursive: true, force: true }); });

test('lines are read with or without a title row', () => {
  const h = studentList.parse('N°\tMatricule\tNoms et prénoms\tSexe\tDate de naissance\n1\tX26-01\tNGONO Marie\tF\t12/03/2012\n2\tX26-02\tABOUBAKAR Ali\tM\t01/01/2011');
  assert.deepStrictEqual(h.map((r) => [r.number, r.name]), [['X26-01', 'NGONO Marie'], ['X26-02', 'ABOUBAKAR Ali']]);
  const np = studentList.parse('Nom;Prénom\nNGONO;Marie\n');
  assert.deepStrictEqual(np.map((r) => r.name), ['NGONO Marie']);
  const bare = studentList.parse('ESSOMBA Paul\n\n26B7\tMBALLA Rose\nFOUDA Jean\t26B8');
  assert.deepStrictEqual(bare.map((r) => [r.number, r.name]), [['', 'ESSOMBA Paul'], ['26B7', 'MBALLA Rose'], ['26B8', 'FOUDA Jean']]);
});

test('check saves nothing; import adds the class list once', async () => {
  const cls = q('SELECT c.id, c.name FROM classes c JOIN academic_years y ON y.id = c.year_id AND y.is_current = 1 ORDER BY c.id LIMIT 1');
  const other = q('SELECT c.id FROM classes c JOIN academic_years y ON y.id = c.year_id AND y.is_current = 1 WHERE c.id <> ? ORDER BY c.id LIMIT 1', cls.id);
  // A student already in another class this year keeps their class.
  const otherSt = q('SELECT st.* FROM students st JOIN enrollments e ON e.student_id = st.id WHERE e.class_id = ? LIMIT 1', other.id);
  const list = `Matricule\tNoms et prénoms\nIMP-001\tTESTA Marie Claire\n\tTESTB Paul\nIMP-001\tTESTC Double\n${otherSt.student_number}\t${otherSt.full_name}\n`;
  const before = q('SELECT COUNT(*) AS n FROM students').n;
  const page = await admin.get('/admin/students/import');
  assert.strictEqual(page.status, 200);
  const chk = await admin.post('/admin/students/import', { class_id: cls.id, list, action: 'check' });
  assert.strictEqual(chk.status, 200, chk.text.slice(0, 300));
  assert.match(chk.text, /TESTA Marie Claire/);
  assert.strictEqual(q('SELECT COUNT(*) AS n FROM students').n, before, 'check writes nothing');
  await admin.get('/admin/students/import');
  const imp = await admin.post('/admin/students/import', { class_id: cls.id, list, action: 'import' });
  assert.strictEqual(imp.status, 200);
  assert.strictEqual(q('SELECT COUNT(*) AS n FROM students').n, before + 2);
  const a = q("SELECT st.*, e.class_id FROM students st JOIN enrollments e ON e.student_id = st.id WHERE st.full_name = 'TESTA Marie Claire'");
  assert.strictEqual(a.student_number, 'IMP-001');
  assert.strictEqual(a.class_id, cls.id);
  const b = q("SELECT * FROM students WHERE full_name = 'TESTB Paul'");
  assert.match(b.student_number, /^\d{4}-\d{4}$/, 'automatic number');
  assert.ok(q('SELECT 1 FROM enrollments WHERE student_id = ? AND class_id = ?', otherSt.id, other.id), 'other class kept');
  assert.ok(!q('SELECT 1 FROM enrollments WHERE student_id = ? AND class_id = ?', otherSt.id, cls.id));
  // Same list again: nothing new.
  await admin.get('/admin/students/import');
  await admin.post('/admin/students/import', { class_id: cls.id, list, action: 'import' });
  assert.strictEqual(q('SELECT COUNT(*) AS n FROM students').n, before + 2);
  // Students list has the button.
  assert.match((await admin.get('/admin/students')).text, /href="\/admin\/students\/import/);
});

test('a class must be chosen', async () => {
  await admin.get('/admin/students/import');
  const r = await admin.post('/admin/students/import', { class_id: '', list: 'X Y', action: 'check' });
  assert.strictEqual(r.status, 400);
});

test('an Excel file (.xlsx or .xls) is read into the list box', async () => {
  const path = require('path');
  const page = await admin.get('/admin/students/import');
  assert.match(page.text, /data-read-url="\/admin\/students\/import\/read"/);
  const send = (file, name, token = admin.csrf) => fetch(`${ctx.base}/admin/students/import/read`, {
    method: 'POST', body: file,
    headers: { cookie: admin.header(), 'content-type': 'application/octet-stream', 'x-csrf-token': token, 'x-file-name': encodeURIComponent(name) },
  });
  for (const name of ['class-list.xlsx', 'class-list.xls']) {
    const r = await send(fs.readFileSync(path.join(__dirname, 'fixtures', name)), name);
    assert.strictEqual(r.status, 200, name);
    const { text } = await r.json();
    assert.match(text, /^N°\tMatricule\tNoms et prénoms\tSexe\tDate de naissance$/m, name);
    assert.match(text, /^1\t26A001\tNGONO Marie-Claire\tF\t12\/03\/2014$/m, name);
    const rows = studentList.parse(text);
    assert.deepStrictEqual(rows.map((x) => [x.number, x.name]), [['26A001', 'NGONO Marie-Claire'], ['', 'ABOUBAKAR Ibrahim'], ['26003', 'ÉSSOMBA Paul & Fils']], name);
  }
  // A French Excel .csv (Windows encoding) keeps its accents.
  const csv = await send(Buffer.from('Noms et prénoms;Sexe\nÉLÈVE Zoé;F\n', 'latin1'), 'liste.csv');
  assert.match((await csv.json()).text, /ÉLÈVE Zoé/);
  const pdf = await send(Buffer.from('%PDF-1.4 ...'), 'liste.pdf');
  assert.strictEqual(pdf.status, 400);
  assert.match((await pdf.json()).error, /PDF/);
  const bad = await send(Buffer.from('PK\u0003\u0004broken'), 'x.xlsx');
  assert.strictEqual(bad.status, 400);
  assert.strictEqual((await send(Buffer.from('a'), 'a.csv', 'wrong')).status, 403, 'needs the page token');
});

test('lines copied from a PDF (no separators) are understood', () => {
  const rows = studentList.parse('COLLEGE X\nN° Matricule Noms et prénoms Sexe\n1 26A001 NGONO Marie Claire F 12/03/2014\n2. ABOUBAKAR Ibrahim M');
  assert.deepStrictEqual(rows.map((r) => [r.number, r.name]), [['26A001', 'NGONO Marie Claire'], ['', 'ABOUBAKAR Ibrahim']]);
});
