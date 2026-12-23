// Headless test of the game rules on one of the real maps: runs the real
// Game class with Rapier in Node (no rendering, no building colliders).
// Usage: node scripts/smoke-test.ts [map]     map = sri-petaling (default) | ss15
// (npm test runs it for every map.)
import * as THREE from 'three';
import { initRapier, Physics, FIXED_DT } from '../src/core/physics.ts';
import { Game, type GameEvents } from '../src/game/game.ts';
import { quatFromHeading, wrapAngle } from '../src/core/math.ts';
import { BOUNDS, MAP, MAP_DEF, ROADS, bayDims, frameAt, polylineLength, projectOnPolyline, setMap } from '../src/world/mapData.ts';
import { EDGES, LEGAL_EDGES, NODES, TERMINAL_STARTS, alongLane, incoming, isDeadEnd, isGapLane, lanePoint, nextEdge, outgoing } from '../src/ai/roadGraph.ts';
import { noseInHeading, type Bay } from '../src/world/bays.ts';
import { NO_CONTROLS, type CarControls } from '../src/vehicle/playerCar.ts';
import type { AICar, AIRole, Obstacle } from '../src/ai/traffic.ts';
import { KERB_H } from '../src/world/mapData.ts';
import { RUNS, runPoint } from '../src/world/sidewalks.ts';
import type { Ped } from '../src/ai/pedestrians.ts';
import { DP_RUDE_LINES, DP_SORRY_LINES, DP_STOP_LINES, SCOLD_LINES, SORRY_LINES, THANKS_LINES, TALK } from '../src/game/lines.ts';
import { latLngToXZ } from '../src/world/startPoints.ts';
import { shopSignPlan } from '../src/world/buildWorld.ts';
import { LEVELS } from '../src/game/levels.ts';
import { MAPS } from '../src/world/maps.ts';
import { BIKE, BUS, CAR_TYPES, CONTAINER, GARBAGE, LORRY, LORRY_ALU, LORRY_BIG, MIXER, PICKUP, SCOOTER, VAN, carHeight, randomBikeType, randomCarType, randomDoubleParkerType, randomTrafficType } from '../src/vehicle/carTypes.ts';
import { ParkedInstances, VEHICLE_NIGHT, buildCarMesh, setLights } from '../src/vehicle/carMesh.ts';
import { hasModel, useVehiclePack, vehicleGeo } from '../src/vehicle/vehicleGeo.ts';
import { NightLights } from '../src/world/nightLights.ts';
import { overlapDepth } from '../src/ai/traffic.ts';
import { DriveArea, addKerbWalls } from '../src/world/landscape.ts';
import { startSpawn } from '../src/world/startPoints.ts';

const mapId = process.argv[2] ?? MAPS[0].id;
if (!setMap(mapId)) throw new Error(`unknown map "${mapId}" (maps: ${MAPS.map((m) => m.id).join(', ')})`);

const R = await initRapier();
// Most checks look at what people say, so here everyone always speaks up (as
// if TALK were all 1). Test 25 checks the real, sparing settings.
const TALK_DEFAULTS = { ...TALK };
Object.assign(TALK, { honked: 1, honkedByCar: 1, tailgater: 1, driverHonk: 0.6, player: 1, playerGap: 0 });
const log: string[] = [];
let failures = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failures++;
};

function makeGame() {
  const physics = new Physics(R);
  physics.addStaticBox(0, -0.5, 0, 2000, 0.5, 2000, 'ground');
  const counts: Record<string, number> = {};
  const events: GameEvents = {
    popup: (t) => { log.push(t); counts.popup = (counts.popup ?? 0) + 1; },
    sound: (n) => { counts[n] = (counts[n] ?? 0) + 1; },
    horn: () => { counts.horn = (counts.horn ?? 0) + 1; },
    voice: (k) => { counts['voice:' + k] = (counts['voice:' + k] ?? 0) + 1; },
    alarm: () => { counts.alarm = (counts.alarm ?? 0) + 1; },
    stateChanged: (s) => { counts['state:' + s] = (counts['state:' + s] ?? 0) + 1; },
  };
  const game = new Game(physics, new THREE.Scene(), events);
  return { game, physics, counts };
}

function run(game: Game, seconds: number, controls: CarControls | ((t: number) => CarControls) = NO_CONTROLS) {
  const steps = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    const c = typeof controls === 'function' ? controls(i * FIXED_DT) : controls;
    game.fixedUpdate(FIXED_DT, c);
  }
}

/** Count pairs of AI cars whose rectangles overlap (separating-axis test). */
function countOverlaps(cars: AICar[]) {
  let n = 0;
  for (const a of cars) {
    for (const b of cars) {
      if (b.id <= a.id || Math.abs(b.x - a.x) > 6 || Math.abs(b.z - a.z) > 6) continue;
      const dx = b.x - a.x, dz = b.z - a.z;
      let overlap = true;
      for (const h of [a.heading, b.heading]) {
        for (const [ax, az] of [[Math.sin(h), Math.cos(h)], [Math.cos(h), -Math.sin(h)]]) {
          const proj = (c: AICar) => Math.abs(Math.sin(c.heading) * ax + Math.cos(c.heading) * az) * c.halfL +
            Math.abs(Math.cos(c.heading) * ax - Math.sin(c.heading) * az) * c.halfW;
          if (Math.abs(dx * ax + dz * az) > proj(a) + proj(b) - 0.15) overlap = false;
        }
      }
      if (overlap) n++;
    }
  }
  return n;
}

function teleport(game: Game, x: number, z: number, heading: number) {
  const b = game.player.body;
  b.setTranslation({ x, y: 0.8, z }, true);
  b.setRotation(quatFromHeading(heading), true);
  b.setLinvel({ x: 0, y: 0, z: 0 }, true);
  b.setAngvel({ x: 0, y: 0, z: 0 }, true);
}

/** Put an aggressive driver (a tailgater) `back` metres behind the player in their lane, clearing other traffic nearby. */
function tailgaterBehind(game: Game, back: number) {
  const px = game.player.x, pz = game.player.z, h = game.player.heading;
  for (const c of game.traffic.cars.slice()) if (Math.hypot(c.x - px, c.z - pz) < 70) game.traffic.remove(c);
  const lane = LEGAL_EDGES.map((e) => ({ e, pr: projectOnPolyline(e.pts, px, pz) }))
    .filter(({ e, pr }) => { const q = lanePoint(e, pr.s); return pr.d < 2.5 && q.tx * Math.sin(h) + q.tz * Math.cos(h) > 0.7; })
    .sort((a, b) => a.pr.d - b.pr.d)[0].e;
  const car = game.traffic.spawnOnLane(lane.id, Math.max(0, alongLane(lane, px, pz) - back));
  car.aggressive = true;
  car.gapPref = 0.6;
  car.speedMul = 1.3;
  return car;
}

/** A spot off the roads (inside a building footprint) where an idle player bothers nobody. */
function outOfTheWay() {
  const b = MAP.buildings.find((x) => x.play && x.pts.length >= 4 && (x.kind === 'commercial' || x.kind === 'retail'))!;
  const cx = b.pts.reduce((a, p) => a + p[0], 0) / b.pts.length, cz = b.pts.reduce((a, p) => a + p[1], 0) / b.pts.length;
  return { x: cx, z: cz };
}

