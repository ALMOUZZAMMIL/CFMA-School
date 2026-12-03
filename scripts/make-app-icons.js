'use strict';
// Makes the app icon files from the logo (public/brand/logo.svg), for the desktop and the
// applications menu:
//   public/brand/app-icon.png   256 x 256 (Linux)
//   public/brand/app-icon.ico   Windows (16 to 256 pixels)
//   public/brand/app-icon.icns  macOS (16 to 1024 pixels)
// Run it again after changing the logo:  node scripts/make-app-icons.js
// It draws the logo with a browser, so it needs Playwright on the computer that runs it
// (npx playwright install chromium). The files it makes are kept in git, so nobody else needs it.
const fs = require('fs');
const path = require('path');

const BRAND = path.join(__dirname, '..', 'public', 'brand');

function ico(pngs) { // [{ size, data }]
  const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let offset = 6 + 16 * pngs.length;
  const dir = []; const body = [];
  for (const { size, data } of pngs) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size; e[1] = size >= 256 ? 0 : size;
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8); e.writeUInt32LE(offset, 12);
    offset += data.length; dir.push(e); body.push(data);
  }
  return Buffer.concat([head, ...dir, ...body]);
}

function icns(pngs) {
  const types = { 16: 'icp4', 32: 'icp5', 64: 'icp6', 128: 'ic07', 256: 'ic08', 512: 'ic09', 1024: 'ic10' };
  const chunks = pngs.filter((p) => types[p.size]).map(({ size, data }) => {
    const h = Buffer.alloc(8); h.write(types[size], 0, 'ascii'); h.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([h, data]);
  });
  const total = chunks.reduce((n, c) => n + c.length, 8);
  const h = Buffer.alloc(8); h.write('icns', 0, 'ascii'); h.writeUInt32BE(total, 4);
  return Buffer.concat([h, ...chunks]);
}

async function main() {
  const { chromium } = require('playwright');
  const svg = fs.readFileSync(path.join(BRAND, 'logo.svg'), 'utf8');
  const browser = await chromium.launch();
  const pngs = [];
  for (const size of [16, 32, 48, 64, 128, 256, 512, 1024]) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    // The logo on a white rounded square, so it stands out on any desktop background.
    await page.setContent(`<html><body style="margin:0;background:transparent">
      <div style="width:${size}px;height:${size}px;border-radius:${Math.round(size * 0.22)}px;background:#fff;display:flex;align-items:center;justify-content:center;box-sizing:border-box;padding:${Math.round(size * (size <= 32 ? 0.04 : 0.09))}px">
        <img style="max-width:100%;max-height:100%" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}">
      </div></body></html>`);
    pngs.push({ size, data: await page.screenshot({ omitBackground: true }) });
    await page.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(BRAND, 'app-icon.png'), pngs.find((p) => p.size === 256).data);
  fs.writeFileSync(path.join(BRAND, 'app-icon.ico'), ico(pngs.filter((p) => [16, 32, 48, 256].includes(p.size))));
  fs.writeFileSync(path.join(BRAND, 'app-icon.icns'), icns(pngs));
  console.log('Icons written to public/brand/ (app-icon.png, .ico, .icns).');
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { ico, icns };
