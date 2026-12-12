import { KERB_H } from '../world/mapData.ts';
import { RUNS, runPoint, type Run } from '../world/sidewalks.ts';
import type { Bay } from '../world/bays.ts';
import { chance, clamp, pick, rand, wrapAngle } from '../core/math.ts';
import { PED_ID_BASE, type Obstacle, type PlayerInfo } from './traffic.ts';
import { TALK, CANT_CROSS_LINES, SCOLD_LINES, SORRY_LINES, BUMP_LINES, NUDGE_RUDE, NUDGE_POLITE, BLOCK_LINES, THANKS_LINES, THANKS_RUDE, MAKE_WAY_LINES, HURRY_LINES, DAZZLED_LINES } from '../game/lines.ts';

// People on the five-foot ways in front of the shops. They stroll, stop to
// look at shop windows, walk in and out of shops, and now and then cross to
// the shop opposite, squeezing out between the parked cars. They are only
// simulated around the player (spawned/despawned as you drive).
//
//   brisk  - fast walkers, accept small gaps in traffic
//   normal - average pace
//   slow   - aunties and uncles: slow, want a big gap before crossing
//   phone  - eyes on the phone: slowish and barely check for cars
//
// Honk at one and they either say sorry and hurry up, or stop and scold you
// (which only holds you up longer). AI drivers stop for people in the road.

export type PedKind = 'brisk' | 'normal' | 'slow' | 'phone';
/** 'save': standing in a bay saving it for someone (driven by src/game/savers.ts, not by the walking logic here). */
export type PedState = 'walk' | 'browse' | 'toKerb' | 'kerb' | 'cross' | 'onto' | 'back' | 'enter' | 'exit' | 'save';
export type Gesture = 'none' | 'scold' | 'sorry' | 'stumble' | 'wave';
export type VoiceKind = 'angry' | 'sorry' | 'yelp';

export interface PedLook {
  skin: number;
  shirt: number;
  pants: number;
  hair: number;
  /** Tudung colour, or -1 for none. */
  scarf: number;
  height: number;
  elder: boolean;
}

export interface PedHooks {
  /** Someone said something out loud (for the voice sound). */
  said(p: Ped, kind: VoiceKind): void;
  /** The player's car ran into someone. `hard` = fast enough to knock them over. */
  bumped(p: Ped, hard: boolean): void;
}

/** What pedestrians need to know about the cars around them. */
export interface PedWorld {
  player: PlayerInfo;
  /** AI cars and double-parkers. The player and people in the list are skipped. */
  cars: readonly Obstacle[];
}

const isCar = (o: Obstacle) => !o.isPlayer && o.id > PED_ID_BASE;

interface Wp { x: number; z: number; y: number }

const R_PED = 0.24;
const SPAWN_MAX = 105;
const DESPAWN = 135;

const SKIN = [0xf1c9a5, 0xe8b98f, 0xd9a273, 0xc68a5e, 0xa8714a, 0x8a5a3a, 0x6b4428];
const SHIRT = [0xd94848, 0x3a7bd5, 0xf2c14e, 0x2e8b57, 0xf5f5f5, 0x262626, 0xe07b39, 0x8e44ad, 0x16a085, 0xf06292, 0x95a5a6, 0x1e3a5f, 0x7fb3d5, 0xc0392b];
const PANTS = [0x1f2a44, 0x2b2b2b, 0x5a4a3a, 0x3d5a80, 0x7f7f7f, 0xc8b89a, 0x0f3057, 0x444444];
const HAIR = [0x111111, 0x1b1410, 0x2a1d14, 0x3b2a1e];
const GREY = [0xbdbdbd, 0xdedede, 0x9e9e9e];
const SCARF = [0x6a1b4d, 0x1d3557, 0xe9c46a, 0xf4a261, 0x2a9d8f, 0xb5838d, 0xf5f5f5, 0x264653, 0xe76f51, 0x9b5de5];


let nextId = 1;

export class Ped {
  readonly id = nextId++;
  kind: PedKind;
  look: PedLook;
  /** Scolds when honked at (otherwise says sorry). */
  rude: boolean;
  /** Voice pitch multiplier. */
  voice: number;
  /** Walking speed (m/s) and current multiplier (hurrying, sulking). */
  speed: number;
  mul = 1;
  /** Actual speed this step, for the walk animation. */
  v = 0;
  /** How much of a gap in traffic (seconds) they want before stepping out. */
  gapNeed: number;
  /** Phone user who has looked up from the screen. */
  alert = false;

  x = 0;
  z = 0;
  y = KERB_H;
  px = 0;
  pz = 0;
  py = KERB_H;
  heading = 0;
  ph = 0;
  phase = rand(0, Math.PI * 2);

  run: Run;
  s = 0;
  /** Where on the walkway they walk (metres in from the kerb edge). */
  lane = 1;
  state: PedState = 'walk';
  t = 0;
  wps: Wp[] = [];
  wi = 0;
  private sx = 0;
  private sz = 0;
  private sy = 0;

