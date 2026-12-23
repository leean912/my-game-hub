// Headless smoke test of the race (runs in Node with type stripping, no browser):
//
//   npm test
//
// The road, the physics, the rivals, the traffic, the weather and the voices.
// A bot rides your bike (or drives your car) to the top on every race.

import { Sharpness } from '../src/core/sharpness.ts';
import { Game, type GameEvents } from '../src/game/game.ts';
import { LEVELS } from '../src/game/levels.ts';
import { VEHICLES, vehicleById } from '../src/vehicle/vehicles.ts';
import { NO_CONTROLS, Racer, tuning, type RaceControls } from '../src/vehicle/racer.ts';
import { RivalAI } from '../src/ai/rivals.ts';
import {
  DOWN, DOWN_HW, FAST_LANE, FINISH_S, RACE_LEN, ROUTE_LEN, START_S, UP, X_LEFT, X_RIGHT, downMedianAt, downWorldAt, frameAt, laneX, medianAt, worldAt,
} from '../src/route/route.ts';
import { Terrain } from '../src/world/terrain.ts';
import * as THREE from 'three';
import { CAR_TYPES } from '../src/vehicle/carTypes.ts';
import * as LINES from '../src/game/lines.ts';

let fails = 0, passes = 0;
function check(ok: boolean, what: string) {
  if (ok) passes++;
  else fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
}

const events: GameEvents & { log: string[] } = {
  log: [],
  popup(text) { this.log.push(text); },
  sound() {},
  horn() {},
  voice() {},
  stateChanged() {},
};

const DT = 1 / 60;

/** Your bike or car, ridden by a bot (the rivals' AI, careful-ish). */
function botFor(g: Game, skill = 0.92) {
  const ai = new RivalAI(g.player, skill, 0);
  const out: RaceControls = { throttle: 0, brake: 0, steer: 0, drift: false };
  return () => ai.controls(DT, { racers: g.racers, player: g.player, cars: g.traffic.cars, trafficNear: () => true, hiddenTraffic: 0, time: g.time }, out);
}

function startRace(g: Game, level: number, vehicle: string) {
  g.autoFlash = true;
  g.loadRun(level, vehicleById(vehicle)!, true);
  for (let i = 0; i < 200 && g.state !== 'playing'; i++) g.fixedUpdate(DT, NO_CONTROLS);
}

// ---------------------------------------------------------------- the road

