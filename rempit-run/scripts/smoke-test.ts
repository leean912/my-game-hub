import * as THREE from 'three';
// Headless test of Rempit Run's rules: runs the real Game class in Node (no
// rendering). Usage: node scripts/smoke-test.ts
import { Game, type GameEvents } from '../src/game/game.ts';
import { LEVELS } from '../src/game/levels.ts';
import { BIKES } from '../src/vehicle/bikes.ts';
import { CAR_TYPES, LORRY_BIG } from '../src/vehicle/carTypes.ts';
import { NO_CONTROLS, bikeTuning, type BikeControls } from '../src/vehicle/playerBike.ts';
import { FINISH_S, FLYOVERS, LANDMARKS, ROUTE_LEN, frameAt, laneOf, laneX, X_OUT } from '../src/route/route.ts';
import { TALK } from '../src/game/lines.ts';
import { Highway } from '../src/world/highway.ts';

const DT = 1 / 60;
let failures = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failures++;
};
Object.assign(TALK, { victim: 1, shoutBack: 1, raging: 1, tailgater: 1, shelter: 1 });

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
  const dx = laneX(bestLane) - p.x;
  return { throttle: bestGap > 25 ? 1 : 0, brake: bestGap < 12 ? 1 : 0, steer: Math.abs(dx) > 0.3 ? Math.sign(dx) : 0, tuck: true };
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
function stage(lane = 1) {
  const g = makeGame();
  g.game.loadRun(0, BIKES[0], true);
  step(g.game, 3.2);
  g.game.traffic.removeAll();
  g.game.player.place(1500, laneX(lane), 27);
  return g;
}
const cruise = { throttle: 0.6, brake: 0, steer: 0, tuck: false };

{ // flash + honk a car signalling into your lane
  const { game } = stage(1);
  const c = game.traffic.spawn(CAR_TYPES.sedan, 2, 1520, 25);
  game.traffic.startLaneChange(c, 1, true, { s: 1500, x: laneX(1), v: 27, w: 0.62, len: 1.9, riding: true });
  step(game, 0.2, cruise);
  game.playerFlash();
  game.playerHonk();
  step(game, 0.2, cruise);
  check(game.stats.flashHon === 1 && game.tally.signal >= 400, `flash + honk: lane change punished (${game.tally.signal} pts, cancelled: ${c.pendingLane < 0 && c.lane === 2})`);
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
  step(game, 4, { throttle: 0.4, brake: 0, steer: 0, tuck: false });
  check(game.tally.split > 0 && game.stats.splitM > 50, `lane split: ${game.tally.split} pts over ${game.stats.splitM.toFixed(0)} m (real), crashes ${game.stats.crashes}`);
}
{ // shout
  const { game, counts } = stage(1);
  game.traffic.spawn(CAR_TYPES.mpv, 2, 1503, 27);
  game.playerShout();
  step(game, 1.2, cruise);
  check(game.stats.shouts === 1 && game.tally.shout === 50 && (counts['voice:angry'] ?? 0) + (counts['voice:sorry'] ?? 0) >= 2, `shout: +${game.tally.shout}, they answered`);
}
{ // rage and escape
  const { game } = stage(1);
  const c = game.traffic.spawn(CAR_TYPES.kompak, 2, 1494, 20);
  c.anger = 0.95;
  c.temper = 1;
  game.playerShout();
  check(c.raging, 'rage: an angry driver starts raging');
  game.godMode = true;
  step(game, 60, { throttle: 1, brake: 0, steer: 0, tuck: true });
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
{ // rear-end a lorry at speed = crash; scraping a guardrail = no crash
  const { game } = stage(1);
  game.traffic.spawn(LORRY_BIG, 1, 1508, 10);
  step(game, 1.5, { throttle: 1, brake: 0, steer: 0, tuck: false });
  check(game.stats.crashes === 1, 'crash: into the back of a lorry');
  const g2 = stage(0).game;
  g2.player.place(1500, X_OUT + 2.6, 25);
  step(g2, 1.5, { throttle: 1, brake: 0, steer: -0.0, tuck: false });
  g2.player.vx = 1.5;
  step(g2, 1, { throttle: 1, brake: 0, steer: -1, tuck: false });
  check(g2.stats.crashes === 0, 'guardrail: a gentle scrape keeps you on');
}
{ // road works close a lane and traffic merges out of it
  const { game } = makeGame();
  game.loadRun(1, BIKES[0], true);
  const w = game.hazards.works[0];
  check(!!w && game.hazards.closedLane((w.s0 + w.s1) / 2) === w.lane, `road works: lane ${w?.lane} closed ${w?.s0.toFixed(0)}-${w?.s1.toFixed(0)}`);
  check(game.hazards.shelters.length > 0, `rain: ${game.hazards.shelters.length} groups sheltering under flyovers`);
}

{ // the streamed world builds every chunk of the road without errors
  const errors: string[] = [];
  const origError = console.error;
  console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ')); };
  let threw = '';
  let worst = 0;
  try {
    const hw = new Highway(new THREE.Scene());
    for (let s = 0; s < ROUTE_LEN; s += 50) {
      const t0 = performance.now();
      hw.update(s);
      hw.update(s);
      worst = Math.max(worst, performance.now() - t0);
      hw.group.traverse((o) => {
        const g = (o as THREE.Mesh).geometry;
        if (!g || g.userData.checked) return;
        g.userData.checked = true;
        if ((g.attributes.position.array as Float32Array).some((v) => !Number.isFinite(v))) errors.push(`NaN in a mesh near s=${s}`);
      });
    }
  } catch (e) { threw = String(e); }
  console.error = origError;
  check(!threw && errors.length === 0, `highway: all ${Math.ceil(ROUTE_LEN / 100)} chunks build (worst ${worst.toFixed(0)} ms)${threw ? ` threw ${threw}` : ''}${errors.length ? ` errors: ${errors[0]}` : ''}`);
}

console.log(failures ? `\n${failures} FAILED` : '\nAll passed');
process.exit(failures ? 1 : 0);