/** Middle of the biggest building in play: open ground in the tests (no building colliders here), far from any parked car. */
function openGround() {
  const area = (P: [number, number][]) => Math.abs(P.reduce((a, p, i) => { const q = P[(i + 1) % P.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
  const b = MAP.buildings.filter((x) => x.play).sort((a, c) => area(c.pts) - area(a.pts))[0];
  return { x: b.pts.reduce((a, p) => a + p[0], 0) / b.pts.length, z: b.pts.reduce((a, p) => a + p[1], 0) / b.pts.length };
}

/** A straight stretch of a one-way road at least `len` m long: midpoint and direction. */
function straightOneWay(len: number) {
  for (const s of MAP.segments) {
    if (!s.ai || !s.oneway) continue;
    const L = polylineLength(s.pts);
    if (L < len) continue;
    const m = frameAt(s.pts, L / 2), a = frameAt(s.pts, L / 2 - len / 2 + 2), b = frameAt(s.pts, L / 2 + len / 2 - 2);
    if (a.tx * m.tx + a.tz * m.tz > 0.995 && b.tx * m.tx + b.tz * m.tz > 0.995) return { seg: s, ...m };
  }
  throw new Error('no straight one-way road found');
}

console.log(`map ${MAP_DEF.name}: ${MAP.segments.length} road segments, ${EDGES.length} AI lanes, ${MAP.bays.length} bays, ${MAP.spawns.length} spawns`);

// 1. Driving feel (no traffic or double-parkers in the way, so it's deterministic).
{
  const { game } = makeGame();
  game.loadLevel(0, true);
  game.traffic.clear();
  for (const d of game.doubleParkers.slice()) (game as unknown as { removeDoubleParker(id: number): void }).removeDoubleParker(d.obstacle.id);
  (game as unknown as { jamT: number }).jamT = Infinity;
  run(game, 3.2);
  check(game.state === 'playing', `countdown ends in playing state (got ${game.state})`);
  // (On a straight street: some start points are ~20 m before a bend, and this drives without steering.)
  const st = straightOneWay(50);
  teleport(game, st.x - st.tx * 22, st.z - st.tz * 22, Math.atan2(st.tx, st.tz));
  run(game, FIXED_DT);
  const x0 = game.player.x, z0 = game.player.z, h = game.player.heading;
  run(game, 3, { throttle: 1, brake: 0, steer: 0, handbrake: false });
  const kmh = game.player.speed() * 3.6;
  const moved = (game.player.x - x0) * Math.sin(h) + (game.player.z - z0) * Math.cos(h);
  console.log(`      after 3 s full throttle: ${kmh.toFixed(1)} km/h, moved ${moved.toFixed(1)} m forward`);
  check(kmh > 25 && kmh < 70, 'reaches a sensible speed');
  check(moved > 5, 'drives forward');
  run(game, 2.5, { throttle: 0, brake: 1, steer: 0, handbrake: false });
  check(game.player.forwardSpeed() < 0.5, `brakes to a stop (fwd ${game.player.forwardSpeed().toFixed(2)} m/s)`);
  run(game, 2, { throttle: 0, brake: 1, steer: 0, handbrake: false });
  check(game.player.forwardSpeed() < -1, `holding brake when stopped reverses (fwd ${game.player.forwardSpeed().toFixed(2)} m/s)`);
  const open = openGround();
  teleport(game, open.x, open.z, 0);
  run(game, 0.5);
  let minX = Infinity, maxX = -Infinity;
  run(game, 9, (t) => {
    minX = Math.min(minX, game.player.x); maxX = Math.max(maxX, game.player.x);
    return { throttle: t < 1.2 ? 0.6 : 0.25, brake: 0, steer: 1, handbrake: false };
  });
  console.log(`      full-lock turning circle diameter ≈ ${(maxX - minX).toFixed(1)} m`);
  check(maxX - minX > 6 && maxX - minX < 16, 'turning circle is car-like');
}

// 2 + 3. Park detection in a real (angled) bay; a skewed car doesn't count.
for (const skew of [0, 0.3]) {
  const { game, counts } = makeGame();
  game.loadLevel(0, true);
  game.savers.clear(); // (nobody standing in the bays for this one)
  game.traffic.clear();
  run(game, 3.2);
  if (skew === 0) check(game.elapsed > 0.1 && game.elapsed < 0.4, `the clock starts from 0 after the countdown (${game.elapsed.toFixed(2)} s)`);
  const bay = game.bays.find((b) => !b.occupied && !b.blocked)!;
  teleport(game, bay.x, bay.z, noseInHeading(bay) + skew);
  run(game, 2.0);
  if (skew === 0) {
    check(game.state === 'result' && !!game.result?.win, `parking in a free bay on ${bay.street} wins (status "${game.park.status}")`);
    if (game.result) console.log(`      "${game.result.title}" score ${game.result.total}, stars ${game.result.stars}, time ${game.result.time.toFixed(2)} s`);
    check(!!game.result && game.result.time > 1 && game.result.time < 2.5 && game.result.title.includes('0:0'), 'the result shows how long it took to park');
    check((counts.success ?? 0) === 1, 'success sound fired once');
  } else {
    check(game.state === 'playing', `car at 17° is not parked (status "${game.park.status}")`);
  }
}

// 4. Driving against a real one-way street: a warning on the HUD, but no fine.
{
  const { game, counts } = makeGame();
  game.loadLevel(0, true);
  game.traffic.clear();
  run(game, 3.2);
  const r = straightOneWay(50);
  teleport(game, r.x - r.tx * 20, r.z - r.tz * 20, Math.atan2(-r.tx, -r.tz));
  // start from the far end, facing against the arrows
  teleport(game, r.x + r.tx * 18, r.z + r.tz * 18, Math.atan2(-r.tx, -r.tz));
  run(game, 3, { throttle: 1, brake: 0, steer: 0, handbrake: false });
  check(game.wrongWay && !('saman' in game.stats) && !log.some((l) => /saman/i.test(l)) && !(counts.whistle ?? 0), `driving the wrong way down ${r.seg.name || 'a one-way street'}: warning shown, no saman`);
}

// 5. Driving into a parked car counts as a scratch.
{
  const { game } = makeGame();
  game.loadLevel(1, true);
  game.traffic.clear();
  run(game, 3.2);
  // (With open road where you start: on a narrow street 7.5 m out can be the bay opposite.)
  const bay = game.bays.find((b) => b.parked && !b.blocked && !b.aiAvoid &&
    game.bays.every((o) => Math.hypot(o.x - (b.x - b.ux * 7.5), o.z - (b.z - b.uz * 7.5)) > 4))!;
  teleport(game, bay.x - bay.ux * 7.5, bay.z - bay.uz * 7.5, noseInHeading(bay));
  run(game, 2.5, { throttle: 1, brake: 0, steer: 0, handbrake: false });
  check(game.stats.scratches >= 1, `ramming a parked car scratches (${game.stats.scratches}, damage ${game.stats.damage.toFixed(0)}%)`);
}

const JUNCTIONS = Object.values(NODES).filter((n) => !n.terminal);

// 6. Chaos level with an idle player: traffic behind honks, AI stays sane, no time limit.
{
  const { game, counts } = makeGame();
  game.loadLevel(2, true);
  const roles = new Map<string, number>();
  for (const c of game.traffic.cars) roles.set(c.role, (roles.get(c.role) ?? 0) + 1);
  console.log(`      level 3 start: ${game.traffic.cars.length} AI (${[...roles].map(([k, v]) => `${v} ${k}`).join(', ')}), ${game.doubleParkers.length} double-parkers, ${game.freeCount} free bays`);
  check(game.doubleParkers.length >= 30, 'double-parkers placed on real streets');
  check(game.traffic.cars.filter((c) => c.aggressive).length === game.level.tailgaters, `${game.level.tailgaters} aggressive drivers (tailgaters) mixed into the traffic`);
  const states = new Set<string>();
  let offroad = 0, samples = 0, overlaps = 0;
  for (let t = 0; t < 156; t += 0.5) {
    run(game, 0.5);
    for (const c of game.traffic.cars) {
      states.add(`${c.role}:${c.state}`);
      if (!Number.isFinite(c.x) || !Number.isFinite(c.z)) throw new Error('AI position is NaN');
      if (c.state === 'cruise') {
        samples++;
        // On a road, or in a junction (turning across its corner is fine).
        const h = ROADS.nearest(c.x, c.z, true);
        const onRoad = !!h && h.dist <= h.seg.width / 2 + 3;
        if (!onRoad && !JUNCTIONS.some((n) => Math.hypot(n.x - c.x, n.z - c.z) < n.r + 8)) offroad++;
      }
    }
    overlaps += countOverlaps(game.traffic.cars.filter((c) => c.state !== 'parked' && c.state !== 'leave-wait'));
  }
  console.log(`      states seen: ${[...states].sort().join(' ')}`);
  console.log(`      cruise samples ${samples}: off-road ${offroad}; overlap samples ${overlaps}; horns ${counts.horn ?? 0}, stress ${game.stats.stress.toFixed(0)}`);
  check(offroad <= samples * 0.01, 'cruising AI stays on the roads');
  check(overlaps === 0, 'AI cars never overlap');
  check((counts.horn ?? 0) > 0, 'traffic stuck behind the idle player honks');
  check(game.state === 'playing' && game.elapsed > 150, `no time limit: the clock just counts up (state ${game.state}, ${game.elapsed.toFixed(0)} s)`);
}

// 7. Menu idle: AI keeps running and respawning for two minutes.
{
  const { game } = makeGame();
  game.loadLevel(1, false);
  run(game, 120);
  check(game.state === 'menu', 'menu background sim runs for 2 minutes');
  const moving = game.traffic.cars.filter((c) => c.speed > 0.5).length;
  console.log(`      ${game.traffic.cars.length} AI cars, ${moving} moving right now`);
  check(game.traffic.cars.length >= 15, 'traffic keeps respawning');
}

// 8. The player blocks a one-way lane: cars queue behind, never through each other.
{
  const { game } = makeGame();
  game.loadLevel(1, true);
  run(game, 3.2);
  // (A narrow street: where there's room they drive round you, see 27.)
  const lane = LEGAL_EDGES.filter((e) => e.oneway && e.len > 70 && e.width < 6).sort((a, b) => b.len - a.len)[0];
  const p = lanePoint(lane, lane.len - 8);
  teleport(game, p.x, p.z, Math.atan2(p.tx, p.tz));
  // Clear the street first (we're about to put six cars on it ourselves).
  const back = lanePoint(lane, lane.len - 45);
  for (const c of game.traffic.cars.slice()) if (Math.hypot(c.x - back.x, c.z - back.z) < 60) game.traffic.remove(c);
  game.traffic.setBikes(0, 0, 0); // (cars: riders squeeze past, see 26 and 30)
  for (let k = 0; k < 6; k++) game.traffic.spawnOnLane(lane.id, lane.len - 22 - k * 9);
  let stacked = 0, maxQueue = 0;
  for (let t = 0; t < 30; t += 0.25) {
    game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    run(game, 0.25);
    const cars = game.traffic.cars.filter((c) => c.state !== 'parked' && c.state !== 'leave-wait');
    const byId = new Map(cars.map((c) => [c.id, c] as const));
    const queued = cars.filter((c) => {
      let id = c.blockedBy;
      for (let k = 0; k < 30 && id > 0; k++) id = byId.get(id)?.blockedBy ?? -1;
      return id === 0;
    });
    maxQueue = Math.max(maxQueue, queued.length);
    stacked += countOverlaps(cars);
  }
  console.log(`      blocked ${lane.name || 'a one-way street'}: longest queue behind the player ${maxQueue} cars, overlapping samples ${stacked}`);
  check(maxQueue >= 4, 'a queue formed behind the blocking player');
  check(stacked === 0, 'queued cars never drive into each other');
}

// 9. Wrong-way driver: block it head-on, honk, and it reverses out.
{
  const { game } = makeGame();
  game.loadLevel(0, true);
  game.traffic.clear();
  game.traffic.setBikes(0, 0, 0); // (a car: riders squeeze past, see 26)
  (game as unknown as { jamT: number }).jamT = Infinity; // (no jam in its way: Hartamas's first one comes early)
  run(game, 3.2);
  // A one-way street of about 120 m that a wrong-way driver can turn into.
  let W = EDGES[0], ww: AICar | null = null;
  // (60-200 m: Hartamas is a small grid with few long one-way streets.)
  for (const e of EDGES.filter((x) => x.wrongWay && x.len > 60 && x.len < 200).sort((a, b) => Math.abs(a.len - 120) - Math.abs(b.len - 120))) {
    W = e;
    const p = lanePoint(W, W.len * 0.8);
    teleport(game, p.x, p.z, Math.atan2(-p.tx, -p.tz)); // facing the legal way, i.e. head-on
    // (No double-parkers on that street: it has to be able to drive right up to you.)
    for (const d of game.doubleParkers.slice()) if (EDGES[d.lane].seg === W.seg || Math.hypot(d.obstacle.x - p.x, d.obstacle.z - p.z) < W.len + 20) (game as unknown as { removeDoubleParker(id: number): void }).removeDoubleParker(d.obstacle.id);
    run(game, FIXED_DT);
    ww = game.traffic.spawnWrongWay(game.player, W.seg);
    if (ww) break;
  }
  check(!!ww, `wrong-way driver spawned for ${W.name || 'a one-way street'}`);
  if (ww) {
    let t = 0;
    while (t < 60 && !(ww.onWrong && ww.speed < 0.05 && Math.hypot(ww.x - game.player.x, ww.z - game.player.z) < 12)) { run(game, 0.25); t += 0.25; }
    console.log(`      it stopped ${(Math.hypot(ww.x - game.player.x, ww.z - game.player.z) - 4.1).toFixed(1)} m from the player's bumper after ${t.toFixed(1)} s`);
    check(ww.onWrong && ww.speed < 0.05, `it drives in against the arrows and stops head-on in front of the player${ww.onWrong && ww.speed < 0.05 ? '' : ` (${ww.state}, ${ww.onWrong ? 'on' : 'not on'} the one-way, ${ww.speed.toFixed(1)} m/s, blocked by ${ww.blockedBy}, ${Math.hypot(ww.x - game.player.x, ww.z - game.player.z).toFixed(0)} m away)`}`);
    for (let i = 0; i < 3; i++) { game.playerHonk(); run(game, 0.4); }
    check(ww.state === 'retreat', `three honks make it give up (state ${ww.state}, frustration ${ww.shame.toFixed(1)})`);
    check(game.stats.sentBack === 1, 'player gets the +100 credit');
    const claims = (game.traffic as unknown as { junctionHold: Map<string, number> }).junctionHold, n = NODES[ww.retreatNode];
    const away = () => Math.hypot(n.x - ww!.x, n.z - ww!.z), from = away();
    let claimed = -1;
    for (t = 0; t < 40 && ww.state === 'retreat'; t += 0.25) {
      run(game, 0.25);
      if (claimed < 0 && claims.get(n.id) === ww.id) claimed = away();
    }
    const e = EDGES[ww.path.currentTag];
    check(ww.state === 'cruise' && ww.role === 'cruiser' && !!e && !e.wrongWay, `reversed out and leaves legally (${ww.state}, lane ${e?.name || '?'})`);
    check(claimed < 21, `the junction it backs into is kept clear for it only once it gets there (it had ${from.toFixed(0)} m to go; claimed it from ${claimed.toFixed(0)} m)`);
    check(game.stats.scratches === 0, 'no contact with the player');
  }
}

// 10. Nobody stops it: traffic honks it back out, nothing overlaps, nothing jams forever.
{
  const { game } = makeGame();
  game.loadLevel(2, true);
  game.traffic.setBikes(0, 0, 0); // (cars: riders squeeze past, see 26)
  run(game, 3.2);
  const o = outOfTheWay();
  teleport(game, o.x, o.z, 0);
  let ww: AICar | null = null;
  for (let tries = 0; tries < 40 && !ww; tries++) { ww = game.traffic.spawnWrongWay(game.player); run(game, 0.25); }
  check(!!ww, 'wrong-way driver spawned in busy traffic');
  let overlaps = 0, stuckLong = 0;
  const wrongSince = new Map<number, number>();
  for (let t = 0; t < 90; t += 0.25) {
    game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    run(game, 0.25);
    overlaps += countOverlaps(game.traffic.cars.filter((c) => c.state !== 'parked' && c.state !== 'leave-wait'));
    for (const c of game.traffic.cars) {
      // stuck = on the wrong lane and not moving, continuously
      if (c.role === 'wrongway' && c.onWrong && c.speed < 0.3) {
        if (!wrongSince.has(c.id)) wrongSince.set(c.id, t);
        if (t - wrongSince.get(c.id)! > 45) stuckLong++;
      } else wrongSince.delete(c.id);
    }
  }
  console.log(`      wrong-way driver ended as ${ww?.role}/${ww?.state}, frustration ${ww?.shame.toFixed(1)}; overlap samples ${overlaps}`);
  check(stuckLong === 0, 'no wrong-way driver sits stuck on the wrong lane for 45 s+');
  check(overlaps === 0, 'no cars drive into each other around wrong-way drivers');
}

// 11. Every level: only 1-3 free bays, snatchers race for them, new ones keep opening up.
for (let li = 0; li < 3; li++) {
  const { game } = makeGame();
  // (Snatchers leave bays people are standing in alone: no bay savers for this one.)
  const savers0 = LEVELS[li].savers;
  LEVELS[li].savers = 0;
  game.loadLevel(li, true);
  const lv = game.level;
  const startFree = game.bays.filter((b) => !b.occupied && !b.blocked).length;
  check(startFree === lv.freeBays, `level ${lv.id}: starts with exactly ${lv.freeBays} free (got ${startFree})`);
  run(game, 3.2);
  const o = outOfTheWay();
  teleport(game, o.x, o.z, 0);
  let noSpotT = 0, worstNoSpot = 0, overlaps = 0;
  const steals = new Set<number>();
  let tried = 0;
  // (Two minutes, or up to six if nothing's been grabbed yet: on calm level 1 two snatchers
  // roam a 600 m map, and on crowded Hartamas the first snatch can take a while.)
  let heading = 0;
  for (let t = 0; t < 120 || (steals.size === 0 && (lv.id !== 1 || (tried === 0 && heading === 0)) && t < 360); t += 0.25) {
    game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    run(game, 0.25);
    const available = game.bays.filter((b) => (!b.occupied && !b.blocked) || b.leaving).length;
    noSpotT = available === 0 ? noSpotT + 0.25 : 0;
    worstNoSpot = Math.max(worstNoSpot, noSpotT);
    for (const c of game.traffic.cars) {
      if (c.role === 'hunter' && c.state === 'parked') steals.add(c.id);
      if (c.role === 'hunter' && (c.state === 'signal' || c.state === 'park')) tried++;
      if (c.role === 'hunter' && c.targetBay >= 0 && !game.bays[c.targetBay].occupied) heading++;
    }
    overlaps += countOverlaps(game.traffic.cars.filter((c) => c.state !== 'parked' && c.state !== 'leave-wait'));
    if (game.state !== 'playing') break;
  }
  console.log(`      level ${lv.id}: ${steals.size} bays snatched in 2 min, longest spell with no spot in play ${worstNoSpot.toFixed(1)} s, overlaps ${overlaps}`);
  // Level 1 is the calm one (2 snatchers on a 600 m map): they must at least go for a bay.
  if (lv.id === 1) check(tried > 0 || steals.size > 0 || heading > 0, `level ${lv.id}: snatchers go for bays`);
  else check(steals.size >= 1, `level ${lv.id}: snatchers grab bays`);
  check(worstNoSpot < 12, `level ${lv.id}: a new spot opens up soon after the last one goes`);
  check(overlaps === 0, `level ${lv.id}: no AI cars overlap`);
  LEVELS[li].savers = savers0;
}

// 12. Pedestrians: they walk the five-foot ways, cross between parked cars, AI
//     cars never hit them, honks get a sorry or a scolding, bumping one costs.
{
  const { game, counts } = makeGame();
  game.loadLevel(2, true);
  run(game, 3.2);
  // Stand the player behind the longest shop row that has shops across the street.
  const row = RUNS.filter((r) => r.opposite.length).sort((a, b) => b.len - a.len)[0];
  const spot = runPoint(row, (row.s0 + row.s1) / 2, row.inner + row.depth + 6);
  teleport(game, spot.x, spot.z, 0);
  game.peds.populate(game.level.pedestrians, game.level.pedCross, spot.x, spot.z);
  const P = game.peds;
  check(P.peds.length === game.level.pedestrians && P.peds.every((p) => p.y === KERB_H && p.state === 'walk'), `${P.peds.length} pedestrians start on the five-foot ways`);
  const kinds = new Set(P.peds.map((p) => p.kind));
  check(kinds.size >= 3, `a mix of walkers (${[...kinds].join(', ')})`);
  let hits = 0;
  for (let t = 0; t < 60; t += 0.25) {
    game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    run(game, 0.25);
    for (const p of P.peds) {
      if (p.ghostT > 0) continue; // (boxed in for ages, squeezing out between the cars on purpose)
      for (const c of game.traffic.cars) {
        if (Math.abs(c.x - p.x) > 4 || Math.abs(c.z - p.z) > 4) continue;
        const rx = p.x - c.x, rz = p.z - c.z, sn = Math.sin(c.heading), cs = Math.cos(c.heading);
        if (Math.abs(rx * sn + rz * cs) < c.halfL - 0.08 && Math.abs(rx * cs - rz * sn) < c.halfW - 0.08) hits++;
      }
    }
  }
  console.log(`      ${P.stats.crossings} street crossings in 60 s, ${P.peds.length} people around, AI-car contacts ${hits}`);
  check(P.stats.crossings >= 10, 'people cross the street to the shops opposite');
  check(hits === 0, 'AI cars never drive into pedestrians');

  // Honking: line someone up in front of the car, crossing, and honk.
  const honkAt = (rude: boolean) => {
    const p = P.peds.find((q: Ped) => q.state === 'cross' && q.reactCd <= 0 && q.gestureT <= 0);
    if (!p) return null;
    p.rude = rude;
    const c = runPoint(p.run, p.crossS - 7, 0);
    teleport(game, c.x, c.z, Math.atan2(c.tx, c.tz));
    run(game, 1 / 60);
    p.bubble = null; // (only what they say to this honk counts)
    game.playerHonk();
    // (Only the nearest few react, so someone else may have been closer.)
    return p.bubble ? { text: p.bubble, mul: p.mul, gesture: p.gesture } : null;
  };
  let rudeR: ReturnType<typeof honkAt> = null, niceR: ReturnType<typeof honkAt> = null;
  for (let t = 0; t < 60 && !(rudeR && niceR); t += 0.5) {
    if (!rudeR) rudeR = honkAt(true);
    else niceR = honkAt(false);
    run(game, 0.5);
  }
  check(!!rudeR && SCOLD_LINES.includes(rudeR.text) && rudeR.gesture === 'scold' && (counts['voice:angry'] ?? 0) > 0, `a rude one stops and scolds you ("${rudeR?.text}")`);
  check(!!niceR && SORRY_LINES.includes(niceR.text) && niceR.mul > 1.5 && (counts['voice:sorry'] ?? 0) > 0, `a polite one says sorry and hurries ("${niceR?.text}")`);

  // Drive into someone crossing.
  let bumped = false;
  for (let t = 0; t < 40 && !bumped; t += 0.5) {
    const p = P.peds.find((q: Ped) => q.state === 'cross' && q.gestureT <= 0);
    if (p) {
      // 4 m up the street from them, in line with where they are across it.
      const mid = runPoint(p.run, p.crossS, 0);
      const out = (p.x - mid.x) * mid.nx + (p.z - mid.z) * mid.nz;
      const c = runPoint(p.run, p.crossS - 4, out);
      const h = Math.atan2(c.tx, c.tz);
      // (nothing double-parked or driving in those 4 m)
      for (const d of game.doubleParkers.slice()) if (Math.hypot(d.obstacle.x - c.x, d.obstacle.z - c.z) < 9) (game as unknown as { removeDoubleParker(id: number): void }).removeDoubleParker(d.obstacle.id);
      for (const q of game.traffic.cars.slice()) if (Math.hypot(q.x - c.x, q.z - c.z) < 9) game.traffic.remove(q);
      teleport(game, c.x, c.z, h);
      game.player.body.setLinvel({ x: Math.sin(h) * 6, y: 0, z: Math.cos(h) * 6 }, true);
      run(game, 0.6);
      bumped = game.stats.bumped > 0;
    } else run(game, 0.5);
  }
  check(bumped && log.some((l) => l.includes('pedestrian')), `hitting a pedestrian is a −100 bump (bumped ${game.stats.bumped})`);
}

// 13. Tailgaters are just aggressive traffic. One that ends up behind you
//     while you crawl along honks, flashes and shouts; once you've parked it
//     drives on, and nobody sits behind your bay honking.
{
  const { game, counts } = makeGame();
  let bay: ReturnType<typeof game.bays.find> = undefined;
  let lane = LEGAL_EDGES[0], s0 = 0;
  for (let tries = 0; tries < 40 && !bay; tries++) {
    game.loadLevel(2, true);
    const px = game.player.x, pz = game.player.z;
    lane = LEGAL_EDGES.reduce((a, e) => (projectOnPolyline(e.pts, px, pz).d < projectOnPolyline(a.pts, px, pz).d ? e : a));
    s0 = alongLane(lane, px, pz);
    bay = game.bays.find((b) => b.lane === lane.id && b.s > s0 + 30 && b.s < s0 + 90 && !b.blocked && !b.aiAvoid);
  }
  check(!!bay, 'found a bay ahead of the start for the tailgater test');
  if (bay) {
    (game as unknown as { removeParked(b: typeof bay): void }).removeParked(bay);
    // (No double-parkers on this street or the next: the tailgater has to be able to drive on after you park.)
    for (const d of game.doubleParkers.slice()) if (Math.hypot(d.obstacle.x - bay.x, d.obstacle.z - bay.z) < 120) (game as unknown as { removeDoubleParker(id: number): void }).removeDoubleParker(d.obstacle.id);
    const place = (x: number, z: number, h: number) => {
      const b = game.player.body;
      b.setTranslation({ x, y: 0.55, z }, true);
      b.setRotation(quatFromHeading(h), true);
      b.setLinvel({ x: 0, y: 0, z: 0 }, true);
      b.setAngvel({ x: 0, y: 0, z: 0 }, true);
    };
    while (game.state !== 'playing') run(game, FIXED_DT);
    const tg = tailgaterBehind(game, 25);
    // Crawl up the street looking for the bay (2 m/s), then swing nose-in.
    let tailing = false, honks0 = tg.honkCount, said = '';
    const sEnd = bay.s - 6;
    for (let s = s0; s < sEnd; s += 2 * FIXED_DT) {
      const q = lanePoint(lane, s);
      place(q.x, q.z, Math.atan2(q.tx, q.tz));
      run(game, FIXED_DT);
      tailing ||= tg.tailing;
      if (tg.bubble) said = tg.bubble;
    }
    const honked = tg.honkCount - honks0;
    console.log(`      crawling ${(sEnd - s0).toFixed(0)} m: tailgater on your bumper ${tailing}, honked ${honked}×, said "${said}", stress ${game.stats.stress.toFixed(0)}`);
    check(tailing && honked >= 2 && said !== '' && game.stats.stress > 0, 'an aggressive driver stuck behind you honks and shouts while you dawdle');
    const a = lanePoint(lane, sEnd), c = lanePoint(lane, bay.s);
    const h0 = Math.atan2(a.tx, a.tz), h1 = noseInHeading(bay);
    const dh = Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0));
    for (let u = 0; u <= 1; u += FIXED_DT / 3) {
      place((1 - u) ** 2 * a.x + 2 * u * (1 - u) * c.x + u * u * bay.x, (1 - u) ** 2 * a.z + 2 * u * (1 - u) * c.z + u * u * bay.z, h0 + dh * u);
      run(game, FIXED_DT);
    }
    for (let k = 0; k < 600 && game.state === 'playing'; k++) { place(bay.x, bay.z, h1); run(game, FIXED_DT); }
    check(game.state === 'result', 'parked');
    const start = { x: tg.x, z: tg.z };
    // Honks at you: from anyone within 25 m of your bay who is queued behind you or tailgating.
    let atYou = 0;
    const horns0 = counts.horn ?? 0;
    for (let k = 0; k < 80; k++) {
      const before = new Map(game.traffic.cars.map((x) => [x, x.honkCount]));
      run(game, 0.25);
      for (const x of game.traffic.cars) {
        if (x.honkCount > (before.get(x) ?? 0) && (x.tailing || x.blockedBy === 0) && Math.hypot(x.x - bay.x, x.z - bay.z) < 25) atYou++;
      }
    }
    const moved = Math.hypot(tg.x - start.x, tg.z - start.z);
    console.log(`      after the win: the tailgater drove on ${moved.toFixed(0)} m (${tg.role}:${tg.state}); honks at you ${atYou} (all horns on the map ${(counts.horn ?? 0) - horns0})`);
    // (Driven off, gone, on its way, or queued behind other traffic: anything but hanging around you.)
    const onItsWay = moved > 20 || !game.traffic.cars.includes(tg) || tg.blockedBy > 0 || (moved > 8 && tg.speed > 1);
    check(onItsWay, `after you park, the tailgater just drives on (${moved.toFixed(0)} m${moved <= 20 && tg.blockedBy > 0 ? ', then queued behind another car' : ''})`);
    check(atYou === 0, 'and nobody honks at you');
  }
}

// 14. Start points: every round starts at one of the real spots (random, any
//     level), in a legal lane facing with the traffic, nobody waiting behind
//     you, with a clear road ahead.
{
  const pins = MAP_DEF.starts.map((sp) => ({ name: sp.name, ...latLngToXZ(sp.lat, sp.lng) }));
  for (let i = 0; i < LEVELS.length; i++) {
    const { game } = makeGame();
    const seen = new Set<string>();
    let allOk = true, worst = '';
    for (let k = 0; k < 8; k++) {
      game.loadLevel(i, true);
      const p = game.player;
      const pin = pins.map((q) => ({ q, d: Math.hypot(p.x - q.x, p.z - q.z) })).sort((a, b) => a.d - b.d)[0];
      seen.add(pin.q.name);
      const lane = LEGAL_EDGES.map((e) => ({ e, d: projectOnPolyline(e.pts, p.x, p.z).d })).sort((a, b) => a.d - b.d)[0];
      const q = lanePoint(lane.e, alongLane(lane.e, p.x, p.z));
      const aligned = Math.sin(p.heading) * q.tx + Math.cos(p.heading) * q.tz;
      const dpNear = game.doubleParkers.filter((d) => Math.hypot(d.obstacle.x - p.x, d.obstacle.z - p.z) < 25).length;
      const carsNear = game.traffic.cars.filter((c) => Math.hypot(c.x - p.x, c.z - p.z) < 30).length;
      const ok = pin.d < 10 && lane.d < 0.5 && aligned > 0.99 && dpNear === 0 && carsNear === 0;
      if (!ok) { allOk = false; worst = `${pin.q.name}: ${pin.d.toFixed(1)} m from the pin, lane ${lane.d.toFixed(2)} m, aligned ${aligned.toFixed(2)}, ${dpNear} double-parkers, ${carsNear} cars close`; }
    }
    check(allOk, `level ${i + 1}: every start is on one of the real spots, in lane, facing with traffic, nobody behind you${worst ? ` (${worst})` : ''}`);
    check(seen.size >= 2, `level ${i + 1}: the start is random (${[...seen].join(', ')})`);
    while (game.state !== 'playing') run(game, FIXED_DT);
    const p = game.player;
    const x0 = p.x, z0 = p.z;
    run(game, 2.5, { throttle: 1, brake: 0, steer: 0, handbrake: false });
    const moved = Math.hypot(p.x - x0, p.z - z0);
    // (Traffic is busy now: a car crossing the junction just ahead is fine; the road just mustn't be blocked.)
    check(moved > 8, `level ${i + 1}: you can drive off from the start (drove ${moved.toFixed(0)} m)`);
  }
}

// 15. Flashing your headlights (F), and drivers talking in bubbles over their cars.
{
  const { game, counts } = makeGame();
  game.loadLevel(2, true);
  run(game, 3.2);
  const row = RUNS.filter((r) => r.opposite.length).sort((a, b) => b.len - a.len)[0];
  const spot = runPoint(row, (row.s0 + row.s1) / 2, row.inner + row.depth + 6);
  teleport(game, spot.x, spot.z, 0);
  game.peds.populate(game.level.pedestrians, 0.9, spot.x, spot.z);
  const P = game.peds;
  const clearCars = (x: number, z: number) => {
    for (const c of game.traffic.cars.slice()) if (Math.hypot(c.x - x, c.z - z) < 90) game.traffic.remove(c);
    // (and double-parkers right there: one in front of the gap between the parked cars blocks the way across)
    for (const d of game.doubleParkers.slice()) if (Math.hypot(d.obstacle.x - x, d.obstacle.z - z) < 20) (game as unknown as { removeDoubleParker(id: number): void }).removeDoubleParker(d.obstacle.id);
  };
  /** Put the car `back` metres up the street from where `p` crosses, facing them, at `speed`, and flash. */
  const flashAt = (p: Ped, back: number, speed: number) => {
    const c = runPoint(p.run, p.crossS - back, 0);
    const h = Math.atan2(c.tx, c.tz);
    teleport(game, c.x, c.z, h);
    run(game, 1 / 60);
    game.player.body.setLinvel({ x: Math.sin(h) * speed, y: 0, z: Math.cos(h) * speed }, true);
    game.playerFlash();
    game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
  };
  const waiting = (q: Ped) => (q.state === 'kerb' || q.state === 'toKerb') && q.reactCd <= 0 && q.gestureT <= 0;

  // Stopped + flash = "go ahead": they wave thanks and cross.
  let waved: { text: string; gesture: string; crossed: boolean } | null = null;
  for (let t = 0; t < 60 && !waved; t += 0.5) {
    const p = P.peds.find((q) => q.state === 'kerb' && waiting(q));
    if (p) {
      clearCars(p.x, p.z);
      p.rude = false;
      flashAt(p, 10, 0);
      if (p.bubble && p.gesture === 'wave') {
        const text = p.bubble;
        let crossed = false;
        // (Keep the street clear while they go: a motorbike riding along the kerb would make them wait, rightly.)
        for (let k = 0; k < 32 && !crossed; k++) { clearCars(p.x, p.z); run(game, 0.25); crossed = p.state === 'cross' || p.state === 'onto'; }
        waved = { text, gesture: 'wave', crossed };
      }
    }
    run(game, 0.7);
  }
  check(!!waved && THANKS_LINES.includes(waved.text) && waved.crossed, `stopped + flash = "go ahead": they wave thanks and cross ("${waved?.text}")`);

  // Moving + flash = "coming through": they step back, or hurry if already crossing. Nobody stops to scold.
  let stepped: string | null = null, hurried: { mul: number; gesture: string; state: string } | null = null;
  for (let t = 0; t < 60 && !(stepped && hurried); t += 0.5) {
    const k = P.peds.find(waiting);
    if (!stepped && k) {
      clearCars(k.x, k.z);
      k.rude = false;
      k.bubble = null;
      flashAt(k, 12, 6);
      if (k.bubble && k.state === 'back' && k.gesture !== 'scold') stepped = k.bubble;
    }
    run(game, 0.7);
    const c = P.peds.find((q) => q.state === 'cross' && q.reactCd <= 0 && q.gestureT <= 0);
    if (!hurried && c) {
      c.rude = true;
      c.bubble = null;
      flashAt(c, 12, 6);
      // (Only the nearest few in the beam react: someone else may have been closer.)
      if (c.bubble) hurried = { mul: c.mul, gesture: c.gesture, state: c.state };
    }
    run(game, 0.7);
  }
  check(!!stepped, `moving + flash = "coming through": people at the kerb step back ("${stepped}")`);
  check(!!hurried && hurried.mul >= 1.8 && hurried.gesture !== 'scold' && hurried.state === 'cross', `and even rude ones already crossing hurry instead of stopping to scold (×${hurried?.mul})`);

  // A car waiting to pull out of a bay: flash it out.
  const p0 = { x: game.player.x, z: game.player.z };
  (game as unknown as { startLeaver(a: number, b: number): void }).startLeaver(0, 200);
  const lv = game.traffic.cars.find((c) => c.role === 'leaver' && c.state === 'leave-wait');
  if (lv && lv.bay) {
    clearCars(lv.x + 200, lv.z + 200);
    // Stop in the lane 10 m short of the bay, facing it.
    const b = lv.bay;
    const q = lanePoint(EDGES[b.lane], b.s);
    // (Nothing where you stop, double-parked or driving: landing on it would shove you, and moving + flash means "coming through".)
    const stopX = q.x - q.tx * 10, stopZ = q.z - q.tz * 10;
    for (const d of game.doubleParkers.slice()) if (Math.hypot(d.obstacle.x - stopX, d.obstacle.z - stopZ) < 9) (game as unknown as { removeDoubleParker(id: number): void }).removeDoubleParker(d.obstacle.id);
    for (const c of game.traffic.cars.slice()) if (c !== lv && Math.hypot(c.x - stopX, c.z - stopZ) < 12) game.traffic.remove(c);
    teleport(game, q.x - q.tx * 10, q.z - q.tz * 10, Math.atan2(q.tx, q.tz));
    run(game, 1 / 60);
    game.playerFlash();
    run(game, 0.3);
    check(lv.state === 'leave-out' && lv.bubble !== null && lv.bubbleKind === 'sorry', `a car waiting to pull out goes as soon as you flash it ("${lv.bubble}", ${lv.state} after 0.3 s instead of 2+ s)`);
  } else check(false, `a leaver started near (${p0.x.toFixed(0)}, ${p0.z.toFixed(0)})`);
}

// 16. Drivers talk in bubbles over their cars, never in the middle of the screen.
{
  const { game } = makeGame();
  game.loadLevel(2, true);
  run(game, 3.2);
  const tg = tailgaterBehind(game, 20);
  const before = log.length;
  let talking = 0, said = '';
  let carBubble = false;
  for (let t = 0; t < 20; t += 0.25) {
    game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    run(game, 0.25);
    if (tg.bubble) { talking++; said = tg.bubble; }
    if (game.speakers(1).some((s) => s.pin && s.key === `c${tg.id}`)) carBubble = true;
  }
  const quoted = log.slice(before).filter((l) => l.includes('"'));
  check(talking > 0, `the tailgater behind you shouts from its own car ("${said}")`);
  check(quoted.length === 0, `no driver lines in the middle of the screen (${quoted.length ? quoted[0] : 'none'})`);
  check(carBubble, 'speech bubbles come with the car that is talking');
}

// 17. The map's real businesses (OpenStreetMap) on their own shop lots.
{
  const plan = shopSignPlan();
  const eats = (p: { cat: string }) => ['food', 'cafe', 'fastfood', 'bar'].includes(p.cat);
  const food = plan.placed.filter(eats).length, foodAll = food + plan.missing.filter(eats).length;
  console.log(`      ${plan.placed.length} of ${plan.inArea} mapped businesses on a signboard (${plan.upstairs.length} upstairs); missing: ${plan.missing.map((p) => p.name).join(', ') || 'none'}`);
  check(plan.placed.length >= plan.inArea * 0.9, `most real shops get their sign (${plan.placed.length}/${plan.inArea})`);
  check(food === foodAll, `every restaurant, café and bar is on a signboard (${food}/${foodAll})`);
}

// 18. Banging into cars: they get shoved, rock on their springs, and somebody reacts.
{
  const { game, physics, counts } = makeGame();
  game.loadLevel(0, true);
  run(game, 3.2);
  const hit = (x: number, z: number, h: number, v: number) => {
    teleport(game, x, z, h);
    game.player.body.setLinvel({ x: Math.sin(h) * v, y: 0, z: Math.cos(h) * v }, true);
  };
  // A parked car, rammed nose-on at 25 km/h (from open road: on a narrow street 7.5 m out can be the bay opposite).
  const bay = game.bays.find((b) => b.parked && !b.blocked && !b.aiAvoid &&
    game.bays.every((o) => Math.hypot(o.x - (b.x - b.ux * 7.5), o.z - (b.z - b.uz * 7.5)) > 4) &&
    game.doubleParkers.every((d) => Math.hypot(d.obstacle.x - (b.x - b.ux * 7.5), d.obstacle.z - (b.z - b.uz * 7.5)) > 6))!;
  // (and nothing else between you and it: no traffic, no double-parked car or bike next to the bay)
  for (const c of game.traffic.cars.slice()) if (Math.hypot(c.x - (bay.x - bay.ux * 7.5), c.z - (bay.z - bay.uz * 7.5)) < 12) game.traffic.remove(c);
  for (const d of game.doubleParkers.slice()) if (Math.hypot(d.obstacle.x - bay.x, d.obstacle.z - bay.z) < 12) (game as unknown as { removeDoubleParker(id: number): void }).removeDoubleParker(d.obstacle.id);
  const pc = bay.parked!;
  const home = { x: pc.x, z: pc.z };
  hit(bay.x - bay.ux * 7.5, bay.z - bay.uz * 7.5, noseInHeading(bay), 7);
  let rock = 0;
  for (let k = 0; k < 90; k++) {
    run(game, FIXED_DT);
    const sh = (game as unknown as { shoves: Map<object, { roll: number; pitch: number }> }).shoves.get(bay);
    if (sh) rock = Math.max(rock, Math.abs(sh.roll) + Math.abs(sh.pitch));
  }
  const moved = Math.hypot(pc.x - home.x, pc.z - home.z);
  const col = physics.world.getCollider(pc.colliderHandle).translation();
  console.log(`      parked car: shoved ${moved.toFixed(2)} m, rocked ${(rock * 57.3).toFixed(1)}°, alarms ${counts.alarm ?? 0}`);
  check(moved > 0.1 && moved <= 0.81 && rock > 0.02 && Math.hypot(col.x - pc.x, col.z - pc.z) < 0.01, 'a rammed parked car gets shoved (a little), rocks, and its collider moves with it');
  check((counts.alarm ?? 0) >= 1, 'and its alarm goes off');

  // An AI car waiting in its lane, rammed from behind at 32 km/h.
  const e = EDGES.find((x) => !x.wrongWay && x.oneway && x.len > 80)!;
  const at = lanePoint(e, 40);
  for (const c of game.traffic.cars.slice()) if (Math.hypot(c.x - at.x, c.z - at.z) < 50) game.traffic.remove(c);
  const ai = game.traffic.spawnOnLane(e.id, 40);
  ai.speed = 0;
  ai.knockT = 3; // sitting still so we're sure to reach it
  const q = lanePoint(e, 33);
  const a0 = { x: ai.x, z: ai.z }, honks = ai.honkCount;
  hit(q.x, q.z, Math.atan2(q.tx, q.tz), 9);
  let aiRock = 0;
  for (let k = 0; k < 90; k++) { run(game, FIXED_DT); aiRock = Math.max(aiRock, Math.abs(ai.tiltPitch) + Math.abs(ai.tiltRoll)); }
  const pushed = Math.hypot(ai.x - a0.x, ai.z - a0.z);
  console.log(`      AI car: shoved ${pushed.toFixed(2)} m, rocked ${(aiRock * 57.3).toFixed(1)}°, honked ${ai.honkCount - honks}×, "${ai.bubble}"`);
  check(pushed > 0.5 && aiRock > 0.02, 'a rammed AI car gets shoved and rocks');
  check(ai.honkCount > honks && !!ai.bubble, 'and the driver honks and yells at you');
  check(countOverlaps(game.traffic.cars) === 0, 'shoved cars never end up inside other cars');

  // A double-parker, rammed from behind (if the run-up clips a parked car first, try the next one).
  let dpMoved = 0, meshOk = false;
  for (const dp of game.doubleParkers.filter((d) => !d.type.bike).slice(0, 8)) {
    const o = dp.obstacle, d0 = { x: o.x, z: o.z };
    // (nothing else double-parked or driving in the run-up: there are a lot of them on the busier levels)
    for (const d of game.doubleParkers.slice()) if (d !== dp && Math.hypot(d.obstacle.x - o.x, d.obstacle.z - o.z) < 11) (game as unknown as { removeDoubleParker(id: number): void }).removeDoubleParker(d.obstacle.id);
    for (const c of game.traffic.cars.slice()) if (Math.hypot(c.x - o.x, c.z - o.z) < 12) game.traffic.remove(c);
    // From behind, 0.6 m out toward the middle of the lane so you don't clip the parked cars it's beside.
    const mid = lanePoint(EDGES[dp.lane], dp.s);
    const ml = Math.hypot(mid.x - o.x, mid.z - o.z) || 1;
    const sx = ((mid.x - o.x) / ml) * 0.6, sz = ((mid.z - o.z) / ml) * 0.6;
    hit(o.x + sx - Math.sin(o.heading) * 7, o.z + sz - Math.cos(o.heading) * 7, o.heading, 8);
    run(game, 1.5);
    dpMoved = Math.hypot(o.x - d0.x, o.z - d0.z);
    meshOk = Math.hypot(dp.mesh.root.position.x - o.x, dp.mesh.root.position.z - o.z) < 0.01;
    if (dpMoved > 0.1) break;
  }
  check(dpMoved > 0.1 && dpMoved <= 0.81 && meshOk, `a rammed double-parker shifts too (${dpMoved.toFixed(2)} m), and traffic sees where it now is`);
}

// 19. Random traffic jams: something stops in a lane, a queue builds up behind
//     it (and honks), honking at it hurries it up, and when it clears traffic gets going again.
{
  const { game, counts } = makeGame();
  game.loadLevel(1, true);
  run(game, 3.2);
  const o = outOfTheWay();
  teleport(game, o.x, o.z, 0);
  run(game, FIXED_DT); // (so the game knows where you now are)
  (game as unknown as { jamT: number }).jamT = Infinity; // just the one we start here
  const before = game.traffic.cars.length;
  // Like in a round: somewhere 45-170 m from you.
  let jam = null as ReturnType<typeof game.jams.start>;
  for (let k = 0; k < 10 && !jam; k++) jam = game.jams.start(game.player.x, game.player.z, { kind: 'lorry', queue: 5 });
  const inLane = jam ? game.traffic.cars.filter((c) => c.path.currentTag === jam!.lane).length : 0;
  check(!!jam && inLane >= 3, `a jam starts with a queue already behind it (${jam?.kind} on ${jam?.street}, ${jam?.queued} added, ${inLane} in the lane)`);
  // Its queue borrows far-off cars, out of sight: otherwise every jam would add ~6 cars to the streets.
  check(game.traffic.cars.length <= before + 1, `jams don't flood the streets with extra cars (${before} -> ${game.traffic.cars.length})`);
  if (jam) {
    const lane = jam.lane;
    const horns0 = counts.horn ?? 0;
    jam.t = 1e9; // hold it while we look
    run(game, 15);
    const stuckBehind = game.traffic.cars.filter((c) => c.path.currentTag === lane && c.speed < 0.2);
    check(stuckBehind.length >= 3 && (counts.horn ?? 0) > horns0, `traffic queues behind it and honks (${stuckBehind.length} stopped, ${(counts.horn ?? 0) - horns0} horns)`);
    const hurried = 1e9 - 15 - jam.t;
    check(hurried >= 0.5, `their honking hurries it along a little (${hurried.toFixed(1)} s sooner)`);
    check(countOverlaps(game.traffic.cars) === 0, 'nobody drives into the jam or each other');
    // Honk at it from right behind.
    const b = jam.blockers[0];
    const e = EDGES[lane];
    const q = lanePoint(e, b.s - b.type.length / 2 - 9);
    for (const c of game.traffic.cars.slice()) if (Math.hypot(c.x - q.x, c.z - q.z) < 6) game.traffic.remove(c);
    teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz));
    jam.t = 40;
    run(game, FIXED_DT);
    game.playerHonk();
    check(jam.t < 37 && !!b.bubble, `honking at it hurries it up (40 -> ${jam.t.toFixed(0)} s), and the driver answers back ("${b.bubble}")`);
    // Let it clear. (No double-parkers up the street: squeezing past one can hold a queue longer than we watch.)
    teleport(game, o.x, o.z, 0);
    for (const d of game.doubleParkers.slice()) if (Math.hypot(d.obstacle.x - jam.x, d.obstacle.z - jam.z) < 80) (game as unknown as { removeDoubleParker(id: number): void }).removeDoubleParker(d.obstacle.id);
    jam.t = 0.1;
    const queue = stuckBehind.filter((c) => game.traffic.cars.includes(c));
    const start = queue.map((c) => ({ x: c.x, z: c.z }));
    run(game, 40);
    const moved = queue.filter((c, i) => !game.traffic.cars.includes(c) || Math.hypot(c.x - start[i].x, c.z - start[i].z) > 15).length;
    check(!game.jams.active.includes(jam) && moved >= Math.min(3, queue.length), `when it clears, the lorry drives off and the queue gets going (${moved}/${queue.length} moved on)`);
  }
  // And on their own, jams keep coming during a round.
  const { game: g2, counts: c2 } = makeGame();
  g2.loadLevel(2, true);
  void c2;
  let seen = 0;
  const ids = new Set<number>();
  // (A new jam needs a clear stretch of road near you; if there isn't one it tries again a bit later.)
  for (let t = 0; t < 240 && ids.size < 2; t += 1) { run(g2, 1); for (const j of g2.jams.active) ids.add(j.id); }
  seen = ids.size;
  check(seen >= 2, `random jams show up during a round (${seen} in 4 minutes on level 3)`);
}

