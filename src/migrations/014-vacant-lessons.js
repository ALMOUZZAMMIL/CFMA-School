'use strict';
// Migration 14: lessons that have no teacher yet.
//
// The school's timetable lists lessons (EPS, Lecture, génie civil workshops...) before a teacher
// is chosen. Such lessons belong to one placeholder account, "To be assigned", marked with
// is_vacancy = 1. It can never sign in or scan, and it is left out of every list of teachers.
// Administration > Teachers > Lessons without a teacher gives each of those lessons a teacher.
module.exports = {
  version: 14,
  name: 'vacant-lessons',
  up(d) {
    d.exec('ALTER TABLE users ADD COLUMN is_vacancy INTEGER NOT NULL DEFAULT 0;');
  },
};
