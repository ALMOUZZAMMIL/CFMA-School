'use strict';
// Migration 15: administration staff (Administration > Administration staff).
//
// job_title: what the person does at the school, in the school's own words ("Surveillant
// général", "Secrétaire", "Agent d'entretien"...). It is only a label: what someone may do in
// the portal still comes from their role and position (src/positions.js). An administration
// account added with a job title but no position has no rights at all in the portal, unlike an
// administrator without a position (who is the Principal).
module.exports = {
  version: 15,
  name: 'staff-job-title',
  up(d) {
    d.exec('ALTER TABLE users ADD COLUMN job_title TEXT;');
  },
};