console.log('\n— the road');
check(Math.abs(RACE_LEN - 18700) < 400, `race is ${(RACE_LEN / 1000).toFixed(2)} km (the real road, ~18.7 km)`);
check(START_S > 150 && ROUTE_LEN - FINISH_S > 100, `road runs on before the start (${START_S.toFixed(0)} m) and past the finish (${(ROUTE_LEN - FINISH_S).toFixed(0)} m)`);
{
  const y0 = frameAt(START_S).y, y1 = frameAt(FINISH_S).y;
  let top1 = 0, dip = 1e9, maxK = 0, maxG = 0;
  for (let s = START_S; s < START_S + 6000; s += 10) top1 = Math.max(top1, frameAt(s).y);
  for (let s = START_S + 6000; s < START_S + 11000; s += 10) dip = Math.min(dip, frameAt(s).y);
  for (let s = START_S; s < FINISH_S; s += 2) { const f = frameAt(s); maxK = Math.max(maxK, Math.abs(f.k)); maxG = Math.max(maxG, Math.abs(f.grade)); }
  check(y0 > 480 && y0 < 580, `start at ${y0.toFixed(0)} m (Genting Sempah, ~530 m)`);
  check(y1 > 1600 && y1 < 1800, `finish at ${y1.toFixed(0)} m (Resorts World, ~1,700 m)`);
  check(top1 > 900 && dip < top1 - 50, `up to ${top1.toFixed(0)} m, down to ${dip.toFixed(0)} m at Gohtong Jaya, then up again`);
  check(1 / maxK > 9, `tightest bend ${(1 / maxK).toFixed(1)} m radius (the physics needs it well over the road's half width)`);
  check(maxG < 0.17, `steepest ${(maxG * 100).toFixed(1)}%`);
  check(DOWN.len > 15000, `the way down is there (${(DOWN.len / 1000).toFixed(1)} km)`);
  let nan = false;
  for (let i = 0; i < UP.n; i++) if (!Number.isFinite(UP.x[i] + UP.z[i] + UP.y[i] + UP.h[i] + UP.k[i])) nan = true;
  check(!nan, 'road line has no NaNs');
}
{
  // The land as it's drawn (the real triangles, not groundAt): none of it over the race road. A ~5 m mesh
  // can poke up through the road where the ground beside it is lifted, even when groundAt on the road is fine
  // (the Gohtong Jaya roundabout, cut level at one height on a slope, left a 2.5 m bank over the road).
  const land = new Terrain();
  const G = 10, cells = new Map<number, number[]>(), tri: number[] = [];
  for (const m of land.group.children as THREE.Mesh[]) {
    const p = m.geometry.attributes.position.array, ix = m.geometry.index!.array;
    for (let t = 0; t < ix.length; t += 3) {
      const v = [ix[t] * 3, ix[t + 1] * 3, ix[t + 2] * 3], n = tri.length / 9;
      for (const a of v) tri.push(p[a], p[a + 1], p[a + 2]);
      const xs = v.map((a) => Math.floor(p[a] / G)), zs = v.map((a) => Math.floor(p[a + 2] / G));
      for (let i = Math.min(...xs); i <= Math.max(...xs); i++) for (let j = Math.min(...zs); j <= Math.max(...zs); j++) {
        const k = i * 100003 + j;
        let l = cells.get(k);
        if (!l) cells.set(k, (l = []));
        l.push(n);
      }
    }
  }
  const landAt = (x: number, z: number) => {
    let top = -1e9;
    for (const n of cells.get(Math.floor(x / G) * 100003 + Math.floor(z / G)) ?? []) {
      const o = n * 9, ax = tri[o], az = tri[o + 2], bx = tri[o + 3], bz = tri[o + 5], cx = tri[o + 6], cz = tri[o + 8];
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-9) continue; // skirts
      const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det, l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
      if (l1 < -1e-6 || l2 < -1e-6 || l1 + l2 > 1 + 1e-6) continue;
      top = Math.max(top, l1 * tri[o + 1] + l2 * tri[o + 4] + (1 - l1 - l2) * tri[o + 7]);
    }
    return top;
  };
  let worst = 0, worstS = 0;
  const w = { x: 0, y: 0, z: 0 };
  const F0 = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
  for (let s = START_S; s < FINISH_S; s += 2) for (let x = X_RIGHT; x <= X_LEFT + 0.01; x += 0.5) {
    worldAt(s, x, w);
    const d = landAt(w.x, w.z) - w.y;
    if (d > worst) { worst = d; worstS = s; }
  }
  check(worst < 0.25, `no land over the race road (highest ${worst.toFixed(2)} m above it, at km ${((worstS - START_S) / 1000).toFixed(2)})`);

  // The way down beside the race road (OSM's two lines wander; route.ts lays the way down out again at the real
  // spacing). It once overlapped the race road for 0.9 km (its guardrail stood in the fast lane), and where its
  // line came within 7 m it wasn't drawn at all, so grass showed where the other carriageway should be.
  const onRace = (x: number, z: number) => { for (let i = 0; i < UP.n; i += 2) if ((UP.x[i] - x) ** 2 + (UP.z[i] - z) ** 2 < 4.5 * 4.5) return i; return -1; };
  const nearUp = (x: number, z: number) => { let bd = 1e9, bi = 0; for (let i = 0; i < UP.n; i += 2) { const d = (UP.x[i] - x) ** 2 + (UP.z[i] - z) ** 2; if (d < bd) { bd = d; bi = i; } } return bi; };
  let landOver = 0, landOverS = 0, inRace = 0, inRaceS = 0, maxK = 0;
  for (let sd = 0; sd < DOWN.len; sd += 2) {
    DOWN.frame(sd, F0);
    maxK = Math.max(maxK, Math.abs(F0.k));
    if (onRace(F0.x, F0.z) >= 0) continue;
    const i = nearUp(F0.x, F0.z), s = i * UP.ds;
    if (s < START_S || s > FINISH_S) continue;
    const dm = downMedianAt(sd);
    for (let x = dm.edge; x <= DOWN_HW + 0.01; x += 0.5) {
      downWorldAt(sd, x, w);
      const d = landAt(w.x, w.z) - w.y;
      if (d > landOver) { landOver = d; landOverS = s; }
    }
    for (const x of [dm.edge, DOWN_HW]) {
      downWorldAt(sd, x, w);
      // Straight across from the nearest point of the race road's line (its nearest sample, then a nudge along).
      const j0 = nearUp(w.x, w.z);
      let j = j0, bd = 1e9;
      for (let i = Math.max(0, j0 - 2); i <= Math.min(UP.n - 1, j0 + 2); i++) {
        const d = (UP.x[i] - w.x) ** 2 + (UP.z[i] - w.z) ** 2;
        if (d < bd) { bd = d; j = i; }
      }
      frameAt(j * UP.ds, F0);
      const su = j * UP.ds + Math.max(-1, Math.min(1, Math.sin(F0.h) * (w.x - F0.x) + Math.cos(F0.h) * (w.z - F0.z)));
      frameAt(su, F0);
      const lat = Math.cos(F0.h) * (w.x - F0.x) - Math.sin(F0.h) * (w.z - F0.z);
      const into = Math.min(lat - medianAt(su).up, X_LEFT - lat);
      if (into > inRace) { inRace = into; inRaceS = su; }
    }
  }
  check(inRace < 0.05, `the way down never runs onto the race road (furthest in ${inRace.toFixed(2)} m, at km ${((inRaceS - START_S) / 1000).toFixed(2)})`);
  check(landOver < 0.25, `no land over the way down (highest ${landOver.toFixed(2)} m above it, at km ${((landOverS - START_S) / 1000).toFixed(2)})`);
  check(1 / maxK > 10, `the way down's tightest bend ${(1 / maxK).toFixed(1)} m radius`);
  let paired = 0, double = 0;
  for (let s = START_S; s < FINISH_S; s += 2) { const m = medianAt(s); if (m.gap < 3) paired += 2; if (m.kind === 'line' && m.gap < 0.25) double += 2; }
  check(paired > 9000 && double > 2000, `the way down beside the race road for ${(paired / 1000).toFixed(1)} km, ${(double / 1000).toFixed(1)} km of it one road with a double line`);
}