// 20. Switching maps (the home screen): everything derived from the map is rebuilt, nothing stale is left.
{
  const other = MAPS.find((m) => m.id !== mapId)!;
  const lanes0 = EDGES.length, runs0 = RUNS.length;
  setMap(other.id);
  const switched = MAP_DEF === other && MAP === other.data && EDGES.length !== lanes0 && RUNS.length !== runs0 && RUNS.every((r) => r.seg < MAP.segments.length);
  check(switched, `switching to ${other.name} rebuilds the lanes and five-foot ways (${lanes0} -> ${EDGES.length} lanes, ${runs0} -> ${RUNS.length} walkways)`);
  const { game } = makeGame();
  game.loadLevel(1, true);
  const pins = other.starts.map((sp) => latLngToXZ(sp.lat, sp.lng));
  const atStart = pins.some((p) => Math.hypot(p.x - game.player.x, p.z - game.player.z) < 25);
  run(game, 20);
  const legal = game.traffic.cars.every((c) => { const e = EDGES[c.path.currentTag]; return !e || c.role === 'wrongway' || !e.wrongWay; });
  const inMap = game.traffic.cars.every((c) => c.x > MAP.bounds.x0 - 5 && c.x < MAP.bounds.x1 + 5 && c.z > MAP.bounds.z0 - 5 && c.z < MAP.bounds.z1 + 5);
  check(atStart && legal && inMap && game.state === 'playing', `a round on ${other.name} starts at one of its own start points, traffic drives its streets (${game.traffic.cars.length} cars)`);
  setMap(mapId);
  check(EDGES.length === lanes0 && RUNS.length === runs0, `and switching back to ${MAP_DEF.name} gives the same map again`);
}

// 21. Nightmare (level 4): wall-to-wall traffic, slow drivers, jams everywhere.
//     Slow drivers crawl and stop to peer at the shops, traffic behind them
//     toots, honking hurries them up; and with all that the streets still
//     never lock up for good.
{
  const NM = LEVELS.findIndex((l) => l.name === 'Nightmare');
  const nm = LEVELS[NM];
  const { game, counts } = makeGame();
  game.loadLevel(NM, true);
  const slow = game.traffic.cars.filter((c) => c.slow);
  console.log(`      Nightmare start: ${game.traffic.cars.length} AI, ${slow.length} slow, ${game.traffic.cars.filter((c) => c.aggressive).length} tailgaters, ${game.doubleParkers.length} double-parkers, ${game.freeCount} free bay`);
  check(NM === LEVELS.length - 1 && nm.cruisers > LEVELS[NM - 1].cruisers && nm.jamMax > LEVELS[NM - 1].jamMax && nm.doubleParkers > LEVELS[NM - 1].doubleParkers && nm.slowDrivers > 0,
    'Nightmare is the last level, with more cars, jams and double-parkers than Dinner Rush, plus slow drivers');
  check(game.traffic.cars.length >= nm.cruisers + nm.hunters && game.doubleParkers.length >= nm.doubleParkers * 0.85, `the streets fill up (${game.traffic.cars.length} cars, ${game.doubleParkers.length}/${nm.doubleParkers} double-parkers)`);
  check(slow.length === nm.slowDrivers && slow.every((c) => !c.aggressive && c.role === 'cruiser'), `${nm.slowDrivers} slow drivers mixed into the traffic`);

  // Through traffic never turns into a dead end when it has a choice.
  let intoDead = 0, choices = 0;
  for (const e of LEGAL_EDGES) {
    const opts = outgoing(e.to).filter((o) => !(o.seg === e.seg && o.to === e.from));
    if (!opts.some((o) => !isDeadEnd(o.id)) || !opts.some((o) => isDeadEnd(o.id))) continue;
    choices++;
    for (let k = 0; k < 20; k++) if (isDeadEnd(nextEdge(e)!.id)) intoDead++;
  }
  check(intoDead === 0, `through traffic doesn't turn into dead ends (${choices} junctions with a dead end off them)`);

  // Out of everyone's way, let it run: slow drivers crawl, jams come and go, nothing freezes.
  run(game, 3.2);
  const o = openGround();
  teleport(game, o.x, o.z, 0);
  const seen = new Map<number, { x: number; z: number; t: number }[]>();
  const jams = new Set<number>();
  let t = 0, peered = 0, overlaps = 0, maxCars = 0, frozen = 0, frozenAt = '';
  let slowV = 0, slowN = 0, restV = 0, restN = 0;
  const peering = new Set<number>();
  while (t < 180) {
    run(game, 0.5);
    t += 0.5;
    for (const j of game.jams.active) jams.add(j.id);
    maxCars = Math.max(maxCars, game.traffic.cars.length);
    for (const c of game.traffic.cars) {
      if (c.slow && c.peerT > 0) peering.add(c.id);
      if (c.state === 'cruise' && c.blockedBy === -1 && c.knockT <= 0) {
        if (c.slow && c.hurryT <= 0 && c.peerT <= 0) { slowV += c.speed; slowN++; } else if (!c.slow && c.role === 'cruiser') { restV += c.speed; restN++; }
      }
      const h = seen.get(c.id) ?? [];
      h.push({ x: c.x, z: c.z, t });
      while (h[0].t < t - 120) h.shift();
      seen.set(c.id, h);
      if (c.state === 'cruise' && h[0].t <= t - 119.5 && h.every((p) => Math.hypot(p.x - c.x, p.z - c.z) < 3)) {
        frozen++;
        frozenAt = `${EDGES[c.path.currentTag]?.name} (${c.x.toFixed(0)}, ${c.z.toFixed(0)})`;
      }
    }
    overlaps += countOverlaps(game.traffic.cars.filter((c) => c.state !== 'parked' && c.state !== 'leave-wait'));
  }
  peered = peering.size;
  const kmh = (v: number, n: number) => (n ? (v / n) * 3.6 : 0);
  console.log(`      3 min: ${jams.size} jams, up to ${maxCars} cars, horns ${counts.horn ?? 0}; open road: slow drivers ${kmh(slowV, slowN).toFixed(0)} km/h vs ${kmh(restV, restN).toFixed(0)} km/h, ${peered} stopped to peer`);
  check(kmh(slowV, slowN) < 0.6 * kmh(restV, restN) && peered >= 3, 'slow drivers crawl along and stop now and then to peer at the shops');
  check(jams.size >= 5, `jams everywhere (${jams.size} in 3 minutes)`);
  check(maxCars <= nm.cruisers + nm.bikes + nm.bikeHunters + nm.hunters + 20, `extra cars (pulled out of bays, jam lorries) don't pile up forever (max ${maxCars})`);
  check(overlaps === 0, 'AI cars never overlap');
  check(frozen === 0, `no car is stuck in the same spot for 2 minutes${frozen ? ` (${frozen} samples, e.g. ${frozenAt})` : ''}`);
}

