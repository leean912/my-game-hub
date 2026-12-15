// Builds the Malaysia Game Hub into dist/:
//   dist/index.html        the hub page (hub/index.html, with a card per game from games.json)
//   dist/<slug>/           each game, built to be served from /<slug>/
//   dist/robots.txt, dist/sitemap.xml, and on every page a canonical link, share tags and structured data (see SEO below)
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

// SEO: search engines and link previews need the site's full address (canonical links, the sitemap, share pictures).
// If the site moves to its own domain, change it here, or set SITE_URL when building.
const SITE_URL = (process.env.SITE_URL || 'https://malaysia-game-hub.siderman912.workers.dev').replace(/\/+$/, '');
const SITE_NAME = 'Malaysia Game Hub';
// Cloudflare builds every branch, but only `main` is the real site: other branches' preview links get "noindex" so
// they stay out of search results. (WORKERS_CI_BRANCH is set by Cloudflare's builds; local builds count as main.)
const PREVIEW = Boolean(process.env.WORKERS_CI_BRANCH) && process.env.WORKERS_CI_BRANCH !== 'main';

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
// The first row of cards is on screen straight away, so its pictures load at once (lazy loading would hold up the
// page's biggest picture, which search engines time); the rest load as they're scrolled to.
const cards = games.map((g, i) => `
        <a class="game" href="${esc(g.slug)}/">
          <img src="${esc(g.thumb)}" alt="${esc(g.thumbAlt ?? g.title)}" width="800" height="450"${i === 0 ? ' fetchpriority="high"' : i >= 3 ? ' loading="lazy"' : ''} />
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

// SEO, for every page: a canonical link (the one address search engines should list), the icons, Open Graph tags (the
// title, text and picture shown when a link is shared on WhatsApp, Facebook, X...), and schema.org structured data.
const jsonLd = (data) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...data }).replace(/</g, '\\u003c')}</script>`;
const headTags = ({ url, title, description, image, imageAlt, data }) =>
  [
    PREVIEW && '<meta name="robots" content="noindex" />',
    `<link rel="canonical" href="${esc(url)}" />`,
    '<link rel="icon" href="/favicon.ico" sizes="32x32" />',
    '<link rel="icon" href="/favicon.svg" type="image/svg+xml" />',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />',
    '<meta property="og:type" content="website" />',
    `<meta property="og:site_name" content="${esc(SITE_NAME)}" />`,
    '<meta property="og:locale" content="en_MY" />',
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:title" content="${esc(title)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:image" content="${esc(image)}" />`,
    `<meta property="og:image:alt" content="${esc(imageAlt)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    jsonLd(data),
  ]
    .filter(Boolean)
    .map((t) => `    ${t}\n`)
    .join('');
const addToHead = (file, tags, edit = (html) => html) => {
  const html = readFileSync(file, 'utf8');
  if (!/<title>[\s\S]*?<\/title>/.test(html) || !html.includes('</head>')) throw new Error(`${file} needs a <title> and a </head>`);
  writeFileSync(file, edit(html).replace(/\n?[ \t]*<\/head>/, () => `\n${tags}  </head>`));
};
const pageUrl = (slug) => `${SITE_URL}/${slug ? `${slug}/` : ''}`;
const fileUrl = (path) => `${SITE_URL}/${path.replace(/^\/+/, '')}`;

// The hub: its title and description are written in hub/index.html.
const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]);
const hubTitle = unesc(page.match(/<title>([\s\S]*?)<\/title>/)[1].trim());
const hubDescription = unesc(page.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? '');
if (!hubDescription) throw new Error('hub/index.html needs a <meta name="description">');
addToHead(
  join(OUT, 'index.html'),
  headTags({
    url: pageUrl(),
    title: hubTitle,
    description: hubDescription,
    image: fileUrl('share.jpg'),
    imageAlt: `${SITE_NAME}: ${games.map((g) => g.title).join(', ')}`,
    data: {
      '@graph': [
        { '@type': 'WebSite', name: SITE_NAME, url: pageUrl(), description: hubDescription, inLanguage: 'en' },
        {
          '@type': 'ItemList',
          name: 'Games',
          itemListElement: games.map((g, i) => ({ '@type': 'ListItem', position: i + 1, name: g.title, url: pageUrl(g.slug) })),
        },
      ],
    },
  }),
);

// Each game: its search title and description come from games.json (seoTitle and seoDescription, if it has them).
for (const g of games) {
  if (!existsSync(join(OUT, g.thumb))) throw new Error(`${g.slug}: its thumb ${g.thumb} isn't in hub/`);
  const title = g.seoTitle ?? `${g.title}: ${g.tagline}`;
  const description = g.seoDescription ?? g.description;
  addToHead(
    join(OUT, g.slug, 'index.html'),
    `    <meta name="description" content="${esc(description)}" />\n${headTags({
      url: pageUrl(g.slug),
      title,
      description,
      image: fileUrl(g.thumb),
      imageAlt: g.thumbAlt ?? g.title,
      data: {
        '@type': 'VideoGame',
        name: g.title,
        description,
        url: pageUrl(g.slug),
        image: fileUrl(g.thumb),
        keywords: (g.tags ?? []).join(', '),
        gamePlatform: 'Web browser',
        applicationCategory: 'GameApplication',
        operatingSystem: 'Any',
        inLanguage: 'en',
        isAccessibleForFree: true,
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'MYR' },
        isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: pageUrl() },
      },
    })}`,
    (html) => html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(title)}</title>`),
  );
}

// robots.txt says where the sitemap is; the sitemap lists every page. Preview builds list no sitemap.
writeFileSync(join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\n${PREVIEW ? '' : `\nSitemap: ${fileUrl('sitemap.xml')}\n`}`);
writeFileSync(
  join(OUT, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[pageUrl(), ...games.map((g) => pageUrl(g.slug))].map((u) => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}
</urlset>
`,
);
console.log(`\nSEO tags for ${SITE_URL}${PREVIEW ? ` (preview build of ${process.env.WORKERS_CI_BRANCH}: noindex)` : ''}, robots.txt and sitemap.xml written`);

// Cloudflare Web Analytics (visits and page views, no cookies): its snippet goes before </body> on every page
// in dist/, the hub and each game. Only the built site gets it, so `npm run dev` in a game sends nothing.
// The token isn't a secret (it's in every page); it's from Cloudflare dashboard -> Analytics -> Web analytics,
// for the site malaysia-game-hub.siderman912.workers.dev.
const BEACON = `<!-- Cloudflare Web Analytics --><script type='module' src='https://static.cloudflareinsights.com/beacon.min.js' data-cf-beacon='{"token": "92f4c52726fd40b784628ade003a3d59"}'></script><!-- End Cloudflare Web Analytics -->`;
// (Not into Google Search Console's verification file, hub/google<code>.html, which isn't a page.)
const pages = readdirSync(OUT, { recursive: true }).filter((f) => f.endsWith('.html') && !/^google[0-9a-f]+\.html$/.test(f));
for (const f of pages) {
  const file = join(OUT, f);
  const html = readFileSync(file, 'utf8');
  if (html.includes('static.cloudflareinsights.com')) continue;
  if (!html.includes('</body>')) throw new Error(`${f} has no </body> for the Web Analytics snippet`);
  writeFileSync(file, html.replace('</body>', `${BEACON}\n</body>`));
}
console.log(`\nWeb Analytics snippet added to ${pages.length} page(s): ${pages.join(', ')}`);
console.log(`\nMalaysia Game Hub built: dist/ with ${games.length} game(s): ${games.map((g) => `/${g.slug}/`).join(', ')}`);
