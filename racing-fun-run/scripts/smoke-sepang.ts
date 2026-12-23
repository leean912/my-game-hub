// Headless smoke test of Round Sepang (Node with type stripping, no browser). `npm test` runs it after
// the Genting one:
//
//   node scripts/smoke-sepang.ts
//
// The lap against the real circuit, the ground and buildings around it, gravel, walls and corner cutting,
// and every race for both vehicles, ridden by a bot.

import type { GameEvents, Game as GameType } from '../src/game/game.ts';

// The road is worked out as route.ts loads, so the map is chosen before anything is imported.
(globalThis as { RFR_MAP?: string }).RFR_MAP = 'sepang';
const { Game } = await import('../src/game/game.ts');
const { LEVELS } = await import('../src/game/levels.ts');
const { VEHICLES, vehicleById } = await import('../src/vehicle/vehicles.ts');
const { NO_CONTROLS, Racer } = await import('../src/vehicle/racer.ts');
const { RivalAI } = await import('../src/ai/rivals.ts');
const R = await import('../src/route/route.ts');
const D = await import('../src/world/sepang/data.ts');

let fails = 0, passes = 0;
function check(ok: boolean, what: string) {
  if (ok) passes++;
  else fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`);
}

const events: GameEvents = { popup() {}, sound() {}, horn() {}, voice() {}, stateChanged() {} };
const DT = 1 / 60;

function startRace(g: GameType, level: number, vehicle: string) {
  g.autoFlash = true;
  g.loadRun(level, vehicleById(vehicle)!, true);
  for (let i = 0; i < 200 && g.state !== 'playing'; i++) g.fixedUpdate(DT, NO_CONTROLS);
}

// ---------------------------------------------------------------- the lap

console.log('\n— the lap');
const { LAP, START_S, UP, CORNERS, frameAt, worldAt, trackAt, wallsAt, surfaceAt } = R;
check(Math.abs(LAP - 5543) < 30, `a lap is ${(LAP / 1000).toFixed(3)} km (Sepang's is 5.543 km)`);
check(CORNERS.length === 15, `${CORNERS.length} corners (15)`);
{
  const a = frameAt(0), b = frameAt(LAP - 0.5);
  const turn = Math.atan2(Math.sin(a.h - b.h), Math.cos(a.h - b.h));
  check(Math.hypot(a.x - b.x, a.z - b.z) < 1 && Math.abs(turn) < 0.05, 'the lap joins up with itself');
  let maxK = 0, maxG = 0, low = 1e9, high = -1e9, narrow = 1e9, wide = 0, pinched = 1e9, nan = false;
  for (let s = 0; s < LAP; s += 2) {
    const f = frameAt(s), t = trackAt(s), w = wallsAt(s);
    maxK = Math.max(maxK, Math.abs(f.k));
    maxG = Math.max(maxG, Math.abs(f.grade));
    low = Math.min(low, f.y);
    high = Math.max(high, f.y);
    narrow = Math.min(narrow, t.left - t.right);
    wide = Math.max(wide, t.left - t.right);
    pinched = Math.min(pinched, w.left - t.left, t.right - w.right);
    if (!Number.isFinite(f.x + f.y + f.z + f.h + f.k)) nan = true;
  }
  check(!nan, 'no NaNs in the track line');
  check(1 / maxK > 12, `tightest bend ${(1 / maxK).toFixed(1)} m radius`);
  check(narrow > 12 && wide < 24, `the track is ${narrow.toFixed(1)}–${wide.toFixed(1)} m wide`);
  check(pinched > 0.5, `the barriers stand clear of the track (closest ${pinched.toFixed(1)} m)`);
  check(high - low > 8 && high - low < 35 && maxG < 0.1, `${(high - low).toFixed(0)} m of climb and drop, steepest ${(maxG * 100).toFixed(1)}%`);
}

// ---------------------------------------------------------------- round the lap

console.log('\n— round the lap');
{
  // The ground as it's drawn (the same triangles groundAt reads): under the track, and not banked up inside the walls.
  let over = -1e9, overS = 0, bank = -1e9, bankS = 0;
  for (let s = 0; s < LAP; s += 3) {
    const t = trackAt(s), w = wallsAt(s);
    for (let x = t.right - 1.5; x <= t.left + 1.5; x += 1.4) {
      const p = worldAt(s, x), d = D.groundAt(p.x, p.z) - p.y;
      if (d > over) { over = d; overS = s; }
    }
    for (const x of [w.left - 1, w.right + 1]) {
      const p = worldAt(s, x), d = D.groundAt(p.x, p.z) - p.y;
      if (d > bank) { bank = d; bankS = s; }
    }
  }
  // (The asphalt is drawn 2 cm above the road line, the kerbs higher still.)
  check(over < 0.01, `no ground over the track or its kerbs (highest ${(over * 100).toFixed(1)} cm above the road line, at ${overS.toFixed(0)} m)`);
  // (Two legs at different heights share the run-off in places, and the ground between them slopes.)
  check(bank < 0.7, `the banks start behind the barriers (${bank.toFixed(2)} m above the track inside them at most, at ${bankS.toFixed(0)} m)`);
  // The stands, the pit building and the rest stay off the track.
  let on = '';
  for (const b of D.BUILDINGS) {
    if (b.k === 'roof') continue;
    for (const [x, z] of b.p) {
      const n = D.nearTrack(x, z, 40);
      if (n.i < 0) continue;
      const t = trackAt(n.s), p = worldAt(n.s, 0), f = frameAt(n.s);
      const across = (x - p.x) * Math.cos(f.h) - (z - p.z) * Math.sin(f.h);
      if (across < t.left + 1.5 && across > t.right - 1.5) on = `${b.name || b.k || 'building'} at ${n.s.toFixed(0)} m`;
    }
  }
  check(!on, `no building on the track${on ? ` (${on})` : ''}`);
}

// ---------------------------------------------------------------- off the road

console.log('\n— off the road');
{
  const look = { skin: 0, shirt: 0, pants: 0, helmet: 0 };
  // A gravel trap: the first place one is at least 6 m wide.
  let gs = -1, gx = 0;
  for (let s = 0; s < LAP && gs < 0; s += 4) {
    for (const side of [1, -1]) {
      const w = wallsAt(s), edge = side > 0 ? w.left : -w.right;
      let from = 0, n = 0;
      for (let x = 6; x < edge - 1; x += 0.5) {
        if (surfaceAt(s, side * x) === 'gravel' && surfaceAt(s + 30, side * x) === 'gravel') { if (!n) from = x; n++; } else if (n < 12) n = 0;
      }
      if (n >= 12) { gs = s; gx = side * (from + 3); break; }
    }
  }
  check(gs >= 0, `gravel traps beside the track (one at ${gs.toFixed(0)} m)`);
  for (const v of VEHICLES) {
    const run = (x: number) => {
      const c = new Racer(null, v, 9, v.id, 0xffffff, look);
      c.placeAt(gs, x, 30);
      for (let i = 0; i < 50; i++) { c.update(DT, { throttle: 1, brake: 0, steer: 0, drift: false }); c.psi = 0; c.x = x; }
      return c.kmh;
    };
    const road = run(0), gravel = run(gx);
    check(gravel < road - 12, `${v.name}: the gravel drags you down (${road.toFixed(0)} km/h on the road, ${gravel.toFixed(0)} in it)`);
  }
  // Cutting across the grass inside a bend gets you no further round than the kerb would.
  const bend = CORNERS[0].s - 20, k = Math.sign(frameAt(bend + 20).k), t = trackAt(bend + 20), edge = k > 0 ? t.left : -t.right;
  const along = (out: number) => {
    const c = new Racer(null, VEHICLES[1], 9, 'cut', 0xffffff, look);
    c.placeAt(bend, k * (edge + out), 20);
    for (let i = 0; i < 40; i++) { c.update(DT, NO_CONTROLS); c.psi = 0; c.x = k * (edge + out); }
    return c.s - bend;
  };
  const onKerb = along(0.5), onGrass = along(9);
  check(onGrass <= onKerb + 0.5, `no short cut across the inside of turn 1 (${onKerb.toFixed(1)} m on the kerb, ${onGrass.toFixed(1)} m across the grass)`);
}
{
  const g = new Game(null, events);
  startRace(g, 0, 'bigbike');
  const p = g.player;
  p.placeAt(START_S + 300, 0, 40);
  p.psi = 0.6;
  let crashed = false;
  for (let i = 0; i < 180 && !crashed; i++) { g.fixedUpdate(DT, NO_CONTROLS); crashed = p.state === 'down'; }
  check(crashed, 'bike into the barrier at speed: off');
  const at = p.s;
  for (let i = 0; i < 60 * 8 && p.state === 'down'; i++) g.fixedUpdate(DT, NO_CONTROLS);
  const w = wallsAt(p.s);
  check(p.state === 'riding' && p.x < w.left && p.x > w.right && Math.abs(p.s - at) < 30, `and back on where it came off (${Math.abs(p.s - at).toFixed(0)} m on)`);
  startRace(g, 0, 'sports');
  const c = g.player;
  let out = false;
  c.placeAt(START_S + 300, 0, 30);
  for (let i = 0; i < 60 * 8; i++) {
    g.fixedUpdate(DT, { throttle: 1, brake: 0, steer: 1, drift: false });
    const e = wallsAt(c.s);
    if (c.x > e.left + 0.1 || c.x < e.right - 0.1) out = true;
  }
  check(!out, 'full lock into the barrier never gets the car through it');
}

// ---------------------------------------------------------------- full races

console.log('\n— the races (a bot rides them)');
for (const v of VEHICLES) {
  for (let li = 0; li < LEVELS.length; li++) {
    const g = new Game(null, events);
    startRace(g, li, v.id);
    const name = `${v.name}, ${LEVELS[li].name}`;
    if (li === 0) {
      const behind = g.racers.every((r) => r.s < START_S && r.x > trackAt(r.s).right && r.x < trackAt(r.s).left);
      const apart = g.racers.every((a) => g.racers.every((b) => a === b || Math.abs(a.s - b.s) > 3 || Math.abs(a.x - b.x) > 1.5));
      check(behind && apart, `${name}: eight on a staggered grid behind the line`);
    }
    const ai = new RivalAI(g.player, 0.92, 0);
    const out = { throttle: 0, brake: 0, steer: 0, drift: false };
    let t = 0, nan = false, crashes = 0, rain = 0;
    const down = new Map<number, boolean>();
    while (g.state === 'playing' && t < 60 * 30) {
      const bot = ai.controls(DT, { racers: g.racers, player: g.player, cars: g.traffic.cars, trafficNear: () => true, hiddenTraffic: 0, time: g.time, finishS: g.finishS }, out);
      g.fixedUpdate(DT, g.player.state === 'riding' ? bot : NO_CONTROLS);
      t += DT;
      rain = Math.max(rain, g.rain);
      for (const r of g.racers) {
        if (!Number.isFinite(r.s + r.x + r.v)) nan = true;
        if (r !== g.player && r.state === 'down' && !down.get(r.id)) crashes++;
        down.set(r.id, r.state === 'down');
      }
    }
    const res = g.result;
    check(!!res && g.state === 'result', `${name}: bot does ${g.laps} laps in ${res ? res.time.toFixed(0) : '-'} s (${res ? res.place : '-'}th of 8), best lap ${g.bestLap.toFixed(1)} s`);
    check(!nan, `${name}: no NaNs`);
    check(g.traffic.cars.length === 0, `${name}: no traffic on the circuit`);
    if (res) {
      const kmh = (g.raceLen / res.standings[0].time) * 3.6;
      check(kmh > 90 && kmh < 180, `${name}: winner averages ${kmh.toFixed(0)} km/h`);
      check(g.bestLap > 110 && g.bestLap < 220, `${name}: lap times in range`);
      console.log(`      field spread ${(res.standings[7].time - res.standings[0].time).toFixed(0)} s, rival crashes ${crashes}, your crashes ${g.stats.crashes}, bumps ${g.stats.bumps}`);
    }
    if (LEVELS[li].storm) check(rain > 0.9 && g.lightsOn, `${name}: pouring, lights on`);
  }
}

// ---------------------------------------------------------------- a lap down

console.log('\n— a lap down (the rivals have taken the flag, you still have a lap to go)');
for (const v of VEHICLES) {
  // They once stopped side by side across the main straight.
  let standing = 0, home = 0, met = 0;
  const N = 4;
  for (let k = 0; k < N; k++) {
    const g = new Game(null, events), p = g.player;
    startRace(g, 2, v.id);
    g.rivals.forEach((r, i) => { const s = g.finishS - 500 - 40 * i; r.placeAt(s, R.idealX(s), 45); });
    p.placeAt(g.finishS - LAP - 1200, R.idealX(g.finishS - 1200), 30);
    const ai = new RivalAI(p, 0.8, 0), out = { throttle: 0, brake: 0, steer: 0, drift: false };
    let passed = false;
    for (let t = 0; t < 400 && p.finishT < 0; t += DT) {
      const bot = ai.controls(DT, { racers: g.racers, player: p, cars: [], trafficNear: () => true, hiddenTraffic: 0, time: g.time, finishS: g.finishS }, out);
      g.fixedUpdate(DT, p.state === 'riding' ? bot : NO_CONTROLS);
      if (passed || p.s < g.finishS - LAP) continue;
      passed = true;
      if (g.rivals.every((r) => r.finishT >= 0)) met++;
      standing += g.rivals.filter((r) => r.state === 'riding' && r.v < 0.5).length;
    }
    if (p.finishT >= 0) home++;
  }
  check(met === N && standing === 0, `${v.name}: they're home as you start your last lap, and none stands on the track (${standing} in ${N} races)`);
  check(home === N, `${v.name}: you get round to the flag (${home} of ${N})`);
}

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
