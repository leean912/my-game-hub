// Makes the hub's icon and share pictures from hub/favicon.svg and the game thumbnails:
//   hub/favicon.ico            32 and 48 px, for browsers and crawlers that ask for /favicon.ico
//   hub/apple-touch-icon.png   180 px, for phones' home screens
//   hub/share.jpg              1200x630, the picture shown when the hub's link is shared (WhatsApp, Facebook, X...)
//
// Usage: npm run images   (from the repo root; run it again after adding a game or changing the icon)
// Needs Playwright and its Chromium, which aren't dependencies of the site:
//   npm i --no-save playwright && npx playwright install chromium

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HUB = join(ROOT, 'hub');
const games = JSON.parse(readFileSync(join(ROOT, 'games.json'), 'utf8'));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  console.error('Playwright is missing: npm i --no-save playwright && npx playwright install chromium');
  process.exit(1);
}

const svg = readFileSync(join(HUB, 'favicon.svg'), 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

/** The icon at `size` px as PNG bytes; `background` fills the corners (phones round them themselves). */
async function icon(size, background = 'transparent') {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:${background}}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  return page.screenshot({ type: 'png', omitBackground: background === 'transparent' });
}

/** An .ico file holding PNG images (every browser since IE 11 reads these). */
function ico(images) {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(size >= 256 ? 0 : size, e);
    header.writeUInt8(size >= 256 ? 0 : size, e + 1);
    header.writeUInt16LE(1, e + 4); // colour planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(png.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map((im) => im.png)]);
}

const sizes = [32, 48];
writeFileSync(join(HUB, 'favicon.ico'), ico(await Promise.all(sizes.map(async (size) => ({ size, png: await icon(size) })))));
writeFileSync(join(HUB, 'apple-touch-icon.png'), await icon(180, '#1f3a93'));

// The share picture: the hub's look (stripes, badge, title) over the first three games' thumbnails.
const thumb = (g) => `data:image/jpeg;base64,${readFileSync(join(HUB, g.thumb)).toString('base64')}`;
await page.setViewportSize({ width: 1200, height: 630 });
await page.setContent(`<!doctype html>
<style>
  html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; }
  body { background: #0e1320; color: #f3f4f6; font-family: Inter, system-ui, sans-serif; display: flex; flex-direction: column; }
  .stripes { height: 14px; flex: none; background: repeating-linear-gradient(90deg, #cc0001 0 40px, #fff 40px 80px); }
  .top { padding: 48px 56px 0; }
  .brand { display: flex; align-items: center; gap: 24px; }
  .brand svg { width: 88px; height: 88px; flex: none; }
  h1 { margin: 0; font-size: 70px; font-weight: 800; letter-spacing: -0.02em; line-height: 1; }
  p { margin: 20px 0 0; font-size: 30px; line-height: 1.3; color: #a7b0c0; max-width: 1000px; }
  .games { margin-top: auto; padding: 0 56px 52px; display: flex; gap: 20px; }
  .game { position: relative; flex: 1; aspect-ratio: 16 / 9; border-radius: 16px; overflow: hidden; background: #161d2e; }
  .game img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .game span { position: absolute; left: 0; right: 0; bottom: 0; padding: 30px 16px 12px; font-size: 22px; font-weight: 700;
    background: linear-gradient(transparent, rgba(0, 0, 0, 0.75)); }
</style>
<div class="stripes"></div>
<div class="top">
  <div class="brand">${svg}<h1>Malaysia Game Hub</h1></div>
  <p>Free browser games set in the Malaysia we know: real streets, kopitiams, jams and all.</p>
</div>
<div class="games">${games.slice(0, 3).map((g) => `<div class="game"><img src="${thumb(g)}" alt="" /><span>${esc(g.title)}</span></div>`).join('')}</div>`);
await page.evaluate(() => document.fonts.ready);
writeFileSync(join(HUB, 'share.jpg'), await page.screenshot({ type: 'jpeg', quality: 85 }));

await browser.close();
console.log('Made hub/favicon.ico, hub/apple-touch-icon.png and hub/share.jpg');