// 22. Slow drivers up close: traffic behind toots at them, honking hurries them up.
{
  const { game } = makeGame();
  game.loadLevel(LEVELS.findIndex((l) => l.name === 'Nightmare'), true);
  (game as unknown as { jamT: number }).jamT = Infinity;
  (game as unknown as { leaverT: number }).leaverT = Infinity;
  run(game, 3.2);
  const lane = LEGAL_EDGES.filter((e) => e.oneway && !isDeadEnd(e.id)).sort((a, b) => b.len - a.len)[0];
  const clearAll = () => {
    game.savers.clear();
    for (const c of game.traffic.cars.slice()) game.traffic.remove(c);
    for (const d of game.doubleParkers.slice()) (game as unknown as { removeDoubleParker(id: number): void }).removeDoubleParker(d.obstacle.id);
  };
  const makeSlow = (s: number) => {
    const c = game.traffic.spawnOnLane(lane.id, s);
    c.slow = true;
    c.aggressive = false;
    c.speedMul = 0.35;
    c.gapPref = 2.2;
    c.peerCd = 99; // no stopping for this bit
    return c;
  };
  // Watch from inside a building nearby (no building colliders in the tests): close
  // enough that nothing gets recycled away, and nowhere near a bay (that would be a win).
  const lm = lanePoint(lane, lane.len / 2);
  const spot = MAP.buildings.filter((b) => b.play).map((b) => ({
    x: b.pts.reduce((a, p) => a + p[0], 0) / b.pts.length, z: b.pts.reduce((a, p) => a + p[1], 0) / b.pts.length,
  })).filter((c) => MAP.bays.every((b) => Math.hypot(b.x - c.x, b.z - c.z) > 12))
    .sort((a, b) => Math.hypot(a.x - lm.x, a.z - lm.z) - Math.hypot(b.x - lm.x, b.z - lm.z))[0];
  teleport(game, spot.x, spot.z, 0);
  run(game, FIXED_DT);
  clearAll();
  const slowCar = makeSlow(16);
  const behind = game.traffic.spawnOnLane(lane.id, 6);
  let toots = 0;
  const h0 = behind.honkCount;
  for (let t = 0; t < 12 && game.traffic.cars.includes(behind) && behind.path.currentTag === lane.id; t += 0.5) {
    run(game, 0.5);
    toots = behind.honkCount - h0;
  }
  check(toots > 0, `stuck crawling behind a slow driver on ${lane.name}, the car behind toots (${toots} times)`);
  // You, right behind one: honk.
  clearAll();
  const s2 = makeSlow(lane.len / 2);
  const q = lanePoint(lane, lane.len / 2 - 10);
  teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz));
  run(game, FIXED_DT);
  const v0 = s2.speed;
  game.playerHonk();
  check(game.state === 'playing' && s2.hurryT > 0 && !!s2.bubble && !!game.playerBubble, `honk at a slow driver and it hurries up ("${s2.bubble}"; you: "${game.playerBubble}")`);
  run(game, 3);
  check(s2.speed > v0 + 1, `and actually speeds up (${(v0 * 3.6).toFixed(0)} -> ${(s2.speed * 3.6).toFixed(0)} km/h)`);
  void slowCar;
}

// 23. Bay savers ("chop parking"): someone standing in a free bay saving it.
//     You can't park there; honking shoos the soft ones quickly, the stubborn
//     ones hold out; a friend's car turns up and takes the bay; snatchers
//     leave saved bays alone.
{
  const setup = (level = 0) => {
    const { game, counts } = makeGame();
    game.loadLevel(level, true);
    game.savers.clear();
    run(game, 3.2);
    const g = game as unknown as { jamT: number; leaverT: number; lawanArusT: number };
    g.jamT = g.leaverT = g.lawanArusT = Infinity;
    return { game, counts };
  };
  const candidates = (game: Game) => game.bays.filter((b) => !b.leaving && !b.blocked && !b.aiAvoid && b.reservedBy < 0 && b.s > 15 &&
    EDGES[b.lane].len - b.s > 10 && Math.hypot(b.x - game.player.x, b.z - game.player.z) > 50);
  /** Someone saving a bay (with mood `mood`), in a bay that can be saved (its parked car is taken away if need be). */
  const saved = (game: Game, mood: 'soft' | 'stubborn' | 'friend') => {
    for (const b of candidates(game)) {
      if (b.occupied) (game as unknown as { removeParked(b: Bay): void }).removeParked(b);
      const sv = game.savers.add(b, true, mood);
      if (sv && sv.mood === mood) return { bay: b, sv };
      if (sv) game.savers.clear();
    }
    throw new Error(`no bay could take a ${mood} saver`);
  };
  const facingBay = (game: Game, bay: Bay, back: number) => {
    const q = lanePoint(EDGES[bay.lane], Math.max(1, bay.s - back));
    // (No traffic around: just you and them.)
    for (const c of game.traffic.cars.slice()) if (Math.hypot(c.x - bay.x, c.z - bay.z) < 60) game.traffic.remove(c);
    teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz));
    run(game, FIXED_DT);
  };
  const honkEvery = (game: Game, times: number, gap = 1.2) => { for (let k = 0; k < times; k++) { game.playerHonk(); run(game, gap); } };

  // Soft: a honk or two and they're off, the bay is free, and it's worth +50.
  {
    const { game } = setup();
    const { bay, sv } = saved(game, 'soft');
    check(!!sv && bay.saver === sv.ped.id, `someone can stand in a free bay saving it (${bay.street})`);
    // Your car right in the bay: no parking while they're "saving" it.
    teleport(game, bay.x - bay.ux * 0.2, bay.z - bay.uz * 0.2, noseInHeading(bay));
    run(game, 2.5);
    check(game.state === 'playing' && game.park.status.includes('saving'), `you can't park in a saved bay ("${game.park.status}")`);
    facingBay(game, bay, 14);
    run(game, 1);
    honkEvery(game, 3);
    run(game, 4);
    check(bay.saver < 0 && !game.savers.list.includes(sv) && sv.ped.state !== 'save', `a soft one moves after ${sv.honks} honk(s) and walks off along the five-foot way (${sv.ped.gone ? 'into a shop' : sv.ped.state})`);
    check(game.stats.shooed === 1, 'shooing one counts (+50 when you park)');
  }

  // Stubborn: argues back and holds out; horn-mashing only counts once a second or so.
  {
    const { game } = setup();
    const { bay, sv } = saved(game, 'stubborn');
    facingBay(game, bay, 14);
    for (let k = 0; k < 10; k++) { game.playerHonk(); run(game, 0.1); }
    const mashed = sv.honks;
    honkEvery(game, 4);
    const line = sv.ped.bubble;
    check(mashed <= 2, `mashing the horn doesn't count as lots of honks (${mashed} for 10 presses in a second)`);
    check(bay.saver === sv.ped.id && sv.phase === 'hold' && !!line, `a stubborn one ignores ${sv.honks} honks and argues back ("${line}")`);
    honkEvery(game, sv.need);
    run(game, 3);
    check(game.state === 'playing' && bay.saver < 0 && !game.savers.list.includes(sv), `... but gives in after ${sv.honks} honks`);
  }

  // Their friend really is coming: the car turns up, they step aside and wave it in, it takes the bay.
  {
    const { game, counts } = setup();
    const { bay, sv } = saved(game, 'friend');
    facingBay(game, bay, 30);
    sv.carT = 0.2;
    for (let t = 0; t < 10 && !sv.car; t += 0.5) run(game, 0.5);
    const car = sv.car;
    check(!!car && car.chopFor === bay.id, `their friend's car turns up (${car ? Math.hypot(car.x - bay.x, car.z - bay.z).toFixed(0) : '-'} m away)`);
    const o = openGround();
    teleport(game, o.x, o.z, 0); // out of its way
    let aside = false;
    for (let t = 0; t < 45 && !bay.occupied; t += 0.5) {
      run(game, 0.5);
      if (sv.phase === 'aside') aside = true;
    }
    run(game, 3);
    check(aside && bay.occupied && bay.saver < 0, `they step aside and wave it in, and it parks in the bay (${bay.occupied ? 'parked' : `car ${car?.role}/${car?.state}`})`);
    check(!game.savers.list.includes(sv), 'then they walk off');
    void counts;
  }

  // Snatchers leave a saved bay alone (only the saver's friend may take it).
  {
    const { game } = setup(2);
    const { bay, sv } = saved(game, 'stubborn');
    const o = openGround();
    teleport(game, o.x, o.z, 0);
    let grabbed = 0;
    for (let t = 0; t < 60; t += 0.5) {
      run(game, 0.5);
      if (bay.reservedBy >= 0 || bay.occupied) grabbed++;
    }
    check(!!sv && grabbed === 0 && bay.saver === sv.ped.id, `snatchers never go for a saved bay (${game.traffic.cars.filter((c) => c.role === 'hunter').length} snatchers about for a minute)`);
  }

  // They turn up on their own: Nightmare's single free bay is often saved at the start.
  {
    const { game } = makeGame();
    let saved = 0;
    const NM = LEVELS.findIndex((l) => l.name === 'Nightmare');
    for (let k = 0; k < 24; k++) {
      game.loadLevel(NM, true);
      if (game.savers.list.length) saved++;
    }
    check(saved >= 2 && saved <= 22, `bay savers show up at random (${saved} of 24 Nightmare starts)`);
  }
}

// 24. Real voices: every line is recorded (Kokoro TTS, tools/voices/) in every
//     voice that says it, and when people talk the game asks for that recording.
{
  const LINES = await import('../src/game/lines.ts');
  const { readFileSync, existsSync } = await import('node:fs');
  const indexFile = new URL('../public/voices/voices.json', import.meta.url);
  check(existsSync(indexFile), 'the recorded voices are there (public/voices/voices.json)');
  if (existsSync(indexFile)) {
    const index = JSON.parse(readFileSync(indexFile, 'utf8')) as { voices: Record<string, { file: string; clips: Record<string, [number, number]> }> };
    const missing: string[] = [];
    let n = 0;
    const walk = (v: unknown, player: boolean) => {
      if (typeof v === 'string') {
        n++;
        for (const id of player ? ['p'] : ['f1', 'f2', 'm1', 'm2']) if (!index.voices[id]?.clips[v]) missing.push(`${id}: "${v}"`);
      } else if (Array.isArray(v)) v.forEach((x) => walk(x, player));
      else if (v && typeof v === 'object') Object.values(v).forEach((x) => walk(x, player));
    };
    for (const [name, v] of Object.entries(LINES)) walk(v, name.startsWith('PLAYER_'));
    const files = Object.values(index.voices).every((v) => existsSync(new URL(`../public/voices/${v.file}`, import.meta.url)));
    check(missing.length === 0 && files, `all ${n} lines are recorded in each of their voices${missing.length ? ` (missing ${missing.length}, e.g. ${missing.slice(0, 2).join(', ')}: run node tools/voices/make-voices.ts)` : ''}`);
    const durs = Object.values(index.voices).flatMap((v) => Object.values(v.clips).map((c) => c[1]));
    check(durs.every((d) => d > 0.2 && d < 6), `and every recording is a sensible length (${Math.min(...durs).toFixed(1)}-${Math.max(...durs).toFixed(1)} s)`);
    // People talking during a busy round: the game passes the line and a voice.
    const physics = new Physics(R);
    physics.addStaticBox(0, -0.5, 0, 2000, 0.5, 2000, 'ground');
    let spoken = 0, withLine = 0, recorded = 0;
    const events: GameEvents = {
      popup: () => {}, sound: () => {}, horn: () => {}, alarm: () => {}, stateChanged: () => {},
      voice: (_k, _x, _z, _p, talk) => {
        spoken++;
        if (talk) { withLine++; if (index.voices[talk.voice]?.clips[talk.text]) recorded++; }
      },
    };
    const game = new Game(physics, new THREE.Scene(), events);
    game.loadLevel(LEVELS.length - 1, true);
    run(game, 90);
    check(spoken > 0 && withLine === spoken && recorded === spoken, `in a busy minute ${spoken} things were said, each with its line and a recorded voice (${recorded} found)`);
  }
}

// 25. People don't answer every honk (it'd be a wall of chatter): they always
//     react, but only now and then out loud, and you only shout now and then.
{
  Object.assign(TALK, TALK_DEFAULTS);
  const { game, counts } = makeGame();
  game.loadLevel(0, true);
  game.savers.clear();
  run(game, 3.2);
  const g = game as unknown as { jamT: number; leaverT: number; lawanArusT: number };
  g.jamT = g.leaverT = g.lawanArusT = Infinity;
  let bay: Bay | null = null, sv: ReturnType<typeof game.savers.add> = null;
  for (const b of game.bays) {
    if (b.blocked || b.aiAvoid || b.leaving || b.reservedBy >= 0 || b.s < 15 || Math.hypot(b.x - game.player.x, b.z - game.player.z) < 50) continue;
    if (b.occupied) (game as unknown as { removeParked(b: Bay): void }).removeParked(b);
    sv = game.savers.add(b, true, 'stubborn');
    if (sv) { bay = b; break; }
  }
  if (!bay || !sv) throw new Error('no bay could take a bay saver');
  sv.need = 999;
  sv.talkCd = 1e9; // (not announcing, just answering)
  const q = lanePoint(EDGES[bay.lane], bay.s - 14);
  teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz));
  run(game, 1);
  for (const c of game.traffic.cars.slice()) game.traffic.remove(c);
  let gestures = 0, shouts = 0, spoke = 0;
  for (let k = 0; k < 30; k++) {
    sv.ped.bubble = null;
    game.playerHonk();
    if (sv.ped.gesture === 'scold') gestures++;
    if (sv.ped.bubble) spoke++;
    if (game.playerBubble) shouts++;
    game.playerBubble = null;
    run(game, 1.2);
  }
  void counts;
  console.log(`      30 honks at a stubborn bay saver: shook a fist ${gestures}×, answered out loud ${spoke}×, you shouted ${shouts}×`);
  check(gestures === 30 && spoke >= 3 && spoke <= 20, 'honked at, they always react but only sometimes say something');
  check(shouts >= 1 && shouts <= 12, 'and you only shout now and then (never more than once every few seconds)');
}

