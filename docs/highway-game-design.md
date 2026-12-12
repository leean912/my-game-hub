# Highway motorcycle game: design brainstorm (working title "Rempit Run")

A satire game for the Malaysia Game Hub. You ride from **Seremban to Kuala Lumpur on the North–South Expressway
(E2)** as the worst rider on the road, and the game rewards everything you should never do. Every screen keeps a
straight face: *"Jangan cuba di jalan raya sebenar"* ("Don't try this on a real road").

## Decided so far

| Question | Decision |
|---|---|
| How long is a run | **Compressed run.** All the real landmarks in their real order, signs and odometer show real km, but the world is shrunk about **1:5** (47 km of highway → about 9.4 km of game road), so a full run takes **6–8 minutes**. |
| Crashing | **3 lives.** The rider tumbles off, the combo is lost, and you're back on the bike after about 3 s. The third crash ends the run with a sarcastic *"Masuk wad kecemasan"* (emergency ward) result screen. |
| Bike | **Pick from 3 bikes:** kapcai, scooter, big bike (generic, no real brand names). |
| Extras in v1 | **Road rage**, **rain and flyover shelters**, **toll plaza and road hazards**. No police in v1 (could come later). |

## The route (northbound, Seremban → Sungai Besi toll)

The E2 here is a 3-lanes-each-way expressway with an emergency lane (left shoulder), a concrete median barrier and a
110 km/h limit. Malaysia drives on the left, so the fast lane is on the right, which is where you'll be riding.
Motorcycles go through PLUS toll plazas free, in their own lane on the far left.

| Real km | Game km (÷5) | Place | Status |
|---|---|---|---|
| 263 | 0.0 | **Start:** Seremban interchange (exit 218) and the Seremban toll plaza, motorcycle lane | from search |
| 269.7 | 1.3 | Bandar Ainsdale interchange (exit 217) | from search |
| 274.6 | 2.3 | Seremban R&R (southbound side, across the median) | PLUS release |
| ~275–283 | 2.4–4.0 | Oil palm, cut hills and long climbs between Seremban and Nilai | scenery |
| 284 | 4.2 | Nilai interchange (exit 215) | from search |
| 284.5 | 4.3 | Nilai North interchange (exit 214): the NSE Central Link to KLIA / Putrajaya | from search |
| ~290 | 5.4 | Putra Mahkota / Bangi | **to check** |
| ~297 | 6.8 | Kajang | **to check** |
| ~305 | 8.4 | UPM interchange (exit 209) | from search |
| ~307 | 8.8 | Seri Kembangan | **to check** |
| ~310 | 9.4 | **Finish:** Sungai Besi toll plaza (the northern end of the PLUS ticket system), the KL skyline ahead | from search |

The km markers come from web search snippets (Wikipedia and Catcha listings, plus a PLUS press release), and the
sources disagree by up to a kilometre in places. The rows marked "to check" are from memory. Wikipedia and
OpenStreetMap aren't reachable from this cloud session, so the real curves and exits still need checking (see
open questions).

## The 7 scoring rules as game mechanics

Everything feeds a **combo multiplier** (×1 → ×8, with the ladder *"Kaw!" → "Kaw-kaw!" → "Gila!" → "Rempit Legend"*):
each stunt within 4 s of the last one raises it, and crashing or riding under 60 km/h for 5 s drops it.

