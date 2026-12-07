'use strict';
// Helpers shared by the administration screens. Moved unchanged from the former src/routes/admin.js.
const crypto = require('crypto');
const db = require('../../db');
const auth = require('../../auth');

const ROLES = ['admin', 'teacher', 'student', 'parent', 'bursar'];

// Which area of the portal (positions.js) each administration address belongs to, and the level
// needed to change something there (looking needs 'view'). First match wins.
const AREA_RULES = [
  [/^\/admin\/scanner\/office(\/|$)/, 'office', 'full'],
  [/^\/admin\/scanner\/(board|calendar|lessons|scans|corrections)(\/|$)/, 'scanner', 'approve'],
  [/^\/admin\/scanner(\/|$)/, 'scannerSetup', 'full'],
  [/^\/admin\/users(\/|$)/, 'accounts', 'full'],
  [/^\/admin\/requests(\/|$)/, 'requests', 'full'],
  [/^\/admin\/(students|guardians)(\/|$)/, 'students', 'full'],
  [/^\/admin\/(structure|classes|closures|sections|subjects|terms|years)(\/|$)/, 'structure', 'full'],
  [/^\/admin\/(timetable|assignments|slots|teachers)(\/|$)/, 'timetable', 'full'],
  [/^\/admin\/staff(\/|$)/, 'accounts', 'full'],
  [/^\/admin\/settings(\/|$)/, 'settings', 'full'],
  [/^\/admin\/outbox(\/|$)/, 'announcements', 'full'],
  [/^\/admin\/audit(\/|$)/, 'audit', 'view'],
];

// Server-side guard of every administration page: the person's position must open the area of
// that address (looking: view; sending a form: the area's level). Unknown addresses: Principal only.
function adminGuard(req, res, next) {
  if (!req.user) return res.redirect('/login');
  const positions = require('../../positions');
  const path = req.originalUrl.split('?')[0];
  if (path === '/admin' || path === '/admin/') return positions.hasAny(req.user) ? next() : auth.forbidden(req, res);
  if (/^\/admin\/updates(\/|$)/.test(path)) return next(); // checked by requireTechnical
  const rule = AREA_RULES.find(([re]) => re.test(path));
  const write = !['GET', 'HEAD'].includes(req.method);
  const ok = rule ? positions.can(req.user, rule[1], write ? rule[2] : 'view') : positions.can(req.user, 'settings', 'full');
  return ok ? next() : auth.forbidden(req, res);
}

function back(res, url, type, key) { res.flash(type, key); res.redirect(url); }

// Readable temporary passwords (no confusable characters), shown once to the admin.
function tempPassword() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(10);
  let s = '';
  for (const b of bytes) s += chars[b % chars.length];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

function createUser({ username, full_name, role, language, phone, email }, adminId) {
  const pw = tempPassword();
  const info = db.get().prepare(`INSERT INTO users (username, password_hash, full_name, role, language, phone, email, must_change_password)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)`).run(username, auth.hashPassword(pw), full_name, role, language, phone || null, email || null);
  const id = Number(info.lastInsertRowid);
  db.audit({ entity: 'user', entityId: id, action: 'create', userId: adminId, after: { username, full_name, role } });
  return { id, password: pw };
}

const PIN = /^[0-9]{1,9}$/; // fingerprint scanner staff number
const PHONE = /^[+\d][\d\s-]{5,20}$/;

// "Ngono Marie-Claire" -> "ngono.marie-claire", then ngono.marie-claire2... if taken.
function usernameFor(fullName, exceptId = 0) {
  const words = String(fullName).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9 -]/g, ' ').split(/\s+/).filter(Boolean);
  let base = (words.length > 1 ? `${words[0]}.${words[words.length - 1]}` : words[0] || 'enseignant').slice(0, 34);
  if (base.length < 3) base = `${base}.ens`;
  const taken = db.get().prepare('SELECT 1 FROM users WHERE username = ? AND id != ?');
  let name = base;
  for (let i = 2; taken.get(name, exceptId); i++) name = `${base}${i}`;
  return name;
}

function pinFree(pin, exceptId = 0) {
  return !db.get().prepare('SELECT 1 FROM users WHERE scanner_pin = ? AND id != ?').get(pin, exceptId);
}

function validUsername(u) { return /^[a-zA-Z0-9._-]{3,40}$/.test(u); }
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
function emailTaken(email, exceptId) {
  return !!(email && db.get().prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE AND id != ?').get(email, exceptId || 0));
}


module.exports = { adminGuard, AREA_RULES, ROLES, back, tempPassword, createUser, validUsername, EMAIL, emailTaken, usernameFor, pinFree, PIN, PHONE };