// ---------------------------------------------------------------- handling

console.log('\n— handling');
{
  const g = new Game(null, events);
  startRace(g, 0, 'bigbike');
  g.traffic.removeAll();
  const p = g.player;
  // Flat out (the hill and the bend held off: the test only wants the speed).
  p.placeAt(START_S + 300, laneX(0), 30);
  let top = 0;
  for (let i = 0; i < 60 * 16; i++) {
    const f = frameAt(p.s);
    p.update(DT, { throttle: 1, brake: 0, steer: 0, drift: false });
    p.psi = 0; p.x = laneX(0);
    p.v += 9.81 * f.grade * DT;
    top = Math.max(top, p.kmh);
  }
  check(Math.abs(top - 180) < 6, `big bike tops out at ${top.toFixed(0)} km/h (180)`);
  check(!('superman' in p), 'no superman in this one');
  // Gravity: rolling up a steep bit slows you, down speeds you up.
  p.placeAt(START_S + 2000, laneX(0), 20);
  let steep = START_S;
  for (let s = START_S + 500; s < FINISH_S; s += 10) if (frameAt(s).grade > 0.12) { steep = s; break; }
  p.placeAt(steep, laneX(0), 20);
  const v0 = p.v;
  for (let i = 0; i < 60; i++) { p.update(DT, NO_CONTROLS); p.psi = 0; }
  check(p.v < v0 - 1.2, `coasting up a ${(frameAt(steep).grade * 100).toFixed(0)}% climb loses speed (${(v0 * 3.6).toFixed(0)} -> ${(p.kmh).toFixed(0)} km/h)`);
  // Nothing steers for you: no input in a bend, and you run wide.
  let bend = START_S;
  for (let s = START_S + 500; s < FINISH_S; s += 4) if (Math.abs(frameAt(s).k) > 1 / 40) { bend = s - 30; break; }
  p.placeAt(bend, 0, 14);
  const k = Math.sign(frameAt(bend + 30).k);
  for (let i = 0; i < 60 * 3 && p.state === 'riding'; i++) p.update(DT, { throttle: 0.4, brake: 0, steer: 0, drift: false });
  check(Math.sign(-p.x) === k || Math.abs(p.x) > 3, `hands off in a bend, the bike runs wide (x ${p.x.toFixed(1)} m)`);

  // Drift (Space held), on the bike and in the car: turns tighter, scrubs speed, the tail steps out.
  for (const id of ['bigbike', 'sports']) {
    const c = new Racer(null, vehicleById(id)!, 9, id, 0xffffff, { skin: 0, shirt: 0, pants: 0, helmet: 0 });
    const turn = (drift: boolean) => {
      c.placeAt(START_S + 300, 0, 18);
      c.grip = 1;
      for (let i = 0; i < 40; i++) c.update(DT, { throttle: 0, brake: 0, steer: 1, drift });
      return { omega: c.omega, v: c.v, slip: c.slip };
    };
    const a = turn(false), b = turn(true);
    const name = vehicleById(id)!.name;
    check(b.omega > a.omega * 1.4, `${name}: a drift turns sharper (${a.omega.toFixed(2)} -> ${b.omega.toFixed(2)} rad/s, radius ${(a.v / a.omega).toFixed(0)} -> ${(b.v / b.omega).toFixed(0)} m)`);
    check(b.v < a.v - 1, `${name}: and loses speed (${(a.v * 3.6).toFixed(0)} vs ${(b.v * 3.6).toFixed(0)} km/h)`);
    check(Math.abs(b.slip) > 0.15, `${name}: the tail swings out (${b.slip.toFixed(2)} rad)`);
  }
}

