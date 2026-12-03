'use strict';
// Loads .env (simple KEY=VALUE lines, no extra dependency). Values already set in the
// environment win. Used by the server and by every command-line script, so they all see the
// same database and the same NODE_ENV.
//
// In a school installation (the app sits in <install folder>/versions/<x.y.z>/), the school's
// settings are in <install folder>/.env and its data in <install folder>/data, outside the
// version folder, so updates never touch them. The commands below then use those too.
const fs = require('fs');
const path = require('path');
const home = require('./updater/home');

const appDir = path.join(__dirname, '..');
const installHome = process.env.CSMA_HOME || home.homeOfApp(appDir);

function load(file) {
  if (!fs.existsSync(file)) return;
  const values = home.parseEnv(fs.readFileSync(file, 'utf8'));
  for (const [k, v] of Object.entries(values)) if (process.env[k] === undefined) process.env[k] = v;
}

if (installHome) {
  const p = home.paths(installHome);
  process.env.CSMA_HOME = p.home;
  load(p.env);
  if (process.env.DATABASE_FILE === undefined) process.env.DATABASE_FILE = p.database;
  if (process.env.BACKUP_DIR === undefined) process.env.BACKUP_DIR = p.backups;
} else {
  load(path.join(appDir, '.env'));
}
