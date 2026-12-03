'use strict';
// Finds the newest release of the app and downloads it safely.
//
// The "feed" is GitHub's address for the newest published release of the project:
//   https://api.github.com/repos/<owner>/<repo>/releases/latest
// It answers with the version (tag_name, e.g. "v1.4.2"), the release notes and the files
// (assets). Each release carries:
//   csma-school-<version>.tar.gz          the complete app, ready to run
//   csma-school-<version>.tar.gz.sha256   its SHA-256 fingerprint
// A download is used only if its fingerprint matches, so a broken or altered download is
// never installed.
const crypto = require('crypto');
const version = require('./version');

const DEFAULT_FEED = 'https://api.github.com/repos/ALMOUZZAMMIL/CFMA-School/releases/latest';
const USER_AGENT = 'csma-school-updater';

// Plain http is accepted only for this computer itself (used by the automatic tests);
// everything from the internet must come over https.
function checkUrl(url) {
  const u = new URL(url);
  if (u.protocol === 'https:') return u;
  if (u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return u;
  throw new Error(`refusing to download over an insecure connection: ${url}`);
}

async function get(url, { timeoutMs = 60000, accept } = {}) {
  checkUrl(url);
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, ...(accept ? { Accept: accept } : {}) },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  // GitHub sends downloads through a redirect; the final address must be safe too.
  checkUrl(res.url || url);
  if (res.status === 404) { const e = new Error('no release has been published yet'); e.code = 'NO_RELEASE'; throw e; }
  if (res.status === 403 || res.status === 429) throw new Error(`the update server asked us to wait (HTTP ${res.status}); will try again later`);
  if (!res.ok) throw new Error(`the update server answered HTTP ${res.status} for ${url}`);
  return res;
}

// Returns { version, notes, publishedAt, archiveUrl, checksumUrl, archiveName } or throws.
async function latest(feedUrl = DEFAULT_FEED) {
  const res = await get(feedUrl, { timeoutMs: 30000, accept: 'application/vnd.github+json' });
  const rel = await res.json();
  const v = String(rel.tag_name || '').replace(/^v/, '');
  if (!version.valid(v)) throw new Error(`the newest release has an unexpected version name: ${rel.tag_name}`);
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  const archiveName = `csma-school-${v}.tar.gz`;
  const archive = assets.find((a) => a.name === archiveName);
  const checksum = assets.find((a) => a.name === `${archiveName}.sha256`);
  if (!archive || !checksum) throw new Error(`release ${v} is missing its files (${archiveName} and its .sha256)`);
  return {
    version: v,
    // The part above the installation instructions ("### Install...") is what changed.
    notes: String(rel.body || '').split(/\n###\s/)[0].trim().slice(0, 4000),
    publishedAt: rel.published_at || null,
    archiveName,
    archiveUrl: archive.browser_download_url,
    checksumUrl: checksum.browser_download_url,
  };
}

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

// Downloads the archive and its fingerprint; returns the archive bytes only if they match.
async function download(release, { maxBytes = 200 * 1024 * 1024 } = {}) {
  const sumText = await (await get(release.checksumUrl, { timeoutMs: 60000 })).text();
  const expected = (sumText.trim().split(/\s+/)[0] || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('the release fingerprint file is not valid');
  const res = await get(release.archiveUrl, { timeoutMs: 15 * 60000 });
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new Error('the release file is unexpectedly large');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new Error('the release file is unexpectedly large');
  const actual = sha256(buf);
  if (actual !== expected) throw new Error('the downloaded file does not match its fingerprint (download damaged or altered); it was not used');
  return buf;
}

module.exports = { DEFAULT_FEED, latest, download, sha256, checkUrl };
