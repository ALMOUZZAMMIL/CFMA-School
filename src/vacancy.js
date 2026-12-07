'use strict';
// The placeholder "teacher" that holds lessons nobody teaches yet (see migration 14).
// It is switched off, has an unknown password and no staff number: it can never sign in or
// scan. Every list of teachers leaves it out (users.is_vacancy = 1).
const crypto = require('crypto');

const USERNAME = 'a-attribuer.vacant';
const NAME = 'À attribuer · To be assigned';

function id(d) {
  const ex = d.prepare('SELECT id FROM users WHERE is_vacancy = 1 ORDER BY id LIMIT 1').get();
  if (ex) return ex.id;
  const auth = require('./auth');
  const pw = auth.hashPassword(crypto.randomBytes(24).toString('base64'));
  return Number(d.prepare("INSERT INTO users (username, password_hash, full_name, role, language, active, must_change_password, is_vacancy) VALUES (?, ?, ?, 'teacher', 'fr', 0, 1, 1)")
    .run(USERNAME, pw, NAME).lastInsertRowid);
}

// The vacancy account's id, or 0 when there is none yet (never creates it).
function find(d) {
  const r = d.prepare('SELECT id FROM users WHERE is_vacancy = 1 ORDER BY id LIMIT 1').get();
  return r ? r.id : 0;
}

module.exports = { id, find, NAME };
