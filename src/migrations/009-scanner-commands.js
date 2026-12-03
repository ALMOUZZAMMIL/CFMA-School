'use strict';
// Migration 9: instructions the portal sends to the fingerprint scanners.
//
// So that nobody has to type teachers into the scanner keypad, the portal puts each teacher
// (staff number and name) on every approved scanner itself, and can ask a scanner to take a
// teacher's fingerprint ("Enrol fingerprint" button). The scanner collects these instructions
// when it next checks in (every few seconds) and reports back whether each one worked.
// Fingerprints themselves still never leave the scanner.
module.exports = {
  version: 9,
  name: 'scanner_commands',
  up(d) {
    d.exec(`
CREATE TABLE IF NOT EXISTS scan_device_commands (
  id INTEGER PRIMARY KEY,
  device_id INTEGER NOT NULL REFERENCES scan_devices(id),
  user_id INTEGER REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('user','enroll')),
  command TEXT NOT NULL,                 -- exactly what is sent, without the "C:<id>:" prefix
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','sent','done','failed','replaced')),
  return_code INTEGER,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT,
  done_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_scan_cmd_device ON scan_device_commands(device_id, status);
CREATE INDEX IF NOT EXISTS ix_scan_cmd_user ON scan_device_commands(user_id, kind, id);
`);
  },
};
