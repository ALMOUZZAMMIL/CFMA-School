'use strict';
// Migration 11: two kinds of administrator.
//
// The school's administration runs the school day to day (accounts, students, timetable,
// calendar, scanner...). The technical side (installing updates, the logo and colours) belongs
// to the person who installed and maintains the app: an administrator marked "technical
// manager". School administrators cannot change, reset or switch off a technical manager's
// account. The administrator created first (the one who installed the app) gets the mark.
module.exports = {
  version: 11,
  name: 'technical_manager',
  up(d) {
    d.exec(`
ALTER TABLE users ADD COLUMN is_technical INTEGER NOT NULL DEFAULT 0;
UPDATE users SET is_technical = 1 WHERE id = (SELECT MIN(id) FROM users WHERE role = 'admin' AND active = 1);
`);
  },
};
