import * as THREE from 'three';
import { readFileSync } from 'node:fs';
// Headless test of Rempit Run's rules: runs the real Game class in Node (no
// rendering). Usage: node scripts/smoke-test.ts
import { Game, type GameEvents } from '../src/game/game.ts';
import { LEVELS } from '../src/game/levels.ts';
import { BIKES, bikeById } from '../src/vehicle/bikes.ts';

const BIG_BIKE = bikeById('bigbike')!;
import { ALL_TYPES, CAR_TYPES, LORRY_BIG, carHeight } from '../src/vehicle/carTypes.ts';
import { VEHICLE_NIGHT, buildCarMesh, setLights, setStreetLight } from '../src/vehicle/carMesh.ts';
import { farGeo, hasModel, mirrorAt, useVehiclePack, vehicleGeo } from '../src/vehicle/vehicleGeo.ts';
import { FAST_LANE } from '../src/ai/traffic.ts';
import { Sharpness } from '../src/core/sharpness.ts';
import { NO_CONTROLS, PlayerBike, bikeTuning, type BikeControls } from '../src/vehicle/playerBike.ts';
import { FINISH_S, FLYOVERS, LANDMARKS, ROUTE_LEN, frameAt, laneOf, laneX, worldAt, X_OUT } from '../src/route/route.ts';
import { TALK } from '../src/game/lines.ts';
import { Highway } from '../src/world/highway.ts';
import { NightLights } from '../src/world/nightLights.ts';
import { sceneryGeo, useSceneryPack } from '../src/world/sceneryModels.ts';
import { RNR_S, lampsIn, litStretch, streetLight } from '../src/world/streetLights.ts';

const DT = 1 / 60;
let failures = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failures++;
};
Object.assign(TALK, { victim: 1, shoutBack: 1, raging: 1, tailgater: 1, shelter: 1 });

