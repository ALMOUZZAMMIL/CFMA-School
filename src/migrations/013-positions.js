'use strict';
// Migration 13: school positions (Principal, Vice-principal, Director of studies...).
//
// position: what the person does in the administration (see src/positions.js for what each
// position may do). position_section_id: the section a Vice-principal or a Head of industrial
// works is limited to. Existing administrators get no position, which means Principal: nothing
// changes for a school until it sets positions.
module.exports = {
  version: 13,
  name: 'positions',
  up(d) {
    d.exec(`
ALTER TABLE users ADD COLUMN position TEXT;
ALTER TABLE users ADD COLUMN position_section_id INTEGER REFERENCES sections(id) ON DELETE SET NULL;
`);
  },
};