  gesture: Gesture = 'none';
  gestureT = 0;
  faceH = 0;
  bubble: string | null = null;
  bubbleKind: VoiceKind = 'sorry';
  bubbleT = 0;
  reactCd = 0;
  bumpCd = 0;
  blockedT = 0;
  ghostT = 0;
  /** Not before this runs out: walk round the end of a car that's in the way again. */
  detourCd = 0;
  /** Already walked round a car on this crossing (only once: between two stopped cars they'd pace for ever). */
  detoured = false;
  waitT = 0;
  /** How long a car has been pressed right up against them at the kerb. */
  crowdT = 0;
  giveUp = 9;
  scoldedBlock = false;
  /** A stopped driver flashed them through: they cross without waiting for that car. */
  wavedT = 0;
  kx = 0;
  kz = 0;
  /** Crossing: where (s) and to which run. */
  crossS = 0;
  crossTo: Run | null = null;
  laneTo = 1;
  gone = false;

  constructor(kind: PedKind, run: Run) {
    this.kind = kind;
    this.run = run;
    const elder = kind === 'slow';
    const scarf = chance(0.3) ? pick(SCARF) : -1;
    const shirt = pick(SHIRT);
    this.look = {
      skin: pick(SKIN),
      shirt,
      // Baju kurung: top and long skirt in one colour.
      pants: scarf >= 0 && chance(0.5) ? shirt : pick(PANTS),
      hair: elder ? pick(GREY) : pick(HAIR),
      scarf,
      height: elder ? rand(0.9, 0.97) : rand(0.94, 1.06),
      elder,
    };
    this.voice = (scarf >= 0 || chance(0.4) ? rand(1.45, 1.8) : rand(0.85, 1.15)) * (elder ? 0.92 : 1);
    switch (kind) {
      case 'brisk': this.speed = rand(1.55, 1.9); this.gapNeed = rand(1.6, 2.2); this.rude = chance(0.35); break;
      case 'normal': this.speed = rand(1.15, 1.4); this.gapNeed = rand(2.5, 3.2); this.rude = chance(0.45); break;
      case 'slow': this.speed = rand(0.55, 0.8); this.gapNeed = rand(4, 5.5); this.rude = chance(0.6); break;
      default: this.speed = rand(0.75, 0.95); this.gapNeed = 0; this.rude = chance(0.5); break;
    }
  }

  /** Standing in the road or between the parked cars (AI cars must watch out for them). */
  get inRoad() {
    return this.state === 'toKerb' || this.state === 'kerb' || this.state === 'cross' || this.state === 'onto' || this.state === 'back';
  }

  get phoneOut() { return this.kind === 'phone' && !this.alert; }

  say(text: string, kind: VoiceKind, secs = 2.4) {
    this.bubble = text;
    this.bubbleKind = kind;
    this.bubbleT = secs;
  }

  setPath(wps: Wp[]) {
    this.wps = wps;
    this.wi = 0;
    this.sx = this.x;
    this.sz = this.z;
    this.sy = this.y;
  }

  /** Walk toward the next waypoint. Returns true when the path is finished. */
  advance(dt: number, blocked: (nx: number, nz: number) => boolean): boolean {
    this.v = 0;
    let step = this.speed * this.mul * dt;
    while (step > 1e-6 && this.wi < this.wps.length) {
      const w = this.wps[this.wi];
      const dx = w.x - this.x, dz = w.z - this.z;
      const d = Math.hypot(dx, dz);
      const go = Math.min(d, step);
      const nx = d > 1e-6 ? this.x + (dx / d) * go : w.x;
      const nz = d > 1e-6 ? this.z + (dz / d) * go : w.z;
      if (go > 1e-4 && blocked(nx, nz)) {
        this.blockedT += dt;
        return false;
      }
      if (d > 1e-3) this.heading = wrapAngle(this.heading + clamp(wrapAngle(Math.atan2(dx, dz) - this.heading), -9 * dt, 9 * dt));
      this.x = nx;
      this.z = nz;
      const segLen = Math.hypot(w.x - this.sx, w.z - this.sz);
      const f = segLen > 1e-4 ? clamp(1 - (d - go) / segLen, 0, 1) : 1;
      this.y = this.sy + (w.y - this.sy) * f;
      this.v += go / dt;
      this.phase += (go / 1.3) * Math.PI * 2;
      step -= go;
      if (go >= d - 1e-6) {
        this.wi++;
        this.sx = w.x;
        this.sz = w.z;
        this.sy = w.y;
      }
    }
    this.blockedT = 0;
    return this.wi >= this.wps.length;
  }
}

/** How deep a circle sinks into a car's rectangle (0 if apart). */
export function circleInBox(x: number, z: number, r: number, o: Obstacle) {
  const rx = x - o.x, rz = z - o.z;
  const s = Math.sin(o.heading), c = Math.cos(o.heading);
  const along = rx * s + rz * c, across = rx * c - rz * s;
  const ex = Math.abs(across) - o.halfW, ez = Math.abs(along) - o.halfL;
  if (ex <= 0 && ez <= 0) return r - Math.max(ex, ez); // centre inside the box
  return Math.max(0, r - Math.hypot(Math.max(ex, 0), Math.max(ez, 0)));
}