// ---------------------------------------------------------------- crashing

console.log('\n— crashing');
{
  const g = new Game(null, events);
  startRace(g, 0, 'bigbike');
  g.traffic.removeAll();
  const p = g.player;
  p.placeAt(START_S + 1500, 0, 25);
  p.psi = 0.5; // straight for the rail
  let crashed = false;
  for (let i = 0; i < 120 && !crashed; i++) { g.fixedUpdate(DT, NO_CONTROLS); crashed = p.state === 'down'; }
  check(crashed, 'bike into the rail at speed: off');
  const at = p.s;
  let slid = 0, backAt = -1;
  for (let i = 0; i < 60 * (tuning.downTime + 1) && backAt < 0; i++) {
    g.fixedUpdate(DT, NO_CONTROLS);
    if (p.state === 'down') slid = Math.max(slid, p.s - at);
    else backAt = p.s;
  }
  check(p.state === 'riding' && p.x <= X_LEFT, 'back up and going after a few seconds, on the road');
  check(backAt >= 0 && Math.abs(backAt - at) < 1, `back on where it came off (the bike slid ${slid.toFixed(0)} m; restarted ${(backAt - at).toFixed(1)} m from the crash)`);
  startRace(g, 0, 'sports');
  g.traffic.removeAll();
  const c = g.player;
  c.placeAt(START_S + 1500, 0, 25);
  c.psi = 0.12; // a glancing scrape
  for (let i = 0; i < 120; i++) g.fixedUpdate(DT, NO_CONTROLS);
  check(c.state === 'riding', 'the car scrapes along the barrier without spinning');
}
{ // thrown off: the rider tumbles, lands and slides, and no part of them goes under the road
  const box = new THREE.Box3();
  let lowest = Infinity, moved = 0;
  // A few ways of tumbling (the game picks one at random).
  for (const [rx, ry, rz] of [[6, 0, 4], [9, 2, -5], [4, -3, 3], [8, 1, 6]]) {
    const g = new Game(null, events);
    startRace(g, 0, 'bigbike');
    g.traffic.removeAll();
    const p = g.player;
    p.placeAt(START_S + 1500, 0, 25);
    const hips = () => { p.sync(1, 0); const r = p.rig!; r.root.updateMatrixWorld(true); return r.root.worldToLocal(r.torso.getWorldPosition(new THREE.Vector3())); };
    const sat = hips();
    p.startCrash();
    moved = Math.max(moved, hips().distanceTo(sat));
    p.crash!.spin.set(rx, ry, rz);
    while (p.state === 'down') {
      p.sync(1, 0);
      const road = worldAt(p.crash!.rs, p.crash!.rx).y;
      lowest = Math.min(lowest, box.setFromObject(p.rig!.rider, true).min.y - road);
      g.fixedUpdate(DT, NO_CONTROLS);
    }
  }
  // 2 cm of slack: on the steepest slopes the lift is along the tilted bike, a shade short of straight up.
  check(lowest > -0.02 && moved < 0.05, `thrown rider: stays above the road all the way through (lowest ${lowest.toFixed(2)} m), starting from where they sat (moved ${moved.toFixed(2)} m)`);
}

// ---------------------------------------------------------------- off the grid

