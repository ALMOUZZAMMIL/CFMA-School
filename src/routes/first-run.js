'use strict';
// First start of a new installation: there is no account yet. The person at the school
// computer itself (and only there) creates the first administrator account in the app window.
// From any other computer, and as soon as one account exists, these pages do not exist.
const express = require('express');
const db = require('../db');
const auth = require('../auth');
const { str } = require('../util');

const r = express.Router();
const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function noAccounts() { return db.get().prepare('SELECT COUNT(*) n FROM users').get().n === 0; }
// The address of the connection itself (never a forwarded header, which a visitor could fake).
function fromThisComputer(req) { return LOCAL.has(req.socket.remoteAddress); }
function available(req) { return fromThisComputer(req) && noAccounts(); }

// While there is no account, the home and sign-in pages lead the local person to the form.
r.get(['/', '/login'], (req, res, next) => (available(req) ? res.redirect('/first-run') : next()));

r.get('/first-run', (req, res, next) => {
  if (!available(req)) return next();
  res.render('first-run', { title: req.t('firstRun.title'), errors: [], values: {} });
});

r.post('/first-run', (req, res, next) => {
  if (!available(req)) return next();
  const t = req.t;
  const values = { username: str(req.body.username, 40).toLowerCase(), full_name: str(req.body.full_name, 120) };
  const pw = String(req.body.password || '').slice(0, 200);
  const errors = [];
  if (!/^[a-z0-9._-]{3,40}$/.test(values.username)) errors.push(t('admin.usernameFormat'));
  if (values.full_name.length < 2) errors.push(t('firstRun.nameNeeded'));
  if (pw.length < 8) errors.push(t('auth.tooShort'));
  if (pw !== String(req.body.confirm || '')) errors.push(t('auth.mismatch'));
  if (errors.length) return res.status(400).render('first-run', { title: t('firstRun.title'), errors, values });
  let id;
  db.get().transaction(() => {
    if (!noAccounts()) return; // someone was faster: never a second "first" account
    id = db.get().prepare("INSERT INTO users (username, password_hash, full_name, role, language, must_change_password, is_technical) VALUES (?, ?, ?, 'admin', ?, 0, 1)")
      .run(values.username, auth.hashPassword(pw), values.full_name, res.locals.lang).lastInsertRowid;
  })();
  if (!id) return res.redirect('/login');
  db.audit({ entity: 'user', entityId: id, action: 'create', userId: id, after: { username: values.username, role: 'admin', via: 'first-run' } });
  const s = auth.createSession(id);
  auth.setSessionCookie(res, s.token, s.maxAgeSeconds);
  res.redirect('/admin/settings');
});

module.exports = r;
