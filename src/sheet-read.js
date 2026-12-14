'use strict';
// Reads a spreadsheet file into plain text, one row per line and cells separated by tabs, the
// same as copying the cells from Excel. No extra package is needed:
//   .xlsx  (Excel 2007 and later): a zip of XML files, read with Node's own zlib
//   .xls   (Excel 97-2003): the older binary format (compound file + BIFF8 records)
//   .csv / .txt: text in UTF-8 or in the Windows encoding Excel uses for French
// Only the first sheet is read. Dates are written as dd/mm/yyyy.

const zlib = require('zlib');

class SheetError extends Error {}
const fail = (key) => { throw new SheetError(key); };

/* ---------- helpers ---------- */
const XML_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return XML_ENT[e] !== undefined ? XML_ENT[e] : m;
});
const attr = (tag, name) => { const m = new RegExp(`\\b${name}="([^"]*)"`).exec(tag); return m ? unxml(m[1]) : null; };

function dateText(serial) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(serial * 86400000));
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}
const numText = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1e6) / 1e6));
const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
function isDateFormat(id, code) {
  if (BUILTIN_DATE.has(id)) return true;
  if (!code) return false;
  const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  return /[dy]/i.test(bare) && !/[#0?]/.test(bare.replace(/[dmyhs:/\-. ]/gi, ''));
}

function toLines(rows) {
  return rows.filter(Boolean).map((cells) => {
    const out = Array.from(cells, (c) => (c == null ? '' : String(c).replace(/[\t\r\n]+/g, ' ').trim()));
    while (out.length && !out[out.length - 1]) out.pop();
    return out.join('\t');
  }).filter((l) => l.trim()).join('\n');
}

/* ---------- zip (for .xlsx) ---------- */
function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) fail('sheet.bad');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) fail('sheet.bad');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    files.set(name, () => {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      if (method === 0) return data;
      if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: 64 * 1024 * 1024 });
      return fail('sheet.bad');
    });
  }
  return { get: (name) => { const f = files.get(name); return f ? f().toString('utf8') : null; } };
}

function readXlsx(buf) {
  const zip = unzip(buf);
  const wb = zip.get('xl/workbook.xml');
  if (!wb) fail('sheet.bad');
  const firstSheet = /<(?:\w+:)?sheet\b[^>]*>/.exec(wb);
  const rid = firstSheet && (attr(firstSheet[0], 'r:id') || attr(firstSheet[0], '\\w+:id'));
  let target = 'worksheets/sheet1.xml';
  const rels = zip.get('xl/_rels/workbook.xml.rels') || '';
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) if (attr(m[0], 'Id') === rid) target = attr(m[0], 'Target');
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  const sheet = zip.get(path);
  if (sheet == null) fail('sheet.bad');

  const shared = [];
  for (const si of (zip.get('xl/sharedStrings.xml') || '').matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    shared.push(Array.from(si[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g), (t) => unxml(t[1])).join(''));
  }
  // Which cell styles are dates.
  const styles = zip.get('xl/styles.xml') || '';
  const custom = new Map();
  for (const m of styles.matchAll(/<numFmt\b[^>]*>/g)) custom.set(Number(attr(m[0], 'numFmtId')), attr(m[0], 'formatCode'));
  const xfs = (/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles) || [, ''])[1];
  const dateStyle = Array.from(xfs.matchAll(/<xf\b[^>]*>/g), (m) => { const id = Number(attr(m[0], 'numFmtId') || 0); return isDateFormat(id, custom.get(id)); });

  const rows = [];
  for (const rm of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(rm[1], 'r')) || rows.length + 1;
    const cells = [];
    for (const cm of (rm[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(cm[1], 'r');
      let col = cells.length;
      if (ref) { col = 0; for (const ch of ref.replace(/\d+$/, '')) col = col * 26 + (ch.charCodeAt(0) - 64); col -= 1; }
      const type = attr(cm[1], 't');
      const body = cm[2] || '';
      const v = (/<v>([\s\S]*?)<\/v>/.exec(body) || [])[1];
      let val = '';
      if (type === 's') val = shared[Number(v)] || '';
      else if (type === 'inlineStr') val = Array.from(body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g), (t) => unxml(t[1])).join('');
      else if (type === 'str' || type === 'e') val = v != null ? unxml(v) : '';
      else if (type === 'b') val = v === '1' ? 'VRAI' : 'FAUX';
      else if (v != null) { const n = Number(v); val = Number.isFinite(n) ? (dateStyle[Number(attr(cm[1], 's') || 0)] ? dateText(n) : numText(n)) : unxml(v); }
      cells[col] = val;
    }
    rows[r - 1] = cells;
  }
  return toLines(rows);
}

