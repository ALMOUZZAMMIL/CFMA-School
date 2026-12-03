'use strict';
// Started by service.js. Runs the web server of this version and keeps it up to date.
// All the logic is in src/updater/launcher.js.
const path = require('path');
const { Launcher } = require('../../src/updater/launcher');

const home = process.env.CSMA_HOME;
if (!home) {
  console.error('CSMA_HOME is not set: this program is started by service.js in the install folder.');
  process.exit(1);
}
process.umask(0o077);

const launcher = new Launcher({ home, versionDir: path.join(__dirname, '..', '..') });
const stop = () => launcher.shutdown().then(() => process.exit(0));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('message', (msg) => { if (msg === 'shutdown') stop(); });
process.on('disconnect', stop); // service.js has gone: stop the web server with us
launcher.start().catch((err) => {
  console.error(JSON.stringify({ time: new Date().toISOString(), level: 'error', msg: 'updater failed to start', err: err.message }));
  process.exit(1);
});