/** Push direction (unit, world) out of a car's rectangle for a point near/inside it. */
function pushOut(x: number, z: number, o: Obstacle) {
  const rx = x - o.x, rz = z - o.z;
  const s = Math.sin(o.heading), c = Math.cos(o.heading);
  const along = rx * s + rz * c, across = rx * c - rz * s;
  let la = 0, lc = 0;
  const ex = Math.abs(across) - o.halfW, ez = Math.abs(along) - o.halfL;
  if (ex <= 0 && ez <= 0) {
    if (ex > ez) lc = Math.sign(across) || 1;
    else la = Math.sign(along) || 1;
  } else {
    lc = ex > 0 ? Math.sign(across) * ex : 0;
    la = ez > 0 ? Math.sign(along) * ez : 0;
    const l = Math.hypot(lc, la) || 1;
    lc /= l;
    la /= l;
  }
  // local (across, along) back to world: forward = (s, c), right = (c, -s)
  return { x: la * s + lc * c, z: la * c - lc * s };
}

export class Pedestrians {
  peds: Ped[] = [];
  /** How many people to keep around the player, and how keen they are to cross. */
  target = 0;
  crossChance = 0.3;
  /** Debug/test counters. */
  stats = { crossings: 0, honked: 0, flashed: 0, bumps: 0 };

  private hooks: PedHooks;
  private bays: Bay[] = [];
  private near: Run[] = [];
  private nearW: number[] = [];
  private nearAt = { x: Infinity, z: Infinity };
  private obstacleList: Obstacle[] = [];

  constructor(hooks: PedHooks) {
    this.hooks = hooks;
  }

  setBays(bays: Bay[]) {
    this.bays = bays;
  }

  clear() {
    this.peds = [];
    this.near = [];
    this.nearAt = { x: Infinity, z: Infinity };
  }

  /** Fill the streets around (x, z) with people. */
  populate(count: number, crossChance: number, x: number, z: number) {
    this.clear();
    this.target = count;
    this.crossChance = crossChance;
    this.stats = { crossings: 0, honked: 0, flashed: 0, bumps: 0 };
    this.refreshNear(x, z);
    for (let i = 0; i < count * 3 && this.peds.length < count; i++) this.spawn(x, z, 7, false);
  }

  /**
   * Everyone, as obstacles for the AI cars. People on the walkway never get in
   * a lane's way, but they still count for the safety net in case a car swings
   * wide or noses too deep into a bay.
   */
  obstacles(): Obstacle[] {
    const out = this.obstacleList;
    out.length = 0;
    for (const p of this.peds) {
      if (p.state === 'enter' || p.state === 'exit') continue; // at the shop door
      const h = p.heading;
      out.push({
        id: PED_ID_BASE - p.id, x: p.x, z: p.z, heading: 0, halfW: 0.25, halfL: 0.25, isPlayer: false,
        vx: Math.sin(h) * p.v, vz: Math.cos(h) * p.v,
      });
    }
    return out;
  }

  /** Someone who was standing in a bay (a bay saver) steps onto the walkway at `s` on `run` and walks on like everyone else. */
  adopt(p: Ped, run: Run, s: number) {
    p.run = run;
    p.s = clamp(s, run.s0 + 0.4, run.s1 - 0.4);
    p.lane = rand(0.45, Math.max(0.5, run.depth - 0.45));
    p.y = KERB_H;
    p.mul = 1;
    p.gesture = 'none';
    this.walkOn(p);
  }

  // ---------------------------------------------------------------- spawning

  private refreshNear(x: number, z: number) {
    if (Math.hypot(x - this.nearAt.x, z - this.nearAt.z) < 12) return;
    this.nearAt = { x, z };
    this.near = RUNS.filter((r) => Math.hypot(r.mx - x, r.mz - z) < SPAWN_MAX + r.len / 2 + 10);
    this.nearW = [];
    let acc = 0;
    for (const r of this.near) { acc += r.len; this.nearW.push(acc); }
  }

  private pickRun(): Run | null {
    if (!this.near.length) return null;
    const total = this.nearW[this.nearW.length - 1];
    const r = Math.random() * total;
    let lo = 0;
    while (this.nearW[lo] < r) lo++;
    return this.near[lo];
  }