/* ---------- compound file + BIFF8 (for .xls) ---------- */
function readCfbStream(buf, wanted) {
  if (buf.length < 512 || buf.readUInt32LE(0) !== 0xe011cfd0 || buf.readUInt32LE(4) !== 0xe11ab1a1) fail('sheet.bad');
  const secSize = 1 << buf.readUInt16LE(0x1e);
  const miniSize = 1 << buf.readUInt16LE(0x20);
  const cutoff = buf.readUInt32LE(0x38);
  const sec = (id) => buf.subarray(512 + id * secSize, 512 + (id + 1) * secSize);
  const difat = [];
  for (let i = 0; i < 109; i++) difat.push(buf.readInt32LE(0x4c + i * 4));
  let d = buf.readInt32LE(0x44);
  for (let guard = 0; d >= 0 && guard < 10000; guard++) {
    const s = sec(d);
    for (let i = 0; i < secSize / 4 - 1; i++) difat.push(s.readInt32LE(i * 4));
    d = s.readInt32LE(secSize - 4);
  }
  const fat = [];
  for (const id of difat) if (id >= 0) { const s = sec(id); for (let i = 0; i < secSize / 4; i++) fat.push(s.readInt32LE(i * 4)); }
  const chain = (start, table) => { const out = []; for (let id = start; id >= 0 && out.length <= table.length; id = table[id]) out.push(id); return out; };
  const read = (start, size) => Buffer.concat(chain(start, fat).map(sec)).subarray(0, size);
  const dir = read(buf.readInt32LE(0x30), Infinity);
  const entries = [];
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const len = dir.readUInt16LE(o + 0x40);
    entries.push({ name: dir.toString('utf16le', o, o + Math.max(0, len - 2)), type: dir[o + 0x42], start: dir.readInt32LE(o + 0x74), size: dir.readUInt32LE(o + 0x78) });
  }
  const e = entries.find((x) => x.type === 2 && wanted.includes(x.name));
  if (!e) fail('sheet.bad');
  if (e.size >= cutoff) return read(e.start, e.size);
  const root = entries[0];
  const miniStream = read(root.start, root.size);
  const miniFat = [];
  const mf = read(buf.readInt32LE(0x3c), Infinity);
  for (let i = 0; i + 4 <= mf.length; i += 4) miniFat.push(mf.readInt32LE(i));
  return Buffer.concat(chain(e.start, miniFat).map((id) => miniStream.subarray(id * miniSize, (id + 1) * miniSize))).subarray(0, e.size);
}