/** A model pack, as the game fetches it. */
function pack(file: string) {
  const b = readFileSync(new URL(`../public/models/${file}`, import.meta.url));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

function makeGame() {
  const counts: Record<string, number> = {};
  const popups: string[] = [];
  const events: GameEvents = {
    popup: (t) => { popups.push(t); },
    score: () => { counts.score = (counts.score ?? 0) + 1; },
    sound: (n) => { counts[n] = (counts[n] ?? 0) + 1; },
    horn: () => { counts.horn = (counts.horn ?? 0) + 1; },
    voice: (k) => { counts['voice:' + k] = (counts['voice:' + k] ?? 0) + 1; },
    stateChanged: (s) => { counts['state:' + s] = (counts['state:' + s] ?? 0) + 1; },
  };
  return { game: new Game(null, events), counts, popups };
}

function step(game: Game, seconds: number, c: BikeControls | ((g: Game) => BikeControls) = NO_CONTROLS) {
  const n = Math.round(seconds / DT);
  for (let i = 0; i < n; i++) game.fixedUpdate(DT, typeof c === 'function' ? c(game) : c);
}

/** A simple rider: full throttle, picks the lane with the most room ahead, brakes when boxed in. */
function bot(g: Game): BikeControls {
  const p = g.player;
  let bestLane = laneOf(p.x), bestGap = -1;
  for (let lane = 0; lane < 3; lane++) {
    let gap = 300;
    for (const c of g.traffic.cars) {
      if (c.s > p.s - 3 && Math.abs(c.x - laneX(lane)) < 1.7) gap = Math.min(gap, c.s - p.s);
    }
    const score = gap - Math.abs(lane - laneOf(p.x)) * 15;
    if (score > bestGap) { bestGap = score; bestLane = lane; }
  }
  return { throttle: bestGap > 25 ? 1 : 0, brake: bestGap < 12 ? 1 : 0, steer: steerTo(p, laneX(bestLane)) };
}

/** Steering a rider would do to get to x and stay there: turn with the road, and aim a little toward x. */
function steerTo(p: Game['player'], x: number): number {
  const want = Math.max(-0.12, Math.min(0.12, (x - p.x) * 0.05));
  const omega = frameAt(p.s).k * p.v + (want - p.psi) * 2.5;
  return Math.max(-1, Math.min(1, omega / Math.max(1e-3, p.turnMax())));
}

// ---- 1. the route
{
  const f0 = frameAt(0), f1 = frameAt(FINISH_S);
  check(ROUTE_LEN > FINISH_S && FINISH_S > 9000 && FINISH_S < 9800, `route: finish at ${FINISH_S.toFixed(0)} m of game road (47 km real at 1:5)`);
  let maxJump = 0;
  let prev = frameAt(0);
  for (let s = 2; s < ROUTE_LEN; s += 2) {
    const f = frameAt(s);
    maxJump = Math.max(maxJump, Math.hypot(f.x - prev.x, f.z - prev.z));
    prev = f;
  }
  check(maxJump < 2.05, `route: continuous (max step ${maxJump.toFixed(2)} m per 2 m)`);
  const bearing = (Math.atan2(f1.x - f0.x, -(f1.z - f0.z)) * 180) / Math.PI;
  check(bearing < -10 && bearing > -60, `route: heads north-west overall (bearing ${bearing.toFixed(0)}°)`);
  check(LANDMARKS.every((l, i) => i === 0 || l.s > LANDMARKS[i - 1].s), `route: ${LANDMARKS.length} landmarks in order`);
  check(FLYOVERS.length >= 12, `route: ${FLYOVERS.length} flyovers`);
}

// ---- 2. ride every level on every bike to the finish (invincible bot)
for (const [li, level] of LEVELS.entries()) {
  for (const bike of BIKES) {
    const { game } = makeGame();
    game.loadRun(li, bike, true);
    game.godMode = true;
    step(game, 3.2);
    const t0 = performance.now();
    let steps = 0, bad = false;
    while (game.state === 'playing' && steps < 60 * 60 * 14) {
      game.fixedUpdate(DT, bot(game));
      steps++;
      if (!Number.isFinite(game.player.s) || game.traffic.cars.some((c) => !Number.isFinite(c.s) || !Number.isFinite(c.x))) { bad = true; break; }
    }
    const ms = (performance.now() - t0) / steps;
    const n = game.traffic.cars.length;
    check(!bad && game.state === 'result' && !!game.result?.win,
      `L${level.id} ${bike.name}: finished in ${(game.elapsed / 60).toFixed(1)} min, ${game.score} pts (speed ${game.tally.speed}, split ${game.tally.split}, near ${game.tally.nearMiss}), ${n} vehicles, ${ms.toFixed(2)} ms/step`);
  }
}

// ---- 3. the stunts, one at a time
function stage(lane = 1, bike = BIKES[0]) {
  const g = makeGame();
  g.game.loadRun(0, bike, true);
  step(g.game, 3.2);
  g.game.traffic.removeAll();
  g.game.player.place(1500, laneX(lane), 27);
  return g;
}
const cruise = { throttle: 0.6, brake: 0, steer: 0 };

{ // flash + honk a car signalling into your lane (a few drivers are stubborn and come in anyway: try up to 4)
  let ok = false, pts = 0, cancelled = false;
  for (let attempt = 0; attempt < 4 && !ok; attempt++) {
    const { game } = stage(1);
    const c = game.traffic.spawn(CAR_TYPES.sedan, 2, 1520, 25);
    game.traffic.startLaneChange(c, 1, true, { s: 1500, x: laneX(1), v: 27, w: 0.62, len: 1.9, riding: true });
    step(game, 0.2, cruise);
    game.playerFlash();
    game.playerHonk();
    step(game, 0.2, cruise);
    ok = game.stats.flashHon === 1 && game.tally.signal >= 400;
    pts = game.tally.signal;
    cancelled = c.pendingLane < 0 && c.lane === 2;
  }
  check(ok, `flash + honk: lane change punished (${pts} pts, cancelled: ${cancelled})`);
}
{ // kick a car on the left
  const { game } = stage(1);
  const c = game.traffic.spawn(CAR_TYPES.sedan, 0, 1499, 27, laneX(1) + 1.5);
  c.mirrorsGone = [true, true];
  game.playerKick(1);
  step(game, 0.4, cruise);
  check(game.stats.kicks === 1 && game.tally.kick === 150, `kick: door dented (+${game.tally.kick})`);
}
{ // kick a lorry: bounce off, no points
  const { game } = stage(1);
  game.traffic.spawn(LORRY_BIG, 0, 1500, 27, laneX(1) + 1.9);
  game.playerKick(1);
  step(game, 0.4, cruise);
  check(game.stats.kicks === 0 && game.player.balance < 100, `kick a lorry: bounced (balance ${game.player.balance.toFixed(0)})`);
}
{ // clip a mirror passing close
  const { game } = stage(1);
  const c = game.traffic.spawn(CAR_TYPES.hatch, 0, 1503, 18, laneX(1) + 1.27);
  c.v0 = 18;
  step(game, 1.2, { ...cruise, throttle: 1 });
  check(game.stats.mirrors >= 1, `mirror: knocked off passing close (${game.stats.mirrors})`);
}
{ // lane split between two slow cars
  const { game } = stage(1);
  const x = (laneX(1) + laneX(2)) / 2;
  game.player.place(1480, x, 25);
  for (let i = 0; i < 4; i++) {
    game.traffic.spawn(CAR_TYPES.sedan, 1, 1500 + i * 9, 8);
    game.traffic.spawn(CAR_TYPES.sedan, 2, 1500 + i * 9, 8);
  }
  step(game, 4, { throttle: 0.4, brake: 0, steer: 0 });
  check(game.tally.split > 0 && game.stats.splitM > 50, `lane split: ${game.tally.split} pts over ${game.stats.splitM.toFixed(0)} m (real), crashes ${game.stats.crashes}`);
}
{ // shout
  const { game, counts } = stage(1);
  game.traffic.spawn(CAR_TYPES.mpv, 2, 1503, 27);
  game.playerShout();
  step(game, 1.2, cruise);
  check(game.stats.shouts === 1 && game.tally.shout === 50 && (counts['voice:angry'] ?? 0) + (counts['voice:sorry'] ?? 0) >= 2, `shout: +${game.tally.shout}, they answered`);
}
{ // rage and escape (on the big bike: a kapcai can't simply outrun a raging kompak)
  const { game } = stage(1, BIG_BIKE);
  const c = game.traffic.spawn(CAR_TYPES.kompak, 2, 1494, 20);
  c.anger = 0.95;
  c.temper = 1;
  game.playerShout();
  check(c.raging, 'rage: an angry driver starts raging');
  game.godMode = true;
  game.playerSuperman(); // flat out to get away
  step(game, 60, bot);
  check(game.stats.escapes === 1 && game.tally.escape >= 500, `rage: escaped 150 m clear (+${game.tally.escape})`);
}
{ // crashes and lives
  const { game, popups } = stage(1);
  for (let i = 0; i < 3; i++) {
    game.player.balance = -1;
    step(game, bikeTuning.downTime + 0.3, cruise);
  }
  check(game.stats.crashes === 3 && game.state === 'result' && !game.result?.win, `crashes: 3 falls, game over ("${game.result?.title}")`);
  check(popups.some((p) => p.startsWith('Bangun!')), 'crashes: back on the bike after the first fall');
}
{ // thrown off: the rider tumbles, lands and slides, and no part of them goes under the road
  const box = new THREE.Box3();
  let lowest = Infinity, moved = 0;
  // A few ways of tumbling (the game picks one at random).
  for (const [rx, ry, rz] of [[6, 0, 4], [9, 2, -5], [4, -3, 3], [8, 1, 6]]) {
    const { game } = stage(1);
    step(game, 1, cruise);
    const p = game.player;
    const hips = () => { p.sync(1, 0); p.rig.root.updateMatrixWorld(true); return p.rig.root.worldToLocal(p.rig.torso.getWorldPosition(new THREE.Vector3())); };
    p.lean = 0;
    const sat = hips();
    game.crash('test');
    moved = Math.max(moved, hips().distanceTo(sat));
    p.crash!.spin.set(rx, ry, rz);
    while (p.state === 'down') {
      p.sync(1, 0);
      const road = worldAt(p.crash!.rs, p.crash!.rx).y;
      lowest = Math.min(lowest, box.setFromObject(p.rig.rider, true).min.y - road);
      step(game, DT);
    }
  }
  check(lowest > -0.01 && moved < 0.05, `thrown rider: stays above the road all the way through (lowest ${lowest.toFixed(2)} m), starting from where they sat (moved ${moved.toFixed(2)} m)`);
}
{ // rear-end a lorry at speed = crash; scraping a guardrail = no crash
  const { game } = stage(1);
  game.traffic.spawn(LORRY_BIG, 1, 1508, 10);
  step(game, 1.5, { throttle: 1, brake: 0, steer: 0 });
  check(game.stats.crashes === 1, 'crash: into the back of a lorry');
  const g2 = stage(0).game;
  g2.player.place(1500, X_OUT + 2.6, 25);
  step(g2, 1.5, { throttle: 1, brake: 0, steer: -0.0 });
  g2.player.vx = 1.5;
  step(g2, 1, { throttle: 1, brake: 0, steer: -1 });
  check(g2.stats.crashes === 0, 'guardrail: a gentle scrape keeps you on');
}
{ // superman (Space): flat on the bike, legs out behind. Every bike goes faster, steers heavier, can't kick.
  const PI = Math.PI;
  const flatOut = (spec: typeof BIKES[number], superman: boolean) => {
    const b = new PlayerBike(null, spec);
    b.place(200, laneX(1), 20);
    if (superman) b.toggleSuperman();
    for (let i = 0; i < 60 / DT; i++) { b.update(DT, { throttle: 1, brake: 0, steer: 0 }); b.s = 200; b.x = laneX(1); b.psi = 0; }
    return b;
  };
  const gains = BIKES.map((spec) => flatOut(spec, true).kmh - flatOut(spec, false).kmh);
  check(gains.every((g) => g > 16 && g < 23), `superman: every bike goes faster flat out (${BIKES.map((s, i) => `${s.name} +${gains[i].toFixed(0)}`).join(', ')} km/h)`);
  const b = flatOut(BIKES[0], true), up = flatOut(BIKES[0], false);
  b.v = up.v = 30;
  const steerShare = b.turnMax() / up.turnMax();
  b.sync(0, 0);
  const legsBack = b.rig.legs.every((l) => l.rotation.x > PI) && b.rig.knees.every((k) => k.rotation.x < -1.4);
  check(steerShare < 0.5 && !b.startKick(1) && legsBack && b.rig.torso.rotation.x > 1.3,
    `superman: steering heavy (${(steerShare * 100).toFixed(0)}% left), no kicking, lying flat with both legs straight out behind`);
  b.toggleSuperman();
  for (let i = 0; i < 0.6 / DT; i++) b.update(DT, NO_CONTROLS);
  b.sync(0, 0);
  check(b.superAmt === 0 && b.rig.legs.every((l) => Math.abs(l.rotation.x) < 1e-6) && b.startKick(1), 'superman: Space again and you sit back up (and can kick again)');
  const { game } = stage(1);
  game.playerSuperman();
  step(game, 0.5, cruise);
  const wasOn = game.player.superman && game.player.superAmt > 0.9;
  game.crash('test');
  step(game, bikeTuning.downTime + 0.5, cruise);
  check(wasOn && game.player.state === 'riding' && !game.player.superman && game.player.superAmt === 0, 'superman: a fall ends it (you get back on sitting up)');
}
{ // vehicles: each is its Polyfork model (from the pack), the size the collisions go by, with lamps at the right ends,
  // indicators, wheels on the ground and mirrors that come off; box cars stand in for it far off (or if the pack doesn't load)
  const file = pack('vehicles.bin'), bad: string[] = [];
  const boxes = ALL_TYPES.map((t) => vehicleGeo(t).model);
  useVehiclePack(file);
  let tris = 0;
  for (const t of ALL_TYPES) {
    if (!hasModel(t)) { bad.push(`${t.key}: no model`); continue; }
    const g = vehicleGeo(t), { position: pos, lamp, hub } = g.geo.attributes;
    tris += pos.count / 3;
    let x = 0, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity, wheelLow = Infinity;
    const lamps = new Map<number, THREE.Box3>(), v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
      z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z);
      if (hub.getW(i) !== 0) wheelLow = Math.min(wheelLow, v.y);
      else if (!lamp.getX(i)) x = Math.max(x, Math.abs(v.x)); // (its body, without the mirrors)
      const k = lamp.getX(i);
      if (!lamps.has(k)) lamps.set(k, new THREE.Box3());
      lamps.get(k)!.expandByPoint(v);
    }
    if (Math.abs(z1 - z0 - t.length) > 0.03 * t.length) bad.push(`${t.key}: ${(z1 - z0).toFixed(2)} m long, not ${t.length}`);
    if (!t.bike && Math.abs(2 * x - t.width) > 0.12 * t.width) bad.push(`${t.key}: ${(2 * x).toFixed(2)} m wide, not ${t.width}`);
    if (Math.abs(y0) > 0.02 || Math.abs(wheelLow) > 0.03) bad.push(`${t.key}: not on the ground (${y0.toFixed(2)}, wheels ${wheelLow.toFixed(2)})`);
    if (Math.abs(y1 - carHeight(t)) > 0.7) bad.push(`${t.key}: ${y1.toFixed(2)} m tall, the collider ${carHeight(t).toFixed(2)}`);
    const end = t.length * (t.bike ? 0.15 : 0.25);
    if (!g.spots.head.length || !g.spots.tail.length || g.spots.head.some((p) => p.z < end) || g.spots.tail.some((p) => p.z > -end)) bad.push(`${t.key}: lamps not at the ends`);
    if (lamps.get(1)!.min.z < 0 || lamps.get(2)!.max.z > 0 || (lamps.has(3) && lamps.get(3)!.max.z > 0)) bad.push(`${t.key}: a lamp at the wrong end`);
    // (A scooter's indicators are part of its bodywork; a bike has no mirrors to lose.)
    for (const k of t.key === 'scooter' ? [1, 2] : t.bike ? [1, 2, 4, 5] : [1, 2, 4, 5, 6, 7]) if (!lamps.has(k)) bad.push(`${t.key}: no ${['', 'head lamp', 'tail lamp', '', 'left indicator', 'right indicator', 'left mirror', 'right mirror'][k]}`);
    // Its lamps glow from the lens itself (from right beside a car you'd see a glow that hangs in the air behind it).
    const tri = new THREE.Triangle(), near = new THREE.Vector3();
    for (const [spots, k] of [[g.spots.head, 1], [g.spots.tail, 2]] as const) for (const s of spots) {
      let gap = Infinity;
      for (let i = 0; i < pos.count; i += 3) if (lamp.getX(i) === k) gap = Math.min(gap, tri.setFromAttributeAndIndices(pos, i, i + 1, i + 2).closestPointToPoint(s, near).distanceTo(s));
      if (gap > 0.03) bad.push(`${t.key}: a lamp glows ${gap.toFixed(2)} m off its lens`);
    }
    // Its indicators are on its corners, not sticking out of it; its mirrors where the game knocks them off.
    const wide = g.spots.tail.length > 1 ? Math.max(x, t.width / 2) + 0.02 : 1;
    for (const k of [4, 5]) { const q = lamps.get(k); if (q && Math.max(q.max.x, -q.min.x) > wide) bad.push(`${t.key}: an indicator sticks out`); }
    for (const k of t.bike ? [] : [6, 7]) { const q = lamps.get(k), at = new THREE.Vector3(...mirrorAt(t, k - 6)); if (q && !q.expandByScalar(0.01).containsPoint(at)) bad.push(`${t.key}: a mirror isn't where the game thinks`); }
    // From far off: a few boxes about as big, that show its paint where the model does (all of it on a car, none on a rubbish truck).
    const far = farGeo(t), box = far.geo.boundingBox!, own = g.geo.boundingBox!, painted = (q: THREE.BufferGeometry) => { const p = q.attributes.paint; let n = 0; for (let i = 0; i < p.count; i++) if (p.getX(i) === 1) n++; return n > 0; };
    if (far.model || far.geo.attributes.position.count / 3 > 200) bad.push(`${t.key}: its stand-in for far away isn't simple`);
    if (Math.abs(box.max.z - own.max.z) > 0.15 || Math.abs(box.min.z - own.min.z) > 0.15 || Math.abs(box.max.y - own.max.y) > 0.45) bad.push(`${t.key}: its stand-in is another size`);
    if (painted(far.geo) !== painted(g.geo)) bad.push(`${t.key}: its stand-in is ${painted(g.geo) ? 'not in its paint' : 'painted'}`);
  }
  check(!boxes.some(Boolean) && bad.length === 0 && file.byteLength < 1024 * 1024,
    `vehicles: all ${ALL_TYPES.length} kinds are their models, sized like their colliders, with lamps, indicators, mirrors and wheels in place (${tris} triangles, ${(file.byteLength / 1024).toFixed(0)} KB)${bad.length ? `: ${bad.join('; ')}` : ''}`);

  const { game } = stage(1);
  const c = game.traffic.spawn(CAR_TYPES.hatch, 0, 1503, 18, laneX(1) + 1.27);
  c.v0 = 18;
  step(game, 1.2, { ...cruise, throttle: 1 });
  const { uMirrors } = c.mesh.mat.u;
  const g2 = stage(1).game, k = g2.traffic.spawn(CAR_TYPES.sedan, 0, 1499, 27, laneX(1) + 1.5);
  k.mirrorsGone = [true, true];
  g2.playerKick(1);
  step(g2, 0.4, cruise);
  check(game.stats.mirrors >= 1 && uMirrors.value.x + uMirrors.value.y === 1 && k.mesh.mat.u.uDentN.value === 1, 'vehicles: a clipped mirror comes off the model, and a kick leaves a dent in it');
}
{ // a slow graphics card gets a coarser picture until it keeps up; a fast one, or one that coarser doesn't help, keeps the sharp one
  const ride = (max: number, fps: (ratio: number, t: number) => number) => {
    const q = new Sharpness(max);
    for (let t = 0; t < 120; t++) q.sample(fps(q.ratio, t));
    return q.ratio;
  };
  const fast = ride(2, () => 60), hiccup = ride(2, (_, t) => (t % 10 < 3 ? 20 : 60)), slow = ride(2, (r) => 100 / (r * r)), awful = ride(1, () => 9), capped = ride(2, () => 30), weak = ride(1.25, (r) => 28 / (r * r));
  check(fast === 2 && hiccup === 2 && slow < 1.5 && 100 / (slow * slow) >= 45 && awful === 1 && capped === 2 && weak <= 0.8,
    `picture: a graphics card that manages 25 frames a second at full sharpness gets ${slow.toFixed(2)} pixels per pixel instead of 2 (${(100 / (slow * slow)).toFixed(0)} a second); a fast one, a hiccup or a 30 Hz screen changes nothing`);
}
{ // a lorry between the camera and you turns see-through; the car in front doesn't, and nor does the lorry once it's gone by
  const { game } = stage(1);
  const lorry = game.traffic.spawn(LORRY_BIG, 1, 1493, 27), front = game.traffic.spawn(CAR_TYPES.sedan, 1, 1512, 27), beside = game.traffic.spawn(CAR_TYPES.mpv, 2, 1498, 27);
  const look = (s: number) => {
    lorry.s = lorry.ps = s;
    game.syncVisuals(1, 0);
    const at = game.player.rig.root, h = at.rotation.y;
    const cam = new THREE.Vector3(at.position.x - Math.sin(h) * 6, at.position.y + 2.2, at.position.z - Math.cos(h) * 6);
    for (let i = 0; i < 60; i++) game.traffic.clearView(cam, at.position, game.player.s, DT);
    return [lorry, front, beside].map((c) => c.mesh.mat.fade);
  };
  const behind = look(1493), gone = look(1475);
  check(behind[0] > 0.8 && behind[1] === 0 && behind[2] === 0 && gone.every((f) => f === 0), `view: a lorry right behind you turns see-through (${(behind[0] * 100).toFixed(0)}%), nothing else does`);
}
{ // lamps: brighter after dark, brighter still when braking; and the street lights shine on what goes by underneath
  const car = buildCarMesh(CAR_TYPES.sedan, 0xb3202a), v = car.mat.u.uLampA.value;
  const lit = (night: boolean, brake: boolean) => { VEHICLE_NIGHT.on = night; setLights(car, { brake }); return [v.x, v.y]; };
  const day = lit(false, false), dayBrake = lit(false, true), night = lit(true, false), brake = lit(true, true);
  VEHICLE_NIGHT.on = false;
  check(night[0] > day[0] * 4 && night[1] > day[1] * 3 && brake[1] > night[1] * 1.5 && dayBrake[1] > day[1] * 5,
    `lamps: headlights ${day[0]} by day, ${night[0]} at night; tail lamps ${day[1]} and ${night[1]}, braking ${dayBrake[1]} and ${brake[1]}`);
  const lamp = lampsIn(8400, 8500).find((l) => l.kind === 'street')!, sum = (s: number, x: number, y = 0) => streetLight(s, x, y).reduce((a, b) => a + b, 0);
  const under = sum(lamp.s, lamp.x), between = sum(lamp.s + 18, laneX(1)), dark = sum(1800, laneX(1));
  setStreetLight(car, streetLight(lamp.s, laneX(2), 1.2));
  check(litStretch(8450) && !litStretch(1800) && under > 1.5 && between > under * 0.2 && between < under * 0.9 && dark === 0 && car.mat.u.uLit.value.x > 0.5,
    `street lights: ${under.toFixed(1)} under a lamp, ${between.toFixed(1)} between two, ${dark} out in the dark`);
}
{ // at night everyone drives with their lights on: lamps lit, glowing (from the side they face), pools on the road, streaks if it's wet
  const lit = (level: number, wet: number) => {
    const { game } = makeGame();
    game.loadRun(level, BIKES[0], true);
    game.godMode = true;
    step(game, 12, bot);
    const night = VEHICLE_NIGHT.on = game.level.timeOfDay === 'night';
    game.syncVisuals(1, 12);
    const nl = new NightLights();
    nl.setOn(night);
    const r = game.player.rig.root;
    const cam = new THREE.Vector3(r.position.x - Math.sin(r.rotation.y) * 5, r.position.y + 2, r.position.z - Math.cos(r.rotation.y) * 5);
    nl.update(cam, game.traffic, game.player, game.playerBraking, wet, night ? 1 : 0);
    VEHICLE_NIGHT.on = false;
    const cars = game.traffic.cars, near = (s: number) => Math.abs(s - game.player.s) < 400;
    const tail = (m: { mat: { u: { uLampA: { value: THREE.Vector4 } } } }) => m.mat.u.uLampA.value.y;
    return {
      ...nl.counts, cars: cars.length, oncoming: game.traffic.oncoming.length, ahead: cars.filter((c) => c.s > game.player.s + 20).length,
      near: cars.filter((c) => near(c.s)).length + game.traffic.oncoming.filter((o) => near(o.s)).length,
      // (Once they're past you, you see their tail lights.)
      towards: game.traffic.oncoming.filter((o) => o.s > game.player.s + 20).reduce((a, o) => a + o.spots.head.length, 0),
      dimmest: Math.min(tail(game.player.rig), ...cars.map((c) => tail(c.mesh))),
    };
  };
  const at = LEVELS.findIndex((l) => l.timeOfDay === 'night'), n = lit(at, 0), w = lit(at, 1), d = lit(0, 1);
  check(n.dimmest >= 0.7 && n.pools > n.near && n.pools <= n.cars + n.oncoming + 1 && n.tails >= n.ahead && n.heads >= n.towards,
    `night lights: all ${n.cars} vehicles and ${n.oncoming} on the other side lit (${n.tails} tail lights and ${n.heads} headlights glowing your way, ${n.pools} beams on the road)`);
  check(n.streaks === 0 && w.streaks > 20, `night lights: on a wet road they shine back off it (${w.streaks} streaks, none when it's dry)`);
  check(d.heads + d.tails + d.pools + d.streaks === 0, 'night lights: none of that by day');
}
{ // the fast lane: a speeder flashes a cruiser, which moves over
  const { game } = stage(0);
  game.traffic.hoggerT = game.traffic.speederT = 1e9;
  game.hazards.works.length = 0;
  const c = game.traffic.spawn(CAR_TYPES.sedan, FAST_LANE, 1600, 28);
  const sp = game.traffic.spawn(CAR_TYPES.sedan, FAST_LANE, 1560, 38, undefined, 'speeder');
  step(game, 14, (g) => ({ ...cruise, steer: steerTo(g.player, laneX(0)) }));
  check(sp.flashes >= 1 && c.lane < FAST_LANE && sp.s > c.s, `fast lane: a speeder flashes (${sp.flashes}×) the car in front, it moves over (lane ${c.lane}) and the speeder goes by`);
}
{ // the fast lane: a lane hogger doesn't budge, however much it's flashed
  const { game } = stage(0);
  game.traffic.hoggerT = game.traffic.speederT = 1e9;
  game.hazards.works.length = 0;
  const h = game.traffic.spawn(CAR_TYPES.kompak, FAST_LANE, 1600, 25, undefined, 'hogger');
  const sp = game.traffic.spawn(CAR_TYPES.sedan, FAST_LANE, 1560, 38, undefined, 'speeder');
  let left = false;
  for (let i = 0; i < 10 / DT; i++) {
    game.fixedUpdate(DT, { ...cruise, steer: steerTo(game.player, laneX(0)) });
    if (h.lane !== FAST_LANE) left = true;
  }
  check(!left && sp.flashes >= 2, `fast lane: a lane hogger is flashed ${sp.flashes}× and stays put (the speeder ${sp.s > h.s ? 'undertook it' : 'is still stuck behind'})`);
}
{ // the fast lane over a ride: cruisers at about 110, speeders flashing now and then, the odd hogger
  const { game } = makeGame();
  game.loadRun(0, BIG_BIKE, true);
  game.godMode = true;
  const cruise115 = 115 / 3.6;
  const speeds: number[] = [];
  const hoggers = new Set<number>(), speeders = new Set<number>();
  const flashed = new Map<number, number>();
  let n = 0;
  for (let i = 0; i < 300 / DT; i++) {
    const p = game.player;
    const playing = game.state === 'playing';
    game.fixedUpdate(DT, { throttle: playing && p.v < cruise115 ? 1 : 0, brake: 0, steer: playing ? steerTo(p, laneX(1)) : 0 });
    if (!playing || ++n % 60) continue;
    for (const c of game.traffic.cars) {
      if (c.style === 'hogger' && Math.abs(c.s - p.s) < 150) hoggers.add(c.id);
      if (c.style === 'speeder' && Math.abs(c.s - p.s) < 150) speeders.add(c.id);
      if (c.flashes) flashed.set(c.id, c.flashes);
      if (c.kind !== 'car' || c.style !== 'normal' || c.lane !== FAST_LANE || c.v0 * 3.6 < game.level.fastLaneKmh || Math.abs(c.s - p.s) > 400) continue;
      // Running free (not held up behind something slower, like a hogger).
      const heldUp = game.traffic.cars.some((o) => o !== c && o.s > c.s && o.s - c.s < 90 && Math.abs(o.x - c.x) < 2 && o.v < c.v0 - 1);
      if (!heldUp) speeds.push(c.v * 3.6);
    }
  }
  speeds.sort((a, b) => a - b);
  const median = speeds[Math.floor(speeds.length / 2)];
  const flashes = [...flashed.values()].reduce((k, f) => k + f, 0);
  check(median > 113 && median < 128 && hoggers.size >= 1 && speeders.size >= 1, `fast lane over 5 min: cruisers running free at ${median.toFixed(0)} km/h, ${hoggers.size} lane hogger(s) met, ${speeders.size} speeder(s) came by (flashing ${flashes}×)`);
}
{ // handling: nothing steers for you. A tap turns a little and the bike holds that heading;
  // hands off it rides straight on, even where the road bends; the plaza rail is a rail.
  const worldH = (b: PlayerBike) => frameAt(b.s).h + b.psi;
  const b = new PlayerBike(null, BIKES[0]);
  b.place(800, laneX(1), 25);
  let lo = 0, hi = 0;
  for (let i = 0; i < 30; i++) {
    b.update(DT, { throttle: 0.5, brake: 0, steer: i < 7 ? 1 : 0 });
    lo = Math.min(lo, b.lean);
    hi = Math.max(hi, b.lean);
  }
  const h1 = worldH(b);
  for (let i = 0; i < 60; i++) b.update(DT, { throttle: 0.5, brake: 0, steer: 0 });
  const turned = (h1 - frameAt(800).h) * 180 / Math.PI, held = Math.abs(worldH(b) - h1);
  check(turned > 0.2 && turned < 3 && held < 2e-4 && hi < 0.15 && lo > -0.01, `handling: a tap of A turns ${turned.toFixed(1)}° left and the bike holds it (lean ${((hi * 180) / Math.PI).toFixed(0)}°, no flop back)`);
  const h = new PlayerBike(null, BIG_BIKE);
  h.place(440, laneX(1), 40);
  const h0 = worldH(h), road0 = frameAt(440).h;
  while (h.s < 640) h.update(DT, { throttle: 0, brake: 0, steer: 0 });
  const roadTurn = (frameAt(h.s).h - road0) * 180 / Math.PI;
  check(Math.abs(worldH(h) - h0) < 2e-4 && Math.abs(roadTurn) > 3 && Math.abs(h.lean) < 1e-6, `handling: hands off it rides dead straight while the road bends ${roadTurn.toFixed(0)}° (drifted ${(h.x - laneX(1)).toFixed(1)} m across)`);
  const r = new PlayerBike(null, BIKES[0]);
  r.place(440, laneX(1), 30);
  let worst = 0;
  while (r.s < 1400) { r.update(DT, { throttle: 0.6, brake: 0, steer: steerTo(r, laneX(1)) }); worst = Math.max(worst, Math.abs(r.x - laneX(1))); }
  check(worst < 0.8, `handling: steering through the bends keeps you in your lane (off by ${worst.toFixed(2)} m at most)`);
  const { game } = makeGame();
  game.loadRun(0, BIKES[0], true);
  let scrapes = 0;
  const orig = game.events.sound;
  game.events.sound = (n, v) => { if (n === 'scrape') scrapes++; orig(n, v); };
  step(game, 14, (g) => ({ throttle: g.state === 'playing' ? 0.7 : 0, brake: 0, steer: 0 }));
  check(scrapes > 0 || game.stats.crashes > 0, `handling: ride straight out of the start plaza and the narrowing rail is in your way (${scrapes} scrapes, ${game.stats.crashes} falls)`);
  const g2 = makeGame().game;
  g2.loadRun(0, BIKES[0], true);
  step(g2, 25, (g) => ({ throttle: g.state === 'playing' ? 1 : 0, brake: 0, steer: g.state === 'playing' ? steerTo(g.player, laneX(0)) : 0 }));
  check(g2.stats.crashes === 0 && g2.player.s > 500, `handling: steering out of the start plaza onto the highway is clean (at ${g2.player.s.toFixed(0)} m, ${g2.stats.crashes} falls)`);
}
{ // road works close a lane and traffic merges out of it
  const { game } = makeGame();
  game.loadRun(1, BIKES[0], true);
  const w = game.hazards.works[0];
  check(!!w && game.hazards.closedLane((w.s0 + w.s1) / 2) === w.lane, `road works: lane ${w?.lane} closed ${w?.s0.toFixed(0)}-${w?.s1.toFixed(0)}`);
  check(game.hazards.shelters.length > 0, `rain: ${game.hazards.shelters.length} groups sheltering under flyovers`);
}