  private spawn(px: number, pz: number, minD: number, fromShop: boolean): boolean {
    for (let tries = 0; tries < 12; tries++) {
      const run = this.pickRun();
      if (!run) return false;
      if (fromShop && !run.doors) continue;
      const s = rand(run.s0 + 0.5, run.s1 - 0.5);
      const lane = rand(0.45, Math.max(0.5, run.depth - 0.45));
      const pt = runPoint(run, s, run.inner + lane);
      const d = Math.hypot(pt.x - px, pt.z - pz);
      if (d < minD || d > SPAWN_MAX) continue;
      const r = Math.random();
      const kind: PedKind = r < 0.25 ? 'brisk' : r < 0.63 ? 'normal' : r < 0.83 ? 'slow' : 'phone';
      const p = new Ped(kind, run);
      p.s = s;
      p.lane = lane;
      p.heading = Math.atan2(pt.tx, pt.tz) + (chance(0.5) ? Math.PI : 0);
      if (fromShop) {
        // Walk out of a shop door onto the walkway.
        const door = runPoint(run, s, run.wall + 0.6);
        p.x = door.x;
        p.z = door.z;
        p.heading = Math.atan2(-pt.nx, -pt.nz);
        p.state = 'exit';
        p.setPath([{ x: pt.x, z: pt.z, y: KERB_H }]);
      } else {
        p.x = pt.x;
        p.z = pt.z;
        this.walkOn(p);
      }
      p.px = p.x;
      p.pz = p.z;
      p.ph = p.heading;
      this.peds.push(p);
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- behaviour

  private walkTo(p: Ped, sTarget: number) {
    const run = p.run;
    const pts: Wp[] = [];
    const dir = Math.sign(sTarget - p.s) || 1;
    for (let s = p.s + dir * 2; dir * (sTarget - s) > 0; s += dir * 2) {
      const q = runPoint(run, s, run.inner + p.lane);
      pts.push({ x: q.x, z: q.z, y: KERB_H });
    }
    const q = runPoint(run, sTarget, run.inner + p.lane);
    pts.push({ x: q.x, z: q.z, y: KERB_H });
    p.s = sTarget;
    p.state = 'walk';
    p.setPath(pts);
  }

  /** Stroll somewhere else along the walkway. */
  private walkOn(p: Ped) {
    const run = p.run;
    let st = rand(run.s0 + 0.4, run.s1 - 0.4);
    if (run.len > 14 && Math.abs(st - p.s) < 6) st = p.s + (st > p.s ? 6 : -6);
    this.walkTo(p, clamp(st, run.s0 + 0.4, run.s1 - 0.4));
  }

  /** Where they are along the run right now (`s` holds where they're walking to). */
  private sNow(p: Ped) {
    const q = runPoint(p.run, p.s, p.run.inner + p.lane);
    return clamp(p.s + (p.x - q.x) * q.tx + (p.z - q.z) * q.tz, p.run.s0 + 0.4, p.run.s1 - 0.4);
  }

  /** Something in the way on the walkway: walk back the way they came. */
  private turnAround(p: Ped) {
    const target = p.s;
    p.s = this.sNow(p);
    p.blockedT = 0;
    const run = p.run;
    const lo = run.s0 + 0.4, hi = run.s1 - 0.4;
    if (target > p.s && p.s - lo > 1) this.walkTo(p, rand(lo, p.s - 1));
    else if (target <= p.s && hi - p.s > 1) this.walkTo(p, rand(p.s + 1, hi));
    else {
      p.state = 'browse';
      p.t = rand(2, 4);
      p.faceH = p.heading + Math.PI;
    }
  }

  /** Arrived somewhere: what next? */
  private decide(p: Ped, world: PedWorld) {
    const r = Math.random();
    if (r < this.crossChance && this.planCrossing(p, world)) return;
    if (r < this.crossChance + 0.12 && p.run.doors) {
      const door = runPoint(p.run, p.s, p.run.wall + 0.6);
      p.state = 'enter';
      p.setPath([{ x: door.x, z: door.z, y: KERB_H }]);
      return;
    }
    if (r < this.crossChance + 0.4) {
      p.state = 'browse';
      p.t = rand(2, 6);
      const q = runPoint(p.run, p.s, 0);
      p.faceH = Math.atan2(q.nx, q.nz); // look at the shop window
      return;
    }
    this.walkOn(p);
  }

  /** Is there a way between the parked cars at `s`, on both sides of the street? */
  private gapClear(run: Run, s: number, world: PedWorld) {
    const a = runPoint(run, s, 0);
    const near: Obstacle[] = [];
    for (const b of this.bays) {
      const pc = b.parked;
      if (!pc || Math.abs(pc.x - a.x) > 14 || Math.abs(pc.z - a.z) > 14) continue;
      near.push({ id: -1, x: pc.x, z: pc.z, heading: pc.heading, halfW: pc.type.width / 2, halfL: pc.type.length / 2, isPlayer: false });
    }
    for (const o of world.cars) if (isCar(o) && Math.abs(o.x - a.x) < 14 && Math.abs(o.z - a.z) < 14) near.push(o);
    for (const sign of [1, -1]) {
      for (let out = run.half; out <= run.inner - 0.2; out += 0.35) {
        const x = a.x + a.nx * out * sign, z = a.z + a.nz * out * sign;
        for (const o of near) if (circleInBox(x, z, 0.2, o) > 0) return false;
      }
    }
    return true;
  }

  private planCrossing(p: Ped, world: PedWorld): boolean {
    const run = p.run;
    if (!run.opposite.length) return false;
    const opp = pick(run.opposite);
    const to = RUNS[opp.run];
    const cands = run.gaps.filter((g) => g > opp.s0 + 0.3 && g < opp.s1 - 0.3 && Math.abs(g - p.s) < 15);
    cands.sort((a, b) => Math.abs(a - p.s) - Math.abs(b - p.s));
    for (const g of cands.slice(0, 6)) {
      if (!this.gapClear(run, g, world)) continue;
      const pts: Wp[] = [];
      const w = (out: number, y: number) => { const q = runPoint(run, g, out); pts.push({ x: q.x, z: q.z, y }); };
      if (Math.abs(g - p.s) > 0.3) w(run.inner + p.lane, KERB_H);
      w(run.inner + 0.12, KERB_H);
      w(run.inner - 0.12, 0);
      w(run.half + 0.25, 0);
      p.crossS = g;
      p.crossTo = to;
      p.laneTo = rand(0.45, Math.max(0.5, to.depth - 0.45));
      p.state = 'toKerb';
      p.waitT = 0;
      p.giveUp = rand(7, 11);
      p.scoldedBlock = false;
      p.setPath(pts);
      return true;
    }
    return false;
  }

  /** Cars on (or about to be on) the crossing in front of a person at the kerb? */
  private safeToCross(p: Ped, world: PedWorld) {
    const run = p.run;
    const a = runPoint(run, p.crossS, run.half + 0.25);
    const b = runPoint(run, p.crossS, -(run.half + 0.25));
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    const need = p.phoneOut ? 1.1 : Math.max(1.1, p.gapNeed * (p.waitT > p.giveUp * 0.6 ? 0.6 : 1));
    const width = run.half * 2 + 0.5;
    const check = (o: Obstacle, yielding = false) => {
      const rx = o.x - mx, rz = o.z - mz;
      if (rx * rx + rz * rz > 50 * 50) return true;
      // Sitting on the crossing line right now? (Every half metre: with a few points across a wide
      // street a car's corner can poke in between them, and then we'd walk into it and both wait.)
      const n = Math.max(6, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.5));
      for (let k = 0; k <= n; k++) {
        const f = k / n;
        if (circleInBox(a.x + (b.x - a.x) * f, a.z + (b.z - a.z) * f, 0.45, o) > 0) return false;
      }
      if (yielding) return true; // flashed us through and holding back
      const along = rx * a.tx + rz * a.tz, lat = rx * a.nx + rz * a.nz;
      if (Math.abs(lat) > width / 2 + 1.5) return true; // not on this street
      // A car that's been waiting for people to cross, nose up to the crossing: let it go first.
      if (o.nudging && Math.abs(along) - o.halfL < 7 && Math.sin(o.heading) * -rx + Math.cos(o.heading) * -rz > 0) return false;
      const vel = (o.vx ?? 0) * a.tx + (o.vz ?? 0) * a.tz;
      if (Math.abs(vel) < 0.3 || along * vel >= 0) return true; // stopped, or going away
      const dist = Math.abs(along) - o.halfL - 0.5;
      return dist > 4 && dist / Math.abs(vel) > need;
    };
    if (!check(world.player, p.wavedT > 0 && world.player.speed < 2.5)) return false;
    for (const o of world.cars) if (isCar(o) && !check(o)) return false;
    return true;
  }

  /**
   * Someone in the road walking into the side of a stopped AI car (it pulled up across
   * their way while they crossed): round the nearer end of it, a step clear of the
   * bumper, and on to where they were going. Returns false if there's no such car.
   */
  private detour(p: Ped, world: PedWorld) {
    if (p.detoured) return false;
    let o: Obstacle | null = null, bd = Infinity;
    for (const c of world.cars) {
      if (!isCar(c) || Math.hypot(c.vx ?? 0, c.vz ?? 0) > 0.3 || circleInBox(p.x, p.z, R_PED + 0.35, c) <= 0) continue;
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < bd) { bd = d; o = c; }
    }
    if (!o) return false;
    p.detourCd = 4;
    const fx = Math.sin(o.heading), fz = Math.cos(o.heading);
    const rx = p.x - o.x, rz = p.z - o.z;
    const along = rx * fx + rz * fz, lat = rx * fz - rz * fx;
    const end = (along >= 0 ? 1 : -1) * (o.halfL + 0.6), side = lat >= 0 ? 1 : -1;
    // (along the car's axis f and sideways n = (fz, -fx))
    const at = (a: number, l: number): Wp => ({ x: o!.x + fx * a + fz * l, z: o!.z + fz * a - fx * l, y: 0 });
    const w1 = at(end, side * Math.max(Math.abs(lat), o.halfW + 0.45)), w2 = at(end, -side * (o.halfW + 0.6));
    // Only if there's actually room round that end (not another car right there, or the player).
    for (const w of [w1, w2]) {
      if (circleInBox(w.x, w.z, R_PED + 0.15, world.player) > 0) return false;
      for (const c of world.cars) if (c !== o && isCar(c) && circleInBox(w.x, w.z, R_PED + 0.15, c) > 0) return false;
    }
    p.detoured = true;
    p.setPath([w1, w2, ...p.wps.slice(p.wi)]);
    return true;
  }