function readXls(buf) {
  const wb = readCfbStream(buf, ['Workbook', 'Book']);
  const recs = [];
  for (let p = 0; p + 4 <= wb.length;) {
    const type = wb.readUInt16LE(p); const len = wb.readUInt16LE(p + 2);
    recs.push({ type, pos: p, data: wb.subarray(p + 4, p + 4 + len) });
    p += 4 + len;
  }
  // A string that may run on into CONTINUE records (each restarts with an option byte).
  function reader(segments) {
    let s = 0; let o = 0;
    const need = () => { while (s < segments.length && o >= segments[s].length) { s++; o = 0; } if (s >= segments.length) fail('sheet.bad'); };
    const u8 = () => { need(); return segments[s][o++]; };
    const u16 = () => u8() | (u8() << 8);
    const u32 = () => (u16() + u16() * 65536);
    const skip = (n) => { for (let i = 0; i < n; i++) u8(); };
    function str(cch, high) {
      let out = '';
      for (let i = 0; i < cch; i++) {
        if (o >= segments[s].length) { s++; o = 0; need(); high = segments[s][o++] & 1; }
        out += String.fromCharCode(high ? u16() : u8());
      }
      return out;
    }
    function xlString(cch16 = true) {
      const cch = cch16 ? u16() : u8();
      const flags = u8();
      const runs = flags & 8 ? u16() : 0;
      const ext = flags & 4 ? u32() : 0;
      const text = str(cch, flags & 1);
      skip(runs * 4 + ext);
      return text;
    }
    return { u32, xlString };
  }
  const sst = [];
  const iSst = recs.findIndex((r) => r.type === 0x00fc);
  if (iSst >= 0) {
    const segs = [recs[iSst].data];
    for (let i = iSst + 1; i < recs.length && recs[i].type === 0x003c; i++) segs.push(recs[i].data);
    const rd = reader(segs);
    rd.u32(); const unique = rd.u32();
    for (let i = 0; i < unique; i++) { try { sst.push(rd.xlString()); } catch { break; } }
  }
  // Date styles.
  const formats = new Map();
  const xfFormat = [];
  for (const r of recs) {
    if (r.type === 0x041e) { try { formats.set(r.data.readUInt16LE(0), reader([r.data.subarray(2)]).xlString()); } catch { /* ignore */ } }
    if (r.type === 0x00e0) xfFormat.push(r.data.readUInt16LE(2));
  }
  const isDate = (xf) => { const id = xfFormat[xf]; return id != null && isDateFormat(id, formats.get(id)); };
  const rk = (v) => {
    let n;
    if (v & 2) n = v >> 2;
    else { const b = Buffer.alloc(8); b.writeUInt32LE((v & 0xfffffffc) >>> 0, 4); n = b.readDoubleLE(0); }
    return v & 1 ? n / 100 : n;
  };
  const sheetPos = (recs.find((r) => r.type === 0x0085) || {}).data;
  if (!sheetPos) fail('sheet.bad');
  const start = sheetPos.readUInt32LE(0);
  let i = recs.findIndex((r) => r.pos === start);
  if (i < 0) fail('sheet.bad');
  const rows = [];
  const put = (row, col, val) => { (rows[row] = rows[row] || [])[col] = val; };
  const num = (xf, n) => (isDate(xf) ? dateText(n) : numText(n));
  let pendingFormula = null;
  for (i += 1; i < recs.length && recs[i].type !== 0x000a; i++) {
    const { type, data: d } = recs[i];
    if (d.length < 6 && type !== 0x0207) continue;
    if (type === 0x00fd) put(d.readUInt16LE(0), d.readUInt16LE(2), sst[d.readUInt32LE(6)] || '');
    else if (type === 0x0204) put(d.readUInt16LE(0), d.readUInt16LE(2), reader([d.subarray(6)]).xlString());
    else if (type === 0x0203) put(d.readUInt16LE(0), d.readUInt16LE(2), num(d.readUInt16LE(4), d.readDoubleLE(6)));
    else if (type === 0x027e) put(d.readUInt16LE(0), d.readUInt16LE(2), num(d.readUInt16LE(4), rk(d.readInt32LE(6))));
    else if (type === 0x00bd) {
      const row = d.readUInt16LE(0); const first = d.readUInt16LE(2);
      for (let k = 0; 4 + k * 6 + 6 <= d.length - 2; k++) put(row, first + k, num(d.readUInt16LE(4 + k * 6), rk(d.readInt32LE(6 + k * 6))));
    } else if (type === 0x0006) {
      const row = d.readUInt16LE(0); const col = d.readUInt16LE(2);
      if (d.readUInt16LE(12) === 0xffff) { if (d[6] === 0) pendingFormula = { row, col }; else if (d[6] === 1) put(row, col, d[8] ? 'VRAI' : 'FAUX'); } else put(row, col, num(d.readUInt16LE(4), d.readDoubleLE(6)));
    } else if (type === 0x0207 && pendingFormula) { put(pendingFormula.row, pendingFormula.col, reader([d]).xlString()); pendingFormula = null; }
  }
  return toLines(rows);
}

/* ---------- text ---------- */
function readText(buf) {
  let b = buf;
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le');
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) b = b.subarray(3);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}

const MAX_BYTES = 5 * 1024 * 1024;

// name: the file's name (for its extension). Returns the text, or throws SheetError(key).
function read(buf, name) {
  if (!buf || !buf.length) fail('sheet.empty');
  if (buf.length > MAX_BYTES) fail('sheet.tooBig');
  const ext = (/\.([a-z0-9]+)$/i.exec(String(name || '')) || [, ''])[1].toLowerCase();
  const zipSig = buf.readUInt32LE(0) === 0x04034b50;
  const cfbSig = buf.length >= 8 && buf.readUInt32LE(0) === 0xe011cfd0;
  if (ext === 'pdf' || buf.subarray(0, 5).toString('latin1') === '%PDF-') fail('sheet.pdf');
  if (['ods', 'numbers', 'doc', 'docx'].includes(ext)) fail('sheet.unsupported');
  try {
    if (zipSig) return readXlsx(buf);
    if (cfbSig) return readXls(buf);
  } catch (e) {
    if (e instanceof SheetError) throw e;
    fail('sheet.bad');
  }
  if (['xlsx', 'xls', 'xlsm'].includes(ext)) fail('sheet.bad');
  if (buf.subarray(0, 4096).includes(0)) fail('sheet.unsupported');
  return readText(buf);
}

module.exports = { read, SheetError, MAX_BYTES };
