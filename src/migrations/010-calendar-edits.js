'use strict';
// Migration 10: the administration can change or remove any event of the school calendar,
// including the ones that came from the school's calendar file.
//
// The calendar file can be imported again later (for example after a correction). So that a
// change made in the app is not undone by that, an imported event or holiday that was changed
// or removed in the app is remembered here, by its original dates and title, and the import
// skips it from then on.
module.exports = {
  version: 10,
  name: 'calendar_edits',
  up(d) {
    d.exec(`
CREATE TABLE IF NOT EXISTS import_skips (
  kind TEXT NOT NULL CHECK (kind IN ('event','closure')),
  key TEXT NOT NULL,                     -- event: start|end|French title; closure: start|end
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (kind, key)
);
`);
  },
};
