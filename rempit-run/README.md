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
| `npm test` | Headless smoke test (runs in Node, no browser): the route, every bike on every level ridden to the finish by a bot, each scoring rule, crashes, rage, road works, every vehicle model and its lamps, the lights after dark, the streamed world |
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
4. **Shout** at someone (**T**): +50, less each time at the same car. Some shout back, some start raging.
5. **Speed:** distance points ×0.5 from 60 km/h, ×1.5 over 110, ×2 over 130, ×3 over 160 (capped by your bike).
   Go **superman** (**Space**) for +20 km/h: flat on the bike, legs straight out behind. Steering goes heavy (less
   than half), and with your legs out back you can't kick.
6. **Kick** a car (**Q** left, **E** right): +150 and a dent. Lorries, tankers and buses just bounce you off.
7. **Don't fall off:** knocks cost balance; at zero, or hitting something hard, you're off. Three lives.

Smaller ones: shaving past a car (near miss) +50; honking or flashing a slow car in your lane until it moves over +50
(a lane hogger won't: it taps its brakes at you, or answers back).

Every stunt raises the **combo** (×1.5, ×2 … up to ×8) for 4.5 s; crawling under 60 km/h or crashing ends it. Annoy a
driver enough and they **rage**: they chase you, tailgate, swerve and honk. Get 150 m clear for +500. Riding clean
earns a bonus per kilometre. At the Sungai Besi plaza: the motorcycle lane +100, a car booth +300 (no toll card, of
course), plus a time bonus and 500 per life left.

## Bikes and rides

| Bike | |
|---|---|
| Kapcai | Underbone 110, jacket worn backwards. 120 km/h (140 in superman). Narrow and nimble: the lane-splitting king. Speed points up to ×2 |
| Big Bike | 180 km/h (200 in superman) and speed points up to ×3, but wide and twitchy between the cars |

| Ride | |
|---|---|
| 1. Pagi Hari Biasa | Weekday morning, a shower around Nilai |
| 2. Petang Hujan | The afternoon storm all the way, riders sheltering under every flyover |
| 3. Balik KL Lepas Raya | Post-Raya jam, stop-go for kilometres, no lorries: lane-splitting heaven |
| 4. Malam Jumaat | Friday night: faster traffic, short fuses, lorry convoys, rain near Kajang. Everyone drives with their lights on: tail lights going away, headlights coming at you, beams on the road |

The fast lane is the right one, by the median. Most cars in it cruise at about 120 km/h; the other two lanes are
slower (the left one slowest). Lorries, tankers and buses keep out of the fast lane, as the law says, and slower
drivers don't pull out into it to overtake. Now and then a **speeder** comes up the fast lane from behind at 140-170,
sits on the tail of whatever is in the way and flashes it (you too) until it moves over, and every few minutes there's
a **lane hogger**: well under 120 in the fast lane, and it never moves over, however much it's flashed. The traffic
queues behind it and undertakes on the left.

Also on the road: debris, potholes and gravel, road works closing a lane (cones +10 each), riders in raincoats under
the flyovers (they'll tell you what they think), and the R&R across the median.

## Controls

| Key | Action |
|---|---|
| W / ↑ | Throttle |
| S / ↓ | Brake |
| A D / ← → | Steer. Nothing steers for you: let go and the bike holds its heading, so lean into the bends yourself |
| Space | Superman: lie flat, legs out behind (+20 km/h, heavy steering, no kicking). Space again to sit up |
| F | Flash your headlight |
| H | Horn (hold it: it counts as another honk every 0.9 s) |
| Q / E | Kick left / right |
| T | Shout |
| C | Chase / helmet camera |
| R | Look back: tap to switch, hold to glance |
| Esc | Pause |
| G | Debug panel (bike tuning, god mode, jump to a km, fps) |
| 1 2 / Enter | Pick a bike |
| 1 2 3 4 / Enter | Pick a ride (Esc goes back to the bikes) |
| R / N / M | On the result: ride again / next ride / menu |

## How it looks

**Vehicles** are [Polyfork](https://polyfork.dev) models, the same ones as in Parking Rush plus a fuel tanker and an
express coach: 21 kinds (credits below). Each is one mesh and one draw call: a single shader (`VehicleMaterial` in
`src/vehicle/vehicleGeo.ts`) paints it, lights its lamps, turns its wheels, leans it on its springs, dents its doors
where you kick them and takes its mirrors off when you clip them. Within 230 m of you they're the models (casting
shadows within 78 m), further off a few boxes in the same colours. The other carriageway is instanced. If the pack
doesn't load, every vehicle is a box car. A lorry or car that gets between the camera and you turns see-through.
Your two bikes, your rider and everyone else on the road are the game's own (`bikeParts.ts`, `bikeMesh.ts`,
`people.ts`). `/tools/vehicle-viewer.html` on the dev server shows the lot, by day and by night, braking, dented and
from far off.

**After dark** (and in the storm) everyone drives with their lights on: head lamps that throw a beam on the road, tail
lamps that brighten when they brake, and a glow over each lamp that you only see from the side it faces. On a wet road
they all leave long streaks on the asphalt. Your headlight is a real light, and the studs in the road and the marker
posts shine back at it. Sodium lamps light the interchanges and the run in from UPM to Sungai Besi, white floodlights
the toll plazas and the R&R: how much light falls where is worked out when a stretch of road is built and stored in
its geometry, so hundreds of street lights cost nothing, and vehicles light up as they pass under them. Windows, shop
signs, billboards and the electronic boards come on too.

**The highway** is built in 100 m chunks as you ride, a piece at a time so that no frame has to wait: asphalt with
wheel tracks, patches and skid marks, guardrails, gantries and signs, flyovers, power lines, the land rolling up into
hills and cuttings, oil palm estates, bamboo and rain trees, bougainvillea on the median, terrace houses, shophouses,
flats, factories, and the KL skyline. A busy view is 150-330 draw calls. If a graphics card still can't keep up, the
picture gets a little coarser rather than jerky (`src/core/sharpness.ts`).

### The model packs

Both packs are committed. They're made from files already in this repo (Parking Rush's pack and scenery models, and
Racing Fun Run's GLBs), so only run these after changing one of those or a size in `src/vehicle/carTypes.ts`:

```bash
node scripts/pack-vehicles.ts   # public/models/vehicles.bin (667 KB) and src/vehicle/vehicles.json
node scripts/pack-scenery.ts    # public/models/scenery.bin (57 KB) and src/world/scenery.json
```

`pack-vehicles.ts` takes the side mirrors off into parts of their own, fits every body to the size the collisions go
by, sets indicators and reversing lamps into the lamp clusters of models that have none, and notes what each one looks
like from far off.

### Credits

The models are by [Polyfork](https://polyfork.dev), each
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), resized and repainted for the game:

| Model | In the game |
|---|---|
| [Compact Hatchback](https://polyfork.dev/asset/compact-hatchback-386417) | kompak (a Kancil / Axia) |
| [Small Hatchback Car](https://polyfork.dev/asset/small-hatchback-car-7e8ab3) | hatchback (a Myvi) |
| [Saloon Car](https://polyfork.dev/asset/saloon-car-06e7d9) | sedan |
| [Family Minivan](https://polyfork.dev/asset/family-minivan-924de0) | MPV |
| [Family Crossover SUV](https://polyfork.dev/asset/family-crossover-suv-42027f) | SUV |
| [Black Hire Minivan](https://polyfork.dev/asset/black-hire-minivan-7994f2) | the big black luxury MPV (an Alphard / Vellfire) |
| [City Taxi](https://polyfork.dev/asset/city-taxi-eefa91) | red budget taxi |
| [Suburban Pickup Truck](https://polyfork.dev/asset/suburban-pickup-truck-d15ea2) | double-cab pickup |
| [Kei Van](https://polyfork.dev/asset/kei-van-211ed5) | small box van (a Gran Max) |
| [Delivery Van](https://polyfork.dev/asset/delivery-van-84f155) | high-roof delivery van |
| [Delivery Moped](https://polyfork.dev/asset/delivery-moped-1aa2ce) | kapcai in the traffic, with or without its food box |
| [Rental Scooter](https://polyfork.dev/asset/rental-scooter-031ee2) | scooter |
| [Delivery Truck](https://polyfork.dev/asset/delivery-truck-a9537e) | small lorry |
| [Box Delivery Truck](https://polyfork.dev/asset/box-delivery-truck-4b4d0a) | aluminium-box lorry |
| [Garbage Truck](https://polyfork.dev/asset/garbage-truck-a7ffbf) | rubbish truck |
| [Box Truck](https://polyfork.dev/asset/box-truck-7ac56a) | big box lorry |
| [Concrete Mixer Truck](https://polyfork.dev/asset/concrete-mixer-truck-4a8d94) | cement mixer |
| [Container Truck](https://polyfork.dev/asset/container-truck-c88f08) | container lorry |
| [Aviation Fuel Tanker Truck](https://polyfork.dev/asset/aviation-fuel-tanker-truck-37ed29) | fuel tanker |
| [Low-Floor City Bus](https://polyfork.dev/asset/low-floor-city-bus-c64301) | city bus |
| [Single-Deck City Bus](https://polyfork.dev/asset/single-deck-city-bus-397d79) | express coach |
| [Sycamore Fig Tree](https://polyfork.dev/asset/sycamore-fig-tree-f57765) | rain trees |
| [Plane Tree](https://polyfork.dev/asset/plane-tree-01be2e) | round broadleaf trees |
| [Palm Tree](https://polyfork.dev/asset/palm-tree-a307da) | coconut palms |
| [Round Bush](https://polyfork.dev/asset/round-bush-cd2ac0) | bushes |
| [Bamboo Grove Clump](https://polyfork.dev/asset/bamboo-grove-clump-7c747d) | bamboo |
| [Banana Plant](https://polyfork.dev/asset/banana-plant-978d7f) | wild bananas |
| [Cobra-Head Street Light](https://polyfork.dev/asset/cobra-head-street-light-3e25b8) | the street lights on the median |

## Voices

Every line people say (all in `src/game/lines.ts`, in Manglish) is spoken with a recorded voice made by Kokoro TTS,
the same pipeline as Parking Rush: two women's and two men's voices for other road users, one for you, pre-rendered
into `public/voices/` (one MP3 per voice plus `voices.json`). Kokoro has no Malay, so the tool turns Malay words into
phonemes itself (see the top of `tools/voices/make-voices.ts`). `npm test` fails if any line has no recording.

After adding or changing a line, record again (only new or changed lines are generated):

```bash
cd tools/voices
npm install                  # once (downloads the Kokoro model, ~90 MB, on the first run)
node make-voices.ts          # writes public/voices/*.mp3 and voices.json; the game picks them up
node make-voices.ts --dry    # print how every line will be pronounced, without generating anything
```

## Code map

| Path | What's in it |
|---|---|
| `src/route/route.ts` | The road: km markers, landmarks, the hand-drawn curve and gradients, the lanes, toll plazas, flyovers |
| `src/world/highway.ts` | The streamed world: 100 m chunks of road, rails, signs, flyovers, plazas, the R&R and what stands beside it |
| `src/world/land.ts`, `flora.ts`, `facades.ts`, `signs.ts` | What the chunks are made of: the ground, everything that grows, the buildings' fronts, signs and billboards |
| `src/world/env.ts`, `sky.ts` | Sky, sun, fog, rain and lightning per time of day |
| `src/world/nightLights.ts`, `glow.ts`, `wetLights.ts` | Every vehicle's lights after dark: lamp glows, headlight beams on the road, streaks in the wet (three draw calls for all of them) |
| `src/world/streetLights.ts`, `roadKit.ts` | Where the street lights are and how much light falls where |
| `src/vehicle/` | The two bikes (specs, models, riding physics), the cars, lorries, tankers and buses (`vehicleGeo.ts`, `carMesh.ts`; sizes and colours in `carTypes.ts`), and the people |
| `src/ai/traffic.ts` | Highway traffic: car-following, the fast lane (cruisers, speeders, lane hoggers), signalled and unsignalled lane changes, road rage |
| `src/game/` | The rules and scoring, levels, hazards and road works, everything people say |
| `src/ui/` | Menus, HUD, speech bubbles |
| `scripts/smoke-test.ts` | The headless test |
| `scripts/pack-vehicles.ts`, `pack-scenery.ts` | Make the model packs (see above) |
| `tools/vehicle-viewer.html` | Every vehicle in rows, on the dev server |
