'use strict';
// The SQLite database engine, using the one built into Node.js (node:sqlite).
//
// Why built in: an engine shipped as a separate npm package must be compiled for each computer,
// which fails on a Windows PC without Microsoft's C++ build tools and needs extra steps on a Mac.
// node:sqlite comes with Node.js itself, so `npm install` works the same on Windows, macOS and
// Linux with nothing to compile.
//
// This file gives the rest of the app the small, familiar interface it uses:
//   const d = new Database(file, { readonly, fileMustExist });
//   d.prepare(sql).get(...) / .all(...) / .run(...)   d.exec(sql)
//   d.transaction(fn)(...args)                          d.pragma('x = y') / d.pragma('x', { simple: true })
//   d.close()                                           d.open, d.name, d.inTransaction
const fs = require('fs');

// Node.js 22 prints "SQLite is an experimental feature" the first time the module loads (newer
// versions call it a release candidate). The API used here is the settled part, so that one
// notice is not shown; every other warning is printed as usual.
const emitWarning = process.emitWarning;
process.emitWarning = function filtered(warning, ...rest) {
  const text = typeof warning === 'string' ? warning : warning && warning.message;
  if (/SQLite is an experimental feature/.test(String(text))) return;
  return emitWarning.call(process, warning, ...rest);
};

let sqlite;
try {
  sqlite = require('node:sqlite');
} catch {
  throw new Error(`This app needs Node.js 22.15 or newer (this computer has ${process.version}). Install the current LTS version from https://nodejs.org and try again.`);
}

// Rows from node:sqlite have no prototype; give the app ordinary objects.
const plain = (row) => (row ? { ...row } : row);

class Statement {
  constructor(stmt) { this.stmt = stmt; }
  get(...params) { return plain(this.stmt.get(...params)); }
  all(...params) { return this.stmt.all(...params).map(plain); }
  run(...params) {
    const r = this.stmt.run(...params);
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }
  *iterate(...params) { for (const row of this.stmt.iterate(...params)) yield plain(row); }
}

class Database {
  constructor(file, { readonly = false, fileMustExist = false } = {}) {
    if ((fileMustExist || readonly) && file !== ':memory:' && !fs.existsSync(file)) {
      const err = new Error(`unable to open database file: ${file}`);
      err.code = 'SQLITE_CANTOPEN';
      throw err;
    }
    this.name = file;
    this.readonly = readonly;
    this.memory = file === ':memory:';
    // Foreign keys stay off unless the app turns them on (db.js does), as in plain SQLite.
    this.db = new sqlite.DatabaseSync(file, { readOnly: readonly, enableForeignKeyConstraints: false });
    this.open = true;
    this.depth = 0;
    // Wait up to 5 seconds for a lock held by another connection (backup, script) before failing.
    this.db.exec('PRAGMA busy_timeout = 5000');
  }

  get inTransaction() { return this.depth > 0; }

  prepare(sql) {
    const stmt = this.db.prepare(sql);
    // An object of named values may carry extra fields the query does not use.
    stmt.setAllowUnknownNamedParameters(true);
    return new Statement(stmt);
  }

  exec(sql) { this.db.exec(sql); return this; }

  pragma(source, { simple = false } = {}) {
    const stmt = this.db.prepare(`PRAGMA ${source}`);
    if (simple) {
      const row = stmt.get();
      return row ? Object.values(row)[0] : undefined;
    }
    return stmt.all().map(plain);
  }

  // Wraps fn so that it runs inside a transaction: committed if fn returns, rolled back if it
  // throws. Nested calls use savepoints, so an inner failure only undoes the inner part.
  transaction(fn) {
    const self = this;
    return function transaction(...args) {
      const nested = self.depth > 0;
      const savepoint = `sp_${self.depth}`;
      self.db.exec(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN');
      self.depth++;
      let result;
      try {
        result = fn.apply(this, args);
      } catch (err) {
        self.depth--;
        try {
          self.db.exec(nested ? `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}` : 'ROLLBACK');
        } catch { /* SQLite already rolled back */ }
        throw err;
      }
      self.depth--;
      self.db.exec(nested ? `RELEASE ${savepoint}` : 'COMMIT');
      return result;
    };
  }

  close() {
    if (this.open) { this.db.close(); this.open = false; }
    return this;
  }
}

module.exports = Database;
