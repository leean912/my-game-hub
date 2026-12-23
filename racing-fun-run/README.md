# Racing Fun Run (prototype)

A satirical browser 3D race: eight of you on real Malaysian roads. Two maps: the **real road to Genting
Highlands**, from the Karak Highway ramp at Genting Sempah to Jalan Tan Sri Lim Goh Tong at Resorts World (18.7 km
at full size, every bend and hairpin where it really is), and the **Sepang International Circuit** (5.54 km, 15
corners, round and round). More maps are coming. Illegal street racing kills people. Don't do any of this.

(It was called Genting Fun Run, at `/genting-fun-run/`; the hub redirects the old address here, and saved best
times and settings keep their `gfr-` keys so they carry over.)

The road is traced from OpenStreetMap along the same route Google Maps gives (18.8 km, via Jalan Utama Genting
Highlands and the Gohtong Jaya roundabout), with heights from NASA's SRTM elevation data: 528 m at the start, up
to ~950 m, down into Gohtong Jaya, then the long climb with the hairpins past Chin Swee to ~1,700 m. The land
around it, the downhill carriageway beside it, the side roads and the buildings (Gohtong Jaya, the hotels and
towers at the top) all come from the same data.

## Run it

```bash
cd racing-fun-run
npm install        # first time only
npm run dev        # then open the URL it prints
```

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm test` | Headless smoke tests (Node, no browser), one per map. Genting: the road, the handling, crashing, a bot racing to the top on every vehicle and race, arriving long after the rivals, the weather, the rivals, the voices. Sepang (`scripts/smoke-sepang.ts`): the lap against the real circuit, the ground and buildings, gravel, barriers, corner cutting, every race, being a lap down |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Production build into `dist/` |
| `npm run build-map` | Rebuild the Genting map from the raw data (see below) |
| `npm run build-sepang` | Rebuild the Sepang map (see below) |

Deployed as part of the Malaysia Game Hub at `/racing-fun-run/` (see the README at the root of the repo).

## Maps

The first screen is the map picker: **Genting Highlands** and **Sepang International Circuit**. The road is worked
out as the page loads, so picking the other map reloads it (`?map=sepang`). The maps are listed in
`src/game/maps.ts`; each has its road data in `src/route/` and its world in `src/world/` (`genting.ts`, `sepang/`).

## The race

Pick a map, then a **Big Bike** or a **Sports Car**; the seven rivals get the same. First to the top (or over the
line after the last lap) wins. Crashing costs you time (a bike throws you off, a car spins), never the race.

- **Nothing steers for you** (as in Rempit Run): turn into every bend yourself, brake before it, or meet the
  guardrail. Climbs slow you, descents speed you up.
- **Drift (hold Space or Shift), on either:** the back steps out (the bike's rear wheel sliding, the car on the handbrake)
  and you turn much tighter, about a 10 m circle instead of 30 at 60 km/h, for the hairpins, but it scrubs speed.
- **Big Bike:** 180 km/h, threads the gaps in the traffic. Knocks cost balance; at zero you're off.
- **Sports Car:** 230 km/h, more grip, shrugs off a bump, too wide for the gaps.
- **The rivals** use the same physics with a computer on the controls: they take racing lines, brake for the
  bends, find a way through the traffic (on a bike: splitting lanes and riding the shoulder; in a car: through the gaps,
  flashing a slow car in the right lane over), cover your line when you're right behind, lean on you when you're alongside,
  sometimes get a bend wrong, drift the tightest hairpins, and have plenty to say (recorded voices). Shout back with **T**.
  Once they've finished they ease off and drive on, clear of anyone still racing: off the road at the top (where the
  traffic leaves it too), or off the circuit when they're out of your sight.
- **The traffic:** cars, tour buses and lorries crawling up the left lane, a **lane hogger** in the right lane
  every few minutes (flash and honk all you like, it takes its time moving over), and groups of **sports cars** racing up
  through everything. Everyone keeps to their lane. Flash (**F**) or honk (**H**) the car in front of you: in the right
  lane it signals and moves over to the left when there's room (a hogger only after a while, the stubborn ones longer);
  in the left lane it stays put and the driver tells you to overtake on the right. Oncoming traffic on the way down.

| Race | |
|---|---|
| 1. Pagi Isnin | Monday morning: light traffic, maybe a shower |
| 2. Hujung Minggu | The weekend: busy, express buses, showers about |
| 3. Evil | In the clouds: mist from the bottom, thick higher up, everyone's headlights on; packed road, rough rivals |

At full size a race takes about 13–17 minutes. Car races get a bit less traffic than bike races (a car can't
squeeze through the gaps).

### Round Sepang

No traffic, just the eight of you from a staggered grid. The rivals take the racing line, and the circuit punishes
you for leaving it: kerbs rattle, grass is slippery, gravel drags you down and a bike gets thrown about in it, and
cutting across the inside of a bend gains nothing. The barriers are walls. The HUD shows your lap, this lap's time and
your best, and the next corner.

| Race | |
|---|---|
| 1. Latihan | Two laps under the noon sun, maybe a shower |
| 2. Hari Lumba | Three laps in the afternoon, rougher rivals |
| 3. Evil | Three laps in the afternoon thunderstorm: pouring, lightning, headlights on |

A lap takes about 2¾–3½ minutes.

## How it looks

The look is Rempit Run's, fitted to these two maps. It's always daytime: headlights are for the mist and the storm.

- **Skies** (`src/world/sky.ts`): each race has its own, painted once when it starts: Monday morning's low sun and haze,
  the weekend's noon, the cloud Evil climbs into, Sepang's noon, afternoon and thunderstorm. The same picture lights
  everything and reflects in paint, glass and the wet road. How each one looks is a table in `src/world/skies.ts`. In a
  shower the sky goes grey, the sun nearly goes and the road turns dark and shiny.
- **Genting's road** (`asphalt.ts`, `roads.ts`): worn asphalt with patches, sealed cracks, oil and skid marks, steel
  guardrails, cat's eyes and reflectors that shine back at your headlights. Street lamps through Gohtong Jaya and at the
  top (made up, like the chevrons) come on in Evil. Their light is worked out as the map is built and kept in the road
  and the land.
- **Lights** (`src/game/lights.ts`): in Evil, on both maps, every vehicle's lamps glow, light the road ahead and
  streak on wet asphalt, and at Sepang the floodlights are on. The only real light source is your own headlight, so a full
  road of them costs next to nothing.
- **Vehicles** (`src/vehicle/`): a car, a lorry or a bus is one mesh in one draw call, its lamps and turning wheels done
  in its shader. Bodies lean in the bends and dip under braking. From behind the wheel (**C**) you look over a dashboard
  and a steering wheel that turns with you (`cockpit.ts`).
- **Slow graphics cards:** if frames stay slow for two seconds, the picture gets a little coarser rather than jerky
  (`src/core/sharpness.ts`).
- **Plants** (`plants.ts`, `foliage.ts`): they sway with the wind, harder in the rain, and the sun shines through the crowns.

## Controls

| Key | Action |
|---|---|
| **W / S** (or ↑ ↓) | Throttle / brake |
| **A / D** (or ← →) | Steer |
| **Space** or **Shift** (hold) | Drift: turn much tighter, lose speed. (Shift is there because W + A + Space is a combination many cheap and laptop keyboards can't send at once: if the drift won't come on while you hold W, use Shift. **G** shows the keys the game is getting.) |
| **F** | Flash your headlights |
| **H** | Horn (hold) |
| **T** | Shout |
| **C** | Helmet / cockpit camera |
| **R** | Look back (tap to switch, hold to glance) |
| **Esc** | Pause |
| **G** | Debug panel (tuning, god mode, jump up the road, fps) |

## The map data

`src/route/genting.json` (the road, the way down, side roads, buildings, landmarks) and
`src/route/genting-terrain.json` (the elevation grid) are generated by `scripts/build-map.ts` from raw downloads in
`data/`, which is git-ignored. To rebuild them:

```bash
mkdir -p data && cd data
# The race route and the way down (OSRM demo server, OpenStreetMap data)
curl -o route-up.json "https://router.project-osrm.org/route/v1/driving/101.774654,3.347465;101.792037,3.421503?overview=full&geometries=geojson&steps=true&annotations=nodes"
curl -o route-down.json "https://router.project-osrm.org/route/v1/driving/101.792037,3.421503;101.774654,3.347465?overview=full&geometries=geojson&steps=true&annotations=nodes"
# Roads, buildings and named places around it (Overpass API; retry another mirror if it's busy)
curl -o osm.json --data-urlencode 'data=[out:json][timeout:120];(way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|service|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"](3.335,101.752,3.437,101.812);way["building"](3.335,101.752,3.437,101.812);relation["building"](3.335,101.752,3.437,101.812);nwr["name"]["tourism"](3.335,101.752,3.437,101.812);nwr["name"]["amenity"~"place_of_worship|fuel|cafe|restaurant|hospital|police|school"](3.335,101.752,3.437,101.812);nwr["place"](3.335,101.752,3.437,101.812);nwr["natural"="peak"](3.30,101.72,3.47,101.84););out body geom;' https://overpass-api.de/api/interpreter
# SRTM 1-arc-second elevation (AWS open data, ~25 MB unzipped)
curl -o N03E101.hgt.gz https://s3.amazonaws.com/elevation-tiles-prod/skadi/N03/N03E101.hgt.gz && gunzip N03E101.hgt.gz
cd .. && npm run build-map
```

What the builder does: smooths the OSM centre line (and opens up any bend tighter than 12 m, e.g. the junction
turn just before the finish), follows the road a little before the start and past the finish, samples SRTM for
the heights (smoothed, at most 15%), levels the downhill carriageway with the race road where they run side by
side, keeps the side roads that branch off within ~900 m, and the buildings within 800 m (heights from OSM where
tagged, otherwise guessed from the footprint; with their OSM type, colours and roof shape; leaving out the theme
park's underground outline, the rides tagged as buildings and footprints mapped twice).

Where the way down runs beside the race road (most of the way from Genting Sempah to past Awana), OSM's two
lines wander 6 to 16 m apart, so at load `src/route/route.ts` lays the way down out again at the real spacing,
level with the race road, and the side roads that join it move with it. What divides the two directions is
taken from Google Street View (May 2024) by race km: a double guardrail at Genting Sempah, a concrete wall up to
km 7.5, a hedge on a stone kerb through Gohtong Jaya and the Awana junctions, and on Jln Utama Genting Highlands
(km 10.15-10.9 and 12.55-14.7) no divider at all, one four-lane road with a double white line down the middle.
The race road's right edge stays a wall for the physics there too, so you can't cross into the oncoming lanes.

The game draws each building in the style of what it is (`src/world/buildings.ts`), after how they look on Google
Maps: flats with balconies and water tanks on the roof, hotels, glass malls, Gohtong Jaya's shophouses with their
signboards (no lettering), houses and temples under hip roofs, canopies on posts that follow the slope, the mosques'
domes; First World Hotel's patchwork of colours, Genting Grand's crown and Arena of Stars' striped dome. Guessed
heights are trimmed to the kind of building, and the big hotels at the top (no height in OSM) get heights from their
shadows on the satellite view. Windows light up in the mist. Buildings that can't be seen from anywhere on the race
road (`src/world/sightlines.ts`: the middle of the resort at the top, behind the hotels the road goes round) are left
out; the forest draws its trees in a cheaper version beyond ~550 m, and only the trees by the road cast shadows.

Simplified on purpose: the road is two lanes all the way up (OSM has a third, climbing lane in a few places); the
cross-section is the same everywhere (a guardrail where the land drops away, a kerb and drain along the
cuttings); the forest (by height: hill forest with emergents, bamboo and bananas lower down, cloud forest with tree
ferns higher up), signs, chevrons and crowds are made up.

## The Sepang data

`src/route/sepang.json` (the lap, its widths, run-off, walls, kerbs, racing line, buildings, roads, trees) and
`src/route/sepang-terrain.json` (the ground) are generated by `scripts/build-sepang.ts` from `data/` (git-ignored):

```bash
mkdir -p data/sepang-osm data/sepang-srtm
# OpenStreetMap: everything round the circuit (Overpass API; retry another mirror if it's busy)
curl -o data/sepang-osm/osm.json --data-urlencode 'data=[out:json][timeout:180];(way(2.742,101.716,2.780,101.754);relation(2.742,101.716,2.780,101.754);node["natural"](2.742,101.716,2.780,101.754);node["man_made"](2.742,101.716,2.780,101.754);node["tourism"](2.742,101.716,2.780,101.754);node["name"](2.742,101.716,2.780,101.754););out body geom;' https://overpass-api.de/api/interpreter
# SRTM 1-arc-second elevation (AWS open data, ~25 MB unzipped)
curl -o data/sepang-srtm/N02E101.hgt.gz https://s3.amazonaws.com/elevation-tiles-prod/skadi/N02/N02E101.hgt.gz && gunzip data/sepang-srtm/N02E101.hgt.gz
npm run build-sepang
```

From OpenStreetMap: the circuit's line and outline (so its real width all the way round), the pit lane, gravel and
grass, walls and fences, the grandstands, hillstands, pit building and other buildings, roads, paths, water, woods
and palm estates. The line is checked against the official 5.543 km.

Read off Google satellite imagery (2026) and Street View (2013), as tables at the top of the builder, because
OpenStreetMap doesn't have them: the paved run-off and its colours, the gantries across the track, the Jalur Gemilang
beside the K1 stand and the painted mall, the grass banks that the 30 m elevation data flattens (with their palm
rows), and the roof on the C3 hillstand. The stands, roofs, pit building, tower, umbrella canopy and barriers are
modelled in `src/world/sepang/` after how they look there. No imagery is included, and there are no sponsors: the
boards and banners carry only the circuit's name.

## Voices

Every line (`src/game/lines.ts`) is pre-recorded with Kokoro TTS, as in Rempit Run and Parking Rush:

```bash
cd tools/voices && npm install && node make-voices.ts
```

`npm test` fails if a line has no recording.

## Credits

Road, circuit and buildings © OpenStreetMap contributors (ODbL 1.0). Elevation: SRTM (NASA / USGS), public domain.
Genting's route via OSRM. Sounds synthesised with Web Audio; voices by Kokoro TTS. No real brands, makes or riders.

The vehicle models (`public/models/`) are by [Polyfork](https://polyfork.dev), each
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), repainted in the game:

| File | Model | In the game |
|---|---|---|
| `gt3.glb` | [GT3 Gymkhana Car](https://polyfork.dev/asset/model-of-a-gt3-32b70d) | the racers' Sports Car, and the sports cars in the traffic (`src/vehicle/gt3.ts`) |
| `vehicles.bin` | [Compact Hatchback](https://polyfork.dev/asset/compact-hatchback-386417) | kompak |
| | [Small Hatchback Car](https://polyfork.dev/asset/small-hatchback-car-7e8ab3) | hatchback |
| | [Saloon Car](https://polyfork.dev/asset/saloon-car-06e7d9) | sedan |
| | [Family Minivan](https://polyfork.dev/asset/family-minivan-924de0) | MPV |
| | [Family Crossover SUV](https://polyfork.dev/asset/family-crossover-suv-42027f) | SUV |
| | [Black Hire Minivan](https://polyfork.dev/asset/black-hire-minivan-7994f2) | the big luxury MPV |
| | [City Taxi](https://polyfork.dev/asset/city-taxi-eefa91) | red taxi |
| | [Suburban Pickup Truck](https://polyfork.dev/asset/suburban-pickup-truck-d15ea2) | pickup |
| | [Kei Van](https://polyfork.dev/asset/kei-van-211ed5) | small van |
| | [Delivery Van](https://polyfork.dev/asset/delivery-van-84f155) | delivery van |
| | [Delivery Moped](https://polyfork.dev/asset/delivery-moped-1aa2ce) | kapcai (the riders are the game's own) |
| | [Rental Scooter](https://polyfork.dev/asset/rental-scooter-031ee2) | scooter |
| | [Delivery Truck](https://polyfork.dev/asset/delivery-truck-a9537e) | small lorry |
| | [Box Delivery Truck](https://polyfork.dev/asset/box-delivery-truck-4b4d0a) | aluminium-box lorry |
| | [Garbage Truck](https://polyfork.dev/asset/garbage-truck-a7ffbf) | rubbish lorry |
| | [Box Truck](https://polyfork.dev/asset/box-truck-7ac56a) | big box lorry |
| | [Concrete Mixer Truck](https://polyfork.dev/asset/concrete-mixer-truck-4a8d94) | cement mixer |
| | [Container Truck](https://polyfork.dev/asset/container-truck-c88f08) | container lorry (in the file, not on this road: it'd never get round the hairpins) |
| | [Aviation Fuel Tanker Truck](https://polyfork.dev/asset/aviation-fuel-tanker-truck-37ed29) | tanker |
| | [Low-Floor City Bus](https://polyfork.dev/asset/low-floor-city-bus-c64301) | town bus |
| | [Single-Deck City Bus](https://polyfork.dev/asset/single-deck-city-bus-397d79) | express bus |

`vehicles.bin` is Rempit Run's vehicle pack, resized and with the lamps, mirrors and wheels set apart; what's where in it
is in `src/vehicle/vehicles.json`, which kinds are on the road and in what colours in `src/vehicle/carTypes.ts`. Rempit
Run's `scripts/pack-vehicles.ts` makes both, from the traffic's original `.glb` files among others. That's why those are
still in `public/models/`, though this game no longer loads them. To look at every vehicle, run `npm run dev` and open
`/tools/model-viewer.html`.

The scenery models (`public/models/scenery/`) are by Polyfork too, each CC BY 4.0, set up in
`src/world/sceneryModels.ts` (the temple pieces' roofs repainted in orange glazed tiles, the banana a fresher green):

| File | Model | In the game |
|---|---|---|
| `tree-fern.glb` | [Tree Fern](https://polyfork.dev/asset/tree-fern-78320e) | tree ferns by the road, close up |
| `bamboo-clump.glb` | [Bamboo Grove Clump](https://polyfork.dev/asset/bamboo-grove-clump-7c747d) | bamboo by the road (below ~1,250 m), close up |
| `banana-plant.glb` | [Banana Plant](https://polyfork.dev/asset/banana-plant-978d7f) | wild bananas (below ~1,050 m), close up |
| `tropical-fern-bush.glb` | [Tropical Fern Bush](https://polyfork.dev/asset/tropical-fern-bush-c70147) | ferns along the verges |
| `chinese-pagoda.glb` | [Chinese Octagonal Pagoda](https://polyfork.dev/asset/chinese-octagonal-pagoda-e8d7aa) | the pagoda at Chin Swee |
| `chinese-archway.glb` | [Chinese Paifang Archway](https://polyfork.dev/asset/chinese-paifang-archway-8a9e41) | the archway over Chin Swee's road |
| `chinese-pavilion.glb` | [Chinese Hexagonal Pavilion](https://polyfork.dev/asset/chinese-hexagonal-pavilion-09d04e) | pavilions at Chin Swee's lookout and holy water |
| `rooftop-water-tank.glb` | [Rooftop Water Tank](https://polyfork.dev/asset/rooftop-water-tank-2b2842) | the water tanks on the flats' and shophouses' roofs |

The plants are drawn as the model within ~140 m of the camera and as a cheap stand-in of the same size further away
(`src/world/plants.ts`). Only trees more than about 550 m away stand still in the wind. Without a model (it didn't load),
the stand-in is used everywhere.