{ // the streamed world builds every chunk of the road without errors, and keeps ahead of you flat out
  const errors: string[] = [];
  const origError = console.error;
  console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ')); };
  const missing: string[] = [];
  useSceneryPack(pack('scenery.bin'));
  for (const m of ['fig', 'plane', 'coconut', 'bush', 'bamboo', 'banana', 'streetLight'] as const) if (!sceneryGeo(m)) missing.push(m);
  let threw = '', worst = 0, closest = Infinity, drawn = 0, plants = 0;
  try {
    const hw = new Highway(new THREE.Scene());
    hw.prime(0);
    if (hw.builtTo < 1000) errors.push('prime() left some of it unbuilt');
    for (let s = 0; s < ROUTE_LEN; s++) { // (a metre a frame: 216 km/h)
      const t0 = performance.now();
      hw.update(s);
      worst = Math.max(worst, performance.now() - t0);
      if (s < ROUTE_LEN - 1200) closest = Math.min(closest, hw.builtTo - s);
      if (s % 50) continue;
      let n = 0;
      hw.group.traverse((o) => {
        const g = (o as THREE.Mesh).geometry;
        if (g) n++;
        if (!g || g.userData.checked) return;
        g.userData.checked = true;
        for (const a of ['position', 'lit', 'uv', 'size']) if (g.attributes[a] && (g.attributes[a].array as Float32Array).some((v) => !Number.isFinite(v))) errors.push(`NaN in a mesh's ${a} near s=${s}`);
      });
      drawn = Math.max(drawn, n);
      plants = Math.max(plants, hw.flora.counts.reduce((a, b) => a + b, 0));
    }
    // A jump to somewhere else (a new run) leaves nothing half built, and going round again doesn't pile up.
    hw.prime(RNR_S);
    if (hw.builtTo < RNR_S + 1000) errors.push('a jump left some of it unbuilt');
  } catch (e) { threw = String(e); }
  console.error = origError;
  check(!threw && errors.length === 0 && missing.length === 0 && closest > 700,
    `highway: all ${Math.ceil(ROUTE_LEN / 100)} chunks build, never less than ${closest.toFixed(0)} m ahead of you at 216 km/h (the longest frame ${worst.toFixed(0)} ms; at most ${drawn} meshes and ${plants} plants)${threw ? ` threw ${threw}` : ''}${errors.length ? ` errors: ${errors[0]}` : ''}${missing.length ? ` no model: ${missing}` : ''}`);
}