| # | Your rule | How it plays | Points (before combo) | The risk |
|---|---|---|---|---|
| 1 | Flash and honk a car that signals to change lane | An AI car's indicator comes on to move into the lane you're in (or about to be in) and you're within 30 m behind. Flash (F) and honk (H) within 2 s of each other and it gives up: indicator off, driver shakes a fist and swears. | Flash +100, honk +100, both = **"Flash + Hon!" +400** | Some drivers cut in anyway, and some change lanes with **no signal at all** |
| 2 | Lane splitting | Ride the lane line between two moving vehicles. Scored per metre, by how much faster you are than them and how tight the gap is. | +2/m; gap < 1 m **"Ngam-ngam!"** ×2; < 0.5 m **"Cukur cermin!"** ("shaving mirrors") ×3; between two lorries ×2 | Cars drift, and a car that changes lane closes the gap on you |
| 3 | Hit the side mirror | Kick (Q/E) right at a car's mirror as you pass, or clip it with your handlebar. The mirror snaps off and spins away. | **+250** | A clip at speed wobbles you (balance), and the driver gets angry (road rage) |
| 4 | Shout at vehicles | Space: your rider shouts a random line at the nearest driver within 8 m (*"Bawak kereta macam siput!"*, *"Lesen beli kat pasar malam ke?"*). The driver shouts back. | +50, and +150 at a raging driver; less each time you shout at the same car | Raises the driver's anger |
| 5 | Ride faster = more points | Points per real km × a speed multiplier. Also "near miss" passes, and a time bonus at the finish. | ≥ 90 km/h ×1, ≥ 110 ×1.5 (*"Over limit!"*), ≥ 130 ×2, ≥ 160 ×3 | Less time to react; potholes and debris hurt more |
| 6 | Kick vehicles | Kick (Q/E) left or right when you're alongside a door. It leaves a dent and the car swerves away. | **+150** | It might swerve back into you, and the driver gets angry. Kick a lorry and you bounce off it instead |
| 7 | Don't fall off, don't crash | A **balance meter**: kicks, mirror clips, potholes, debris, rain and lorry wind blast wobble you, and it recovers when you ride straight. | Clean-ride bonus that grows every km without a crash | Crash = lose the combo and a life. Hitting anything hard, leaning too far, or running out of balance |

## Bikes

| | Kapcai | Scooter | Big bike |
|---|---|---|---|
| Top speed | ~120 km/h | ~95 km/h | ~220 km/h |
| Feel | Nimble, the lane-splitting king | Slow but very stable; comic (*"skuter mak"*) | Heavy and wide; huge speed points, hard to split |
| Width | 0.6 m | 0.65 m | 0.85 m (wide bars: tight gaps are harder) |
| Perk | **Superman tuck** (Shift): lie flat for +10 % top speed, but slower steering and no kicks or shouts | Shouts score +50 % (nobody expects it) | Speed multiplier reaches ×3 |

All three can be picked from the start, with best scores saved per bike.

## Extras

**Road rage.** Every driver has an anger meter. Mirrors, kicks, shouts and flashes fill it. A full one turns them
into a **raging driver**: they tailgate, swerve at you, and try to box you in against a lorry, all while honking,
flashing and yelling. A raging driver behind you shows at the screen edge with an arrow (Parking Rush's off-screen
speech bubbles already do this). Get 300 m clear and it's **"Lepas!" +500**. At most 2–3 raging at once.

**Rain and flyover shelters.** A shower rolls in around Nilai–Bangi. The road goes dark and shiny, lorries throw
up spray, grip drops, and the bike wobbles more. Under every flyover, riders have stopped in the emergency lane
to shelter, with their bikes parked half in the lane. They shout at you as you blast past (*"Woi, hujan ni!"*),
and shouting back counts.

**Toll plazas and hazards.** You start at the Seremban toll plaza and the Sungai Besi toll plaza is the finish
line. The motorcycle lane on the far left is free and safe. Squeezing through the car booths instead scores
*"Smart Tag? Tak ada!"* but the queues are tight. Along the way:
- tyre debris (lorry retreads) to swerve round
- potholes (wobble)
- road works with cones closing a lane: cars merging means lots of indicators, so lots of rule-1 chances
- the odd gravel spill

## Traffic

Kompak cars (slow, in the fast lane), aggressive hatchbacks, sedans, MPVs, express buses, tankers and lorries
(slow, two side by side overtaking at 2 km/h difference: the classic "lorry race"), plus other motorbikes. Drivers
change lanes MOBIL-style: indicator on for a moment first, which is your rule-1 window. Some never signal.

## Levels (pick a bike, then a level)

1. **Pagi Hari Biasa:** weekday morning commute, steady traffic.
2. **Petang Hujan:** afternoon storm, the rain extra all the way through.
3. **Balik KL Lepas Raya:** the post-Raya return jam. Stop-start for kilometres, so lane splitting is the only way.
4. **Malam Jumaat:** Friday night. Fewer cars but faster, more lorries, and drivers rage quicker.

## Controls (proposal)

