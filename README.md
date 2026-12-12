# Malaysia Game Hub

Browser games set in the Malaysia we know: real streets, kopitiams, jams and all. One site: the hub page lists the
games, each game lives under its own path.

| Game | Path | What it is |
|---|---|---|
| [Parking Rush](sri-petaling-parking/) | `/parking-rush/` | 3D parking game on real Sri Petaling and SS15 streets: find one of the last free bays before the snatchers, past double-parkers, bay savers, motorbikes and jams. Three.js + Rapier + Vite. |
| [Rempit Run](rempit-run/) | `/rempit-run/` | Satirical motorbike run from Seremban to KL on the highway: points for flashing and honking at lane-changers, lane splitting, knocking off mirrors, kicking doors, shouting and speed. Three lives, road rage, rain, toll plazas. Three.js + Vite. |

## Layout

```
games.json              the list of games (shown as cards on the hub page, built into dist/<slug>/)
hub/index.html          the hub page (cards go where <!-- GAMES --> is); hub/thumbs/ has the card pictures
scripts/build-hub.mjs   builds every game and the hub page into dist/
sri-petaling-parking/   Parking Rush (its own package.json, README, tests)
rempit-run/             Rempit Run (its own package.json, README, tests)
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
| Non-production branch deploy command | `npx wrangler versions upload` |

The Worker's name must match `name` in `wrangler.jsonc` (`malaysia-game-hub`). Node 22 comes from `.node-version`.
Every push to `main` goes live; other branches get a preview link. From your own machine instead:
`npx wrangler login`, then `npm run build && npx wrangler deploy`.

## Adding a game

1. Put it in its own folder, with an `npm run build` that builds a static site into `dist/` and accepts Vite's
   `--base` option (it's served from `/<slug>/`, so asset paths must respect the base, e.g. `import.meta.env.BASE_URL`).
2. Add it to `games.json` (slug, folder, title, tagline, description, tags) and put a 16:9 picture in `hub/thumbs/`.
3. `npm run build` and `npm run preview` to check, then push.

## Licence

Code is MIT licensed (see [LICENSE](LICENSE)). Map data in Parking Rush is © OpenStreetMap contributors, under the
Open Database License (ODbL 1.0).
