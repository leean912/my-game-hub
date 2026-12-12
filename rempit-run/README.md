# Rempit Run (prototype)

A satirical browser 3D motorbike game: ride the highway from **Plaza Tol Seremban to Plaza Tol Sungai Besi** (KM 263
to KM 310, about 47 km, compressed 5:1 so a run takes 3 to 8 minutes) and score points for every bad habit you've ever
seen on a Malaysian highway. Everything that earns points here would get you hurt, sued or arrested on a real road.
Don't do any of it.

The route follows the real km markers and interchanges (Bandar Ainsdale, the Seremban R&R, Nilai, Nilai Utara, Putra
Mahkota/Bangi, Kajang, UPM/Serdang, Seri Kembangan), with the scenery changing from Seremban's housing estates to oil
palm, red-laterite cuttings through the hills, Nilai's factories and the KL condos. The curve itself is drawn by hand
(no map data). Signs, bikes and cars are generic: no real brands.

## Run it

```bash
cd rempit-run
npm install        # first time only
npm run dev        # then open the URL it prints (usually http://localhost:5173)
```

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm test` | Headless smoke test (runs in Node, no browser): the route, every bike on every level ridden to the finish by a bot, each scoring rule, crashes, rage, road works, the streamed world |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the production build locally |

Deployed as part of the Malaysia Game Hub at `/rempit-run/` (see the README at the root of the repo).

## How to score

1. **A car signals to move into your lane:** flash it (**F**) and honk it (**H**) and it gives up. Flash +100, honk
   +100, both within 2 s +200 more. Stubborn ones cut in anyway.
2. **Lane splitting** between two vehicles: points for every metre you gain on them; ×2 for a gap under 1 m, ×3 under
   0.5 m, ×2 again next to a lorry.
3. **Side mirrors:** clip one off with your handlebar, or kick it (level with the front doors): +250.
4. **Shout** at someone (**Space**): +50, less each time at the same car. Some shout back, some start raging.
5. **Speed:** distance points ×0.5 from 60 km/h, ×1.5 over 110, ×2 over 130, ×3 over 160 (capped by your bike).
6. **Kick** a car (**Q** left, **E** right): +150 and a dent. Lorries, tankers and buses just bounce you off.
7. **Don't fall off:** knocks cost balance; at zero, or hitting something hard, you're off. Three lives.

Smaller ones: shaving past a car (near miss) +50; honking or flashing a slow car in your lane until it moves over +50.

Every stunt raises the **combo** (×1.5, ×2 … up to ×8) for 4.5 s; crawling under 60 km/h or crashing ends it. Annoy a
driver enough and they **rage**: they chase you, tailgate, swerve and honk. Get 150 m clear for +500. Riding clean
earns a bonus per kilometre. At the Sungai Besi plaza: the motorcycle lane +100, a car booth +300 (no toll card, of
course), plus a time bonus and 500 per life left.

## Bikes and rides

| Bike | |
|---|---|
| Kapcai | Underbone 110, jacket worn backwards. 120 km/h, 134 in the superman tuck (Shift). Narrow and nimble: the lane-splitting king. Speed points up to ×2 |
| Skuter Mak | Your mother's scooter with the basket. 96 km/h, very steady, shouts score ×1.5 |
| Big Bike | 230 km/h and speed points up to ×3, but wide and twitchy between the cars |

| Ride | |
|---|---|
| 1. Pagi Hari Biasa | Weekday morning, a shower around Nilai |
| 2. Petang Hujan | The afternoon storm all the way, riders sheltering under every flyover |
| 3. Balik KL Lepas Raya | Post-Raya jam, stop-go for kilometres, no lorries: lane-splitting heaven |
| 4. Malam Jumaat | Friday night: faster traffic, short fuses, lorry convoys, rain near Kajang |

Also on the road: debris, potholes and gravel, road works closing a lane (cones +10 each), riders in raincoats under
the flyovers (they'll tell you what they think), and the R&R across the median.

## Controls

| Key | Action |
|---|---|
| W / ↑ | Throttle |
| S / ↓ | Brake |
| A D / ← → | Lean across the lanes |
| Shift | Superman tuck (kapcai: higher top speed, no kicking) |
| F | Flash your headlight |
| H | Horn (hold it: it counts as another honk every 0.9 s) |
| Q / E | Kick left / right |
| Space | Shout |
| C | Chase / helmet camera |
| R | Look back: tap to switch, hold to glance |
| Esc | Pause |
| G | Debug panel (bike tuning, god mode, jump to a km, fps) |
| 1 2 3 / Enter | Pick a bike |
| 1 2 3 4 / Enter | Pick a ride (Esc goes back to the bikes) |
| R / N / M | On the result: ride again / next ride / menu |

## Voices

People's lines (all in `src/game/lines.ts`, in Manglish) are meant to be spoken with recorded voices made by Kokoro
TTS, the same pipeline as Parking Rush. They haven't been recorded yet (the model couldn't be downloaded where this
was built), so for now everyone babbles and the words show in the speech bubbles. To record them, on a machine that
can download the Kokoro model from Hugging Face:

```bash
cd tools/voices
npm install
node make-voices.ts          # writes public/voices/*.mp3 and voices.json; the game picks them up
```

## Code map

| Path | What's in it |
|---|---|
| `src/route/route.ts` | The road: km markers, landmarks, the hand-drawn curve and gradients, the lanes, toll plazas, flyovers |
| `src/world/highway.ts` | The streamed world: 100 m chunks of road, rails, land, plantations, towns, signs, flyovers, plazas, KL skyline |
| `src/world/env.ts` | Sky, sun, fog, rain and lightning per time of day |
| `src/vehicle/` | The three bikes (specs, models, riding physics) and the cars, lorries, tankers and buses |
| `src/ai/traffic.ts` | Highway traffic: car-following, signalled and unsignalled lane changes, road rage |
| `src/game/` | The rules and scoring, levels, hazards and road works, everything people say |
| `src/ui/` | Menus, HUD, speech bubbles |
| `scripts/smoke-test.ts` | The headless test |
