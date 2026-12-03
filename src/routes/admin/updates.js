'use strict';
// Administration > Updates: which version runs, what the automatic updater last did, and the
// "Check now" / "Install now" buttons. The updater (src/updater/launcher.js) does the work; this
// page only reads its status file and leaves it a request.
const fs = require('fs');
const express = require('express');
const auth = require('../../auth');
const db = require('../../db');
const home = require('../../updater/home');
const APP_VERSION = require('../../../package.json').version;

const r = express.Router();
// Installing updates is the technical manager's job, not the school administration's.
r.use('/admin/updates', auth.requireTechnical);

function installPaths() { return process.env.CSMA_HOME ? home.paths(process.env.CSMA_HOME) : null; }

r.get('/admin/updates', (req, res) => {
  const p = installPaths();
  const status = p ? (home.readJson(p.status, {}) || {}) : null;
  const requested = p ? fs.existsSync(p.request) : false;
  res.render('admin/updates', { title: req.t('updates.title'), version: APP_VERSION, installed: !!p, status, requested });
});

r.post('/admin/updates', (req, res) => {
  const p = installPaths();
  if (!p) return res.redirect('/admin/updates');
  const what = req.body.action === 'install' ? 'install' : 'check';
  fs.writeFileSync(p.request, what);
  db.audit({ entity: 'app', action: what === 'install' ? 'update_install_requested' : 'update_check_requested', userId: req.user.id });
  res.flash('ok', what === 'install' ? 'updates.installRequested' : 'updates.checkRequested');
  res.redirect('/admin/updates');
});

module.exports = r;
