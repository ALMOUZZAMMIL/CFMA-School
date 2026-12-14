'use strict';
// A class list (one student per line), pasted from Excel or read from a .csv/.txt file, turned
// into students enrolled in one class. "Check" only plans; "Import" applies the plan.
//
// Accepted lines (cells split by tab, ";" or ","):
//   Name                          -> a student number is given automatically (YYYY-0001 ...)
//   Number <tab> Name             -> or Name <tab> Number: the cell with digits is the number
//   With a header row (Matricule / Nom / Prénom ...), columns are found by their title, so a
//   school list with "N°", "Sexe", "Date de naissance" ... columns also works: only the number
//   and the name are kept (minimal data).
// Loading the same list again adds nothing: a student already in the class is skipped.

const MAX_LINES = 400;

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function splitLine(line) {
  if (line.includes('\t')) return line.split('\t');
  if (line.includes(';')) return line.split(';');
  if (line.includes(',')) return line.split(',');
  return [line];
}

function headerColumns(cells) {
  const h = cells.map(norm);
  const find = (re) => h.findIndex((x) => re.test(x));
  const number = find(/matricule|^n[°o]? ?mat|student.?(number|id)|^number$/);
  let surname = find(/^(noms?|surname|last ?name|family ?name)$/);
  const given = find(/^(prenoms?|first ?names?|given ?names?)$/);
  let name = find(/noms? et prenoms?|nom.?prenom|full ?name|^names?$|^eleves?$|^students?$/);
  if (name < 0 && surname >= 0) { name = surname; surname = -1; }
  if (name < 0 && given < 0) return null;
  return { number, name, given };
}

const isDate = (s) => /^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}$/.test(s);
const looksLikeNumber = (s) => /\d/.test(s) && /^[A-Za-z0-9/._-]{2,30}$/.test(s) && !/^\d{1,3}$/.test(s) && !isDate(s);

// A line with no separators, such as text copied from a PDF: "12  26A001  NGONO Marie  F  12/03/2014".
// Leading row number, a student number (a word with digits), dates and a final M/F are taken out.
function oneCell(text) {
  const words = text.split(' ');
  let number = '';
  if (/^\d{1,3}[.)]?$/.test(words[0]) && words.length > 1) words.shift();
  const k = words.findIndex(looksLikeNumber);
  if (k >= 0 && (k === 0 || k === words.length - 1)) number = words.splice(k, 1)[0];
  const kept = words.filter((w) => !isDate(w));
  while (kept.length > 1 && /^(m|f|masculin|feminin|féminin)$/i.test(kept[kept.length - 1])) kept.pop();
  return { number, name: kept.join(' ') };
}

function parse(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/)
    .map((raw, i) => ({ line: i + 1, cells: splitLine(raw).map(clean) })).filter((l) => l.cells.some(Boolean));
  // A title row (Matricule, Noms et prénoms...) may come after a few heading lines (school name,
  // class...): those lines are left out.
  let cols = null;
  let from = 0;
  for (let i = 0; i < Math.min(lines.length, 12); i++) {
    const filled = lines[i].cells.filter(Boolean);
    if (filled.length === 1) {
      if (/matricule|noms? et prenoms?|nom.{0,3}prenom/.test(norm(filled[0]))) { from = i + 1; break; }
      continue;
    }
    const h = headerColumns(lines[i].cells);
    if (h) { cols = h; from = i + 1; break; }
  }
  const rows = [];
  for (const { line, cells } of lines.slice(from)) {
    let number = '';
    let name = '';
    if (cols) {
      number = cols.number >= 0 ? cells[cols.number] || '' : '';
      name = clean([cells[cols.name], cols.given >= 0 ? cells[cols.given] : ''].filter(Boolean).join(' '));
    } else {
      const filled = cells.filter(Boolean);
      const num = filled.find(looksLikeNumber);
      if (num) number = num;
      // The name is the cell with the most letters (skips row numbers, dates, sex...).
      name = filled.filter((c) => c !== num).sort((a, b) => (b.match(/\p{L}/gu) || []).length - (a.match(/\p{L}/gu) || []).length)[0] || '';
      if (filled.length === 1) ({ number, name } = oneCell(filled[0]));
    }
    rows.push({ line, number: number.slice(0, 30), name: name.slice(0, 120) });
  }
  return rows;
}

// Work out what loading the list into the class would do. Nothing is written.
function plan(d, { classId, yearId, rows }) {
  const inYear = d.prepare(`SELECT e.student_id, c.id AS class_id, c.name AS class_name FROM enrollments e
    JOIN classes c ON c.id = e.class_id WHERE c.year_id = ?`).all(yearId);
  const classOf = new Map(inYear.map((x) => [x.student_id, x]));
  const namesHere = new Set(d.prepare(`SELECT st.full_name FROM students st JOIN enrollments e ON e.student_id = st.id
    WHERE e.class_id = ?`).all(classId).map((x) => norm(x.full_name)));
  const byNumber = d.prepare('SELECT * FROM students WHERE student_number = ?');
  const seenNumbers = new Set();
  const seenNames = new Set();
  return rows.map((r) => {
    const out = { ...r, status: 'add', student: null, other: null };
    if (!r.name || !/\p{L}/u.test(r.name)) return { ...out, status: 'noName' };
    const key = norm(r.name);
    if (r.number) {
      if (seenNumbers.has(r.number.toLowerCase())) return { ...out, status: 'twice' };
      seenNumbers.add(r.number.toLowerCase());
      const st = byNumber.get(r.number);
      if (st) {
        const cur = classOf.get(st.id);
        if (cur && cur.class_id === classId) return { ...out, status: 'already', student: st };
        if (cur) return { ...out, status: 'otherClass', student: st, other: cur.class_name };
        return { ...out, status: 'enrol', student: st };
      }
    } else if (namesHere.has(key)) return { ...out, status: 'already' };
    if (seenNames.has(key) && !r.number) return { ...out, status: 'twice' };
    seenNames.add(key);
    return out;
  });
}

function nextNumber(d, prefix) {
  const used = d.prepare('SELECT student_number FROM students WHERE student_number LIKE ?').all(`${prefix}-%`)
    .map((x) => Number(x.student_number.slice(prefix.length + 1))).filter(Number.isInteger);
  let n = used.length ? Math.max(...used) : 0;
  return () => {
    let s;
    do { n += 1; s = `${prefix}-${String(n).padStart(4, '0')}`; } while (d.prepare('SELECT 1 FROM students WHERE student_number = ?').get(s));
    return s;
  };
}

// Apply a plan: create the new students and enrol them (and those who had no class this year).
function apply(d, { classId, year, lines }) {
  const next = nextNumber(d, String(year.start_date).slice(0, 4));
  const made = { added: 0, enrolled: 0 };
  d.transaction(() => {
    for (const l of lines) {
      if (l.status === 'add') {
        const number = l.number || next();
        const id = Number(d.prepare('INSERT INTO students (student_number, full_name) VALUES (?, ?)').run(number, l.name).lastInsertRowid);
        d.prepare('INSERT INTO enrollments (student_id, class_id) VALUES (?, ?)').run(id, classId);
        l.number = number;
        made.added += 1;
      } else if (l.status === 'enrol') {
        d.prepare('INSERT INTO enrollments (student_id, class_id) VALUES (?, ?)').run(l.student.id, classId);
        made.enrolled += 1;
      }
    }
  })();
  return made;
}

module.exports = { parse, plan, apply, MAX_LINES };
