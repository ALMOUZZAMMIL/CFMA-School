'use strict';
// Version numbers like 1.4.2 (major.minor.patch), as used by the app's releases.
const RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

function parse(v) {
  const m = RE.exec(String(v || '').trim());
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || '' };
}

function valid(v) { return !!parse(v); }

// Negative if a < b, 0 if equal, positive if a > b. A pre-release (1.2.0-beta) comes before 1.2.0.
function compare(a, b) {
  const x = parse(a); const y = parse(b);
  if (!x || !y) throw new Error(`not a version number: ${!x ? a : b}`);
  for (const k of ['major', 'minor', 'patch']) if (x[k] !== y[k]) return x[k] - y[k];
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

// Checks an "engines.node" rule of the simple form ">=22.15" or ">=22.15.0" against a Node.js
// version such as "v22.23.5". Any other form is treated as satisfied (the app's own start-up
// check still stops it with a clear message).
function nodeSatisfies(rule, nodeVersion = process.version) {
  const m = /^\s*>=\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?\s*$/.exec(String(rule || ''));
  if (!m) return true;
  const want = [+m[1], +(m[2] || 0), +(m[3] || 0)];
  const have = String(nodeVersion).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if (have[i] !== want[i]) return have[i] > want[i];
  return true;
}

module.exports = { parse, valid, compare, nodeSatisfies };
