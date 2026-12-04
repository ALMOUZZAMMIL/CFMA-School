'use strict';
// How to start npm from a script on every system without a shell (no DEP0190 warning, no quoting problems).
// Under "npm run", npm tells us where its own program is (npm_execpath): run it with this Node.js.
const fs = require('fs');
const path = require('path');

function npmCommand(args) {
  const cli = process.env.npm_execpath;
  if (cli && /\.(c|m)?js$/i.test(cli) && fs.existsSync(cli)) return { file: process.execPath, args: [cli, ...args] };
  if (process.platform === 'win32') {
    const bundled = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    if (fs.existsSync(bundled)) return { file: process.execPath, args: [bundled, ...args] };
  }
  return { file: 'npm', args };
}

module.exports = { npmCommand };
