# Malaysia Game Hub

Browser games set in the Malaysia we know: real streets, kopitiams, jams and all. One site: the hub page lists the
games, each game lives under its own path.

| Game | Path | What it is |
|---|---|---|
| [Parking Rush](sri-petaling-parking/) | `/parking-rush/` | 3D parking game on real Sri Petaling and SS15 streets: find one of the last free bays before the snatchers, past double-parkers, bay savers, motorbikes and jams. Three.js + Rapier + Vite. |
| [Rempit Run](rempit-run/) | `/rempit-run/` | Satirical motorbike run from Seremban to KL on the highway: points for flashing and honking at lane-changers, lane splitting, knocking off mirrors, kicking doors, shouting and speed. Three lives, road rage, rain, toll plazas. Three.js + Vite. |
| [Racing Fun Run](racing-fun-run/) | `/racing-fun-run/` | Satirical 3D race on real Malaysian roads, eight racers on big bikes or sports cars through the traffic. Two maps from OpenStreetMap and SRTM heights: the 18.7 km road up to Genting Highlands, and laps of the Sepang International Circuit. Three.js + Vite. |

## Layout

```
games.json              the list of games (shown as cards on the hub page, built into dist/<slug>/)
hub/index.html          the hub page (cards go where <!-- GAMES --> is); hub/thumbs/ has the card pictures
hub/favicon.*, hub/apple-touch-icon.png, hub/share.jpg   the site's icons and the hub's share picture (npm run images)
hub/_redirects          old addresses that moved (Cloudflare reads it from dist/), e.g. /genting-fun-run/ -> /racing-fun-run/
scripts/build-hub.mjs   builds every game and the hub page into dist/, with the SEO tags, robots.txt and sitemap.xml
scripts/make-images.mjs makes the .ico/.png icons and hub/share.jpg from hub/favicon.svg and the thumbnails
sri-petaling-parking/   Parking Rush (its own package.json, README, tests)
rempit-run/             Rempit Run (its own package.json, README, tests)
racing-fun-run/         Racing Fun Run (its own package.json, README, tests)
wrangler.jsonc          Cloudflare: serve dist/ as a static site
```

## Build and preview

```bash
npm run build      # builds each game (installing its dependencies if needed) and the hub page into dist/
npm run preview    # serves dist/ locally the way Cloudflare does (http://localhost:8787)
```

To work on a game, use its own folder (`cd sri-petaling-parking && npm run dev`); see its README.

## Deploy (Cloudflare, free)

In the Cloudflare dashboard: Workers & Pages -> Create -> Import a repository -> this repo, with:

| Setting | Value |
|---|---|
| Root directory | *(leave empty: the repo root)* |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Non-production branch deploy command | `npx wrangler preview` (Cloudflare's default; it needs the `previews` block in `wrangler.jsonc`), or `npx wrangler versions upload` |

The Worker's name must match `name` in `wrangler.jsonc` (`malaysia-game-hub`). Node 22 comes from `.node-version`.
Every push to `main` goes live; other branches get a preview link. From your own machine instead:
`npx wrangler login`, then `npm run build && npx wrangler deploy`.

## Adding a game

1. Put it in its own folder, with an `npm run build` that builds a static site into `dist/` and accepts Vite's
   `--base` option (it's served from `/<slug>/`, so asset paths must respect the base, e.g. `import.meta.env.BASE_URL`).
2. Add it to `games.json` (slug, folder, title, tagline, description, seoDescription, tags) and put a 16:9 picture
   in `hub/thumbs/`. Its `index.html` needs a `<title>` (the build replaces it) and a `</head>`.
3. `npm run images` to put it on the hub's share picture (the first three games are on it), if it's one of those.
4. `npm run build` and `npm run preview` to check, then push.

## SEO and link previews

`npm run build` does it all; nothing runs on the server. On every page it adds a canonical link, Open Graph tags (the
title, text and picture WhatsApp, Facebook and X show for a shared link), the icons and schema.org structured data
(`WebSite` and a list of the games on the hub, `VideoGame` on each game). It also writes `robots.txt` and
`sitemap.xml`.

| Where | What it sets |
|---|---|
| `SITE_URL` in `scripts/build-hub.mjs` | The site's address (`https://malaysia-game-hub.siderman912.workers.dev`). Change it if the site gets its own domain, or set `SITE_URL` when building. |
| `hub/index.html` | The hub's `<title>` and `<meta name="description">`. |
| `games.json` | Each game's search title (`seoTitle`, default "Title: tagline"), search description (`seoDescription`, default `description`; keep it to about 155 characters, the rest gets cut off) and share picture (`thumb`, `thumbAlt`). |

Builds of branches other than `main` on Cloudflare get `noindex`, so preview links stay out of search results.

To get the site into Google: in [Google Search Console](https://search.google.com/search-console), add a
**URL prefix** property for the site's address, verify it with the **HTML file** method (put the
`google<code>.html` file you're given in `hub/`, then build and push), and submit `sitemap.xml` under Sitemaps.
[Bing Webmaster Tools](https://www.bing.com/webmasters) can import the site from Search Console.

## Licence

Code is MIT licensed (see [LICENSE](LICENSE)). Map data in Parking Rush is © OpenStreetMap contributors, under the
Open Database License (ODbL 1.0); its shop fronts were drawn after street photos © KartaView contributors (CC BY-SA 4.0),
none of which are included.