console.log('\n— off the grid');
for (const v of VEHICLES) {
  // Two cars side by side once took each other for something in front: they crawled off the line, or both waited there.
  let slowest = 0;
  const N = 12;
  for (let k = 0; k < N; k++) {
    const g = new Game(null, events);
    startRace(g, k % 3, v.id);
    const bot = botFor(g);
    let t = 0;
    for (; t < 20 && g.rivals.some((r) => r.s < START_S + 60); t += DT) g.fixedUpdate(DT, g.player.state === 'riding' ? bot() : NO_CONTROLS);
    slowest = Math.max(slowest, t);
  }
  check(slowest < 8, `${v.name}: nobody's left standing (the last rival is 60 m up the road within ${slowest.toFixed(1)} s, in ${N} starts)`);
}

// ---------------------------------------------------------------- full races

console.log('\n— the races (a bot rides to the top)');
for (const v of VEHICLES) {
  for (let li = 0; li < LEVELS.length; li++) {
    const g = new Game(null, events);
    startRace(g, li, v.id);
    const bot = botFor(g);
    let t = 0, nan = false, maxCars = 0, sports = 0, hoggers = 0, minPlace = 9, crashesR = 0;
    const seen = new Set<number>();
    const down = new Map<number, boolean>();
    while (g.state === 'playing' && t < 60 * 30) {
      g.fixedUpdate(DT, g.player.state === 'riding' ? bot() : NO_CONTROLS);
      t += DT;
      for (const r of g.racers) {
        if (!Number.isFinite(r.s + r.x + r.v)) nan = true;
        const was = down.get(r.id) ?? false;
        if (r !== g.player && r.state === 'down' && !was) crashesR++;
        down.set(r.id, r.state === 'down');
      }
      maxCars = Math.max(maxCars, g.traffic.cars.length);
      for (const c of g.traffic.cars) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        if (c.kind === 'sports') sports++;
      }
      hoggers = Math.max(hoggers, g.traffic.cars.filter((c) => c.style === 'hogger').length);
      if (g.player.place < minPlace && t > 30) minPlace = g.player.place;
    }
    const r = g.result;
    const name = `${v.name}, ${LEVELS[li].name}`;
    check(!!r && g.state === 'result', `${name}: bot reaches the top in ${r ? r.time.toFixed(0) : '-'} s (${r ? r.place : '-'}th of 8; rivals' winning time ${r ? r.standings[0].time.toFixed(0) : '-'} s)`);
    check(!nan, `${name}: no NaNs`);
    if (r) {
      const finished = g.racers.filter((x) => x.finishT >= 0).length;
      const spread = r.standings[7].time - r.standings[0].time;
      check(finished >= 1, `${name}: ${finished} over the line when you are; field spread ${spread.toFixed(0)} s`);
      const kmh = (RACE_LEN / r.standings[0].time) * 3.6;
      check(kmh > 45 && kmh < 140, `${name}: winner averages ${kmh.toFixed(0)} km/h`);
    }
    check(maxCars > 4, `${name}: traffic about (up to ${maxCars} vehicles at once)`);
    console.log(`      sports cars seen ${sports}, lane hoggers at once ${hoggers}, rival crashes ${crashesR}, your best place ${minPlace}, your crashes ${g.stats.crashes}, bumps ${g.stats.bumps}`);
    if (li === 2) check(g.fog > 0.6, `${name}: the mist is thick at the top (${g.fog.toFixed(2)})`);
    if (li === 2) check(g.lightsOn, `${name}: everyone's lights are on in the mist`);
  }
}

// ---------------------------------------------------------------- past the finish