| Key | Action |
|---|---|
| W / ↑ | Throttle |
| S / ↓ | Brake |
| A D / ← → | Lean / steer |
| Shift | Superman tuck (kapcai) |
| H | Horn (hold) |
| F | Flash high beam |
| Q / E | Kick left / right (aim at the mirror for a mirror smash) |
| Space | Shout |
| C | Camera: chase / helmet cam |
| R | Look back |
| Esc | Pause |

## What carries over from Parking Rush

The new game gets its own folder, like Parking Rush. The shared pieces are **copied** in rather than linked, so
tweaking the bike game can never break Parking Rush.

| Parking Rush piece | Reuse | Change |
|---|---|---|
| Hub: `games.json`, `scripts/build-hub.mjs`, `wrangler.jsonc` | As is | Add a games.json entry and a thumbnail |
| `core/math.ts`, `core/input.ts`, `core/debug.ts` (lil-gui tuning panel) | Copy | New keys; bike sliders instead of car ones |
| `core/cameraRig.ts` | Copy | Rolls with the bike's lean; adds a helmet cam |
| `vehicle/carMesh.ts`, `vehicle/carTypes.ts` | Copy | Cars, lights, indicators and the rider-on-a-kapcai mesh already exist. Add breakable mirrors, dents, bus, tanker, scooter and big bike |
| `ui/bubbles.ts` (speech bubbles, off-screen arrows) | As is | None |
| `ui/hud.ts` + `style.css` | Copy | Same look. The minimap becomes a route strip (Seremban ●──── KL with landmarks); add combo meter, lives and balance bar |
| `audio/sfx.ts` | Copy | Horn, crash, voices as is. Engine retuned per bike (kapcai buzz, scooter drone, big-bike rumble); add wind, rain, kick thud, mirror crack |
| `game/lines.ts` + `tools/voices/` (Kokoro TTS voices, Malay pronunciation) | As is | New line sets: you, drivers, raging drivers, the flyover shelterers |
| `scripts/smoke-test.ts` | Same idea | A headless test bot that rides the whole route |
| `vehicle/playerCar.ts` (Rapier 4-wheel car) | **No** | A new arcade bike model: lean drives turning, plus the balance meter. Two-wheel physics in Rapier is unstable and wouldn't be fun |
| `ai/traffic.ts` (town road graph, junctions, bays) | **Ideas only** | A new `highwayTraffic.ts` with per-lane car following (IDM), lane changes that signal first, lorries, and anger / road rage. It keeps Parking Rush's honk, flash and talk reactions |
| `world/buildWorld.ts` (OSM town) | **No** | A new streamed highway: road chunks built ahead and dropped behind along the route curve, with lane markings, median barrier, guardrails, instanced oil palms, cut hills, green PLUS gantry signs, km posts, flyovers, the R&R, toll plazas and the KL skyline at the end |
| Rapier physics | **Probably dropped** | On a highway everything lives in lane coordinates (distance along the road, offset across it), so box-vs-box overlap is enough. It's lighter, and keeps 60 fps with ~150 vehicles |

## Build order (once the open questions are answered)

1. **Feel:** folder setup, copied modules, a straight test highway, the bike model and chase cam. Riding it has to be fun first.
2. **Traffic:** lanes, car following, signalled and unsignalled lane changes, lorries.
3. **Scoring:** the 7 rules, combo, lives, balance meter, HUD.
4. **Route:** the real curve and landmarks, compressed 1:5, signs, toll plazas, scenery.
5. **Extras:** road rage, rain and flyovers, hazards.
6. **Polish:** voices, scooter and big bike, the 4 levels, result screen, hub card and thumbnail, README.

## Open questions

1. **Name.** *Rempit Run*, *Lebuhraya Rempit*, *Kapcai Kaw-Kaw*, or your own?
2. **Real highway curves.** OpenStreetMap is blocked in this cloud session. Either allow `overpass-api.de` (or
   `api.openstreetmap.org`) in the environment's network settings, or download the E2 extract on your own machine
   like the Parking Rush maps. Otherwise I hand-draw an approximate curve with the landmarks in the right order.
3. **Other riders and lorries.** Can you kick and mirror other motorcyclists too? (Proposal: other bikes are
   shout-only, and kicking a lorry bounces you off.)
4. **Language of the lines.** Manglish like Parking Rush (Malay and English mixed), or something else?
5. **Mobile touch controls in v1?** Parking Rush has none yet.