// 26. Motorbikes: in the traffic, lane splitting past queues, honking at
//     indicators, double-parked across bay mouths, snatching bays, and riding
//     the wrong way sure they're in the right.
{
  for (let li = 0; li < LEVELS.length; li++) {
    const { game } = makeGame();
    game.loadLevel(li, true);
    const lv = game.level;
    const bikes = game.traffic.cars.filter((c) => c.type.bike).length;
    const parked = game.doubleParkers.filter((d) => d.type.bike).length;
    check(bikes >= lv.bikes + lv.bikeHunters - 2 && parked >= lv.bikeDoubleParkers * 0.7, `level ${lv.id}: ${bikes} motorbikes on the road, ${parked} parked in the lane`);
  }
  const setup = () => {
    const { game, counts } = makeGame();
    game.loadLevel(1, true);
    game.savers.clear();
    run(game, 3.2);
    const g = game as unknown as { jamT: number; leaverT: number; lawanArusT: number; removeDoubleParker(id: number): void };
    g.jamT = g.leaverT = g.lawanArusT = Infinity;
    for (const c of game.traffic.cars.slice()) game.traffic.remove(c);
    for (const d of game.doubleParkers.slice()) g.removeDoubleParker(d.obstacle.id);
    // (Some of these watch from well off the road: traffic far from you is normally moved somewhere nearer.)
    (game.traffic as unknown as { recycleT: number }).recycleT = Infinity;
    return { game, counts };
  };
  const lane = LEGAL_EDGES.filter((e) => e.oneway && !isDeadEnd(e.id) && e.width >= 5.5).sort((a, b) => b.len - a.len)[0];
  const at = (s: number) => lanePoint(lane, s);

  // Lane splitting: you're stopped near the end of the street with a queue behind you; a bike comes up and filters past.
  {
    const { game } = setup();
    const sMe = Math.min(lane.len - 30, lane.len * 0.7); // (mid-block; by a junction: see 30)
    const q = at(sMe);
    teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz));
    run(game, FIXED_DT);
    for (const back of [8, 15, 22]) game.traffic.spawnOnLane(lane.id, sMe - back);
    const bike = game.traffic.spawnOnLane(lane.id, Math.max(2, sMe - 45), 'cruiser', { type: BIKE, color: 0x161616 });
    let passed = false, overlaps = 0, offLine = 0, n = 0;
    for (let t = 0; t < 25 && !passed; t += 0.25) {
      game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      run(game, 0.25);
      overlaps += countOverlaps(game.traffic.cars);
      if (!game.traffic.cars.includes(bike)) break;
      if (bike.path.currentTag === lane.id) { n++; offLine += projectOnPolyline(lane.pts, bike.x, bike.z).d; }
      passed = bike.path.currentTag !== lane.id || alongLane(lane, bike.x, bike.z) > sMe + 3;
    }
    console.log(`      bike on ${lane.name}: ${(offLine / Math.max(1, n)).toFixed(1)} m off the lane line, passed the queue and you: ${passed}`);
    check(passed && overlaps === 0, 'a motorbike filters past a queue of stopped cars (and you), touching nobody');
  }

  // Finding the gaps: a bike picks its line through whatever's there, and rides it at a speed that
  // suits the room it has.
  {
    const straight = (e: typeof EDGES[number], a: number, b: number) => {
      const p = lanePoint(e, a), q = lanePoint(e, b);
      return p.tx * q.tx + p.tz * q.tz > 0.995;
    };
    const frame = (e: typeof EDGES[number], x: number, z: number) => {
      const sA = alongLane(e, x, z), p = lanePoint(e, sA);
      return { s: sA, lat: (x - p.x) * p.tz - (z - p.z) * p.tx };
    };
    const twoWay = LEGAL_EDGES.filter((e) => !e.oneway && !isDeadEnd(e.id) && e.len > 80 && straight(e, e.len * 0.2, e.len * 0.8)).sort((a, b) => b.len - a.len)[0];
    const oneWay = LEGAL_EDGES.filter((e) => e.oneway && !isDeadEnd(e.id) && e.width >= 6 && e.len > 80 && straight(e, e.len * 0.2, e.len * 0.8)).sort((a, b) => b.len - a.len)[0];
    const other = (e: typeof EDGES[number]) => LEGAL_EDGES.find((x) => x.seg === e.seg && x.id !== e.id);
    type G = ReturnType<typeof setup>['game'];
    const dps = (game: G) => (game as unknown as { dpObstacles: Obstacle[] }).dpObstacles;
    /** A double-parked car (just the obstacle) on lane e at s, by the kerb on `side`. */
    const doublePark = (game: G, e: typeof EDGES[number], s: number, lat: number) => {
      const t = CAR_TYPES.sedan, p = lanePoint(e, s, lat);
      dps(game).push({ id: -150 - dps(game).length, x: p.x, z: p.z, heading: Math.atan2(p.tx, p.tz), halfW: t.width / 2, halfL: t.length / 2, isPlayer: false });
    };
    const stopAt = (game: G, e: typeof EDGES[number], s: number, lat = 0) => {
      const q = lanePoint(e, s, lat);
      teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz));
      run(game, FIXED_DT);
    };
    /** Run `secs` (you held still), watching `bike` on lane e: how far along it got, how long it stood still. */
    const ride = (game: G, e: typeof EDGES[number], bike: AICar, secs: number, each?: () => void) => {
      let best = -Infinity, stopped = 0, overlaps = 0;
      for (let t = 0; t < secs; t += 0.25) {
        game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        each?.();
        run(game, 0.25);
        overlaps += countOverlaps(game.traffic.cars);
        if (!game.traffic.cars.includes(bike)) continue;
        best = Math.max(best, bike.path.currentTag === e.id ? frame(e, bike.x, bike.z).s : e.len + 1);
        if (bike.speed < 0.3) stopped += 0.25;
      }
      return { best, stopped, overlaps };
    };
    const bikeOn = (game: G, e: typeof EDGES[number], s: number, role: AIRole = 'cruiser') => game.traffic.spawnOnLane(e.id, Math.max(3, s), role, { type: BIKE, color: 0x161616 });
    if (oneWay) {
      // Two double-parkers opposite each other: the bike threads the gap between them, and they stay put.
      const { game } = setup();
      const o = openGround();
      teleport(game, o.x, o.z, 0);
      // (The cars stuck behind them may well honk at them; the bike has no need to.)
      const T = game.traffic as unknown as { hooks: { honkedAt(id: number, car: AICar): void } };
      let bikeHonks = 0;
      const orig = T.hooks.honkedAt;
      T.hooks.honkedAt = (id, car) => { if (car.type.bike) bikeHonks++; orig(id, car); };
      const sD = oneWay.len * 0.55, lat = oneWay.width / 2 + 0.45 - CAR_TYPES.sedan.width / 2;
      doublePark(game, oneWay, sD, lat);
      doublePark(game, oneWay, sD + 0.5, -lat);
      for (const b of [10, 17]) game.traffic.spawnOnLane(oneWay.id, sD - b);
      const bike = bikeOn(game, oneWay, sD - 45);
      const r = ride(game, oneWay, bike, 20);
      console.log(`      squeeze on ${oneWay.name} (${oneWay.width} m): the bike got ${(r.best - sD).toFixed(0)} m past it, stood ${r.stopped.toFixed(1)} s`);
      check(r.best > sD + 10 && r.stopped < 4 && r.overlaps === 0 && bikeHonks === 0 && dps(game).length === 2, 'a motorbike threads the gap between two double-parkers (and past the cars stuck there), no honking needed');
    }
    if (twoWay) {
      const e = twoWay, back = other(e), sMe = e.len * 0.6;
      // A queue behind you on a two-way road, steady traffic the other way: up the centre line between them.
      {
        const { game } = setup();
        stopAt(game, e, sMe);
        for (const b of [7, 13.5, 20]) game.traffic.spawnOnLane(e.id, sMe - b).passWait = 100;
        const bike = bikeOn(game, e, sMe - 55);
        let k = 0;
        const r = ride(game, e, bike, 25, () => { if (back && k++ % 14 === 0) game.traffic.spawnOnLane(back.id, 2); });
        console.log(`      two-way ${e.name} (${e.width} m), queue behind you, traffic coming: the bike got ${(r.best - sMe).toFixed(0)} m past you, stood ${r.stopped.toFixed(1)} s`);
        check(r.best > sMe + 5 && r.overlaps === 0, 'on a two-way road a motorbike filters up the centre line, between the queue and the oncoming cars');
      }
      // You and a double-parker side by side, blocking your lane: into the empty other lane and back; not with a car coming.
      for (const coming of [false, true]) {
        const { game } = setup();
        stopAt(game, e, sMe, -0.6);
        doublePark(game, e, sMe, e.offset + 0.45 - CAR_TYPES.sedan.width / 2);
        const bike = bikeOn(game, e, sMe - 40);
        const onc = coming && back ? game.traffic.spawnOnLane(back.id, Math.max(2, back.len - sMe - 75)) : null;
        let out = false, risky = false;
        const r = ride(game, e, bike, 20, () => {
          if (!game.traffic.cars.includes(bike) || bike.path.currentTag !== e.id) return;
          const f = frame(e, bike.x, bike.z);
          if (f.lat < -e.offset - 0.3) out = true;
          if (onc && game.traffic.cars.includes(onc)) {
            const g = frame(e, onc.x, onc.z);
            if (g.s > f.s && g.s - f.s < 20 && f.lat < -e.offset - 0.35) risky = true; // (out in its lane, with it just up ahead)
          }
        });
        if (!coming) check(out && r.best > sMe + 5 && r.overlaps === 0, `a motorbike goes round a blockage through the empty oncoming lane (stood ${r.stopped.toFixed(1)} s)`);
        else check(!risky && r.best > sMe + 5 && r.overlaps === 0, `it never rides out in the oncoming lane with a car coming at it: it waits, and goes once it's gone by (stood ${r.stopped.toFixed(1)} s)`);
      }
      // A jam (a breakdown at the far end, cars stuck behind): bikes get through.
      {
        const { game } = setup();
        const o = openGround();
        teleport(game, o.x, o.z, 0);
        const jam = game.jams.start(o.x, o.z, { lane: e.id, kind: 'breakdown', queue: 4 });
        if (jam) {
          const bike = bikeOn(game, e, 3);
          const r = ride(game, e, bike, 30);
          check(r.best > e.len && r.overlaps === 0, `a motorbike filters through a jam on a two-way road (stood ${r.stopped.toFixed(1)} s)`);
        }
      }
      // Two bikes meeting on the centre line, queues both ways: each keeps to its half; both get through.
      if (back) {
        const { game } = setup();
        stopAt(game, e, sMe);
        for (const b of [7, 13.5, 20]) game.traffic.spawnOnLane(e.id, sMe - b).passWait = 100;
        const sB = back.len - sMe;
        const held = [-6, 0.5, 7, 13.5].map((b) => [game.traffic.spawnOnLane(back.id, sB - b), sB - b] as const);
        const b1 = bikeOn(game, e, sMe - 45), b2 = bikeOn(game, back, sB - 45);
        let s2 = -Infinity;
        const r = ride(game, e, b1, 35, () => {
          for (const [c, s] of held) if (game.traffic.cars.includes(c)) { const p = lanePoint(back, s); c.x = p.x; c.z = p.z; c.speed = 0; }
          if (game.traffic.cars.includes(b2)) s2 = Math.max(s2, b2.path.currentTag === back.id ? frame(back, b2.x, b2.z).s : back.len + 1);
        });
        check(r.best > sMe + 5 && s2 > sB + 14 && r.overlaps === 0, 'two motorbikes meeting on the centre line squeeze past each other, and both get through');
      }
    }
    if (oneWay) {
      // Snatchers on bikes filter too.
      const { game } = setup();
      const sMe = oneWay.len * 0.6;
      stopAt(game, oneWay, sMe);
      for (const b of [7, 13.5, 20]) game.traffic.spawnOnLane(oneWay.id, sMe - b).passWait = 100;
      const bike = bikeOn(game, oneWay, sMe - 50, 'hunter');
      const r = ride(game, oneWay, bike, 20);
      check(r.best > sMe + 3 || bike.state !== 'cruise', `a bike snatcher filters past a queue as well (stood ${r.stopped.toFixed(1)} s)`);
    }
  }

  // Your indicator: a bike behind you honks at it (and not when it's off).
  {
    const { game } = setup();
    const sMe = lane.len * 0.6;
    const q = at(sMe);
    teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz));
    run(game, FIXED_DT);
    const quiet = game.traffic.spawnOnLane(lane.id, sMe - 12, 'cruiser', { type: BIKE, color: 0x1f4e9c });
    const h0 = quiet.honkCount;
    run(game, 2);
    const noSignal = quiet.honkCount - h0;
    game.traffic.remove(quiet);
    teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz));
    game.player.toggleSignal('L');
    const loud = game.traffic.spawnOnLane(lane.id, sMe - 12, 'cruiser', { type: BIKE, color: 0xb3202a });
    const h1 = loud.honkCount;
    run(game, 2);
    check(noSignal === 0 && loud.honkCount > h1, `a motorbike behind you honks when you put your indicator on (${loud.honkCount - h1}×, ${noSignal}× without)`);
  }

  // A motorbike snatches a free bay, and stays there as a parked motorbike.
  {
    const { game, counts } = setup();
    const bay = game.bays.find((b) => !b.occupied && !b.blocked && !b.aiAvoid && b.saver < 0 && b.s > 40 && Math.hypot(b.x - game.player.x, b.z - game.player.z) > 60)
      ?? game.bays.find((b) => b.parked && !b.blocked && !b.aiAvoid && b.s > 40 && Math.hypot(b.x - game.player.x, b.z - game.player.z) > 60)!;
    if (bay.occupied) (game as unknown as { removeParked(b: Bay): void }).removeParked(bay);
    const o = openGround();
    teleport(game, o.x, o.z, 0);
    const bike = game.traffic.spawnOnLane(bay.lane, bay.s - 32, 'hunter', { type: BIKE, color: 0xf2c14e });
    // (It may go for another free bay it likes better: busy maps have a few.)
    const took = () => bike.bay ?? bay;
    for (let t = 0; t < 45 && !took().parked; t += 0.5) run(game, 0.5);
    void counts;
    const got = took();
    check(!!got.parked?.type.bike && !!got.parked.mesh && !game.traffic.cars.includes(bike), `a motorbike snatches a free bay and parks in it (${got.parked ? 'a parked motorbike' : `bike ${bike.state}`})`);
  }

  // Wrong way on a bike: it hugs the edge past the oncoming cars. Honked or flashed at, it does something
  // about it at once: with room to get by, it squeezes along the very side and carries on against the
  // traffic; blocked (your car across the road), it swings round in a tight U-turn and rides off. A rider
  // never backs out the slow way a car does.
  {
    const { game } = setup();
    game.traffic.setBikes(0, 0, 1);
    let spawned = null as AICar | null;
    for (let k = 0; k < 20 && !spawned; k++) spawned = game.traffic.spawnWrongWay(game.player);
    check(!!spawned && spawned.type.bike, 'some wrong-way drivers are motorbikes');
  }
  {
    type Lane = typeof EDGES[number];
    const straight = (e: Lane) => {
      const m = lanePoint(e, e.len / 2);
      for (let s = 0; s <= e.len; s += 4) { const q = lanePoint(e, s); if (q.tx * m.tx + q.tz * m.tz < 0.995) return false; }
      return true;
    };
    const longest = (wide: (w: number) => boolean) => EDGES.filter((e) => e.wrongWay && wide(e.width) && straight(e)).sort((x, y) => y.len - x.len)[0];
    /**
     * A rider going the wrong way up lane `w`, and you 18 m along it: facing it, or your car turned `across`
     * radians off that. Then honk or flash (once it's riding, or once it's stopped at your car), or neither.
     */
    const meet = (w: Lane, across: number, how: 'honk' | 'flash' | 'wait', stopped = false) => {
      const { game } = setup();
      game.peds.clear();
      const T = game.traffic as unknown as {
        add(role: AIRole, type: typeof BIKE, color: number, x: number, z: number, heading: number): AICar;
        pushLaneRest(c: AICar, e: Lane, from: number): void;
      };
      const you = lanePoint(w, 18);
      teleport(game, you.x, you.z, Math.atan2(-you.tx, -you.tz) + across);
      run(game, 0.1);
      const at = lanePoint(w, 3, w.width / 2 - 0.8), c = T.add('wrongway', BIKE, 0x222222, at.x, at.z, Math.atan2(at.tx, at.tz));
      Object.assign(c, { splitSide: 1, respawn: false, wrongStreet: w.seg, speed: 4 });
      c.path.push(c.x, c.z, w.id);
      T.pushLaneRest(c, w, 3);
      run(game, 0.2);
      if (stopped) for (let t = 0; t < 10 && c.speed > 0.05; t += 0.1) run(game, 0.1);
      const before = { state: c.state, speed: c.speed };
      if (how === 'honk') game.playerHonk();
      if (how === 'flash') game.playerFlash();
      const first = c.state;
      const legal = LEGAL_EDGES.find((e) => e.seg === w.seg)!;
      let touched = 0, backedOut = false, turnedAt = -1, goneAt = -1, outAt = 0, passed = false, heading = 0, away = 0;
      for (let t = 0.05; t < (how === 'wait' ? 35 : 7) && game.traffic.cars.includes(c); t += 0.05) {
        run(game, 0.05);
        const p = game.player, s = alongLane(w, c.x, c.z), f = lanePoint(w, s);
        touched = Math.max(touched, overlapDepth(c.x, c.z, c.heading, c.halfW, c.halfL, p.x, p.z, p.heading, p.halfW, p.halfL));
        for (const b of game.bays) {
          const q = b.parked;
          if (q && Math.abs(q.x - c.x) < 8 && Math.abs(q.z - c.z) < 8) touched = Math.max(touched, overlapDepth(c.x, c.z, c.heading, c.halfW, c.halfL, q.x, q.z, q.heading, q.type.width / 2, q.type.length / 2));
        }
        backedOut ||= c.state === 'retreat';
        if (turnedAt < 0 && c.state === 'u-turn') turnedAt = t;
        if (goneAt < 0 && c.role === 'cruiser' && turnedAt >= 0) {
          goneAt = t;
          const q = lanePoint(legal, alongLane(legal, c.x, c.z));
          heading = Math.cos(wrapAngle(c.heading - Math.atan2(q.tx, q.tz)));
        }
        if (goneAt >= 0 && t < goneAt + 1.5) away = Math.max(away, c.speed);
        if (c.role === 'wrongway' && c.path.currentTag === w.id) {
          if (Math.abs(s - 18) < 2) outAt = Math.max(outAt, Math.abs((c.x - f.x) * f.tz - (c.z - f.z) * f.tx));
          passed ||= s > 22;
        }
      }
      return { c, game, before, first, touched, backedOut, turnedAt, goneAt, outAt, passed, heading, away };
    };

    const open = longest((width) => width >= 6 && width <= 8);
    for (const how of ['honk', 'flash'] as const) {
      // (It normally rides 2.2 m out from the middle. Squeezing by: about 2.7, clear of parked cars' noses.)
      const r = meet(open, 0, how);
      check(r.first === 'cruise' && r.turnedAt < 0 && r.passed && r.outAt > 2.45 && r.touched < 0.02 && r.game.stats.sentBack === 0,
        `${how} at a wrong-way rider with room to get by: it squeezes past along the very side (${r.outAt.toFixed(2)} m out from the middle of a ${open.width} m road) and carries on`);
    }
    const narrow = longest((width) => width <= 5.5);
    for (const [how, across, stopped, what] of [
      ['honk', Math.PI / 2, false, 'your car across the road, honked at on its way'],
      ['honk', Math.PI / 2, true, 'stopped at your door, honked at'],
      ['flash', -0.87, true, 'stopped nose to your car at an angle, flashed at'],
    ] as const) {
      const r = meet(narrow, across, how, stopped);
      check(r.first === 'u-turn' && !r.backedOut && r.goneAt > 0 && r.goneAt < 3 && r.heading > 0.9 && r.away > 3 && r.touched < 0.02 && r.game.stats.sentBack === 1,
        `no way past (${what}): a tight U-turn and it rides off (${r.goneAt.toFixed(1)} s, then ${r.away.toFixed(1)} m/s, +100)`);
    }
    const fed = meet(narrow, Math.PI / 2, 'wait');
    check(!fed.backedOut && fed.goneAt > 0 && fed.heading > 0.9 && fed.touched < 0.02,
      `left standing at your car with no horn, a rider gives up and turns round too (after ${fed.turnedAt.toFixed(0)} s), never backing out`);
    // Boxed in: alongside your car, between it and the kerb, with a car stopped across the road ahead. No
    // room to turn there, so it walks back out of the slot, turns where it can ride on from, and gets away.
    {
      const { game } = setup();
      game.peds.clear();
      const T = game.traffic as unknown as {
        add(role: AIRole, type: typeof BIKE, color: number, x: number, z: number, heading: number): AICar;
        pushLaneRest(c: AICar, e: Lane, from: number): void;
      };
      const you = lanePoint(narrow, 18);
      teleport(game, you.x, you.z, Math.atan2(-you.tx, -you.tz));
      const ahead = lanePoint(narrow, 23), t = CAR_TYPES.sedan, parked = (game as unknown as { dpObstacles: Obstacle[] }).dpObstacles;
      parked.push({ id: -150, x: ahead.x, z: ahead.z, heading: Math.atan2(ahead.tx, ahead.tz) + Math.PI / 2, halfW: t.width / 2, halfL: t.length / 2, isPlayer: false });
      run(game, 0.1);
      const at = lanePoint(narrow, 18.5, narrow.width / 2 - 0.75), c = T.add('wrongway', BIKE, 0x222222, at.x, at.z, Math.atan2(at.tx, at.tz));
      Object.assign(c, { splitSide: 1, respawn: false, wrongStreet: narrow.seg });
      c.path.push(c.x, c.z, narrow.id);
      T.pushLaneRest(c, narrow, 18.5);
      run(game, 0.2);
      game.playerHonk();
      let touched = 0, backedOut = false, goneAt = -1, from = { x: 0, z: 0 }, away = 0;
      for (let t = 0.05; t < 16 && game.traffic.cars.includes(c) && away < 6; t += 0.05) {
        run(game, 0.05);
        for (const o of [game.player, ...parked]) {
          touched = Math.max(touched, overlapDepth(c.x, c.z, c.heading, c.halfW, c.halfL, o.x, o.z, o.heading, o.halfW, o.halfL));
        }
        backedOut ||= c.state === 'retreat';
        if (goneAt < 0 && c.role === 'cruiser') { goneAt = t; from = { x: c.x, z: c.z }; }
        if (goneAt >= 0) away = Math.hypot(c.x - from.x, c.z - from.z);
      }
      check(!backedOut && goneAt > 0 && away >= 6 && touched < 0.02 && game.stats.sentBack === 1,
        `boxed in alongside your car, a rider walks back out of the slot, turns round and gets away (turned after ${goneAt.toFixed(1)} s, +100)`);
    }
  }
}