console.log('\n— arriving late (the rivals are in long before you)');
for (const v of VEHICLES) {
  // You wait on the shoulder 420 m short of the line while they come in, then ride on. They once parked across both
  // lanes past the line: the traffic queued behind them back over it, and there was no way through.
  let late = 0, standing = 0, queue = 0, slowest = 0;
  const N = 8;
  for (let k = 0; k < N; k++) {
    const g = new Game(null, events), p = g.player;
    startRace(g, 2, v.id);
    g.jumpTo(FINISH_S - 420, 3.7, 0);
    g.rivals.forEach((r, i) => r.placeAt(FINISH_S - 40 - 25 * i, laneX(i % 2), 12));
    for (let t = 0; t < 90; t += DT) {
      if (p.state === 'riding') { p.v = 0; p.x = 3.7; }
      g.fixedUpdate(DT, NO_CONTROLS);
    }
    standing += g.rivals.filter((r) => r.state === 'riding' && r.v < 0.5).length;
    queue += g.traffic.cars.filter((c) => c.s > FINISH_S - 100 && c.v < 0.5).length;
    const bot = botFor(g);
    let t = 0;
    for (; t < 90 && p.finishT < 0; t += DT) g.fixedUpdate(DT, p.state === 'riding' ? bot() : NO_CONTROLS);
    if (p.finishT < 0) late++;
    slowest = Math.max(slowest, t);
  }
  check(standing === 0 && queue === 0, `${v.name}: nobody stands about past the line (${standing} rivals, ${queue} vehicles queueing, in ${N} races)`);
  check(late === 0, `${v.name}: you get through to the line (${N - late} of ${N}, the slowest in ${slowest.toFixed(0)} s)`);
}

// ---------------------------------------------------------------- rain

console.log('\n— weather');
{
  const g = new Game(null, events);
  let rainy = 0;
  for (let k = 0; k < 40; k++) {
    g.loadRun(0, VEHICLES[0], true);
    let any = false;
    for (let t = 0; t < 600; t += 5) if (g.rainAt(t) > 0.3) any = true;
    if (any) rainy++;
  }
  check(rainy > 10 && rainy < 38, `a shower in some races, not all (${rainy}/40)`);
  g.loadRun(2, VEHICLES[0], true);
  let wet = false;
  for (let t = 0; t < 900; t += 5) if (g.rainAt(t) > 0) wet = true;
  check(!wet, 'no rain in the Evil race (it has the mist)');
}

// ---------------------------------------------------------------- the rivals rough you up

console.log('\n— rivals');
{
  const g = new Game(null, events);
  startRace(g, 2, 'bigbike');
  g.traffic.removeAll();
  let bumps = 0;
  for (let k = 0; k < 6; k++) {
    // A rival alongside you on a straight, you holding your line.
    let st = START_S + 800 + k * 1500;
    for (let s = st; s < FINISH_S - 400; s += 10) if (Math.abs(frameAt(s).k) < 1 / 400 && Math.abs(frameAt(s + 60).k) < 1 / 400) { st = s; break; }
    const r = g.rivals[0], ai = g.ais[0];
    ai.aggro = 1;
    g.player.placeAt(st, laneX(0), 22);
    r.placeAt(st, laneX(0) - 1.6, 22);
    for (const o of g.rivals.slice(1)) o.placeAt(st - 500, 0, 0);
    const b0 = g.stats.bumps;
    for (let i = 0; i < 60 * 8; i++) {
      g.fixedUpdate(DT, { throttle: g.player.v < 22 ? 1 : 0, brake: 0, steer: Math.max(-1, Math.min(1, (laneX(0) - g.player.x) * 0.8 - g.player.psi * 3)), drift: false });
      g.traffic.removeAll();
    }
    bumps += g.stats.bumps - b0;
  }
  check(bumps > 0, `a rough rival alongside leans on you (${bumps} bumps)`);
}

// ---------------------------------------------------------------- honking the traffic

