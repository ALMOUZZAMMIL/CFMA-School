'use strict';
// A small reader and writer for .tar.gz archives (the "ustar" format with "pax" long names),
// using only what is built into Node.js. Each release of the app is one such archive.
//
// Why not the computer's own "tar" program: older Windows computers do not have one, and the
// updater must work the same on Windows, macOS and Linux with nothing extra installed.
//
// Only ordinary files and folders are accepted. An archive entry that would land outside the
// target folder (an absolute path, "..", a drive letter) or any other kind of entry (a link, a
// device) is refused and nothing is kept, so a damaged or tampered archive cannot write elsewhere
// on the computer.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BLOCK = 512;

function octal(buf, off, len) {
  const s = buf.toString('ascii', off, off + len).replace(/\0.*$/s, '').trim();
  return s ? parseInt(s, 8) : 0;
}

function cstring(buf, off, len) {
  return buf.toString('utf8', off, off + len).replace(/\0.*$/s, '');
}

function checksumOf(header) {
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) sum += (i >= 148 && i < 156) ? 32 : header[i];
  return sum;
}

// "a/b/c.js" stays as is; anything that could escape the target folder is refused.
function safeRelative(name) {
  const clean = name.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+$/, '');
  if (!clean || clean === '.') return null;
  const parts = clean.split('/');
  if (clean.startsWith('/') || /^[a-zA-Z]:/.test(clean) || parts.some((p) => p === '..' || p === '' || p.includes('\0'))) {
    throw new Error(`unsafe path in archive: ${name}`);
  }
  return parts.join('/');
}

function parsePax(data) {
  const out = {};
  let i = 0;
  while (i < data.length) {
    const sp = data.indexOf(0x20, i);
    if (sp < 0) break;
    const len = parseInt(data.toString('ascii', i, sp), 10);
    if (!(len > 0)) break;
    const rec = data.toString('utf8', sp + 1, i + len - 1);
    const eq = rec.indexOf('=');
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1);
    i += len;
  }
  return out;
}

// Returns [{ name, type: 'file' | 'dir', data?, mode }] from an uncompressed tar buffer.
function list(tarBuf) {
  const entries = [];
  let off = 0;
  let pax = {};
  while (off + BLOCK <= tarBuf.length) {
    const h = tarBuf.subarray(off, off + BLOCK);
    if (h.every((b) => b === 0)) break; // end of archive
    if (octal(h, 148, 8) !== checksumOf(h)) throw new Error('the archive is damaged (header checksum)');
    const size = octal(h, 124, 12);
    const type = String.fromCharCode(h[156] || 48);
    const prefix = h.toString('ascii', 257, 263) === 'ustar\0' || h.toString('ascii', 257, 262) === 'ustar' ? cstring(h, 345, 155) : '';
    let name = prefix ? `${prefix}/${cstring(h, 0, 100)}` : cstring(h, 0, 100);
    const mode = octal(h, 100, 8);
    const dataStart = off + BLOCK;
    if (dataStart + size > tarBuf.length) throw new Error('the archive is incomplete');
    const data = tarBuf.subarray(dataStart, dataStart + size);
    off = dataStart + Math.ceil(size / BLOCK) * BLOCK;

    if (type === 'x') { pax = parsePax(data); continue; }
    if (type === 'g') continue; // global header: nothing we need
    if (pax.path) name = pax.path;
    pax = {};
    const rel = safeRelative(name);
    if (type === '0' || type === '\0' || type === '7') {
      if (!rel) throw new Error('a file in the archive has no name');
      entries.push({ name: rel, type: 'file', data, mode });
    } else if (type === '5') {
      if (rel) entries.push({ name: rel, type: 'dir', mode });
    } else {
      throw new Error(`the archive holds an entry type that is not allowed (${JSON.stringify(type)}): ${name}`);
    }
  }
  return entries;
}

// Writes every entry under `dest` (which must not exist yet). On any error the half-written
// folder is removed.
function extract(tgzBuf, dest) {
  const entries = list(zlib.gunzipSync(tgzBuf));
  if (fs.existsSync(dest)) throw new Error(`the target folder already exists: ${dest}`);
  const root = path.resolve(dest);
  try {
    fs.mkdirSync(root, { recursive: true });
    for (const e of entries) {
      const target = path.resolve(root, ...e.name.split('/'));
      if (target !== root && !target.startsWith(root + path.sep)) throw new Error(`unsafe path in archive: ${e.name}`);
      if (e.type === 'dir') { fs.mkdirSync(target, { recursive: true }); continue; }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, e.data, { mode: (e.mode & 0o111) ? 0o755 : 0o644 });
    }
  } catch (err) {
    fs.rmSync(root, { recursive: true, force: true });
    throw err;
  }
  return entries.length;
}

function header(name, { size = 0, type = '0', mode = 0o644, mtime = 0 } = {}) {
  const h = Buffer.alloc(BLOCK);
  const put = (str, off, len) => h.write(str, off, Math.min(len, Buffer.byteLength(str)), 'utf8');
  const num = (n, off, len) => put(n.toString(8).padStart(len - 1, '0') + '\0', off, len);
  put(name, 0, 100);
  num(mode, 100, 8); num(0, 108, 8); num(0, 116, 8);
  num(size, 124, 12); num(mtime, 136, 12);
  h[156] = type.charCodeAt(0);
  put('ustar\0', 257, 6); put('00', 263, 2);
  put(String(checksumOf(h).toString(8)).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}

function paxRecord(key, value) {
  const body = ` ${key}=${value}\n`;
  let len = Buffer.byteLength(body) + 1;
  while (String(len).length + Buffer.byteLength(body) !== len) len = String(len).length + Buffer.byteLength(body);
  return Buffer.from(`${len}${body}`, 'utf8');
}

function pad(buf) {
  const rest = buf.length % BLOCK;
  return rest ? Buffer.concat([buf, Buffer.alloc(BLOCK - rest)]) : buf;
}

// Builds a .tar.gz from [{ name, data }] (files) and [{ name, type: 'dir' }] (folders).
// Times are fixed at 0 so the same files always give the same archive.
function pack(entries) {
  const parts = [];
  for (const e of entries) {
    const rel = safeRelative(e.name);
    const isDir = e.type === 'dir';
    const name = isDir ? `${rel}/` : rel;
    let short = name;
    if (Buffer.byteLength(name) > 100 || /[^\x20-\x7e]/.test(name)) {
      const rec = paxRecord('path', name);
      parts.push(header('PaxHeader', { size: rec.length, type: 'x' }), pad(rec));
      short = name.slice(-99).replace(/^[^/]*\//, '') || 'long-name';
    }
    const data = isDir ? Buffer.alloc(0) : Buffer.from(e.data);
    parts.push(header(short, { size: data.length, type: isDir ? '5' : '0', mode: isDir ? 0o755 : (e.mode || 0o644) }));
    if (data.length) parts.push(pad(data));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return zlib.gzipSync(Buffer.concat(parts), { level: 9 });
}

module.exports = { pack, extract, list, safeRelative };