// 27. Stopped in the road: the cars behind toot now and then (not a constant
//     blare), and after a while, if the road beside you is clear, they drive
//     round you and cut back in; with traffic coming the other way they wait.
{
  const setup = () => {
    const { game, counts } = makeGame();
    game.loadLevel(2, true);
    game.savers.clear();
    run(game, 3.2);
    const g = game as unknown as { jamT: number; leaverT: number; lawanArusT: number; removeDoubleParker(id: number): void };
    g.jamT = g.leaverT = g.lawanArusT = Infinity;
    for (const c of game.traffic.cars.slice()) game.traffic.remove(c);
    for (const d of game.doubleParkers.slice()) g.removeDoubleParker(d.obstacle.id);
    game.peds.clear();
    game.peds.target = 0;
    return { game, counts };
  };
  const straight = (e: typeof EDGES[number], a: number, b: number) => {
    const p = lanePoint(e, a), q = lanePoint(e, b);
    return p.tx * q.tx + p.tz * q.tz > 0.995;
  };
  const twoWay = LEGAL_EDGES.filter((e) => !e.oneway && !isDeadEnd(e.id) && e.len > 80 && straight(e, e.len * 0.2, e.len * 0.8)).sort((a, b) => b.len - a.len)[0];
  const stopAt = (game: Game, e: typeof EDGES[number], s: number) => {
    const q = lanePoint(e, s);
    teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz));
    run(game, FIXED_DT);
  };
  const hold = (game: Game, secs: number, each?: () => void) => {
    for (let t = 0; t < secs; t += 0.25) { game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true); run(game, 0.25); each?.(); }
  };
  const frame = (e: typeof EDGES[number], x: number, z: number) => {
    const sA = alongLane(e, x, z), p = lanePoint(e, sA);
    return { s: sA, lat: (x - p.x) * p.tz - (z - p.z) * p.tx };
  };

  // Honking: three cars stuck behind you near the junction (no room to get round), for 30 s.
  {
    const { game, counts } = setup();
    const e = twoWay;
    stopAt(game, e, e.len - 6);
    const queue = [12, 20, 28].map((b) => game.traffic.spawnOnLane(e.id, e.len - 6 - b));
    const h0 = queue.reduce((a, c) => a + c.honkCount, 0);
    hold(game, 30);
    const horns = queue.reduce((a, c) => a + c.honkCount, 0) - h0;
    void counts;
    const passed = queue.filter((c) => game.traffic.cars.includes(c) && frame(e, c.x, c.z).s > e.len - 6).length;
    console.log(`      30 s stopped in front of 3 cars by the junction: ${horns} toots, ${passed} got round`);
    check(horns >= 1 && horns <= 10 && passed === 0, 'stuck behind you, cars toot now and then (not a constant blare)');
  }
  // Getting round you: mid-block on an empty two-way road.
  {
    const { game } = setup();
    const e = twoWay;
    const sMe = e.len * 0.5;
    stopAt(game, e, sMe);
    const car = game.traffic.spawnOnLane(e.id, sMe - 14);
    const scr0 = game.stats.scratches;
    let firstMove = -1, wentRound = false, backIn = false, maxOut = 0;
    let t = 0;
    hold(game, 25, () => {
      t += 0.25;
      if (!game.traffic.cars.includes(car)) return;
      const f = frame(e, car.x, car.z);
      maxOut = Math.max(maxOut, -f.lat);
      if (car.passing && firstMove < 0) firstMove = t;
      if (f.s > sMe + 4) wentRound = true;
      if (wentRound && Math.abs(f.lat) < 0.6) backIn = true;
    });
    console.log(`      waited ${firstMove.toFixed(1)} s, swung out ${maxOut.toFixed(1)} m into the other lane, past you ${wentRound}, back in its lane ${backIn}`);
    check(firstMove > 2 && wentRound && backIn && game.stats.scratches === scr0, 'after waiting a while, a car drives round you and cuts back in in front (without touching you)');
  }
  // ...but not with a car coming the other way.
  {
    const { game } = setup();
    const e = twoWay;
    const sMe = e.len * 0.5;
    stopAt(game, e, sMe);
    const car = game.traffic.spawnOnLane(e.id, sMe - 14);
    const back = LEGAL_EDGES.find((x) => x.seg === e.seg && x.id !== e.id)!;
    let pulledOut = false;
    // Keep oncoming traffic coming: a car in the other lane, just up ahead, held there.
    const oncoming = game.traffic.spawnOnLane(back.id, back.len - sMe - 20);
    hold(game, 15, () => {
      oncoming.speed = 0;
      const p = lanePoint(back, back.len - sMe - 20);
      oncoming.x = p.x; oncoming.z = p.z;
      if (car.passing) pulledOut = true;
    });
    check(!pulledOut, 'with a car coming the other way, they wait behind you instead');
  }
  // Double-parked: you pull over (indicator on) with a queue behind you. They don't sit there
  // forever: one after another they swing out round you (backing up for a run-up if they must)
  // and cut back in, never touching you or each other.
  const queueRound = (e: typeof EDGES[number], lat: number, indicator: boolean, n: number, secs: number, passWait?: number) => {
    const { game } = setup();
    const sMe = e.len * 0.5;
    const q = lanePoint(e, sMe, lat);
    teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz));
    run(game, FIXED_DT);
    if (indicator) game.player.toggleSignal('L');
    const queue = [9, 16, 23].slice(0, n).map((b) => game.traffic.spawnOnLane(e.id, sMe - b));
    if (passWait) for (const c of queue) c.passWait = passWait;
    const scr0 = game.stats.scratches;
    const past = queue.map(() => -1), firstMove = queue.map(() => -1);
    let overlaps = 0, t = 0;
    hold(game, secs, () => {
      t += 0.25;
      queue.forEach((c, i) => {
        if (!game.traffic.cars.includes(c)) return;
        if (c.passing && firstMove[i] < 0) firstMove[i] = t;
        if (past[i] < 0 && c.path.currentTag === e.id && frame(e, c.x, c.z).s > sMe + 4) past[i] = t;
      });
      overlaps += countOverlaps(game.traffic.cars);
    });
    return { got: past.filter((p) => p >= 0).length, past, firstMove, overlaps, scratches: game.stats.scratches - scr0 };
  };
  {
    const kerb = twoWay.width / 2 - twoWay.offset - 0.5; // (your left wheels by the kerb)
    const r = queueRound(twoWay, kerb, true, 3, 30);
    console.log(`      pulled over, indicator on, 3 behind: round you at ${r.past.map((p) => p.toFixed(1)).join(' / ')} s, ${r.overlaps} overlaps`);
    check(r.got === 3 && r.overlaps === 0 && r.scratches === 0, 'double-parked with your indicator on: the whole queue behind gets round you in turn, touching nothing');
    const mid = queueRound(twoWay, 0, false, 3, 40);
    console.log(`      stopped mid-lane, no indicator, 3 behind: round you at ${mid.past.map((p) => p.toFixed(1)).join(' / ')} s`);
    check(mid.got === 3 && mid.overlaps === 0 && mid.scratches === 0, 'stopped in the middle of the lane: they back up for room, then get round you too');
    const narrow = LEGAL_EDGES.filter((x) => x.oneway && !isDeadEnd(x.id) && x.width <= 5.6 && x.len > 70 && straight(x, x.len * 0.2, x.len * 0.8)).sort((a, b) => b.len - a.len)[0];
    if (narrow) {
      const nr = queueRound(narrow, narrow.width / 2 - 0.95, true, 3, 30);
      console.log(`      ${narrow.width} m one-way street, pulled over: round you at ${nr.past.map((p) => p.toFixed(1)).join(' / ')} s`);
      check(nr.got === 3 && nr.overlaps === 0 && nr.scratches === 0, 'on a narrow one-way street they squeeze round you on the open side');
    }
    // Your indicator tells them you're stopping, not just waiting: they don't hang about as long.
    const withInd: number[] = [], without: number[] = [];
    for (let k = 0; k < 2; k++) {
      withInd.push(queueRound(twoWay, 0, true, 1, 12, 1).firstMove[0]);
      without.push(queueRound(twoWay, 0, false, 1, 12, 1).firstMove[0]);
    }
    const avg = (a: number[]) => a.reduce((x, y) => x + (y < 0 ? 12 : y), 0) / a.length;
    console.log(`      first car pulls out after ${avg(withInd).toFixed(1)} s with your indicator on, ${avg(without).toFixed(1)} s without`);
    check(avg(withInd) < avg(without), 'with your indicator on they go round sooner');
  }
}

// 28. Side parking: Hartamas's Jalan 27/70A is narrow, with parallel bays along its left kerb
//     only (going from the user's first point to the second), and nobody double-parks or jams it.
//     AI drivers reverse in and pull out like real drivers, without touching the cars either side.
{
  const { game } = makeGame();
  game.loadLevel(LEVELS.findIndex((l) => l.name === 'Nightmare'), true);
  const pars = game.bays.filter((b) => b.parallel);
  if (MAP_DEF.name !== 'Hartamas') {
    check(pars.length === 0 && !MAP.segments.some((sg) => sg.noDP), 'no side-parking streets on this map');
  } else {
    const A = latLngToXZ(3.161902, 101.649021), B = latLngToXZ(3.163634, 101.650658);
    const ul = Math.hypot(B.x - A.x, B.z - A.z), ux = (B.x - A.x) / ul, uz = (B.z - A.z) / ul;
    // Left of A -> B is (uz, -ux) in this map's coordinates (x east, z south).
    const leftOfAB = (b: Bay) => (b.x - A.x) * uz - (b.z - A.z) * ux > 0;
    const road = new Set(MAP.segments.filter((sg) => sg.noDP).map((sg) => sg.id));
    const onRoad = game.bays.filter((b) => road.has(EDGES[b.lane].seg));
    check(pars.length >= 20 && onRoad.length === pars.length && pars.every(leftOfAB) && pars.every((b) => MAP.segments[EDGES[b.lane].seg].name === 'Jalan 27/70A'),
      `Jalan 27/70A: ${pars.length} side-parking bays, all along its left kerb, and no other bays on it`);
    const noDP = new Set(EDGES.filter((e) => road.has(e.seg)).map((e) => e.id));
    const dps = game.doubleParkers.filter((d) => noDP.has(d.lane)).length;
    let jams = 0;
    for (let k = 0; k < 200; k++) { const j = game.jams.start(game.player.x, game.player.z); if (j && noDP.has(j.lane)) jams++; }
    game.jams.clear();
    check(dps === 0 && jams === 0, `too narrow to double-park: no double-parkers (of ${game.doubleParkers.length}) and no jams on it (${dps}, ${jams})`);

    // A snatcher reverse-parks between two parked cars; a parked car pulls out.
    const G = game as unknown as { removeParked(b: Bay): void; placeParked(b: Bay, t: typeof CAR_TYPES.mpv, c: number, x: number, z: number, h: number): void };
    game.traffic.clear();
    game.savers.clear();
    (game as unknown as { jamT: number }).jamT = Infinity;
    const mid = pars.find((b) => pars.some((q) => q.lane === b.lane && Math.abs(q.s - b.s - 6) < 0.1) && pars.some((q) => q.lane === b.lane && Math.abs(q.s - b.s + 6) < 0.1))!;
    const nbs = pars.filter((q) => q.lane === mid.lane && Math.abs(Math.abs(q.s - mid.s) - 6) < 0.1);
    const kerbH = Math.atan2(mid.tx, mid.tz);
    for (const q of nbs) { if (q.parked) G.removeParked(q); G.placeParked(q, CAR_TYPES.mpv, 0x888888, q.x + q.tx * 0.1 * Math.sign(mid.s - q.s), q.z + q.tz * 0.1 * Math.sign(mid.s - q.s), kerbH); }
    const o = openGround();
    teleport(game, o.x, o.z, 0);
    run(game, 3.2);
    const touch = (c: AICar) => Math.max(...nbs.map((q) => { const p = q.parked!; return overlapDepth(c.x, c.z, c.heading, c.halfW, c.halfL, p.x, p.z, p.heading, p.type.width / 2, p.type.length / 2); }));
    if (mid.parked) G.removeParked(mid);
    const ai = game.traffic.spawnOnLane(mid.lane, mid.s - 30, 'hunter', { type: CAR_TYPES.sedan, color: 0xc0392b }) as AICar & { parPlanned: boolean };
    ai.bay = mid; mid.reservedBy = ai.id; ai.state = 'signal'; ai.stateT = 0; ai.parPlanned = false;
    let worst = 0, reversed = false;
    for (let t = 0; t < 40 && !mid.parked; t += 1 / 30) { run(game, 1 / 30); worst = Math.max(worst, touch(ai)); reversed ||= ai.reverse && ai.state === 'park'; }
    const pk = mid.parked as Bay['parked'];
    const angle = pk ? Math.abs(Math.atan2(Math.sin(pk.heading - kerbH), Math.cos(pk.heading - kerbH))) * 57.3 : 99;
    check(!!pk && reversed && worst < 0.02 && angle < 3 && Math.hypot(pk.x - mid.x, pk.z - mid.z) < 0.2,
      `a snatcher reverses into a side-parking bay between two MPVs without touching them (${pk ? `${angle.toFixed(1)}° off the kerb` : `still ${ai.state}`}, closest ${worst.toFixed(3)} m into them)`);
    // ... and pulls out again.
    if (pk) {
      G.removeParked(mid);
      mid.occupied = true;
      const lv = game.traffic.spawnLeaver(mid, pk.type, pk.color, pk.x, pk.z, pk.heading);
      lv.waved = true;
      let w2 = 0;
      for (let t = 0; t < 20 && lv.state !== 'cruise'; t += 1 / 30) { run(game, 1 / 30); w2 = Math.max(w2, touch(lv)); }
      check(lv.state === 'cruise' && !mid.occupied && w2 < 0.02, `and a car pulls out of one without touching the cars either side (${lv.state}, ${w2.toFixed(3)} m)`);
    }
    // The player: lined up along the kerb in a free one (either way round) is parked, with a bonus.
    game.loadLevel(0, true);
    game.traffic.clear();
    game.savers.clear();
    run(game, 3.2);
    const free = game.bays.find((b) => b.parallel && !b.blocked)!;
    if (free.parked) G.removeParked(free);
    free.occupied = false;
    const h = Math.atan2(free.tx, free.tz) + Math.PI; // facing against the traffic, even
    for (let k = 0; k < 150 && game.state === 'playing'; k++) { teleport(game, free.x, free.z, h); run(game, 1 / 60); }
    const lines = game.result?.lines.map((l) => l.label) ?? [];
    check(game.state === 'result' && lines.includes('Parallel-parking pro'), `the player parks in a side-parking bay and gets the parallel-parking bonus (${game.state}; ${lines.join(', ')})`);
  }
}

// Land cover (maps with a <map>-land.json): the kerb is a wall round everything drivable.
if (MAP_DEF.land) {
  const land = MAP_DEF.land;
  const area = new DriveArea(land);
  const inPlay = (x: number, z: number) => x > BOUNDS.x0 && x < BOUNDS.x1 && z > BOUNDS.z0 && z < BOUNDS.z1;
  // Every bay is wholly drivable (else the kerb wall would stand in it).
  const badBays = MAP.bays.filter((b) => {
    const { w, d } = bayDims(b);
    const tx = -b.uz, tz = b.ux;
    return [[-w / 2 + 0.1, -d / 2 + 0.1], [w / 2 - 0.1, -d / 2 + 0.1], [w / 2 - 0.1, d / 2 - 0.1], [-w / 2 + 0.1, d / 2 - 0.1], [0, 0]]
      .some(([a, dd]) => !area.contains(b.x + tx * a + b.ux * dd, b.z + tz * a + b.uz * dd));
  });
  check(badBays.length === 0, `every bay is inside the drivable area (${badBays.length} of ${MAP.bays.length} poke out${badBays[0] ? `, e.g. at ${badBays[0].x}, ${badBays[0].z}` : ''})`);
  // Every legal lane, a car's width either side, and the turns between lanes at the junctions.
  let samples = 0, off = 0, offEdge = 0;
  let worst = { x: 0, z: 0 };
  for (const e of LEGAL_EDGES) {
    for (let s = 0; s <= e.len; s += 1) {
      const q = lanePoint(e, s);
      if (!inPlay(q.x, q.z)) continue;
      samples++;
      if (!area.contains(q.x, q.z)) { off++; worst = q; }
      else if (!area.contains(q.x + q.tz * 0.85, q.z - q.tx * 0.85) || !area.contains(q.x - q.tz * 0.85, q.z + q.tx * 0.85)) offEdge++;
    }
  }
  console.log(`      lanes: ${samples} points, ${off} off the drivable area${off ? ` (e.g. ${worst.x.toFixed(1)}, ${worst.z.toFixed(1)})` : ''}, ${offEdge} with a car's side over the kerb`);
  check(off === 0 && offEdge <= samples * 0.002, 'every AI lane (and a car on it) is inside the drivable area');
  let turns = 0, cut = 0;
  for (const e of LEGAL_EDGES) {
    const a = lanePoint(e, e.len);
    for (const f of LEGAL_EDGES) {
      if (f.from !== e.to || f.seg === e.seg) continue;
      const b = lanePoint(f, 0);
      if (!inPlay(a.x, a.z) || !inPlay(b.x, b.z)) continue;
      turns++;
      // Through the junction on a curve: from the end of one lane to the start of the next.
      const ctrlX = a.x + a.tx * 4, ctrlZ = a.z + a.tz * 4;
      for (let t = 0.1; t < 1; t += 0.1) {
        const x = (1 - t) ** 2 * a.x + 2 * (1 - t) * t * ctrlX + t * t * b.x, z = (1 - t) ** 2 * a.z + 2 * (1 - t) * t * ctrlZ + t * t * b.z;
        if (!area.contains(x, z)) { cut++; break; }
      }
    }
  }
  console.log(`      junction turns: ${turns}, ${cut} clip a kerb`);
  check(cut <= turns * 0.03, 'turns at the junctions stay off the kerbs');
  const starts = MAP_DEF.starts.map(startSpawn).filter((p) => p !== null);
  check(starts.length === MAP_DEF.starts.length && starts.every((p) => area.contains(p.x, p.z)), 'every start point is on the drivable area');

  // Drive straight at the kerb (head on and at an angle) at full throttle: the car stays on the road.
  const physics = new Physics(R);
  physics.addStaticBox(0, -0.5, 0, 2000, 0.5, 2000, 'ground');
  addKerbWalls(physics, land, BOUNDS);
  const game = new Game(physics, new THREE.Scene(), { popup: (t) => log.push(t), sound: () => {}, horn: () => {}, voice: () => {}, alarm: () => {}, stateChanged: () => {} });
  game.loadLevel(0, true);
  game.traffic.clear();
  for (const d of game.doubleParkers.slice()) (game as unknown as { removeDoubleParker(id: number): void }).removeDoubleParker(d.obstacle.id);
  (game as unknown as { jamT: number }).jamT = Infinity;
  run(game, 3.2);
  // Long straight kerbs in play with grass, paving or a car park behind them, and open road in front.
  const kerbs: { x: number; z: number; nx: number; nz: number; what: string }[] = [];
  land.drive.flat().forEach((ring, ri) => {
    const n = ring.length / 2;
    for (let k = 0; k < n; k++) {
      const ax = ring[2 * k], az = ring[2 * k + 1], bx = ring[(2 * k + 2) % ring.length], bz = ring[(2 * k + 3) % ring.length];
      const l = Math.hypot(bx - ax, bz - az), what = land.beyond[ri][k];
      if (l < 6 || !'gpc'.includes(what)) continue;
      const x = (ax + bx) / 2, z = (az + bz) / 2, nx = -(bz - az) / l, nz = (bx - ax) / l; // outward
      if (!inPlay(x, z) || game.bays.some((b) => Math.hypot(b.x - x, b.z - z) < 12)) continue;
      kerbs.push({ x, z, nx, nz, what });
    }
  });
  /** Way to drive at the kerb from 8 m back (`ang` off head-on), if there's open road all along it. */
  const runUp = (k: (typeof kerbs)[number], ang: number) => {
    const hx = Math.cos(ang) * k.nx - Math.sin(ang) * k.nz, hz = Math.sin(ang) * k.nx + Math.cos(ang) * k.nz;
    for (let d = 0.5; d <= 8; d += 0.5) {
      const px = k.x - hx * d, pz = k.z - hz * d;
      if (!area.contains(px, pz) || (d > 2.5 && area.kerbDistance(px, pz, 1.5) < 1.4)) return null;
    }
    return { hx, hz };
  };
  const usable = kerbs.filter((k) => runUp(k, 0) && runUp(k, 0.6));
  const picks = usable.filter((_, i) => i % Math.max(1, Math.floor(usable.length / 12)) === 0).slice(0, 12);
  let escaped = 0, tried = 0;
  const bangs = log.filter((t) => t.startsWith('Bang!')).length;
  for (const k of picks) {
    for (const ang of [0, 0.6]) {
      tried++;
      // Start 8 m back from the kerb, aimed at it (head on, or 35° off).
      const { hx, hz } = runUp(k, ang)!;
      teleport(game, k.x - hx * 8, k.z - hz * 8, Math.atan2(hx, hz));
      run(game, 0.1);
      let out = false;
      run(game, 3, () => {
        if (!area.contains(game.player.x, game.player.z)) out = true;
        return { throttle: 1, brake: 0, steer: 0, handbrake: false };
      });
      if (out) { escaped++; console.log(`      got past the kerb (${k.what}) at ${k.x.toFixed(1)}, ${k.z.toFixed(1)}`); }
    }
  }
  check(picks.length >= 6 && escaped === 0, `full throttle into the kerb never gets the car off the road (${tried} runs at ${picks.length} kerbs)`);
  check(log.filter((t) => t.startsWith('Bang!')).length === bangs, "hitting the kerb isn't a bang (no fine)");
}