console.log('\n— honking the traffic');
{
  const g = new Game(null, events);
  startRace(g, 0, 'sports');
  const p = g.player;
  let st = START_S + 2000;
  for (let s = st; s < FINISH_S - 400; s += 10) if (Math.abs(frameAt(s).k) < 1 / 500 && Math.abs(frameAt(s + 120).k) < 1 / 500) { st = s; break; }
  /** You 15 m behind a car in `lane` (nothing else about), honking it now and then; `each` runs every step. */
  const scene = (lane: number, style: 'normal' | 'hogger', secs: number, honkEvery: number, each: (t: number) => void) => {
    g.traffic.removeAll();
    g.traffic.hoggerT = g.traffic.sportsT = 1e9;
    (g as unknown as { directorT: number }).directorT = 1e9;
    for (const r of g.rivals) r.placeAt(st - 600, 0, 0);
    const c = g.traffic.spawn(CAR_TYPES.sedan, lane, st + 15, 14, undefined, style);
    let nextHonk = 0.2;
    for (let i = 0; i < secs * 60; i++) {
      const t = i / 60;
      p.placeAt(c.s - 15, laneX(lane), c.v);
      if (honkEvery && t >= nextHonk) { g.playerHonk(); g.playerFlash(); nextHonk += honkEvery; }
      g.fixedUpdate(DT, NO_CONTROLS);
      each(t);
    }
    return c;
  };

  // In the left lane: it stays in its lane, and the driver tells you to go round on the right.
  let drift = 0;
  const left = scene(0, 'normal', 5, 1, () => { drift = Math.max(drift, Math.abs(g.traffic.cars[0].x - laneX(0))); });
  check(left.lane === 0 && left.pendingLane < 0 && drift < 0.15, `honked in the left lane: the car stays in its lane (moved ${drift.toFixed(2)} m across)`);
  const said = left.bubble?.text ?? '';
  check((LINES.GO_RIGHT_LINES as string[]).includes(said), `... and the driver tells you to go round on the right ("${said}")`);

  // In the right lane: it signals left first, then moves over.
  let signalAt = -1, moveAt = -1;
  const right = scene(FAST_LANE, 'normal', 10, 0, (t) => {
    const c = g.traffic.cars[0];
    if (t > 0.05 && t < 0.07) g.playerHonk();
    if (signalAt < 0 && c.signal === 1) signalAt = t;
    if (moveAt < 0 && Math.abs(c.x - laneX(FAST_LANE)) > 0.3) moveAt = t;
  });
  check(signalAt >= 0 && moveAt > signalAt + 1, `honked in the right lane: it signals left (at ${signalAt.toFixed(1)} s), then moves over (at ${moveAt.toFixed(1)} s)`);
  check(right.lane === 0 && Math.abs(right.x - laneX(0)) < 0.3, '... and ends up in the left lane');

  // A lane hogger takes its time, but gives in.
  let stillAt2 = false, overAt = -1;
  const hog = scene(FAST_LANE, 'hogger', 30, 1, (t) => {
    const c = g.traffic.cars[0];
    if (t > 1.7 && t < 1.75) stillAt2 = c.lane === FAST_LANE && c.signal === 0;
    if (overAt < 0 && c.lane === 0) overAt = t;
  });
  check(stillAt2, 'a lane hogger ignores the first honks');
  check(overAt > 0 && hog.style === 'normal', `... but gives in and moves over in the end (after ${overAt.toFixed(1)} s)`);
}

// ---------------------------------------------------------------- slow graphics cards

console.log('\n— the picture');
{ // a slow graphics card gets a coarser picture until it keeps up; a fast one, or one that coarser doesn't help, keeps the sharp one
  const ride = (max: number, fps: (ratio: number, t: number) => number) => {
    const q = new Sharpness(max);
    for (let t = 0; t < 120; t++) q.sample(fps(q.ratio, t));
    return q.ratio;
  };
  const fast = ride(2, () => 60), hiccup = ride(2, (_, t) => (t % 10 < 3 ? 20 : 60)), slow = ride(2, (r) => 100 / (r * r)), capped = ride(2, () => 30);
  check(fast === 2 && hiccup === 2 && slow < 1.5 && 100 / (slow * slow) >= 45 && capped === 2,
    `a graphics card that manages 25 frames a second at full sharpness gets ${slow.toFixed(2)} pixels per pixel instead of 2 (${(100 / (slow * slow)).toFixed(0)} a second); a fast one, a hiccup or a 30 Hz screen changes nothing`);
}

// ---------------------------------------------------------------- voices

console.log('\n— voices');
{
  const { readFileSync, existsSync } = await import('node:fs');
  const indexFile = new URL('../public/voices/voices.json', import.meta.url);
  check(existsSync(indexFile), 'the recorded voices are there (public/voices/voices.json)');
  if (existsSync(indexFile)) {
    const index = JSON.parse(readFileSync(indexFile, 'utf8')) as { voices: Record<string, { file: string; clips: Record<string, [number, number]> }> };
    const missing: string[] = [];
    for (const [name, val] of Object.entries(LINES)) {
      if (!Array.isArray(val)) continue;
      const voices = name.startsWith('PLAYER_') ? ['p'] : ['f1', 'f2', 'm1', 'm2'];
      for (const line of val as string[]) for (const v of voices) if (!index.voices[v]?.clips[line]) missing.push(`${v}: ${line}`);
    }
    check(missing.length === 0, `every line is recorded in every voice that can say it${missing.length ? ` (missing ${missing.length}, e.g. ${missing.slice(0, 3).join(' | ')})` : ''}`);
  }
}

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
