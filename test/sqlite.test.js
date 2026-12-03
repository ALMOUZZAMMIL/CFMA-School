'use strict';
// The database engine built into Node.js (src/sqlite.js): the behaviour the app relies on.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('../src/sqlite');

const mem = () => new Database(':memory:').exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT UNIQUE)');

test('rows are ordinary objects; get returns undefined when nothing matches', () => {
  const d = mem();
  const r = d.prepare('INSERT INTO t (v) VALUES (?)').run('a');
  assert.deepStrictEqual(r, { changes: 1, lastInsertRowid: 1 });
  assert.deepStrictEqual(d.prepare('SELECT * FROM t').get(), { id: 1, v: 'a' });
  assert.deepStrictEqual(d.prepare('SELECT * FROM t').all(), [{ id: 1, v: 'a' }]);
  assert.strictEqual(d.prepare('SELECT * FROM t WHERE id = 99').get(), undefined);
  assert.deepStrictEqual(d.prepare('SELECT * FROM t WHERE v = @v').get({ v: 'a', unused: 1 }), { id: 1, v: 'a' });
});

test('a transaction commits, or rolls back everything when it throws; nested ones use savepoints', () => {
  const d = mem();
  const add = d.prepare('INSERT INTO t (v) VALUES (?)');
  d.transaction(() => { add.run('a'); add.run('b'); })();
  assert.throws(() => d.transaction(() => { add.run('c'); add.run('a'); })(), /UNIQUE/);
  assert.strictEqual(d.prepare('SELECT COUNT(*) n FROM t').get().n, 2);
  d.transaction(() => {
    add.run('d');
    assert.throws(() => d.transaction(() => { add.run('e'); throw new Error('inner'); })(), /inner/);
    assert.strictEqual(d.inTransaction, true);
  })();
  assert.deepStrictEqual(d.prepare('SELECT v FROM t ORDER BY v').all().map((r) => r.v), ['a', 'b', 'd']);
  assert.strictEqual(d.inTransaction, false);
});

test('pragma, read-only files and missing files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite-'));
  const file = path.join(dir, 'x.db');
  const d = new Database(file);
  assert.strictEqual(d.pragma('foreign_keys', { simple: true }), 0);
  d.pragma('foreign_keys = ON');
  assert.strictEqual(d.pragma('foreign_keys', { simple: true }), 1);
  d.exec('CREATE TABLE a (x)');
  d.close();
  assert.strictEqual(d.open, false);
  const ro = new Database(file, { readonly: true });
  assert.strictEqual(ro.pragma('integrity_check', { simple: true }), 'ok');
  assert.throws(() => ro.exec('INSERT INTO a VALUES (1)'), /readonly|read-only/i);
  ro.close();
  assert.throws(() => new Database(path.join(dir, 'missing.db'), { fileMustExist: true }), /unable to open/);
  fs.rmSync(dir, { recursive: true, force: true });
});