// 29. Double-parkers come and go. Honked at (by you, or by the traffic stuck behind it), the driver
//     comes running: hazards off, indicator on, and once there's a gap it pulls out and drives off
//     (it doesn't just vanish). Moving one on is worth +30; stubborn ones take 4-6 honks. They
//     also leave when they're done at the shop, and new ones turn up (now and then a car in front
//     of you pulls over), so there are always about as many.
{
  const setup = (level = 2) => {
    const { game, counts } = makeGame();
    game.loadLevel(level, true);
    game.savers.clear();
    run(game, 3.2);
    const g = game as unknown as { jamT: number; leaverT: number; lawanArusT: number; removeDoubleParker(id: number): void };
    g.jamT = g.leaverT = g.lawanArusT = Infinity;
    for (const c of game.traffic.cars.slice()) game.traffic.remove(c);
    for (const d of game.doubleParkers.slice()) g.removeDoubleParker(d.obstacle.id);
    game.peds.clear();
    game.peds.target = 0;
    return { game, counts };
  };
  type DP = Game['doubleParkers'][number];
  type Inside = {
    simTime: number; dpDue: { at: number; bike: boolean }[]; dpLanes(): typeof EDGES;
    addDoubleParker(lane: typeof EDGES[number], s: number, side: 1 | -1, type: typeof BIKE, color: number, x: number, z: number, heading: number, stay?: number): DP;
    pullOverAhead(bike: boolean): boolean; dpPending: AICar | null;
  };
  const inside = (game: Game) => game as unknown as Inside;
  const straight = (e: typeof EDGES[number], a: number, b: number) => {
    const p = lanePoint(e, a), q = lanePoint(e, b);
    return p.tx * q.tx + p.tz * q.tz > 0.995;
  };
  const frame = (e: typeof EDGES[number], x: number, z: number) => {
    const sA = alongLane(e, x, z), p = lanePoint(e, sA);
    return { s: sA, lat: (x - p.x) * p.tz - (z - p.z) * p.tx };
  };
  // A long straight one-way street where people double-park.
  const e = (() => {
    const { game } = setup();
    const ids = new Set(inside(game).dpLanes().map((x) => x.id));
    return LEGAL_EDGES.filter((x) => ids.has(x.id) && !isDeadEnd(x.id) && x.len > 80 && straight(x, x.len * 0.2, x.len * 0.8)).sort((a, b) => b.len - a.len)[0];
  })();
  /** A double-parked saloon on e, `s` m along, by the `side` kerb (`lat` from the lane line), staying put unless honked away. */
  const addDP = (game: Game, s: number, side: 1 | -1, lat = e.width / 2 + 0.45 - CAR_TYPES.sedan.width / 2) => {
    const p = lanePoint(e, s, side * lat);
    return inside(game).addDoubleParker(e, s, side, CAR_TYPES.sedan, 0xcc3333, p.x, p.z, Math.atan2(p.tx, p.tz), 100);
  };
  const behind = (game: Game, s: number) => {
    const q = lanePoint(e, s, -0.3);
    teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz));
    run(game, 0.5);
  };
  /** The AI car that took over from a double-parker that stood at x, z. */
  const leaverAt = (game: Game, x: number, z: number) => game.traffic.cars.find((c) => Math.hypot(c.x - x, c.z - z) < 0.05);
  /** Watch the leaver (you hold still): what it shows, until it's been cruising for 3 s or `secs` pass. */
  const watch = (game: Game, car: AICar, secs: number) => {
    const seen: string[] = [];
    let last = '', touch = 0, overlaps = 0, cruiseT = -1, s0 = frame(e, car.x, car.z).s, moved = 0, said = car.bubble ?? '';
    for (let t = 0; t < secs; t += 0.1) {
      game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      run(game, 0.1);
      if (!game.traffic.cars.includes(car)) { seen.push('gone'); break; }
      said ||= car.bubble ?? '';
      const key = `${car.state}${car.hazard ? ' hazards' : ''}${car.signal ? ` ${car.signal}-signal` : ''}`;
      if (key !== last) { seen.push(key); last = key; }
      const p = game.player;
      if (overlapDepth(car.x, car.z, car.heading, car.halfW, car.halfL, p.x, p.z, p.heading, p.halfW, p.halfL) > 0) touch++;
      overlaps += countOverlaps(game.traffic.cars);
      if (car.path.currentTag === e.id) moved = Math.max(moved, frame(e, car.x, car.z).s - s0);
      if (car.state === 'cruise' && cruiseT < 0) cruiseT = t;
      if (cruiseT >= 0 && t > cruiseT + 3) break;
    }
    return { seen, touch, overlaps, moved, said };
  };
  const sD = e ? e.len * 0.5 : 0;
  check(!!e, `a street to watch double-parkers on (${e?.name}, ${e?.len.toFixed(0)} m)`);

  // You honk at one (a soft one): a honk or two and its driver comes running, signals and drives off. +30.
  if (e) {
    const { game } = setup();
    const dp = addDP(game, sD, 1);
    dp.need = 2;
    behind(game, sD - 11);
    const { x, z } = dp.obstacle, l0 = log.length;
    let honks = 0;
    while (game.doubleParkers.includes(dp) && honks < 10) { game.playerHonk(); honks++; run(game, 1); }
    const car = leaverAt(game, x, z);
    check(honks === 2 && !!car && car.state === 'dp-wait', `honked at twice, a double-parker's driver comes running (and the car is still there: ${car ? car.state : 'gone'})`);
    if (car) {
      const r = watch(game, car, 30);
      const order = ['dp-wait hazards', 'dp-wait R-signal', 'dp-out R-signal', 'cruise'];
      const inOrder = order.every((k, i) => r.seen.indexOf(k) >= 0 && (i === 0 || r.seen.indexOf(k) > r.seen.indexOf(order[i - 1])));
      console.log(`      ${r.seen.join(' -> ')}; drove ${r.moved.toFixed(0)} m`);
      check(inOrder && r.moved > 15 && r.touch === 0 && r.overlaps === 0, 'hazards off, indicator on, it pulls out and drives off (touching nobody)');
      check(DP_SORRY_LINES.includes(r.said), `and says sorry ("${r.said}")`);
    }
    check(game.stats.dpMoved === 1 && log.slice(l0).some((t) => t.includes('+30')), 'moving one on is worth +30');
  }

  // A stubborn one: horn-mashing counts once a second or so, it shouts back, and gives in after 4-6 honks.
  if (e) {
    const { game } = setup();
    const dp = addDP(game, sD, -1);
    dp.need = 5;
    behind(game, sD - 11);
    const { x, z } = dp.obstacle;
    const talk = TALK.honked;
    TALK.honked = 1; // (normally it only sometimes answers: see test 25)
    let line = '';
    for (let k = 0; k < 10; k++) { game.playerHonk(); run(game, 0.1); line ||= dp.bubble ?? ''; }
    const mashed = dp.pressure;
    run(game, 1);
    let honks = 0;
    while (game.doubleParkers.includes(dp) && honks < 10) { game.playerHonk(); honks++; line ||= dp.bubble ?? ''; run(game, 1.2); }
    const car = leaverAt(game, x, z);
    let grumble = '';
    for (let t = 0; t < 4; t += 0.1) { run(game, 0.1); grumble ||= car?.bubble ?? ''; }
    TALK.honked = talk;
    check(mashed <= 2 && honks + Math.round(mashed) === 5, `mashing the horn counts as one or two honks (${mashed}); a stubborn one holds out for ${dp.need}`);
    check(DP_STOP_LINES.includes(line) && !!car && DP_RUDE_LINES.includes(grumble), `it shouts back ("${line}"), then grumbles as it goes ("${grumble}")`);
  }

  // Traffic stuck behind one (parked too far out to squeeze past): its honking gets it moving.
  if (e) {
    const { game, counts } = setup();
    const dp = addDP(game, sD, 1, 0.75 + CAR_TYPES.sedan.width / 2);
    const q = lanePoint(e, sD + 30, -1.2);
    teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz) + Math.PI);
    run(game, 0.1);
    const car = game.traffic.spawnOnLane(e.id, sD - 25);
    const h0 = counts.horn ?? 0;
    let left = -1, through = -1, overlaps = 0, leaver: AICar | undefined, drove = false;
    for (let t = 0; t < 60 && through < 0; t += 0.25) {
      game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      run(game, 0.25);
      overlaps += countOverlaps(game.traffic.cars);
      if (left < 0 && !game.doubleParkers.includes(dp)) {
        left = t;
        leaver = leaverAt(game, dp.obstacle.x, dp.obstacle.z);
      }
      if (leaver && leaver.role === 'cruiser') drove = true;
      if (game.traffic.cars.includes(car) && car.path.currentTag === e.id && frame(e, car.x, car.z).s > sD + 8) through = t;
    }
    console.log(`      ${(counts.horn ?? 0) - h0} horns; it went after ${left.toFixed(0)} s, the car behind got through after ${through.toFixed(0)} s`);
    check(left > 0 && !!leaver && drove && through > 0 && overlaps === 0, 'traffic stuck behind a double-parker honks until it comes out and drives off, then gets through');
  }

  // Done at the shop: it leaves on its own (no points), and waits for a car coming up behind it to pass first.
  if (e) {
    const { game } = setup();
    const dp = addDP(game, sD, 1);
    const q = lanePoint(e, sD + 25, 2);
    teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz));
    run(game, 0.2);
    const c = game.traffic.spawnOnLane(e.id, sD - 35);
    run(game, 0.5);
    const l0 = log.length;
    dp.leaveAt = inside(game).simTime;
    const { x, z } = dp.obstacle;
    run(game, 0.1);
    const lv = leaverAt(game, x, z);
    let outAt = -1, passedAt = -1, cruising = false, cut = false;
    for (let t = 0; t < 25; t += 0.1) {
      run(game, 0.1);
      if (!lv || !game.traffic.cars.includes(lv)) break;
      if (lv.state === 'dp-out' && outAt < 0) outAt = t;
      if (lv.state === 'cruise') cruising = true;
      if (game.traffic.cars.includes(c)) {
        if (passedAt < 0 && frame(e, c.x, c.z).s > frame(e, x, z).s + 3) passedAt = t;
        // (Pulling out, it never comes within a hand's width of the car going by.)
        if (lv.state === 'dp-out' && overlapDepth(c.x, c.z, c.heading, c.halfW + 0.25, c.halfL + 0.25, lv.x, lv.z, lv.heading, lv.halfW, lv.halfL) > 0) cut = true;
      }
    }
    console.log(`      the car behind passed after ${passedAt.toFixed(1)} s, it pulled out after ${outAt.toFixed(1)} s${cruising ? '' : ` (now ${lv?.state})`}`);
    check(!!lv && cruising && passedAt >= 0 && outAt > passedAt - 0.5 && !cut, 'a double-parker done at the shop waits for the car coming up behind, then pulls out and drives off');
    check(game.stats.dpMoved === 0 && !log.slice(l0).some((t) => t.includes('+30')), "one that leaves on its own isn't worth anything");
  }

  // Now and then a car in front of you pulls over (indicator on) and double-parks.
  if (e) {
    let became = 0, tries = 0, overlaps = 0, signalled = 0;
    for (let k = 0; k < 3; k++) {
      const { game } = setup();
      for (const s of [40, 55, 70]) game.traffic.spawnOnLane(e.id, s);
      const h = Math.atan2(lanePoint(e, 10).tx, lanePoint(e, 10).tz);
      let sP = 8, car: AICar | null = null;
      const n0 = game.doubleParkers.length;
      for (let t = 0; t < 30; t += FIXED_DT) {
        if (!car) {
          // (You drive along behind them at 18 km/h.)
          sP += 5 * FIXED_DT;
          const q = lanePoint(e, sP);
          teleport(game, q.x, q.z, h);
          game.player.body.setLinvel({ x: Math.sin(h) * 5, y: 0, z: Math.cos(h) * 5 }, true);
        } else game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        run(game, FIXED_DT);
        if (!car && t > 1 && inside(game).pullOverAhead(false)) { car = inside(game).dpPending; tries++; }
        if (car?.signal) signalled++;
        overlaps += countOverlaps(game.traffic.cars);
        if (car && !game.traffic.cars.includes(car)) break;
      }
      if (car && !game.traffic.cars.includes(car) && game.doubleParkers.length === n0 + 1) became++;
    }
    check(tries >= 2 && became === tries && signalled > 0 && overlaps === 0, `a car in front of you pulls over and double-parks (${became}/${tries})`);
  }

  // Over a round they come and go, and there are always about as many.
  {
    const { game } = makeGame();
    game.loadLevel(2, true);
    run(game, 3.2);
    const o = outOfTheWay();
    teleport(game, o.x, o.z, 0);
    run(game, FIXED_DT);
    const g = inside(game);
    const n0 = game.doubleParkers.length;
    // (Speed things up: they've all about had enough.)
    for (const d of game.doubleParkers) d.leaveAt = Math.min(d.leaveAt, g.simTime + Math.random() * 60);
    const was = new Set(game.doubleParkers);
    let low = n0;
    for (let t = 0; t < 90; t += 1) { run(game, 1); if (t > 20) low = Math.min(low, game.doubleParkers.length); }
    const gone = [...was].filter((d) => !game.doubleParkers.includes(d)).length;
    const fresh = game.doubleParkers.filter((d) => !was.has(d)).length;
    console.log(`      ${n0} double-parkers: ${gone} left, ${fresh} turned up; never fewer than ${low}, ${game.doubleParkers.length} now`);
    check(gone >= n0 * 0.6 && fresh >= gone * 0.8 && low >= n0 * 0.7 && game.doubleParkers.length >= n0 * 0.85, 'double-parkers come and go, and there are always about as many');
  }
}

