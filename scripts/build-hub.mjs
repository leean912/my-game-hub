// Builds the Malaysia Game Hub into dist/:
//   dist/index.html        the hub page (hub/index.html, with a card per game from games.json)
//   dist/<slug>/           each game, built to be served from /<slug>/
//
// Usage: npm run build   (from the repo root)
// To add a game: put it in its own folder with an `npm run build` that runs Vite (or anything that accepts
// --base and writes dist/), add an entry to games.json and a thumbnail in hub/thumbs/.

import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist');
const games = JSON.parse(readFileSync(join(ROOT, 'games.json'), 'utf8'));

const run = (cmd, cwd) => {
  console.log(`\n> ${cmd}   (in ${cwd.replace(ROOT, '.') || '.'})`);
  execSync(cmd, { cwd, stdio: 'inherit' });
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

for (const g of games) {
  const dir = join(ROOT, g.dir);
  // Fresh checkout (e.g. on Cloudflare): install the game's own dependencies first.
  if (!existsSync(join(dir, 'node_modules'))) run('npm ci', dir);
  run(`npm run build -- --base=/${g.slug}/`, dir);
  cpSync(join(dir, 'dist'), join(OUT, g.slug), { recursive: true });
}

// The hub page and its files (thumbnails...).
for (const f of readdirSync(join(ROOT, 'hub'))) {
  if (f !== 'index.html') cpSync(join(ROOT, 'hub', f), join(OUT, f), { recursive: true });
}
const cards = games.map((g) => `
        <a class="game" href="${esc(g.slug)}/">
          <img src="${esc(g.thumb)}" alt="${esc(g.thumbAlt ?? g.title)}" width="800" height="450" loading="lazy" />
          <div class="body">
            <h2>${esc(g.title)}</h2>
            <p class="tagline">${esc(g.tagline)}</p>
            <p class="desc">${esc(g.description)}</p>
            <ul class="tags">${(g.tags ?? []).map((t) => `<li>${esc(t)}</li>`).join('')}${g.status ? `<li class="status">${esc(g.status)}</li>` : ''}</ul>
            <span class="play">Play ${esc(g.title)} →</span>
          </div>
        </a>`).join('');
const page = readFileSync(join(ROOT, 'hub', 'index.html'), 'utf8').replace('<!-- GAMES -->', cards.trim());
writeFileSync(join(OUT, 'index.html'), page);

// Cloudflare Web Analytics (visits and page views, no cookies): its snippet goes before </body> on every page
// in dist/, the hub and each game. Only the built site gets it, so `npm run dev` in a game sends nothing.
// The token isn't a secret (it's in every page); it's from Cloudflare dashboard -> Analytics -> Web analytics,
// for the site malaysia-game-hub.siderman912.workers.dev.
const BEACON = `<!-- Cloudflare Web Analytics --><script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "92f4c52726fd40b784628ade003a3d59"}'></script><!-- End Cloudflare Web Analytics -->`;
const pages = readdirSync(OUT, { recursive: true }).filter((f) => f.endsWith('.html'));
for (const f of pages) {
  const file = join(OUT, f);
  const html = readFileSync(file, 'utf8');
  if (html.includes('static.cloudflareinsights.com')) continue;
  if (!html.includes('</body>')) throw new Error(`${f} has no </body> for the Web Analytics snippet`);
  writeFileSync(file, html.replace('</body>', `${BEACON}\n</body>`));
}
console.log(`\nWeb Analytics snippet added to ${pages.length} page(s): ${pages.join(', ')}`);
console.log(`\nMalaysia Game Hub built: dist/ with ${games.length} game(s): ${games.map((g) => `/${g.slug}/`).join(', ')}`);