// Real voices: every line is recorded (Kokoro TTS, tools/voices/) in every voice
// that says it, and when people talk the game asks for that recording.
{
  const LINES = await import('../src/game/lines.ts');
  const { existsSync } = await import('node:fs');
  const indexFile = new URL('../public/voices/voices.json', import.meta.url);
  check(existsSync(indexFile), 'voices: the recordings are there (public/voices/voices.json)');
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
    check(missing.length === 0 && files, `voices: all ${n} lines are recorded in each of their voices${missing.length ? ` (missing ${missing.length}, e.g. ${missing.slice(0, 2).join(', ')}: run node tools/voices/make-voices.ts)` : ''}`);
    const durs = Object.values(index.voices).flatMap((v) => Object.values(v.clips).map((c) => c[1]));
    check(durs.every((d) => d > 0.2 && d < 6), `voices: every recording is a sensible length (${Math.min(...durs).toFixed(1)}-${Math.max(...durs).toFixed(1)} s)`);
    // A busy minute and a half of Friday night, shouting at people now and then:
    // whenever someone talks, the game passes the line and a voice that has it.
    const { game } = makeGame();
    let spoken = 0, withLine = 0, recorded = 0;
    game.events.voice = (kind, _x, _z, _p, talk) => {
      if (kind === 'yelp') return; // a crash yelp, not words
      spoken++;
      if (talk) { withLine++; if (index.voices[talk.voice]?.clips[talk.text]) recorded++; }
    };
    game.loadRun(LEVELS.length - 1, BIKES[0], true);
    game.godMode = true;
    for (let i = 0; i < 90 / DT; i++) {
      game.fixedUpdate(DT, bot(game));
      if (i % 180 === 179) game.playerShout();
    }
    check(spoken > 0 && withLine === spoken && recorded === spoken, `voices: in a busy 90 s ${spoken} things were said, each with its line and a recorded voice (${recorded} found)`);
  }
}

console.log(failures ? `\n${failures} FAILED` : '\nAll passed');
process.exit(failures ? 1 : 0);