  /** In the road with a car right there that has been waiting for us a while: hurry up. */
  private keptWaiting(p: Ped, world: PedWorld) {
    for (const o of world.cars) if (o.nudging && Math.hypot(o.x - p.x, o.z - p.z) < o.halfL + 3.5) return true;
    return false;
  }

  /** Something big coming at someone in the road: hurry. */
  private danger(p: Ped, world: PedWorld) {
    const test = (o: Obstacle) => {
      const rx = p.x - o.x, rz = p.z - o.z;
      const d = Math.hypot(rx, rz);
      if (d > 14) return false;
      const sp = Math.hypot(o.vx ?? 0, o.vz ?? 0);
      return sp > 1 && ((o.vx ?? 0) * rx + (o.vz ?? 0) * rz) / (d || 1) > sp * 0.6;
    };
    if (test(world.player)) return true;
    for (const o of world.cars) if (isCar(o) && test(o)) return true;
    return false;
  }

  private crowded(p: Ped, world: PedWorld) {
    const test = (o: Obstacle) => Math.abs(o.x - p.x) < 6 && Math.abs(o.z - p.z) < 6 && circleInBox(p.x, p.z, R_PED + 0.5, o) > 0;
    if (test(world.player)) return true;
    for (const o of world.cars) if (isCar(o) && test(o)) return true;
    return false;
  }

