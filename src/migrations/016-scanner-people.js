'use strict';
// The people each fingerprint scanner knows (its staff number and the name typed on it), as the
// scanner reports them. Used to find people registered on the scanner but not yet in the portal.
// Names and numbers only: fingerprints stay on the scanner.
module.exports = {
  version: 16,
  name: 'scanner_people',
  up(d) {
    d.exec(`
CREATE TABLE IF NOT EXISTS scan_device_users (
  device_id INTEGER NOT NULL REFERENCES scan_devices(id),
  pin TEXT NOT NULL,
  name TEXT,
  seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (device_id, pin)
);
`);
  },
};