// 30. Motorbikes ride on whenever there's room in front of them. Stop in the road with three of them
//     bunched up round you (mid-street, at a junction, just across one), or two leaning on each other,
//     and they sort themselves out and go: none of them stands there with a clear road ahead. Nor do
//     they wait outside an empty junction because someone's reversing up another street, or at a short gap
//     for a car that isn't in their way. Meeting between two queues they share the gap, riding the wrong
//     way they get round whoever's double-parked, and they ride through the tightest turns in town without
//     circling. And traffic never drives into a street it can't get out of, to stand at the end of that for good.
{
  // Wherever traffic starts, it finds its way out of town.
  const starts = new Set([...TERMINAL_STARTS, ...LEGAL_EDGES.filter((e) => !isDeadEnd(e.id)), ...MAP.bays.flatMap((b) => LEGAL_EDGES.filter((e) => e.seg === b.seg))]);
  const lost: string[] = [];
  for (const s of starts) {
    let e: typeof s | null = s;
    for (let k = 0; k < 4000 && e && !NODES[e.to].terminal; k++) e = nextEdge(e);
    if (!e || !NODES[e.to].terminal) lost.push(`${s.name || 'a service road'} (lane ${s.id})`);
  }
  check(lost.length === 0, `traffic gets out again from every street it can turn up in (${starts.size} lanes${lost.length ? `; stuck in: ${lost.slice(0, 6).join(', ')}` : ''})`);

  // The same "random" situations every time: this can't pass or fail by luck.
  const random = Math.random;
  let seed = 30;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rnd = (a: number, b: number) => a + Math.random() * (b - a), pickOf = <X,>(a: X[]) => a[Math.floor(Math.random() * a.length)];
  type Edge = (typeof EDGES)[number];
  const { game } = makeGame();
  game.loadLevel(2, true);
  run(game, 3.2);
  const T = game.traffic, inside = T as unknown as { obstacles: Obstacle[]; queue: unknown[]; recycleT: number; junctionHold: Map<string, number>; startRetreat(c: AICar): void;
    time: number; gapHold: Map<number, { cars: Map<number, number>; lane: number; from: number; t: number }>; laneLine(c: AICar, e: Edge, from?: number): (readonly number[])[] };
  const clearRoads = () => {
    const g = game as unknown as { jamT: number; leaverT: number; lawanArusT: number; dpDue: unknown[]; level: Game['level']; removeDoubleParker(id: number): void };
    g.jamT = g.leaverT = g.lawanArusT = Infinity;
    g.level = { ...g.level, doubleParkers: 0, bikeDoubleParkers: 0 };
    game.savers.clear();
    game.jams.clear();
    for (const c of T.cars.slice()) T.remove(c);
    for (const d of game.doubleParkers.slice()) g.removeDoubleParker(d.obstacle.id);
    inside.queue.length = g.dpDue.length = 0;
    inside.recycleT = Infinity;
    game.peds.clear();
    game.peds.target = 0;
  };
  const straight = (e: Edge, a: number, b: number) => {
    const p = lanePoint(e, a);
    for (let s = a; s <= b; s += 4) { const q = lanePoint(e, Math.min(s, e.len)); if (p.tx * q.tx + p.tz * q.tz < 0.99) return false; }
    return true;
  };
  const you = { halfL: CAR_TYPES.hatch.length / 2, halfW: CAR_TYPES.hatch.width / 2 };
  const stopAt = (e: Edge, s: number, lat = 0) => { const q = lanePoint(e, s, lat); teleport(game, q.x, q.z, Math.atan2(q.tx, q.tz)); };
  /** A motorbike on lane `e` at s, `lat` m left of the middle, turned `turn` (rad, + = left). */
  const bikeAt = (e: Edge, s: number, lat: number, speed = 0, turn = 0) => {
    const c = T.spawnOnLane(e.id, s, 'cruiser', { type: BIKE, color: 0xb3202a }), q = lanePoint(e, s, lat);
    c.x = c.px = q.x;
    c.z = c.pz = q.z;
    c.heading = c.ph = Math.atan2(q.tx, q.tz) + turn;
    c.speed = speed;
    c.body.setTranslation({ x: q.x, y: 0, z: q.z }, true);
    return c;
  };
  /** Three of them anywhere between s0 and s1 on our side of the road, in nobody's way yet. */
  const bunch = (e: Edge, s0: number, s1: number, me?: { s: number; lat: number }) => {
    const lo = e.oneway ? -e.width / 2 : -e.offset, hi = e.width / 2 - e.offset, speed = pickOf([0, 4]);
    const taken = me ? [{ ...me, ...you }] : [], out: AICar[] = [];
    for (let tries = 0; out.length < 3 && tries < 200; tries++) {
      const s = rnd(s0, s1), lat = rnd(lo + 0.45, hi - 0.45);
      if (taken.some((o) => Math.abs(o.s - s) < o.halfL + 1.1 && Math.abs(o.lat - lat) < o.halfW + 0.38)) continue;
      taken.push({ s, lat, halfL: 0.95, halfW: 0.3 });
      out.push(bikeAt(e, s, lat, speed));
    }
    return out;
  };
  /** Nothing at all in the 5 m in front of it (a strip as wide as the bike)? */
  const clearAhead = (c: AICar) => {
    const d = c.halfL + 2.5, x = c.x + Math.sin(c.heading) * d, z = c.z + Math.cos(c.heading) * d;
    return !inside.obstacles.some((o) => o.id !== c.id && Math.hypot(o.x - x, o.z - z) < 14 && overlapDepth(x, z, c.heading, 0.36, 2.5, o.x, o.z, o.heading, o.halfW, o.halfL) > 0);
  };
  const streets = LEGAL_EDGES.filter((e) => !isDeadEnd(e.id) && !NODES[e.to].terminal);
  const past = (c: AICar, e: Edge, s: number) => c.path.currentTag !== e.id || alongLane(e, c.x, c.z) > s;
  type Case = { bikes: AICar[]; gone: (c: AICar) => boolean } | null;
  const kinds: Record<string, () => Case> = {
    'mid-street': () => {
      const e = pickOf(streets.filter((x) => x.len >= 70)), s = rnd(14, e.len - 50), lat = rnd(-0.6, 0.6);
      if (!straight(e, s - 8, s + 40)) return null;
      stopAt(e, s, lat);
      return { bikes: bunch(e, s - 8, s + 6, { s, lat }), gone: (c) => past(c, e, s + 28) };
    },
    'at a junction': () => {
      const e = pickOf(streets.filter((x) => x.len >= 40)), s = e.len - rnd(2.2, 9), lat = rnd(-0.4, 0.4);
      if (!straight(e, e.len - 25, e.len)) return null;
      stopAt(e, s, lat);
      return { bikes: bunch(e, s - 9, Math.min(s + 6, e.len - 1), { s, lat }), gone: (c) => c.path.currentTag !== e.id && past(c, EDGES[c.path.currentTag], Math.min(8, EDGES[c.path.currentTag].len / 2)) };
    },
    'just across one': () => {
      const e = pickOf(streets.filter((x) => x.len >= 50)), from = pickOf(incoming(e.from).filter((x) => x.seg !== e.seg && x.len > 8));
      if (!from || !straight(e, 0, 35)) return null;
      stopAt(from, from.len - rnd(0.5, 6));
      return { bikes: bunch(e, 0.5, 6), gone: (c) => past(c, e, 32) };
    },
    // Side by side, each turned in on the other, front wheels together.
    'leaning on each other': () => {
      const e = pickOf(streets.filter((x) => x.len >= 70 && x.oneway && x.width >= 5)), s = rnd(10, e.len - 45), turn = rnd(0.3, 0.7);
      if (!e || !straight(e, s - 5, s + 35)) return null;
      stopAt(e, s - 4);
      const lat = 0.95 * Math.sin(turn) + 0.3 * Math.cos(turn) + 0.02;
      return { bikes: [bikeAt(e, s, lat, 0, -turn), bikeAt(e, s + rnd(-0.1, 0.1), -lat, 0, turn)], gone: (c) => past(c, e, s + 25) };
    },
  };
  for (const [kind, make] of Object.entries(kinds)) {
    let bikes = 0, stood = 0, longest = 0, never = 0, overlaps = 0;
    for (let k = 0; k < 6; k++) {
      let c: Case = null;
      for (let tries = 0; !c && tries < 300; tries++) { clearRoads(); c = make(); }
      if (!c) continue;
      const list = c.bikes.map((bike) => ({ bike, idle: 0, gone: false }));
      const at = { ...game.player.body.translation() }, rot = { ...game.player.body.rotation() };
      for (let t = 0; t < 20 && list.some((b) => !b.gone); t += 0.1) {
        game.player.body.setTranslation(at, true);
        game.player.body.setRotation(rot, true);
        game.player.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        run(game, 0.1);
        overlaps += countOverlaps(T.cars);
        for (const b of list) {
          b.gone ||= !T.cars.includes(b.bike) || c.gone(b.bike);
          if (!b.gone && t > 1.2 && b.bike.speed < 1.2 && clearAhead(b.bike)) b.idle += 0.1;
        }
      }
      bikes += list.length;
      stood += list.filter((b) => b.idle > 1).length;
      longest = Math.max(longest, ...list.map((b) => b.idle));
      never += list.filter((b) => !b.gone).length;
    }
    check(bikes >= 12 && stood <= 1 && never === 0 && overlaps === 0,
      `motorbikes round you ${kind}: ${bikes - never} of ${bikes} ride off, ${stood} stood for a second with 5 m of clear road in front (longest ${longest.toFixed(1)} s), ${overlaps} overlaps`);
  }

  // A standing queue in each lane of a narrow two-way street, and two motorbikes from each end down the middle.
  // There's just about room for them to pass each other: they share it, or one waits where they don't fit.
  {
    const back = (e: Edge) => EDGES.find((q) => q.from === e.to && q.to === e.from && q.seg === e.seg && q.id !== e.id && !q.wrongWay);
    const roads = LEGAL_EDGES.filter((e) => !e.oneway && e.width <= 7 && e.len >= 60 && back(e) && straight(e, 0, e.len));
    const o = openGround();
    let bikes = 0, through = 0, longest = 0, overlaps = 0;
    for (let k = 0; k < 4; k++) {
      clearRoads();
      teleport(game, o.x, o.z, 0);
      const e = pickOf(roads), len = Math.min(e.len, back(e)!.len), mid = rnd(0.45, 0.55) * len;
      const list = [{ l: e, mid }, { l: back(e)!, mid: len - mid }].flatMap(({ l, mid }) => {
        const head = Math.min(len - 6, mid + rnd(12, 20));
        let s = head;
        for (let n = 0; n < 5 && s > 16; n++) {
          const type = pickOf([CAR_TYPES.kompak, CAR_TYPES.hatch, CAR_TYPES.sedan, CAR_TYPES.mpv, CAR_TYPES.suv]);
          const c = T.spawnOnLane(l.id, s - type.length / 2, 'cruiser', { type, color: 0x888888 });
          c.slow = true; // (a driver looking at the shops, for as long as this takes)
          c.peerT = Infinity;
          s -= type.length + rnd(1.2, 2.6);
        }
        return [bikeAt(l, Math.max(4, s - 3), 0, 4), bikeAt(l, Math.max(1, s - 9), 0, 4)].map((bike) => ({ bike, l, head, stood: 0, gone: false }));
      });
      for (let t = 0; t < 45 && list.some((b) => !b.gone); t += 0.1) {
        run(game, 0.1);
        overlaps += countOverlaps(T.cars);
        for (const b of list) {
          b.gone ||= !T.cars.includes(b.bike) || past(b.bike, b.l, b.head + 3);
          b.stood = b.gone || b.bike.speed > 0.3 ? 0 : b.stood + 0.1;
          longest = Math.max(longest, b.stood);
        }
      }
      bikes += list.length;
      through += list.filter((b) => b.gone).length;
    }
    check(bikes === 16 && through === bikes && overlaps === 0,
      `motorbikes meeting between two standing queues on a narrow two-way street: ${through} of ${bikes} get through (longest anyone waited ${longest.toFixed(0)} s), ${overlaps} overlaps`);
  }

  // Riding the wrong way up a one-way street, hugging the edge: that's where people double-park. Nothing coming?
  // Then it rides round them, rather than stand there till it gives up and backs out.
  {
    const ways = EDGES.filter((e) => e.wrongWay && e.width >= 4.5 && e.len >= 50 && straight(e, 0, e.len));
    const g = game as unknown as { addDoubleParker(lane: Edge, s: number, side: 1 | -1, type: typeof BIKE, color: number, x: number, z: number, heading: number, stay?: number): unknown };
    const o = openGround(), type = CAR_TYPES.sedan;
    game.traffic.setBikes(0, 0, 1);
    let riders = 0, through = 0, longest = 0, overlaps = 0;
    for (let k = 0; k < 40 && riders < 5; k++) {
      clearRoads();
      teleport(game, o.x, o.z, 0);
      const w = pickOf(ways), legal = LEGAL_EDGES.find((e) => e.seg === w.seg)!, c = T.spawnWrongWay(game.player, w.seg);
      if (!c) continue;
      riders++;
      for (let s = rnd(16, 24); s < w.len - 10; s += rnd(18, 30)) {
        const p = lanePoint(w, s, w.width / 2 - type.width / 2 + 0.45);
        g.addDoubleParker(legal, legal.len - s, -1, type, 0xcc3333, p.x, p.z, Math.atan2(p.tx, p.tz), 100);
      }
      let stood = 0, on = false, gone = false;
      for (let t = 0; t < 15 + w.len / 3 && !gone && c.state === 'cruise'; t += 0.1) {
        run(game, 0.1);
        overlaps += countOverlaps(T.cars) + game.doubleParkers.filter((d) => overlapDepth(c.x, c.z, c.heading, c.halfW, c.halfL, d.obstacle.x, d.obstacle.z, d.obstacle.heading, d.obstacle.halfW, d.obstacle.halfL) > 0.05).length;
        on ||= c.path.currentTag === w.id;
        gone = on && c.state === 'cruise' && c.path.currentTag !== w.id; // (out the far end, not backing out)
        if (on && !gone && c.speed < 0.3) longest = Math.max(longest, stood += 0.1);
      }
      through += Number(gone);
    }
    check(riders === 5 && through === riders && longest < 2 && overlaps === 0,
      `wrong-way riders get round double-parked cars with nothing coming: ${through} of ${riders} (longest stood ${longest.toFixed(1)} s), ${overlaps} overlaps`);
  }

  // Someone's reversing up a one-way street, and the junction's being kept clear for them. A bike coming
  // to that junction from another street just rides through: nobody's in it.
  {
    clearRoads();
    game.traffic.setBikes(0, 0, 0);
    const o = openGround();
    teleport(game, o.x, o.z, 0);
    let ww: AICar | null = null, way: Edge | undefined;
    for (let k = 0; k < 60 && !way; k++) {
      if (ww) T.remove(ww);
      ww = T.spawnWrongWay(game.player);
      if (!ww) break;
      for (let t = 0; t < 20 && !ww.onWrong; t += 0.25) run(game, 0.25);
      const w = EDGES[ww.path.currentTag];
      if (!ww.onWrong || w.len < 30) continue;
      const p = lanePoint(w, 20);
      ww.x = p.x;
      ww.z = p.z;
      inside.startRetreat(ww);
      way = incoming(ww.retreatNode).find((l) => l.seg !== w.seg && l.id !== ww!.retreatLane && l.len > 20);
    }
    if (ww && way) {
      const { x, z } = ww, bike = bikeAt(way, Math.max(1, way.len - 28), 0, 6), n = NODES[ww.retreatNode];
      let t = 0, stood = 0;
      for (; t < 12 && T.cars.includes(bike) && bike.path.currentTag === way.id; t += 0.1) {
        inside.junctionHold.set(n.id, ww.id);
        ww.x = x;
        ww.z = z;
        ww.speed = 0;
        run(game, 0.1);
        if (bike.speed < 0.6) stood += 0.1;
      }
      check(t < 10 && stood < 0.5, `a motorbike doesn't wait outside an empty junction for someone still reversing up another street (through in ${t.toFixed(1)} s, stood ${stood.toFixed(1)} s)`);
    } else console.log('      (no junction on this map to try that at)');
  }

  /** Sends it on along these lanes: the first is the one it's on, `at` m along. */
  const follow = (c: AICar, lanes: Edge[], at: number) => {
    c.path.clear();
    c.path.push(c.x, c.z, lanes[0].id);
    lanes.forEach((e, i) => { for (const p of inside.laneLine(c, e, i ? undefined : at + 3)) c.path.push(p[0], p[1], e.id); });
  };

  // A short gap between two junctions, that cars cross one direction at a time: it's one's turn, but that's stuck
  // behind you up the road. A bike coming the other way doesn't stop for it, out in the junction: it has the room.
  {
    game.traffic.setBikes(0, 0, 0);
    let tries = 0, through = 0, longest = 0;
    for (const g of LEGAL_EDGES.filter((e) => isGapLane(e.id))) {
      const road = (l: Edge, len: number) => !l.wrongWay && l.seg !== g.seg && l.len > len;
      const back = LEGAL_EDGES.find((e) => e.seg === g.seg && e !== g), from = incoming(g.from).find((l) => road(l, 30)), on = outgoing(g.to).find((l) => road(l, 10));
      const there = back && incoming(back.from).find((l) => road(l, 40) && l.seg !== from?.seg);
      if (!back || !from || !on || !there) continue;
      clearRoads();
      tries++;
      stopAt(there, there.len - 22);
      const car = T.spawnOnLane(there.id, there.len - 28, 'cruiser', { type: CAR_TYPES.sedan, color: 0xcc3333 }), bike = bikeAt(from, from.len - 26, 0, 6);
      follow(car, [there, back], there.len - 28);
      follow(bike, [from, g, on], from.len - 26);
      inside.gapHold.set(g.seg, { cars: new Map([[car.id, back.id]]), lane: back.id, from: there.id, t: inside.time });
      let t = 0, stood = 0;
      for (; t < 10 && T.cars.includes(bike) && bike.path.currentTag !== on.id; t += 0.1) {
        run(game, 0.1);
        if (bike.speed < 0.6) stood += 0.1;
      }
      through += Number(t < 10);
      longest = Math.max(longest, stood);
    }
    if (tries) check(through === tries && longest < 0.5, `a motorbike doesn't wait at a short gap for a car that's still up the other road: ${through} of ${tries} ride through (longest stood ${longest.toFixed(1)} s)`);
    else console.log('      (no short gaps on this map)');
  }

  // The tightest turns in town (round the end of a divider, say), at speed: round they go and on their way,
  // not round and round, looking for the bit of road they cut off.
  {
    const way = (a: readonly number[], b: readonly number[]) => Math.atan2(b[0] - a[0], b[1] - a[1]);
    const enters = (e: Edge) => way(e.pts[0], e.pts[1]), leaves = (e: Edge) => way(e.pts[e.pts.length - 2], e.pts[e.pts.length - 1]);
    const routes: { lanes: Edge[]; turn: number }[] = [];
    const explore = (lanes: Edge[], turn: number, len: number) => {
      const e = lanes[lanes.length - 1];
      if (len >= 12) { if (Math.abs(turn) > 2) routes.push({ lanes, turn }); return; }
      const out = outgoing(e.to).filter((o) => !o.wrongWay && !lanes.includes(o)), on = out.filter((o) => o.seg !== e.seg);
      for (const o of on.length ? on : out) explore([...lanes, o], turn + (len ? wrapAngle(leaves(e) - enters(e)) : 0) + wrapAngle(enters(o) - leaves(e)), len + o.len);
    };
    for (const e of LEGAL_EDGES) if (e.len > 36 && straight(e, e.len - 32, e.len) && !NODES[e.to].terminal) explore([e], 0, 0);
    routes.sort((a, b) => Math.abs(b.turn) - Math.abs(a.turn));
    let left = routes.slice(0, 48), done = 0, slowest = 0;
    const n = left.length, bad: string[] = [];
    while (left.length) {
      // (A few at a time, well apart.)
      clearRoads();
      const o = openGround();
      teleport(game, o.x, o.z, 0);
      const now: typeof left = [];
      for (const r of left) if (now.length < 10 && now.every((q) => Math.hypot(NODES[q.lanes[0].to].x - NODES[r.lanes[0].to].x, NODES[q.lanes[0].to].z - NODES[r.lanes[0].to].z) > 90)) now.push(r);
      left = left.filter((r) => !now.includes(r));
      const riders = now.map((r) => {
        const e = r.lanes[0], c = bikeAt(e, e.len - 30, 0, e.speed);
        follow(c, r.lanes, e.len - 30);
        return { ...r, c, h: c.heading, turned: 0, most: 0, gone: false };
      });
      for (let t = 0; t < 15 && riders.some((r) => !r.gone); t += 0.1) {
        run(game, 0.1);
        for (const r of riders) {
          if (r.gone) continue;
          r.turned += wrapAngle(r.c.heading - r.h);
          r.h = r.c.heading;
          r.most = Math.max(r.most, Math.abs(r.turned));
          const end = r.lanes[r.lanes.length - 1];
          r.gone = !T.cars.includes(r.c) || (r.c.path.currentTag === end.id && alongLane(end, r.c.x, r.c.z) > 8) || !r.lanes.some((l) => l.id === r.c.path.currentTag);
          if (r.gone) slowest = Math.max(slowest, t);
        }
      }
      for (const r of riders) {
        if (r.gone && r.most < Math.abs(r.turn) + 2.6) done++;
        else bad.push(`${r.lanes.map((l) => l.id).join('>')} turned ${(r.most * 57.3).toFixed(0)}° for ${(Math.abs(r.turn) * 57.3).toFixed(0)}°${r.gone ? '' : ', not round yet'}`);
      }
    }
    check(done === n, `motorbikes take the tightest turns in town without going round in circles: ${done} of ${n} (the slowest in ${slowest.toFixed(1)} s)${bad.length ? `; not: ${bad.slice(0, 8).join(', ')}` : ''}`);
  }
  Math.random = random;
}

// Vehicles: every one the game puts on the road is its Polyfork model (from the pack), the size of its
// collider, with head and tail lamps at the right ends, indicators, and wheels on the ground. After dark
// everything driving has its lights on (parked cars don't), and the far-off ones are drawn as box cars.
{
  const { readFileSync } = await import('node:fs');
  const file = readFileSync(new URL('../public/models/vehicles.bin', import.meta.url));
  useVehiclePack(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
  const all = [...Object.values(CAR_TYPES), PICKUP, VAN, BIKE, SCOOTER, LORRY, LORRY_ALU, GARBAGE, LORRY_BIG, MIXER, CONTAINER, BUS];
  const bad: string[] = [];
  let tris = 0;
  for (const t of all) {
    if (!hasModel(t)) { bad.push(`${t.key}: no model`); continue; }
    const g = vehicleGeo(t);
    const pos = g.geo.attributes.position, lamp = g.geo.attributes.lamp, hub = g.geo.attributes.hub;
    tris += pos.count / 3;
    let x = 0, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity, wheelLow = Infinity;
    const lamps = new Set<number>();
    for (let i = 0; i < pos.count; i++) {
      const py = pos.getY(i);
      y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      z0 = Math.min(z0, pos.getZ(i)); z1 = Math.max(z1, pos.getZ(i));
      if (hub.getW(i) !== 0) wheelLow = Math.min(wheelLow, py);
      else if (py < 0.45 * carHeight(t) && !lamp.getX(i)) x = Math.max(x, Math.abs(pos.getX(i)));
      lamps.add(lamp.getX(i));
    }
    const L = z1 - z0;
    if (Math.abs(L - t.length) > 0.03 * t.length) bad.push(`${t.key}: ${L.toFixed(2)} m long, not ${t.length}`);
    if (!t.bike && Math.abs(2 * x - t.width) > 0.12 * t.width) bad.push(`${t.key}: ${(2 * x).toFixed(2)} m wide, not ${t.width}`);
    if (Math.abs(y0) > 0.02 || Math.abs(wheelLow) > 0.03) bad.push(`${t.key}: not on the ground (${y0.toFixed(2)}, wheels ${wheelLow.toFixed(2)})`);
    if (Math.abs(y1 - carHeight(t)) > 0.7) bad.push(`${t.key}: ${y1.toFixed(2)} m tall, the collider ${carHeight(t).toFixed(2)}`);
    if (!g.spots.head.length || !g.spots.tail.length) bad.push(`${t.key}: no head or tail lamps`);
    const end = t.length * (t.bike ? 0.15 : 0.25); // (a bike's headlamp is up on its handlebars)
    if (g.spots.head.some((p) => p.z < end) || g.spots.tail.some((p) => p.z > -end)) bad.push(`${t.key}: lamps not at the ends`);
    for (const k of t.key === 'scooter' ? [1, 2] : [1, 2, 4, 5]) if (!lamps.has(k)) bad.push(`${t.key}: no ${['', 'head', 'tail', 'reversing', 'left', 'right'][k]} lamp`);
  }
  check(bad.length === 0 && file.length < 1024 * 1024, `every vehicle is its model: the size of its collider, lamps at the ends, indicators, wheels on the ground (${all.length} types, ${tris} triangles, the pack ${(file.length / 1024).toFixed(0)} KB${bad.length ? '; ' + bad.join('; ') : ''})`);

  // What turns up where: every car in a bay fits a 5 m bay; a double-parker leaves room to squeeze by.
  let longest = 0, widestDp = 0;
  const kinds = new Set<string>();
  for (let i = 0; i < 4000; i++) {
    const t = randomCarType();
    longest = Math.max(longest, t.length);
    kinds.add(t.key);
    widestDp = Math.max(widestDp, randomDoubleParkerType().width);
    kinds.add(randomTrafficType().key);
    kinds.add(randomBikeType().key);
  }
  check(longest <= 4.9 && widestDp <= 1.95 && kinds.size >= 12, `bays get cars up to ${longest} m long, double-parkers up to ${widestDp} m wide; ${kinds.size} kinds on the streets (${[...kinds].join(', ')})`);

  // Lights: by day a running car has its dipped lights; after dark full head and tail lamps, but not a parked one.
  const car = buildCarMesh(CAR_TYPES.sedan, 0xb3202a);
  const lit = (st: Parameters<typeof setLights>[1]) => { setLights(car, st); const v = car.mat.u.uLampA.value; return [v.x, v.y]; };
  VEHICLE_NIGHT.on = false;
  const day = lit({}), dayParked = lit({ off: true });
  VEHICLE_NIGHT.on = true;
  const night = lit({}), braking = lit({ brake: true }), parked = lit({ off: true }), hazards = lit({ head: 0, left: true, right: true });
  check(night[0] > day[0] * 4 && night[1] > day[1] && braking[1] > night[1] && parked[0] === 0 && parked[1] === 0 && dayParked[0] === 0 && hazards[0] === 0 && hazards[1] > 0,
    `after dark: headlights ${day[0]} → ${night[0]}, tail lamps ${day[1]} → ${night[1]} (braking ${braking[1]}); parked ${parked.join('/')}; stopped with the hazards on: tail lamps ${hazards[1]}`);

  // The glow of every lamp and the light the headlights throw: the game's vehicles after dark, nothing by day.
  const { game } = makeGame();
  game.loadLevel(LEVELS.length - 1, true);
  run(game, 3, { throttle: 0.4, brake: 0, steer: 0, handbrake: false });
  const nl = new NightLights();
  const cam = new THREE.Vector3(game.player.x, 8, game.player.z);
  VEHICLE_NIGHT.on = false;
  nl.set(false);
  game.syncVisuals(1, 0);
  nl.begin(cam); game.lamps(nl); nl.end();
  const off = nl.counts;
  VEHICLE_NIGHT.on = true;
  nl.set(true);
  game.syncVisuals(1, 0);
  nl.begin(cam); game.lamps(nl); nl.end();
  const on = nl.counts;
  VEHICLE_NIGHT.on = false;
  check(off.heads + off.tails + off.pools === 0 && on.heads > 10 && on.tails > 10 && on.pools > 5,
    `after dark the lamps glow and the headlights light the road (${on.heads} headlights, ${on.tails} tail lamps, ${on.pools} pools of light; by day none)`);

  // Parked cars: models near you, the nearest with shadows, box cars further off; moving off swaps them over.
  const pi = new ParkedInstances(60);
  for (let i = 0; i < 60; i++) pi.add(CAR_TYPES.hatch, 0xf2f2f2, i * 5, 0, 0);
  const tiers = () => {
    const c = { model: 0, box: 0, shadow: 0 };
    for (const o of pi.group.children) {
      const im = o as THREE.InstancedMesh;
      if (im.geometry.attributes.position.count / 3 > 600) c.model += im.count; else c.box += im.count;
      if (im.castShadow) c.shadow += im.count;
    }
    return c;
  };
  pi.update(0, 0);
  const atStart = tiers();
  pi.update(2000, 0);
  const away = tiers();
  for (let i = 0; i < 60; i += 3) pi.remove(i);
  pi.update(150, 0);
  const back = tiers();
  check(atStart.model === 22 && atStart.shadow === 10 && atStart.box === 38 && away.model === 0 && away.box === 60 && back.model + back.box === 40,
    `parked cars: ${atStart.model} models (${atStart.shadow} casting shadows) and ${atStart.box} box cars around you; from 2 km away all ${away.box} are boxes; after 20 leave, ${back.model + back.box} are left`);
}

console.log('\nRecent popups:', log.slice(-6).join(' | '));
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
if (failures) throw new Error('smoke test failed');
