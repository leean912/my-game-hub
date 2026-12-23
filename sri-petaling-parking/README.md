# Parking Rush (prototype)

A browser 3D parking game set in the real street layouts of Klang Valley commercial centres. Pick a map on the home
screen: **Sri Petaling** (Bandar Baru Sri Petaling, KL), **SS15** (Subang Jaya) or **Hartamas** (Desa Sri Hartamas, KL).

Map data © OpenStreetMap contributors (ODbL 1.0), including the names of the real restaurants and shops on their lots. How
the streets look, and the names of shops OpenStreetMap doesn't have, were read off street photos © KartaView contributors
(CC BY-SA 4.0), mostly from mid-2020; no photo is used or stored. Where there's no free photo, names and looks are made up,
as are all the parking bays.
The generated maps are in `src/world/maps/`. To rebuild one, download its OSM extract to `data/<map>.osm` (the raw
downloads aren't in git: they carry OSM editors' usernames and businesses' contact details):

```bash
mkdir -p data
curl -o data/sri-petaling.osm "https://api.openstreetmap.org/api/0.6/map?bbox=101.689,3.066,101.696,3.0725"
curl -o data/ss15.osm "https://api.openstreetmap.org/api/0.6/map?bbox=101.5843,3.0722,101.5922,3.0798"
curl -o data/hartamas.osm "https://api.openstreetmap.org/api/0.6/map?bbox=101.6460,3.1588,101.6545,3.1655"
```

then run `node scripts/osm-to-level.ts <map>`, `node scripts/osm-pois.ts <map>` and `node scripts/landscape.ts <map>`
(`<map>` = `sri-petaling`, `ss15` or `hartamas`; writes `src/world/maps/<map>.json`, `<map>-pois.json` and
`<map>-land.json`). OpenStreetMap keeps changing, so a fresh download can give a slightly different map than the
committed one. After changing a map (or the bays), re-run `landscape.ts` for it so the kerbs follow.

The vehicles are packed from their Polyfork GLBs (not in git either) into `public/models/vehicles.bin` +
`src/vehicle/vehicles.json`. To rebuild the pack:

```bash
mkdir -p data/vehicles
for s in compact-hatchback-386417 \
  small-hatchback-car-7e8ab3 \
  saloon-car-06e7d9 \
  family-minivan-924de0 \
  family-crossover-suv-42027f \
  black-hire-minivan-7994f2 \
  city-taxi-eefa91 \
  suburban-pickup-truck-d15ea2 \
  kei-van-211ed5 \
  delivery-van-84f155 \
  delivery-moped-1aa2ce \
  rental-scooter-031ee2 \
  delivery-truck-a9537e \
  box-delivery-truck-4b4d0a \
  garbage-truck-a7ffbf \
  box-truck-7ac56a \
  concrete-mixer-truck-4a8d94 \
  container-truck-c88f08 \
  low-floor-city-bus-c64301; do
  curl -o "data/vehicles/${s%-*}.glb" "https://polyfork.dev/dl/$s.glb"
done
node scripts/pack-vehicles.ts
```
Park as fast as you can (the clock counts up from 0:00) while you deal with double-parkers, honkers, parking thieves and pedestrians crossing between the parked cars.

## Run it

```bash
cd sri-petaling-parking
npm install        # first time only
npm run dev        # then open the URL it prints (usually http://localhost:5173)
```

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm test` | Headless smoke test of driving, parking, AI on every map (runs in Node, no browser); one map: `node scripts/smoke-test.ts ss15` |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Production build into `dist/` (what you deploy) |
| `npm run preview` | Serve the production build locally |

## Deploy

Parking Rush is deployed as part of the Malaysia Game Hub (served at `/parking-rush/`): see the README at the root of
the repo. `npm run build` here still builds the game on its own (served from `/`).

## Controls

| Key | Action |
|---|---|
| W / ↑ | Accelerate |
| S / ↓ | Brake, then reverse when stopped |
| A D / ← → | Steer |
| Space | Handbrake |
| C | Toggle chase / top-down camera |
| R | Rear view: tap to switch on/off, hold to glance back |
| Q / E | Left / right indicator (press again to cancel) |
| H | Horn: sounds for as long as you hold it (tap for a short beep). Sends wrong-way drivers back, turns wrong-way motorbikes aside or round, shoos bay savers, gets double-parkers moving, hurries slow drivers; pedestrians say sorry or scold you. Held, it counts as another honk every 0.9 s |
| F | Flash headlights: stopped = "go ahead" (people cross, a car pulls out of its bay); moving = "coming through" |
| Esc | Pause |
| G | Debug panel (live car tuning, colliders, fps) |
| 1 2 / Enter | Home screen: pick a map (Enter = the last one you played) |
| 1 2 3 4 / Enter | Level menu: pick a level; Esc goes back to the maps |

**To park:** get fully inside a glowing green bay, within 10° of straight, stopped, and hold it for 1 second.

**Lawan arus (wrong-way drivers):** cars with flashing headlights (pink on the minimap) drive down the one-way streets
the wrong way. Block one head-on and honk (H) about three times: it gives up, reverses out with hazards on, and you get +100.
Other drivers honk at it too, so even if you ignore it, it eventually backs out. Traffic keeps the junction behind it clear
only once it gets there (the last few metres), not while it's still reversing up the street. If there's no room in the
side road it means to back into, it takes another one there. (Motorbikes don't back out: see under Motorbikes.)

**Pedestrians:** people walk the five-foot ways in front of the shops, browse, go in and out of shops, and squeeze out
between the parked cars to cross to the shop opposite. Brisk walkers take small gaps in traffic, slow aunties and uncles
wait for a big one, and phone-zombies barely look. AI drivers stop for them (and the impatient ones toot). Honk (H) and a
person either says sorry and hurries across, or stops right there and scolds you. Bumping into someone costs −100.

**Flashing (F):** the polite signal. Flash while stopped and people waiting at the kerb wave thanks and cross in front of
you, and a car waiting to pull out of a bay (or a double-parker waiting to pull out) goes straight away. Flash while moving and people step back or hurry
across (nobody stops to scold you, unlike the horn), and wrong-way drivers get the hint. Oncoming drivers sometimes flash back.

**Banging into cars:** whatever you hit gets shoved away from you (harder hits push further and an off-centre hit
spins it a little), and rocks on its springs. Parked cars and double-parkers only budge up to 0.8 m and set off their
alarm (passers-by tell you off); a moving car's driver stops, leans on the horn and yells at you, then carries on.
Your own car keeps some of its speed instead of stopping dead, and the camera shakes on hard hits. Each bang is still
a −40 scratch and adds damage.

**Levels:** 1 Pagi Yang Tenang, 2 Lunch Hour, 3 Dinner Rush, and **4 Nightmare**: Friday night, 1 free bay, 60 cars
on the road plus 8 snatchers, 14 tailgaters and 14 slow drivers, 140 double-parked cars and 32 double-parked bikes, up to
4 jams at once (the first a few seconds in, every one with a long queue), 4 wrong-way drivers and 90 pedestrians.
Double-parkers (24 / 56 / 90 / 140 cars, 8 / 16 / 24 / 32 bikes) and motorbikes were doubled on the user's request.
The level screen describes each level in words only: no counts of bays, double-parkers or bikes.

**Traffic:** 24 / 32 / 40 / 60 moving cars on levels 1-4 (plus the snatchers), and they stay around you: a car that wanders
more than 250 m away is quietly brought back onto a road 130-210 m from you, out of view, and drives in from there.
Most of the traffic also starts near you. Snatchers that have taken a bay turn into ordinary parked cars once they've
settled (and can pull out again later). Cars that pull out of bays add to the traffic for a while; once there are more
than 8 over the level's number, one well out of view leaves. Through traffic doesn't turn into dead-end streets, and
never enters one it can't legally get out of again (`WAY_OUT` in `src/ai/roadGraph.ts`). It doesn't go round and round
the same little island either: at each junction it prefers a street that leads somewhere it hasn't just been, and a car
or bike that cut or overshot a tight corner carries on from there instead of turning back for it (`aim` in
`src/ai/pathFollower.ts`). Cars cross short gaps between two junctions (a break in a central divider) one direction at
a time; motorbikes don't wait for that. A car stuck in the same spot for 90 s that you can't see quietly leaves, so even
Nightmare never locks up for good. Tune the numbers with `cruisers` in `src/game/levels.ts`.

**Slow drivers** (Nightmare): drivers crawling along at 6-9 km/h hunting for a spot, stopping now and then to peer at the
shops ("Mana parking ni…"). Traffic piles up behind them and toots. Honk (or flash) and they hurry up for a few seconds,
with a sorry or a mouthful. Tune with `slowDrivers` in `src/game/levels.ts`.

**Traffic jams:** every 45-80 s (every ~20 s on Nightmare) something stops dead in a lane near you: a lorry
unloading, a broken-down car (bonnet up, warning triangle) or a small accident with the two drivers arguing. A queue
is already stuck behind it, more traffic piles up and honks, and it shows as ⚠ on the minimap. After 30-75 s it
clears and the queue gets moving. Honk at the blocker and it hurries up a little (and answers back). Tune with
`jamEvery` / `jamMax` / `jamFirst` / `jamQueue` in `src/game/levels.ts`; the jams live in `src/game/jams.ts`.

**Bay savers ("chop"):** sometimes someone is standing in a free bay saving it for a car that's "on the way" (the bay
glows yellow, and yellow on the minimap). You can't park there while they're in it, and ramming them is just −100 for
bumping a pedestrian. Honk (H): soft ones move after a honk or two, stubborn ones argue back and hold out for 8-12
honks (or until they get bored), and some really are waiting for a friend. The friend's car turns up after a while,
from behind you if it can, sits on your bumper if you dawdle, and when it's close they step aside and wave it in: get
into the bay first or it's gone. Shooing one off is +50. How often: `savers` in `src/game/levels.ts` (25% of free bays
on level 1 up to 50% on Nightmare); the people are in `src/game/savers.ts`.

**Double-parkers:** cars and motorbikes stopped in the lane with their hazards on, across the bay mouths, while the
driver is in a shop. Honk at one (H, up to about 25 m in front of you; mashing the horn counts about once a second): a
soft one's driver comes running after a honk or two, a stubborn one shouts back ("Sekejap je!") and holds out for 4-6
honks. Traffic stuck behind one honks at it too, and that adds up. Then the driver says sorry (or grumbles), the hazards
go off and the indicator goes on, and once there's a gap behind it pulls out and drives off as ordinary traffic; with no
gap for 8 s it noses out slowly and the traffic lets it in. A parked motorbike's rider does the same. Getting one moved
with your own horn is +30. They also leave on their own when they're done at the shop (after 0.4-1.6 times `dpStay`,
150 s), and a new one turns up a few seconds later, so each level keeps its numbers: somewhere well away from you, or
now and then, while you're driving, a car in front of you signals, pulls over and double-parks ("Sekejap je!"). Out of
sight, one that leaves just goes. How stubborn: `dpStubborn` in `src/game/levels.ts` (15% of them on level 1 up to 50%
on Nightmare). The drivers live in `src/game/game.ts` (`updateDoubleParkers`), the pulling out and in in
`src/ai/traffic.ts` (`updateDpWait`, `planDpOut`, `pullOverToDoublePark`).

**Motorbikes:** 12 / 20 / 28 / 40 on levels 1-4, plus 0-6 bike snatchers. They lane-split like real riders: about
four times a second a bike looks at the road up to 44 m ahead, right through the next junctions (queued and stopped
cars, you, double-parkers, jams, and anything coming the other way), and picks the best gap, trying lines 20 cm apart.
On a one-way street that's anywhere from kerb to kerb: either edge, or the middle of a squeeze between two
double-parkers. On a two-way road it's the centre line, between the queue and the oncoming cars, or out in the oncoming
lane round a stopped car or a double-parker, but only with nothing coming in that lane: until whatever's coming has
gone by, it waits by the centre line, ready to go. Two bikes meeting between two queues share whatever gap there is
where they pass, mirror to mirror; where they don't both fit (a lorry on one side, say), one waits just short of it and
the other comes through first. A bike only changes line for a clearly better one, and rides at a speed that suits the
room it has (walking pace past mirrors, faster with more room).

With room in front of it and nothing in the way, a bike rides straight on. Something right beside it can only stop it
turning that way, never riding on (`bikeAhead`), and it doesn't wait outside an empty junction for someone still
reversing up another street. Stopped right behind something, it walks the bike sideways into the gap, feet down; turned
at an angle against a bumper or another bike, it rolls back a little or steps aside first (`paddle`, `stepAside`), and
of two bikes in each other's way, the one behind makes room. So in a jam they're the only thing moving. They honk at
anyone up ahead with an indicator or hazards on (including you), park in the lane across the bay mouths
(`bikeDoubleParkers`), ride the wrong way hugging the edge (round whoever's double-parked there, when nothing's coming),
and bike snatchers take the free bays and stay parked there. Honk or flash at a wrong-way rider and it does something
at once. With room to get by, it moves out to the very side of the road and carries on against the traffic. With no room
(your car turned across the road), it makes a tight U-turn, walking the bike back first if it's boxed in, and rides off
in a hurry, and you get +100 (`tellOff`, `sideLine`, `planUTurn` in `traffic.ts`). One left standing with no way through
gives up and turns round too. Riders get the same mix of looks as the pedestrians. Tune with `bikes`, `bikeHunters`,
`bikeDoubleParkers`, `bikeWrongWay` in `src/game/levels.ts`; the bike model is `buildBikeMesh` in
`src/vehicle/carMesh.ts`, the riding in `src/ai/traffic.ts` (`updateBikeLine`), the road ahead as one line through the
junctions in `src/ai/roadLine.ts`.

**Stopping in the road:** the car behind you gives a short toot now and then (every 4-10 s, not a constant blare). If
it's waited a while and the road beside you is clear, it drives round you and cuts back in just in front, sometimes
with a toot and a remark. It waits about 6.5 s on level 1 and 4 s on the hard levels (3 s for a tailgater); if you've
put your indicator on or pulled over to the kerb (double-parking, or waiting for a bay), only 2.5-4 s (1.5 s for a
tailgater). Clear means nothing standing in the way on the line it'll take (the oncoming lane on a two-way road, either
side of a wide one-way street), no oncoming car that would get there while it's out (it counts where that car will be,
not where it is) and nobody crossing; the queue behind it doesn't count. If it's too close to swing out, it backs up
first, and the cars behind shuffle back to give it room. Once one is round, the next follows a second or two later.
Near a junction it still goes if it can get past you first, and turns from out there. If something comes the other way
before it's alongside you, it tucks back in behind you and tries again later. `tryPassing` in `src/ai/traffic.ts`.

**Tailgaters:** some drivers in the traffic are aggressive. If one ends up right behind you while you crawl along looking
for a bay, it sits on your bumper and honks, flashes and shouts (and your stress goes up), more and more the longer you
dawdle. It's just traffic on its own route though: speed up or turn off and it drives on. Nobody follows you around.

**Voices:** everything people say is spoken in a real voice, made with [Kokoro TTS](https://huggingface.co/hexgrad/Kokoro-82M)
(an open-weight text-to-speech model) ahead of time, so the game just plays recordings: two women's and two men's voices
for passers-by and drivers (picked per person, slightly higher or lower), drivers a little muffled from inside their
cars, and your own voice for what you shout. Kokoro has no Malay voice, so the generator writes Malay words out as sounds
itself (Malay spelling is regular: `saya` → "sayə", `tak` → "ta'", `sabar` → "saba", stress on the second-last
syllable) and English words go through Kokoro's English pronunciation, then an English voice says it all.

All the lines are in `src/game/lines.ts`. After changing or adding one, regenerate the recordings (`npm test` fails
until you do):

```bash
cd tools/voices
npm install                 # first time only (Kokoro, ~90 MB model downloaded on the first run)
node make-voices.ts         # only new/changed lines are generated; writes public/voices/
node make-voices.ts --say "Kereta saya on the way!" --voice af_heart   # try one out (preview.wav)
node make-voices.ts --dry   # print how every line is pronounced (phonemes)
```

A word said wrong? Add it to `EN` (if it's English) or `SAY` (its phonemes) in `tools/voices/make-voices.ts`.

**Speech bubbles:** everything people say appears over whoever said it: pedestrians, other drivers (over their car) and
you. A driver shouting at you from off-screen, like the tailgater behind you, gets a bubble pinned to the screen edge
with an arrow pointing at the car.

**Clock:** there's no time limit. The clock counts up from 0:00 and the faster you park, the bigger the time bonus;
your fastest park on each level is saved.

**Maps:** the home screen lists the maps with a little plan of each, how many bays and real shops it has, and your stars
and fastest park there. Pick one and you get its four levels (same difficulty settings on every map); Esc goes back.
Best scores and times are saved per map. The game remembers the last map you played.

- **Sri Petaling:** the commercial centre inside its ring roads (Jalan Radin Anum / Bagus / Tengah, Jalan Radin).
- **SS15, Subang Jaya:** the area inside the five points you gave (3.078577, 101.585815 → 3.073456, 101.586395 →
  3.073407, 101.590660 → 3.076128, 101.590703 → 3.078614, 101.590263), checked against OpenStreetMap. The play area is
  the rectangle around those points plus 12 m, so the edge roads are drivable; that takes in the far side of Persiaran
  Jengka and the houses at the north-east corner as well (a slanted edge would have cut Persiaran Jengka in half).
  246 of its 247 named businesses in the area are on their real lots, including the tenants of SS15 Courtyard and Subang
  Square along the mall fronts. Two SS15-only tweaks to the generated map: no bays in front of houses, and the shop
  fronts are set back to make room for the five-foot way (OSM traces the roof line there, which covers the walkway).
- **Hartamas:** Desa Sri Hartamas, KL: the shophouse grid of Jalan 19/70A to 36/70A, from the user's 5 GPS corners
  (3.163525,101.647495 / 3.164198,101.648350 / 3.163046,101.652913 / 3.160108,101.650198 / 3.161570,101.648707; the
  play area is their bounding rectangle + 12 m). The shop rows on the east and south sides front roads OpenStreetMap
  tags as `service`; here those count as streets (`serviceStreets` in `scripts/osm-to-level.ts`). It's small and
  crowded on purpose: every level has 1.6x the double-parkers, jams come almost twice as often, one more at a time,
  and the first one sooner (`tweak` in `src/world/maps.ts`). Start points: Jalan Desa Sri Hartamas 22, Jalan 24/70A,
  Jalan 26/70A (picked by Claude: change them in `src/world/maps.ts`).
  **Jalan 27/70A** (the user's two points 3.161902,101.649021 to 3.163634,101.650658) is narrow: side (parallel)
  parking along its left kerb only, going from the first point to the second, and no double-parking or jams on it
  (`parallelLeft` in `scripts/osm-to-level.ts`; the segments get `noDP`). Its last ~38 m has shop buildings within
  2 m of the road in the OSM data, so no bays fit there.
  **The car park off Jalan 23/70A** (47 bays): two one-way roads lead in, and the only way out is a one-way car-park
  lane to Jalan 22A/70A. Lanes like that are normally left out of the traffic; this one is let in (`wayOut` in
  `scripts/osm-to-level.ts`), or everyone who turned in would be stuck in there.

**Land cover and kerbs** (`scripts/landscape.ts` → `src/world/maps/<map>-land.json`, drawn by `src/world/landscape.ts`):
the ground between the streets is no longer bare. From the map and OpenStreetMap, on a 0.25 m grid: grass verges,
parks, overgrown plots, woods, open-air car parks (full of parked cars), courts with chain-link fences, a building site
behind blue hoarding, water, playgrounds, paving round the buildings and along footpaths. ~1,400-2,100 trees per map
(rain trees, round broadleaf trees, palms, bushes; never reaching over the road or the bays, so the overhead camera
still sees your car), street lights along the verges, and as scenery the motorways (SPRINT at Hartamas, the New
Pantai Expressway at SS15) with their flyovers and traffic, and the Kelana Jaya LRT viaduct at SS15 with trains running along it.
Checked against Google Maps' satellite view for each map.
**You can only drive on the roads:** the drivable area is the roads, junctions (inside corners rounded off so turns
don't scrape) and bays, and a kerb runs all the way round it, painted black and white along the verges. The kerb is an
invisible wall (tagged `kerb`: no fine, no crash), so verges, car parks, pavements and five-foot ways are no shortcut.
`npm test` checks every bay, every AI lane (with a car's width) and every junction turn is inside it, every start
point is on it, and that driving flat out into the kerb head-on or at 35° never gets the car off the road.

**Buildings and shop fronts** (`src/world/town.ts`; looks only, the colliders still come straight from the footprints):
shop rows are put together lot by lot. `shoplots.ts` builds the five-foot way, the shop in the shade behind it and the roof;
`lotStyles.ts` the storeys above, some twenty kinds of front after the real ones (SS15's arches under tiled roofs, Sri
Petaling's taupe frames and white fins, Hartamas's long tinted windows…). `facadeParts.ts` has the pieces they're made of
and `facadeArt.ts` paints the windows and shop fronts, by day and lit up. The map often has a whole row of shops as one
building: a front is cut into shops of about 6.6 m, and each gets its own shop front and a signboard painted for it
(`shopSigns.ts`), many a second one standing out over the pavement. Houses and flats get their own walls and roofs, and the
buildings everyone knows have a builder each: SS15 Courtyard and Subang Square, Sri Petaling's market under its car park,
Hartamas's fire station and police station… (`landmarks*.ts`).

What's real: footprints and most business names are OpenStreetMap's. How each row is built, its storeys, the boards'
colours, shops the map lacks and the landmarks were read by eye off KartaView's street photos, one file per town:
`streetsSs15.ts`, `streetsSriPetaling.ts`, `streetsHartamas.ts` (board colours of chains and other known places are in
`streetShops.ts`). Where the map and a photo disagree about who trades somewhere, the map wins; which of a building's shops
it is, the photo knows better. The photos show nearly all of SS15's shop fronts, about 60% of Sri Petaling's and 40% of
Hartamas's (its inner streets are missing); the others are built like the rest of their row, with invented names
(`madeUpShops.ts`). To dress another street, add its row to `rows` and its shops to `shops` in the town's file.

**What things are made of** (`src/world/surface.ts`): walls, roofs, pavements and roads share one material. Each triangle says
which stuff it is, and a small pattern painted at start-up (plaster, roof tiles, metal, asphalt, paving, grass…) goes over
its colour, with dark rain streaks running down from the tops of the walls. A whole town is merged into about 120 meshes,
with no picture files to download.

**Sky and light:** `sky.ts` paints a sky for each time of day: the sun, clouds lit from its side, stars, and the glow of the
city toward KLCC at night. Shop windows mirror it, and its colours are the light on everything in the shade. `daylight.ts` sets
the sun to match (in the east in the morning, in the west at dusk) with its shadows, and a haze the colour of the horizon.

**The road** (`roadway.ts`): asphalt with oil down the middle of the lanes, trenches dug up and patched, manhole covers and
worn paint. Beyond the play area the suburb goes on in the haze, rows of roofs and blocks of flats whose windows light up
at night (`skyline.ts`, made up).

**The LRT at SS15** (`src/world/lrt.ts`): the Kelana Jaya line's concrete box girders on portal frames; SS15 station
(concourse, island platform, the long curved roof on white trusses, the tower in grey louvres, the entrance under its folded
canopy with the covered stair up, the stair and link bridge from the SS17 side); and four-car Innovia Metro 300 trains in
Rapid KL's white and blue, running as often as before. Drawn by hand after street photos: a likeness, not a
survey. OpenStreetMap's outline of the station roof covers Persiaran Jengka and the game treats it as solid, so the road
under it is shown closed (water barriers, "Jalan Ditutup"), though some AI traffic still passes through.

**Scenery models** (`public/models/scenery/`) are by [Polyfork](https://polyfork.dev), CC BY 4.0 (attribution
optional; credited here): [Sycamore Fig Tree](https://polyfork.dev/asset/sycamore-fig-tree-f57765) (the rain trees,
repainted tropical green, no figs), [Plane Tree](https://polyfork.dev/asset/plane-tree-01be2e) (round broadleaf
trees, brown bark), [Palm Tree](https://polyfork.dev/asset/palm-tree-a307da),
[Round Bush](https://polyfork.dev/asset/round-bush-cd2ac0) and
[Cobra-Head Street Light](https://polyfork.dev/asset/cobra-head-street-light-3e25b8). They're drawn within 120 m of
you; further off (and if a model fails to load) each is a few simple faceted shapes (`Scenery` in
`src/world/landscape.ts`, loading in `src/world/sceneryModels.ts`).

**Vehicles** are Polyfork models too (CC BY 4.0, credited below), 19 kinds: the streets get the Malaysian mix (Myvis,
sedans, Axias, MPVs, SUVs, black Alphards, red taxis, small vans; pickups and delivery vans in the traffic and among
the double-parkers; kapcais and scooters), the lorries unloading in jams are box lorries of two kinds, and the
motorways get lorries of every size, cement mixers, container lorries, rubbish trucks and buses (in the left lane).
`scripts/pack-vehicles.ts` scales each model to its size in the game (`src/vehicle/carTypes.ts`: colliders, gaps and
bays go by these), cuts out its head lamps, tail lamps and indicators so they light up, brake and blink (adding amber
indicators and white reversing lamps where a model has none), keeps its wheels apart so they turn and steer, and packs
the lot into one 584 KB file (the GLBs are 6 MB). Each vehicle is then one mesh and one draw call: its paint, lamps
and wheels are all done in one shader (`VehicleMaterial` in `src/vehicle/vehicleGeo.ts`). Vehicles within 110 m of you
are models (casting shadows within 50 m), further off they're the old box cars; the cars in the bays, the car parks and
on the motorway are instanced, one draw call per kind (`ParkedInstances` in `src/vehicle/carMesh.ts`). If the pack
fails to load, every vehicle is a box car. `/tools/vehicle-viewer.html` on the dev server shows them all, by day and night.

| Model | In the game |
|---|---|
| [Compact Hatchback](https://polyfork.dev/asset/compact-hatchback-386417) | kompak (a Kancil / Axia) |
| [Small Hatchback Car](https://polyfork.dev/asset/small-hatchback-car-7e8ab3) | hatchback (a Myvi), and your car (yellow) |
| [Saloon Car](https://polyfork.dev/asset/saloon-car-06e7d9) | sedan |
| [Family Minivan](https://polyfork.dev/asset/family-minivan-924de0) | MPV |
| [Family Crossover SUV](https://polyfork.dev/asset/family-crossover-suv-42027f) | SUV (Malaysian number plates) |
| [Black Hire Minivan](https://polyfork.dev/asset/black-hire-minivan-7994f2) | the big black luxury MPV (an Alphard / Vellfire); some white or silver |
| [City Taxi](https://polyfork.dev/asset/city-taxi-eefa91) | red budget taxi (the green stripe repainted white) |
| [Suburban Pickup Truck](https://polyfork.dev/asset/suburban-pickup-truck-d15ea2) | double-cab pickup (traffic, double-parking, the motorway: too long for a bay) |
| [Kei Van](https://polyfork.dev/asset/kei-van-211ed5) | small box van (a Gran Max; black number plates) |
| [Delivery Van](https://polyfork.dev/asset/delivery-van-84f155) | high-roof delivery van (traffic, the double-parkers, the motorway) |
| [Delivery Moped](https://polyfork.dev/asset/delivery-moped-1aa2ce) | kapcai, with or without its food box (the rider is the game's own) |
| [Rental Scooter](https://polyfork.dev/asset/rental-scooter-031ee2) | scooter, with or without its top box |
| [Delivery Truck](https://polyfork.dev/asset/delivery-truck-a9537e) | small lorry (unloading in a jam), the motorway |
| [Box Delivery Truck](https://polyfork.dev/asset/box-delivery-truck-4b4d0a) | aluminium-box lorry (unloading in a jam), the motorway |
| [Garbage Truck](https://polyfork.dev/asset/garbage-truck-a7ffbf) | rubbish truck, Alam Flora green and white (the motorway) |
| [Box Truck](https://polyfork.dev/asset/box-truck-7ac56a) | big box lorry (the motorway) |
| [Concrete Mixer Truck](https://polyfork.dev/asset/concrete-mixer-truck-4a8d94) | cement mixer (the motorway) |
| [Container Truck](https://polyfork.dev/asset/container-truck-c88f08) | container lorry (the motorway) |
| [Low-Floor City Bus](https://polyfork.dev/asset/low-floor-city-bus-c64301) | city bus, white and red (the motorway) |

**After dark** (level 3 at dusk, level 4 at night) the street lights come on, each with a glowing lamp and a pool of
light on the road under it, and everything driving has its lights on: headlights that throw light on the road ahead,
tail lamps (brighter when braking), the motorway traffic too, and the LRT trains (lit windows, head and tail lamps).
Your car has real dipped headlights (F still flashes full beam). Parked cars stay dark; double-parkers and the
vehicles blocking a jam keep their hazards and parking lights on. The glows and pools of light are a few draw calls
however much traffic there is (`NightLights` in `src/world/nightLights.ts`).

**Side parking (parallel bays):** 6 m x 2.4 m bays along the kerb (`p: 1` in the map file). Park lined up with the
kerb either way round for a +150 "Parallel-parking pro" bonus. AI drivers do it like real ones, turning about the
rear axle (`startManeuver` / `runManeuver` in `src/ai/traffic.ts`): pull up alongside the car in front with the
indicator on while the traffic behind keeps back, reverse in (full lock, straight, opposite lock; solved from wherever
they stopped), and pull out by backing up a little and turning out. The numbers were worked out offline against MPVs
parked either side; MPVs are too long to get in in one go, so they don't try. Motorbikes ride straight in.

**Start points:** every round starts at one of three real spots on the map, picked at random whatever the level.
Sri Petaling: Jalan Merah Silu (heading east), the west end of Jalan Radin, or Jalan Merah Caga (heading north).
SS15: Jalan SS 15/4 (the café street, heading north-east), Jalan SS 15/4D (heading west) or Jalan SS 15/3B (heading
east). The free bays are different every round too. Behind the menu your car waits in a bay near the start, so the
traffic keeps flowing.

## What's in the prototype (vs. the plan)

| Plan phase | Status |
|---|---|
| 0 Setup | ✅ Vite + TypeScript + Three.js + Rapier, folder layout from the plan |
| 1 Car feel | ✅ Rapier `DynamicRayCastVehicleController`, fixed 60 Hz physics, chase + top-down camera, lil-gui tuning panel |
| 2 OSM map | ✅ Two whole commercial centres from OpenStreetMap, picked on a home screen: Sri Petaling and SS15 (roads, one-way rules, building footprints, ~95 / ~245 real restaurants, cafés and shops signposted on their own lots, mall tenants along the mall fronts); bays generated along shop fronts |
| 3 Game loop | ✅ Bays, park detection, count-up clock with best times, states, scoring, HUD, minimap, one-way warning, instant retry |
| 4 Chaos | ✅ Double-parkers (incl. one-car squeezes) that come and go, and signal and pull out when honked at; lane-graph traffic that queues properly and drives round you when you stop; motorbikes that find the gaps and lane-split; aggressive tailgaters mixed into traffic (honk with rising impatience when stuck behind you, never follow you), parking thieves with indicators, cars leaving bays, wrong-way drivers you can honk back out, pedestrians crossing between parked cars |
| 5 Art | 🟡 Polyfork vehicle models (19 kinds) with working lamps, Polyfork trees and street lights, land cover, shop rows, signboards and landmarks built after street photos, mamak tables; painted skies for morning, noon, dusk and night, with street lights and headlights |
| 6 Sound | 🟡 Voices are real speech (Kokoro TTS, generated ahead of time in `tools/voices/`); engine, horns, crash and clicks are still synthesised with Web Audio. Swap those for real CC0 sounds later |
| 7 Mobile | ❌ No touch controls yet |
| 8 Levels | 🟡 4 levels with stars, best score and fastest time saved in the browser. Every level has only 1–3 free bays; difficulty comes from double-parkers, tailgaters, slow drivers, jams, traffic aggression and spot-snatchers (level 4, Nightmare, at night, turns everything up) |
| 9 Launch | ❌ |

## Where things live

```
src/
  main.ts              boot + game loop (fixed-step physics, interpolated rendering)
  core/                physics wrapper, input, camera, debug panel, math
  vehicle/             player car (physics + tuning values), vehicleGeo.ts (the vehicle models, their shader),
                       carMesh.ts (vehicle meshes, lights, parked cars instanced), carTypes.ts (sizes, the traffic mix)
  world/               maps.ts (the list of maps: data, real shops, start points), mapData.ts (the current map,
                       setMap), buildWorld.ts (meshes + colliders), roadway.ts (streets, bays, paint, pavements),
                       landscape.ts (grass, trees, kerb walls, car parks, motorway), lrt.ts, skyline.ts (what's beyond),
                       town.ts (the buildings: shoplots.ts, lotStyles.ts, facade*.ts, landmarks*.ts, streets*.ts,
                       madeUpShops.ts, shopSigns.ts, shopAtlas.ts), surface.ts (plaster, tiles, asphalt...), sky.ts and daylight.ts,
                       sceneryModels.ts (Polyfork models), nightLights.ts (street lights and headlights after dark),
                       bays, bay markers, five-foot ways
  ai/                  road graph, path follower, traffic (cruisers, tailgaters and slow drivers, thieves, leavers, wrong-way drivers)
  game/                levels.ts (level presets), game.ts (rules, scoring, states)
  ui/                  HUD, menus, minimap
  audio/               synthesised sound effects
scripts/smoke-test.ts  headless test of the game rules
scripts/landscape.ts   land cover, the drivable outline, trees... for one map (from the map + OSM)
scripts/pack-vehicles.ts  the vehicle models (data/vehicles/*.glb) into public/models/vehicles.bin
tools/vehicle-viewer.html every vehicle side by side, by day and night (dev server only)
```

**Easy things to tweak**

- Level difficulty: `src/game/levels.ts` (free bays, double-parkers and how stubborn they are, snatchers, tailgaters, slow drivers, jams, aggression, pedestrians, time of day).
- Real shop names: `node scripts/osm-pois.ts <map>` re-reads `data/<map>.osm` and rewrites
  `src/world/maps/<map>-pois.json` (name, Chinese name, kind, position; branch suffixes like "SS15" or
  "@ SS15 Courtyard" are trimmed for the signboard). Each business is signposted on the lot it's mapped in
  (`placeBusinesses` in `src/world/buildWorld.ts`), over the shop nearest its place on the map if the building has several;
  a mall gets a row of boards, one per tenant. To add a place that's missing, add it on openstreetmap.org, re-download the area to
  `data/<map>.osm` and re-run the script.
- Start points: `starts` for each map in `src/world/maps.ts` is a list of GPS coordinates (lat, lng, straight from
  Google Maps) plus which way to face on a two-way road; each is snapped onto the right lane automatically. Each round
  picks one at random.
- Adding a map: download the area from openstreetmap.org (Export, or
  `https://api.openstreetmap.org/api/0.6/map?bbox=<west>,<south>,<east>,<north>`) to `data/<id>.osm`, add its play area
  to `AREAS` in `scripts/osm-to-level.ts`, run both scripts with the id, add an entry to `MAPS` in `src/world/maps.ts`
  and the id to the `test` script in `package.json`.
- Car feel: press **G** in-game, drag sliders, click "copy car values", paste into `carParams` in `src/vehicle/playerCar.ts`. Slider changes are also remembered in your browser.
- Map data: generated by the scripts above; don't edit the JSON by hand.