  private stepBlocked(p: Ped, world: PedWorld, nx: number, nz: number) {
    if (p.ghostT > 0) return false;
    const test = (o: Obstacle) => {
      if (Math.abs(o.x - nx) > 6 || Math.abs(o.z - nz) > 6) return false;
      const next = circleInBox(nx, nz, R_PED, o);
      return next > 0 && next >= circleInBox(p.x, p.z, R_PED, o) - 1e-4;
    };
    if (test(world.player)) return true;
    for (const o of world.cars) if (isCar(o) && test(o)) return true;
    return false;
  }

  /** Straight across the street to the far kerb. */
  private crossPath(p: Ped) {
    const q = runPoint(p.run, p.crossS, -(p.run.half + 0.25));
    p.setPath([{ x: q.x, z: q.z, y: 0 }]);
    p.detoured = false;
  }

  private blockedByPlayer(p: Ped, world: PedWorld) {
    const o = world.player;
    return Math.hypot(o.x - p.x, o.z - p.z) < o.halfL + 2;
  }

  update(dt: number, world: PedWorld) {
    const pl = world.player;
    this.refreshNear(pl.x, pl.z);

    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i];
      if (p.gone || (Math.hypot(p.x - pl.x, p.z - pl.z) > DESPAWN && !p.inRoad && p.state !== 'save')) this.peds.splice(i, 1);
    }
    // New people walk out of shops nearby, or appear further off (in the haze).
    for (let n = 0; n < 2 && this.peds.length < this.target; n++) {
      if (!this.spawn(pl.x, pl.z, 14, true) && !this.spawn(pl.x, pl.z, 50, false)) break;
    }

    for (const p of this.peds) {
      p.px = p.x;
      p.pz = p.z;
      p.py = p.y;
      p.ph = p.heading;
      p.t -= dt;
      p.reactCd -= dt;
      p.bumpCd -= dt;
      p.ghostT -= dt;
      p.detourCd -= dt;
      p.wavedT -= dt;
      p.bubbleT -= dt;
      if (p.bubbleT <= 0) p.bubble = null;
      this.updatePed(p, dt, world);
      this.checkPlayerContact(p, pl);
    }
  }

  private updatePed(p: Ped, dt: number, world: PedWorld) {
    p.v = 0;
    if (p.gestureT > 0) {
      p.gestureT -= dt;
      if (p.gesture === 'stumble') {
        p.x += p.kx * dt;
        p.z += p.kz * dt;
        const k = Math.exp(-6 * dt);
        p.kx *= k;
        p.kz *= k;
      } else {
        p.heading = wrapAngle(p.heading + clamp(wrapAngle(p.faceH - p.heading), -8 * dt, 8 * dt));
      }
      if (p.gestureT <= 0) {
        const was = p.gesture;
        p.gesture = 'none';
        if (was === 'stumble') {
          p.gesture = 'scold';
          p.gestureT = 1.4;
        }
      }
      return;
    }

    const blocked = (nx: number, nz: number) => this.stepBlocked(p, world, nx, nz);
    switch (p.state) {
      case 'walk':
      case 'exit':
        if (p.advance(dt, blocked)) this.decide(p, world);
        else if (p.blockedT > 2) this.turnAround(p); // a car up on the walkway (you?)
        break;
      case 'browse':
        p.heading = wrapAngle(p.heading + clamp(wrapAngle(p.faceH - p.heading), -5 * dt, 5 * dt));
        if (p.t <= 0) this.decide(p, world);
        break;
      case 'enter':
        if (p.advance(dt, blocked)) p.gone = true;
        break;
      case 'toKerb':
        if (p.advance(dt, blocked)) {
          p.state = 'kerb';
          p.t = p.phoneOut || p.wavedT > 0 ? 0.2 : rand(0.8, 1.6);
          p.waitT = 0;
          const q = runPoint(p.run, p.crossS, 0);
          p.faceH = Math.atan2(-q.nx, -q.nz);
        }
        if (p.blockedT > 4) this.turnBack(p);
        break;
      case 'kerb': {
        p.waitT += dt;
        // A car squeezing into / out of the bay right beside them: step back.
        p.crowdT = this.crowded(p, world) ? p.crowdT + dt : 0;
        if (p.crowdT > 1.5) { this.turnBack(p); break; }
        p.heading = wrapAngle(p.heading + clamp(wrapAngle(p.faceH - p.heading), -6 * dt, 6 * dt));
        if (p.t <= 0 && this.safeToCross(p, world)) {
          p.state = 'cross';
          p.mul = p.mul > 1 ? p.mul : 1;
          this.crossPath(p);
        } else if (p.waitT > p.giveUp) {
          if (p.rude && chance(0.5)) { p.say(pick(CANT_CROSS_LINES), 'angry', 2); this.hooks.said(p, 'angry'); }
          this.turnBack(p);
        }
        break;
      }
      case 'cross': {
        if ((!p.phoneOut && this.danger(p, world)) || this.keptWaiting(p, world)) p.mul = Math.max(p.mul, 1.6);
        if (p.advance(dt, blocked)) {
          const to = p.crossTo!;
          p.state = 'onto';
          p.mul = 1;
          this.stats.crossings++;
          // Onto the far walkway, in that run's own frame (the same street, so the same s).
          const pts: Wp[] = [];
          for (const [out, y] of [[to.inner - 0.12, 0], [to.inner + 0.12, KERB_H], [to.inner + p.laneTo, KERB_H]] as [number, number][]) {
            const q = runPoint(to, p.crossS, out);
            pts.push({ x: q.x, z: q.z, y });
          }
          p.setPath(pts);
        } else if (p.blockedT > 0) {
          // Walked up against the side of a stopped car: round the end of it instead.
          if (p.blockedT > 1 && p.detourCd <= 0) this.detour(p, world);
          if (p.blockedT > 2 && !p.scoldedBlock && p.rude && this.blockedByPlayer(p, world)) {
            p.scoldedBlock = true;
            this.scold(p, world.player.x, world.player.z, pick(BLOCK_LINES));
          }
          if (p.blockedT > 4.5) this.turnBack(p);
        }
        break;
      }
      case 'onto':
        if (p.advance(dt, blocked)) {
          p.run = p.crossTo!;
          p.s = p.crossS;
          p.lane = p.laneTo;
          p.crossTo = null;
          p.alert = false;
          if (p.run.doors && chance(0.55)) {
            const door = runPoint(p.run, p.s, p.run.wall + 0.6);
            p.state = 'enter';
            p.setPath([{ x: door.x, z: door.z, y: KERB_H }]);
          } else this.walkOn(p);
        } else if (p.blockedT > 6) p.ghostT = 2;
        break;
      case 'back':
        if (this.keptWaiting(p, world)) p.mul = Math.max(p.mul, 1.6);
        if (p.advance(dt, blocked)) {
          p.crossTo = null;
          p.mul = 1;
          p.s = p.crossS;
          this.walkOn(p);
        } else if (p.blockedT > 1 && p.detourCd <= 0) this.detour(p, world);
        else if (p.blockedT > 5) p.ghostT = 2; // boxed in: squeeze out somehow
        break;
    }
  }

  /** Give up on crossing: back up onto the walkway they came from. */
  private turnBack(p: Ped) {
    const run = p.run;
    // Measure where they are now across the street (in case they're mid-road).
    const c = runPoint(run, p.crossS, 0);
    const out = (p.x - c.x) * c.nx + (p.z - c.z) * c.nz;
    const pts: Wp[] = [];
    for (const [o, y] of [[run.half + 0.25, 0], [run.inner - 0.12, 0], [run.inner + 0.12, KERB_H], [run.inner + p.lane, KERB_H]] as [number, number][]) {
      if (o < out - 0.05) continue;
      const q = runPoint(run, p.crossS, o);
      pts.push({ x: q.x, z: q.z, y });
    }
    p.state = 'back';
    p.blockedT = 0;
    p.detoured = false;
    p.setPath(pts);
  }

  /** Shake a fist at (fx, fz), and maybe (`talk`) tell them off out loud too. */
  private scold(p: Ped, fx: number, fz: number, line: string, talk = true) {
    p.gesture = 'scold';
    p.gestureT = rand(1.2, 1.9);
    p.faceH = Math.atan2(fx - p.x, fz - p.z);
    if (!talk) return;
    p.say(line, 'angry');
    this.hooks.said(p, 'angry');
  }

  // ---------------------------------------------------------------- reactions

  /**
   * A horn went off at (x, z), from a car facing `heading`. People nearby, in
   * the road or right in front of the car, react: sorry + hurry, or a scolding.
   * Returns how many reacted.
   */
  /**
   * The player flashed their headlights. Only people in the beam who are at
   * or in the road react. Nobody stops to scold a flash (unlike the horn).
   *  - giveWay (you've stopped): "go ahead". People waiting at the kerb wave
   *    thanks and cross in front of you, trusting you to wait.
   *  - otherwise: "coming through". People at the kerb step back (rude ones
   *    grumble and stay put), people already crossing hurry.
   * Returns how many reacted.
   */
  flash(x: number, z: number, heading: number, giveWay: boolean) {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    const cands: { p: Ped; d: number }[] = [];
    for (const p of this.peds) {
      if (!p.inRoad || p.reactCd > 0 || p.gesture === 'stumble' || p.state === 'save') continue;
      const rx = p.x - x, rz = p.z - z;
      const d = Math.hypot(rx, rz);
      if (d > 30 || rx * fx + rz * fz < d * 0.75) continue; // not in the beam
      cands.push({ p, d });
    }
    cands.sort((a, b) => a.d - b.d);
    let n = 0;
    for (const { p } of cands.slice(0, 3)) {
      const waiting = p.state === 'kerb' || p.state === 'toKerb';
      const crossing = p.state === 'cross' || p.state === 'onto' || p.state === 'back';
      if (!waiting && !crossing) continue;
      n++;
      p.reactCd = 1.2;
      p.alert = true;
      this.stats.flashed++;
      if (giveWay) {
        if (waiting) {
          p.wavedT = 6;
          p.t = Math.min(p.t, 0.2);
          p.say(pick(p.rude ? THANKS_RUDE : THANKS_LINES), 'sorry', 2.2);
          p.gesture = 'wave';
          p.gestureT = 0.7;
          p.faceH = Math.atan2(x - p.x, z - p.z);
        } else {
          p.say(pick(THANKS_LINES), 'sorry', 1.8);
          p.mul = Math.max(p.mul, 1.2);
        }
        this.hooks.said(p, 'sorry');
      } else if (waiting) {
        if (p.rude) {
          p.say(pick(DAZZLED_LINES), 'angry', 1.8);
          p.gapNeed *= 1.4;
          this.hooks.said(p, 'angry');
        } else {
          p.say(pick(MAKE_WAY_LINES), 'sorry', 1.8);
          this.turnBack(p);
          this.hooks.said(p, 'sorry');
        }
      } else {
        p.mul = Math.max(p.mul, 1.8);
        p.say(pick(p.rude ? DAZZLED_LINES : HURRY_LINES), p.rude ? 'angry' : 'sorry', 1.6);
        this.hooks.said(p, p.rude ? 'angry' : 'sorry');
      }
    }
    return n;
  }

  honk(x: number, z: number, heading: number, byPlayer: boolean) {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    const cands: { p: Ped; d: number }[] = [];
    for (const p of this.peds) {
      if (p.reactCd > 0 || p.gesture === 'stumble' || p.state === 'enter' || p.state === 'save') continue;
      const rx = p.x - x, rz = p.z - z;
      const d = Math.hypot(rx, rz);
      if (d > (byPlayer ? 16 : 11)) continue;
      const ahead = rx * fx + rz * fz > -1;
      if (p.inRoad ? !ahead && d > 6 : !byPlayer || d > 9 || !ahead || chance(0.35)) continue;
      cands.push({ p, d });
    }
    cands.sort((a, b) => a.d - b.d);
    let n = 0;
    // Everyone near reacts, but only sometimes does anyone say something (and only one of them).
    let talker = Math.random() < (byPlayer ? TALK.honked : TALK.honkedByCar);
    for (const { p } of cands.slice(0, byPlayer ? 3 : 1)) {
      n++;
      p.reactCd = 1.6;
      if (byPlayer) this.stats.honked++;
      p.alert = true; // phone people look up
      const talk = talker;
      talker = false;
      if (p.rude) {
        this.scold(p, x, z, pick(SCOLD_LINES), talk);
        // Spiteful: no hurrying across now, and at the kerb they'll go anyway.
        if (p.inRoad) p.mul = 0.85;
        if (p.state === 'kerb') p.gapNeed *= 0.5;
      } else {
        p.gesture = 'sorry';
        p.gestureT = 0.55;
        p.faceH = Math.atan2(x - p.x, z - p.z);
        // Mid-road: jog out of the way. Still waiting to cross: step back, you go first.
        if (p.state === 'kerb' || p.state === 'toKerb') this.turnBack(p);
        else if (p.inRoad) p.mul = 1.8;
        if (talk) {
          p.say(pick(SORRY_LINES), 'sorry', 2);
          this.hooks.said(p, 'sorry');
        }
      }
    }
    return n;
  }

  private checkPlayerContact(p: Ped, pl: PlayerInfo) {
    if (Math.abs(p.x - pl.x) > 6 || Math.abs(p.z - pl.z) > 6) return;
    const pen = circleInBox(p.x, p.z, R_PED + 0.02, pl);
    if (pen <= 0) return;
    const dir = pushOut(p.x, p.z, pl);
    p.x += dir.x * pen;
    p.z += dir.z * pen;
    if (pl.speed > 1.6 && p.bumpCd <= 0) {
      p.bumpCd = 3;
      p.reactCd = 2;
      p.gesture = 'stumble';
      p.gestureT = 1.1;
      p.kx = dir.x * 2.6;
      p.kz = dir.z * 2.6;
      p.faceH = Math.atan2(pl.x - p.x, pl.z - p.z);
      p.say(pick(BUMP_LINES), 'angry', 2.8);
      this.stats.bumps++;
      this.hooks.said(p, 'yelp');
      this.hooks.bumped(p, true);
    } else if (pl.speed > 0.3 && p.reactCd <= 0) {
      p.reactCd = 3;
      p.say(pick(p.rude ? NUDGE_RUDE : NUDGE_POLITE), p.rude ? 'angry' : 'sorry', 1.6);
      this.hooks.said(p, p.rude ? 'angry' : 'sorry');
      this.hooks.bumped(p, false);
    }
  }
}
