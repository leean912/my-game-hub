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
console.log(`\nMalaysia Game Hub built: dist/ with ${games.length} game(s): ${games.map((g) => `/${g.slug}/`).join(', ')}`);
