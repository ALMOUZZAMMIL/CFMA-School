'use strict';
// Ordered list of schema migrations. To change the schema, add a new numbered file and list it
// here; never edit a migration that has already shipped.
module.exports = [
  require('./001-baseline'),
  require('./002-user-email'),
  require('./003-session-activity'),
  require('./004-device-tokens'),
  require('./005-school-calendar'),
  require('./006-plan-locking'),
  require('./007-plan-schedule'),
  require('./008-fingerprint-scanner'),
  require('./009-scanner-commands'),
  require('./010-calendar-edits'),
  require('./011-technical-manager'),
  require('./012-office-staff'),
  require('./013-positions'),
  require('./014-vacant-lessons'),
  require('./015-staff-job-title'),
  require('./016-scanner-people'),
];
