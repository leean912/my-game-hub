# Smarter NPC driving: findings and plan

Status 2026-12-22: **Phases 1-3 are built** (see [What was built](#what-was-built)); Phase 4 (extras) is not.
Motorbikes that still stood about with a clear road in front of them were fixed after that (see
[Bikes standing with a clear road ahead](#bikes-standing-with-a-clear-road-ahead) at the end). Covers four reported
problems:

1. Motorbikes don't lane-split, even with space in front of them.
2. Motorbikes get stuck behind double-parked or stopped cars. They should squeeze past when there's room, or use
   the other side of the road when nothing is coming.
3. Honked double-parkers just disappear. They should signal and drive off.
4. When you signal and double-park, the traffic behind you stays stuck. After a while it should go round you and cut
   in front.

## How it was checked

Each problem was set up in the headless simulation that `npm test` uses: the real `Game` and `Traffic` code with
Rapier, no rendering. The runs used Sri Petaling and SS15 with level 3 (Dinner Rush) settings and measured what the
NPCs did.

| | Situation | What happened |
|---|---|---|
| A | A bike comes up behind you, stopped mid-block with 3 cars queued behind you, on a two-way road | It stood still 15 of 20 s behind the last car and never passed, on both maps. On a one-way street it passed fine. |
| B | A bike behind one stopped car on a two-way road, nothing coming | It stood still 14.5 of 20 s and never went round. |
| E | A bike reaches a jam (a broken-down car) | Two-way road: it stood still 19 of 25 s. One-way street: it got through. |
| C | 2 minutes of level 3 with you idle | 27 of 114 double-parkers were deleted on the spot. In a 3-minute run, 28 of the 30 deletions were set off by a **motorbike** stuck behind a double-parker on a one-way street. |
| D | You stop at the kerb with your indicator on, on a two-way road | With 1 car behind you, it went round after 4 s. **With 3 cars behind you, none went round in 40 s** (12 honks). |
| F | The same on a narrow (5 m) one-way street | 0 of 3 went round in 40 s. |

## Why it happens

### 1. Bikes don't lane-split

Bikes don't look for gaps. Each lane gives them one fixed line to ride (`splitLat` and `bikeLat` in
`src/ai/traffic.ts`):

- **One-way street:** along the left or right edge, ±1.75 m from the middle on a 5 m street and ±2.2 m on wider ones.
- **Two-way road:** down the middle only if the road is at least 7.8 m wide; otherwise **in the lane, like a car**.
  Most two-way roads are 6.5-6.6 m wide, so bikes ride like cars on 90% of Sri Petaling's two-way roads and on all of
  SS15's and Hartamas's. There they queue behind cars.
- **The last 12 m before every junction:** bikes ease back into the lane, so they queue there too. Jams start 8-14 m
  before a junction, exactly in that stretch.

### 2. Bikes stuck behind double-parkers and stopped cars

- A bike's only escape is `updateBike` switching to the other edge after 1.2 s stuck. That only happens on one-way
  streets and only for ordinary bikes: bike snatchers never switch.
- Double-parkers often stand directly opposite each other: on purpose (the "one-car squeeze", a 35% chance for each
  new one on a street 6 m or wider) and by chance elsewhere. Both edges are then blocked and the only gap is the
  middle, where the cars go. The bike flips
  sides every ~3 s and honks, and after 12 s the double-parker is deleted (problem 3). Traced cases: bikes at lat
  ±2.2 / ±1.7 with double-parkers at ±2.9 / ±2.1 on both sides.
- Bikes never overtake. `tryPassing` (going round a stopped vehicle on the other side of the road) is for cars only,
  and only for going round *you*.

### 3. Double-parkers vanish

- A double-parker is a static prop (a mesh and a collider) in `src/game/game.ts`, not a driver. When an AI vehicle has
  waited 12 s behind one, `handleBlocked` calls `doubleParkerGivesUp`, and `removeDoubleParker` deletes the mesh and
  collider at once.
- Your own honk does nothing to a double-parker: `playerHonk` only handles bay savers, wrong-way drivers, slow
  drivers, pedestrians and jams.
- Jam blockers fall in the same id range (below −100), so drivers stuck in a jam also call `doubleParkerGivesUp`,
  which does nothing for them. They also shout the double-parker lines ("Siapa park sini?!") at a lorry or an
  accident.

### 4. Traffic stuck behind you when you double-park

- `tryPassing` exists. After waiting 3-8 s (depending on the level; 2.4-3.8 s for tailgaters), the car right behind
  you goes round if the road beside you is clear.
- **The bug:** its "is the road beside you clear?" check covers everything from 8 m behind the car to 30 m past you,
  within about 3.4 m sideways of its overtaking line. That includes **the car queued right behind it**, 4.7-5.3 m
  back in the same lane. So with two or more cars behind you, the first car never goes. The cars further back only
  ever wait for the car in front of them, never for you, so they never try.
- It ignores your indicator.
- It needs about 17 m of road between your front bumper and the junction (to get past you and cut back in), so if
  you stop near a corner, nobody goes.
- It looks at where oncoming cars are now, not where they'll be, so a car that did go round could meet one head-on.

## The plan

The smallest fix with the biggest effect comes first. Every phase ends with the whole test suite green on all three
maps.

### Phase 1: getting round you (problem 4). Small

1. **Fix the clear-road check** in `tryPassing`. It ignores the queue behind (vehicles in its own lane, behind it).
   It still waits for anything ahead on its overtaking line, a bike filtering up behind it on that side, and anyone
   already going round.
2. **Predict oncoming traffic.** A car coming the other way counts where it will be during the overtake (its speed
   times the ~5 s an overtake takes), not where it is now.
3. **Read your indicator.** If you stop with your indicator on toward the kerb, or stop hugging the kerb by the bay
   mouths, the cars behind take it as "double-parking" or "waiting for a bay". They wait 2.5-4 s (tailgaters ~1.5 s)
   instead of 3-8 s, toot, go round and cut in front, now and then with a remark.
4. **Convoy.** Once the first car is round, the next one goes 1-2 s later if the road beside you is still clear. It
   doesn't start its own wait from zero.
5. **Near a corner.** If there's no room to cut back in before the junction, a car may still go round if it can get
   past you before the junction. It then takes its turn from the overtaking line.
6. **Tuck back in.** If an oncoming car turns up before the overtaking car is alongside you, it gets back in behind
   you and tries again later, instead of meeting the oncoming car head-on.

### Phase 2: motorbikes that look for gaps (problems 1 and 2). The big one

The fixed lines go. In their place, a small gap-finder runs about four times a second for every bike:

1. **See the street.** It looks at everything from 4 m behind the bike to 40 m ahead in its street: queued and
   stopped cars, you, double-parkers, jam blockers and pedestrians. For each, it notes which stretch of the street it
   covers and how far across. An oncoming vehicle counts where the bike would meet it.
2. **Try every line.** It tries lines across the whole street every 20 cm: kerb to kerb on a one-way street; the own
   lane, the centre line and the oncoming lane on a two-way road. Each line gets a score:
   - how far the bike can ride along it (more is better);
   - how far it is from the bike's usual line, and how far the bike has to move over to reach it (it can only move
     over if the sidestep itself is clear);
   - a penalty for the oncoming lane.
   The bike only changes line when the new one is clearly better, so it doesn't weave.
3. **Ride it at gap speed.** It goes at walking pace past mirrors and up to ~20 km/h with room. At a crawl it keeps
   about 10 cm from the cars beside it (20 cm at speed, as now), like a real rider.
4. **Rules of the road:**
   - **One-way streets:** any gap: either edge, or the middle of a squeeze.
   - **Two-way roads:** along the centre line between the queue and the oncoming cars. That fits on the 6.5-6.6 m
     roads, with about 0.4-0.5 m to spare each side. Into the oncoming lane only when nothing is coming for the
     whole stretch it needs, and back to the centre line when something comes.
   - **Two bikes meeting on a centre line:** each keeps to its own half. A bike doesn't start down the centre line
     while another is coming the other way down it.
   - **Junctions:** a bike filters up the side of the queue and nips in front of the first car when the junction is
     clear and its nose is already ahead of the car's, instead of easing back into the queue 12 m out. (This could be
     its own step, 2b.)
   - **Your indicator:** a bike passes you on the side you're not signalling toward, and still honks at it.
   - **Who does it:** ordinary bikes and bike snatchers. Wrong-way riders keep hugging their edge (that's the joke).
5. **Nowhere to go?** A stuck bike waits and toots, but it no longer makes a double-parker disappear (see Phase 3).

Expected result: bikes get through queues, squeezes and jams, and most of the "double-parker gives up" calls go away,
because nearly all of them came from stuck bikes.

### Phase 3: double-parkers that signal and drive off (problem 3). Medium

1. **They have a driver.** Each double-parker has a driver who notices honking. Honks from stuck AI vehicles and your
   honks (within ~25 m in front of you) add up. Soft ones move after 1-2 of your honks, stubborn ones ("kebal") after
   4-6.
2. **Pulling out, like a real driver:**
   - a "Sorry, sorry!" from the car (an existing recording);
   - hazards off and the indicator on toward the lane, for a couple of blinks;
   - it waits for a gap behind, pulls out into the lane and drives off as ordinary traffic;
   - if no gap comes in ~8 s, it noses out slowly and the traffic behind lets it in (they stop for a nose in their
     way, as they already do for anything in their lane).
   A parked motorbike's rider does the same. Under the hood, at that moment the static car (mesh and collider) is
   swapped for an AI car with the same model, colour and position. It gets two new states, waiting to pull out and
   pulling out, much like the cars leaving bays today.
3. **They also leave by themselves.** Each one stays 1-4 minutes. Out of your sight it just goes; near you it pulls
   out as above.
4. **New ones arrive** to keep each level's count: now and then a car in front of you slows down, puts its hazards on
   and stops by the bay mouths ("Eh, double park pulak!").
5. **Popups:** "The double-parker's driver came running: it's moving off". Optionally +30 when your honking did it,
   like shooing a bay saver (your call, see below).
6. **Jams:** jam blockers stop going through the double-parker code. An AI honk at a jam hurries it a little, the way
   yours does, and the drivers stuck in it say jam lines, not double-parker lines.

### Phase 4: extras (brainstorm, pick any)

- **Cars go round other stopped things on two-way roads** when the oncoming lane is clear: a car waiting to chop a
  bay, or a slow driver stopped to peer at the shops. Jams too? Then a jam would trickle instead of locking the
  street solid, so it would need a per-level knob or stay as it is.
- **Courtesy and rudeness:** some drivers flash to let a double-parker or a car leaving a bay pull out; tailgaters
  close the gap instead.
- **Turning bikes:** a bike that's turning left at the junction filters up on the left, and on the right when
  turning right.
- **Drivers come back from the shop:** before a double-parker pulls out, its driver walks out of a shop along the
  five-foot way and gets in.

## Where the changes go

| File | What changes |
|---|---|
| `src/ai/traffic.ts` | The overtaking fixes (Phase 1); the bike gap-finder (Phase 2), possibly in its own file such as `src/ai/gaps.ts`, with the street-frame helper shared with overtaking; the new pulling-out states and AI-car swap for double-parkers (Phase 3). |
| `src/game/game.ts` | Double-parkers' drivers, honk pressure from your horn, leaving and arriving, popups. |
| `src/game/levels.ts` | New knobs: how stubborn double-parkers are, how long they stay, how soon traffic goes round you. |
| `src/game/lines.ts` | No new lines: it reuses lines that already have recordings (see Constraints). |
| `scripts/smoke-test.ts` | The new tests below. |
| `README.md` | The Motorbikes, Stopping in the road and double-parker sections, to match. |

## New tests (`scripts/smoke-test.ts`, all three maps)

- A bike goes through a double-parker squeeze on a one-way street via the middle, touching nobody, and the
  double-parkers stay where they are.
- A bike gets past a stopped queue on a two-way road along the centre line, with oncoming cars about.
- A bike goes round a single stopped car through the empty oncoming lane, and doesn't pull into the oncoming lane
  with a car coming.
- A bike gets through a jam on a two-way road.
- Two bikes meeting on a centre line both get through without touching.
- A bike snatcher filters too.
- A honked double-parker turns its hazards off, signals, pulls out and drives off. It's never deleted on the spot,
  and nothing overlaps.
- Your honk: a double-parker in front of you moves after a few honks.
- You stop at the kerb with the indicator on and 3 cars behind you:
  - two-way road, clear: all 3 go round within ~25 s;
  - two-way road, steady oncoming traffic: none pulls out into it;
  - narrow one-way street: they go round on the open side.
- With your indicator on, the first car goes round sooner than without it.
- Kept as they are: "AI cars never overlap"; "no car stuck in the same spot for 2 minutes" on Nightmare; double-parker
  counts near each level's numbers; the rest of the suite (today: 430 checks on the three maps, all passing, about
  8 minutes).

After the tests, a look in the browser: screenshots of a bike in a squeeze and a double-parker pulling out.

## Risks

- **Head-on lock-ups.** More vehicles in the oncoming lane and on the centre line could meet nose to nose. This is
  kept in check by predicting oncoming traffic, the own-half rule for bikes, tucking back in, and the gridlock tests
  on Nightmare.
- **Double-parkers waiting forever** to pull out on busy Nightmare streets: the nose-out rule handles it.
- **Speed.** About 40 bikes × 4 times a second × ~30 nearby things × ~30 lines is small next to the physics, but
  Nightmare gets timed before and after.

## Constraints

New spoken lines can't be recorded from the cloud sandbox: the voice tool (`tools/voices`) downloads its Kokoro model
from Hugging Face, and this environment's network doesn't allow that. The plan reuses lines that already have
recordings. New lines would need `node make-voices.ts` run on your own machine, or huggingface.co allowed in this
environment.

## Decisions for you

1. **Should cars also go round jams** on two-way roads when the oncoming lane is clear? Suggestion: no, jams stay
   solid for cars (they're there to block you); bikes get through.
2. **Points for honking a double-parker away** (+30)? Suggestion: yes, a small bonus.
3. **Should double-parkers come and go during a round** (Phase 3, steps 3 and 4), or only leave when honked?
   Suggestion: come and go; it keeps the streets alive.
4. **Bikes in the oncoming lane:** realistic, but chaotic. Suggestion: yes, only with a clear stretch ahead.

## What was built

Built on 2026-12-21: Phases 1-3, with the suggested answer to each decision. Jams stay solid for cars, and bikes get
through. Honking a double-parker away is worth +30. Double-parkers come and go during a round. Bikes use the oncoming
lane only when the whole stretch they need is clear. Phase 4 isn't built.

### The same situations, re-run

The same headless setups as in [How it was checked](#how-it-was-checked), on Sri Petaling with level 3 settings:

| | Situation | Before | After |
|---|---|---|---|
| A | A bike behind a stopped queue on a two-way road | stood still 15 of 20 s, never passed | through, never stopped |
| B | A bike behind one stopped car, nothing coming | stood still 14.5 of 20 s, never went round | round it through the empty oncoming lane, never stopped |
| E | A bike reaching a jam on a two-way road | stood still 19 of 25 s | through, stood still 0.3 s |
| C | Double-parkers over 2 minutes of level 3 | 27 of 114 deleted on the spot | 67 of 114 leave (2 honked away by traffic, 65 done at the shop); the 6 near you pull out as cars, the rest go out of sight; none deleted in view; 103-114 at any time, 110 at the end |
| D | You stop at the kerb, indicator on, 3 cars behind (two-way road) | none went round in 40 s | all 3 round you, at about 12, 22 and 27 s |
| F | The same on a 5 m one-way street | 0 of 3 went round in 40 s | all 3 round you, at about 6.5, 13.5 and 20 s |

### Where it differs from the plan

- **Bikes at junctions:** built after all, a day later: a bike picks its line right through the junction and into the
  next street (see [below](#bikes-standing-with-a-clear-road-ahead)). At first it eased back into the lane over the last
  9 m and queued there.
- **Stopped bikes walk sideways.** A bike stopped close behind something walks itself up to 3 m sideways into the gap,
  feet down (`paddle`), instead of riding there. Turned at an angle against something, it rolls back a little or steps
  aside first (`stepAside`).
- **Wrong-way riders** were to keep hugging their edge. They still do, but that's where people double-park, so they now
  go round (see below).
- **Waiting for the oncoming lane:** a bike won't ride out into the oncoming lane with anything coming in it within
  70 m, not even something that would just miss it. While it waits, it pulls up by the centre line, so it can go as
  soon as the lane is clear.
- **Margins:** a bike keeps 6 cm from other vehicles at walking pace, up to 20 cm at speed (`bikeMargin`). The plan
  said 10-20 cm, but two bikes meeting between two queues on a 6.5 m road only have 7 cm each side.
- **Horn-mashing** counts once every 0.8 s for each double-parker, as it does for bay savers, so mashing the horn
  doesn't move a stubborn one at once. Each AI honk adds a sixth of what a driver needs, so six AI honks move any
  double-parker.
- **Arrival line:** a car pulling over in front of you says "Sekejap je!", an existing recording, instead of "Eh,
  double park pulak!", which would need a new one.
- **How long they stay:** 0.4-1.6 times `dpStay` (150 s on every level), so 1-4 minutes. The ones already there when a
  round starts have been there a while, so some of them leave within the first minute.
- **Spawning:** no car or bike is spawned or moved onto a double-parker or a jam any more. The old code could do that
  when traffic was brought back near you, and the new bikes made it show.
- The gap-finder lives in `src/ai/traffic.ts` (`updateBikeLine`), not in a file of its own.

### Tests

`scripts/smoke-test.ts` has the new checks listed in [New tests](#new-tests-scriptssmoke-testts-all-three-maps), in
sections 26 (motorbikes), 27 (stopped in the road) and 29 (double-parkers come and go), plus one in section 19
(traffic honking at a jam hurries it along).


## Bikes standing with a clear road ahead

Reported a day after the phases above went live: motorbikes stop in front of you, three at a time, with nothing in
front of them. They should ride straight on whenever there's room.

### How it was checked

Headless again, old code against new, with the same random numbers:

- **40 games of 90 s** (levels 3 and 4, all three maps) with you driving about or stopping in the road, counting every
  moment a bike stands or crawls (under 9 km/h) with more than 6 m of clear road in front of it.
- **7,200 bikes in awkward spots:** three at a time, close behind you, beside you, at an angle, between two
  double-parkers, or at a junction with you in it. Do they get away, and do they stand about first?
- **Bikes meeting** between two queues that never move, and **wrong-way riders** on streets with double-parked cars.

### What was wrong, and what changed

There wasn't one bug but a list of them. Most come down to a bike being stopped by something that wasn't in its way.

**Waiting for something that isn't there**

- A wrong-way driver reversing out claimed the junction behind it from as far up the street as it was, for up to 30 s.
  Everyone else waited outside it, bikes at the front: three bikes in front of you, and an empty road. Now it's only
  claimed in the last few metres, and bikes ride round.
- At a short gap between two junctions (a break in a divider), bikes waited their turn like cars, up to 15 s, though
  there's room for them beside whoever's coming. They don't wait there any more.
- Whatever was right beside a bike counted as in front of it, and so did vehicles on other streets. Now a bike rides its
  path ahead in its head, in small steps, and only stops for what its own outline would really touch (`bikeAhead`).

**Riding back into the queue**

- Over the last 11 m of a street a bike stopped picking its own line, and its path led back to the middle of the lane:
  straight into you. It now sees the road as one line, through the junction and into the next street
  (`src/ai/roadLine.ts`), and keeps its gap all the way.
- When a queue closed up beside it, a bike could be left over the centre line with no line it was allowed to take.

**Locked together**

- Turned at an angle against your bumper or against each other, bikes stayed like that. Now they roll back a little,
  turn on the spot or step aside, and of two in each other's way the one behind makes room (`stepAside`).
- Two bikes meeting between two queues stood nose to nose. They now share the gap, or one waits just short of the narrow
  bit while the other comes through.
- A gap counted as taken for seconds after a bike had gone into it, and bikes behind you trailed along at your speed.
- Right by the kerb, the last 25 cm were out of bounds, even for a bike stuck behind them (one stood there for 106 s).

**Round and round**

- Anyone who cut a tight corner or overshot it, car or bike, went back for the bit of path they'd skipped, circling at
  walking pace. They now pick the path up again further on (`aim` in `src/ai/pathFollower.ts`).
- Random routes led round and round small traffic islands. At each junction, traffic now prefers a street that leads
  somewhere it hasn't just been (`nextEdge`).
- Hartamas has a car park with two ways in and no way out that traffic was allowed to take. Its real exit lane is open
  to it now.

**After a squeeze**

- Bikes kept crawling for metres on an empty road, or stopped again halfway because they'd forgotten which line they were
  on. Now they ride on as soon as there's room.

**Wrong-way riders** hug the edge of the road, where people double-park. They stood behind the first double-parked car
for about 15 s and gave up. They now go round it when nothing's coming.

### Before and after

| | Before | Now |
|---|---|---|
| Stands of 1 s or more with a clear road ahead, per game | 44 | 4.2 |
| ...of 3 s or more | 13.6 | 0.3 |
| ...of 8 s or more | 2.8 | 0 |
| The longest one in 40 games | 47 s | 5.5 s |
| Two or more bikes standing together with a clear road ahead, in 40 games | 54 times | once |
| Standing 3 s or more in front of you (within 25 m), in 40 games | 10 times, up to 21 s | once (3 s, getting past a queue) |
| Bikes turning right round, per game | 4.8 | 0.5 |
| Average speed: bikes, cars | 21, 17 km/h | 29, 20 km/h |
| 7,200 bikes in awkward spots: never got away | 1,243 | 0 |
| ...stood 1 s or more with nothing in front of them | 833, up to 16.8 s | 20, up to 1.7 s |
| Bikes meeting between two queues on a straight street: never got through | 502 of 1,020 | 0 of 1,020 |
| ...on any street, bends too | 498 of 827 | 83 of 827 |
| Wrong-way riders who got past the double-parked cars, with nothing coming | 1 of 48 | 47 of 48 |
| ...with cars coming at them | 1 of 48 | 29 of 48 |

What's left of the 1 s stands is mostly bikes finishing a squeeze at walking pace.

### Left as it is

- **Two standing queues round a sharp bend** (nearly all of those 83 are on Hartamas): the corners of the cars leave no
  room for two bikes, so they wait until one of the queues moves. In the test they never do. The tightest one, the
  hairpin near Hartamas's western edge (lanes 180 and 181), is where the last stands of over 8 s were: two in 15 longer
  games.
- **A bike boxed in by a gridlock** of cars beside it waits until they sort themselves out.
- **Wrong-way riders with cars coming at them** and cars double-parked on both sides still back out.

### Tests

`scripts/smoke-test.ts`, section 30: three bikes bunched up round you mid-street, at a junction or just across one, and
two leaning on each other, all ride off; no waiting outside an empty junction or at a short gap; two bikes meeting
between queues share the gap; wrong-way riders get past double-parked cars; the tightest turns in town without going
round in circles; and every street traffic can turn up in has a way out. Sections 8 and 9 (the queue behind you, the
wrong-way driver you send back) use cars only now, because riders squeeze past you there, and section 8 a street too
narrow for cars to go round you.
