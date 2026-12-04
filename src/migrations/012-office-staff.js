'use strict';
// Migration 12: administration office attendance on the fingerprint scanner.
//
// Administrators and the bursar always count as administration office staff. A teacher who
// also works in the office (for example a dean who teaches a few classes) is marked here: their
// scans still make their lessons as before, and their arrival and departure at the office are
// counted separately (Office attendance). Office days never count as teaching hours.
module.exports = {
  version: 12,
  name: 'office_staff',
  up(d) {
    d.exec('ALTER TABLE users ADD COLUMN office_staff INTEGER NOT NULL DEFAULT 0;');
  },
};
