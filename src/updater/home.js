'use strict';
// The folder layout of an installed school copy (the "install folder"):
//
//   <install folder>/
//     install.json        written once by the installer (marks the folder as an installation)
//     .env                the school's own settings (port, language...), never replaced by updates
//     current.json        which version runs now, and the one before it (for rollback)
//     service.js          the small program the computer starts at boot (keeps the app running)
//     versions/<x.y.z>/   each installed version of the app, complete and ready to run
//     data/school.db      the school's database: updates never replace it
//     backups/            verified copies of the database, including one before every update
//     downloads/          release files while they are being checked
//     logs/school.log     what the app and the updater did (newest at the end)
//     update-status.json  what the updater last did, shown to the administrator in the app
//     update-request      created by the "Check now / Install now" button; read by the updater
//
// Code and data are kept apart, so an update only ever adds a new folder under versions/ and
// the school's data stays where it is.
const fs = require('fs');
const path = require('path');

function paths(home) {
  const h = path.resolve(home);
  return {
    home: h,
    install: path.join(h, 'install.json'),
    env: path.join(h, '.env'),
    current: path.join(h, 'current.json'),
    service: path.join(h, 'service.js'),
    versions: path.join(h, 'versions'),
    data: path.join(h, 'data'),
    database: path.join(h, 'data', 'school.db'),
    backups: path.join(h, 'backups'),
    downloads: path.join(h, 'downloads'),
    logs: path.join(h, 'logs'),
    log: path.join(h, 'logs', 'school.log'),
    status: path.join(h, 'update-status.json'),
    request: path.join(h, 'update-request'),
    versionDir: (v) => path.join(h, 'versions', v),
  };
}

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

// Writes to a temporary file first, then renames it over the old one, so a power cut never
// leaves a half-written file behind.
function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

// Reads KEY=VALUE lines (the same simple format as src/env.js).
function parseEnv(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

function readEnv(file) {
  try { return parseEnv(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

// If this copy of the app sits inside an install folder (<home>/versions/<x.y.z>/), returns that
// install folder; otherwise null (a developer's copy, or a server set up by hand).
function homeOfApp(appDir) {
  const versionsDir = path.dirname(path.resolve(appDir));
  if (path.basename(versionsDir) !== 'versions') return null;
  const home = path.dirname(versionsDir);
  return fs.existsSync(path.join(home, 'install.json')) ? home : null;
}

module.exports = { paths, readJson, writeJson, parseEnv, readEnv, homeOfApp };
