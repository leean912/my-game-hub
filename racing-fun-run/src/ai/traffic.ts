import * as THREE from 'three';
import { chance, clamp, lerp, pick, rand } from '../core/math.ts';
import {
  DOWN, FAST_LANE, FINISH_S, LANES, LANE_W, START_S, UP, X_LEFT_LINE, downWorldAt, frameAt, laneOf, laneX, worldAt, type Frame,
} from '../route/route.ts';
import { SPORTS, carHeight, colorFor, randomBikeType, randomBusType, randomCarType, randomLorryType, type CarType } from '../vehicle/carTypes.ts';
import { VehicleInstances, buildBikeMesh, buildCarMesh, disposeCarMesh, setCarDetail, setLights, type CarMesh, type ContactShadows } from '../vehicle/carMesh.ts';
import { buildSportsCar } from '../vehicle/gt3.ts';
import { randomRider } from '../vehicle/people.ts';
import type { LevelDef } from '../game/levels.ts';
import { GIVE_UP_LINES, HOGGER_GIVE_IN_LINES, HOGGER_LINES, RAGE_LINES, SPEEDER_LINES, TAILGATE_LINES, TALK } from '../game/lines.ts';
import { paceAt, paceProfile } from './pace.ts';

// The traffic going up the mountain, in road coordinates (s along, x across;
// see route.ts). From Rempit Run's highway traffic, on a two-lane climb:
//
// Every vehicle follows whatever is ahead of it in its path (the improved
// Intelligent Driver Model: keeps a time gap, brakes harder the faster it
// closes in) at its own speed where the road lets it, slowing for the bends
// (each kind of vehicle has its own idea of how fast a bend can be taken) and,
// for the lorries and buses, crawling up the steep bits. It changes lanes when
// stuck behind something slower, mostly signalling first (flash and honk them
// out of it), some not at all. Everything keeps to its lane: honk or flash the
// car in front of you and, in the right lane, it signals and moves over to the
// left when there's room; in the left lane it stays put (go round it on the
// right). See moveOver.
//
// The right lane is the fast lane. Now and then a lane hogger sits in it,
// slow, and takes its time about moving over (flash it all you like); and
// groups of sports cars come racing up from behind, flashing everything out of
// their way. Annoy a
// driver enough (shouting, scraping along them) and they rage: chase you, sit
// on your tail, swerve at you, until you get 150 m clear.
//
// The racers (you and the rivals) are obstacles like any other. Traffic lives
// in a window around you: what falls behind is recycled up ahead, out of sight,
// as a new vehicle. The way down has its own, simpler traffic.

export type VehKind = 'car' | 'lorry' | 'bus' | 'bike' | 'sports';
/** How a car drives: most are normal; speeders (the sports-car groups) and lane hoggers live in the fast lane. */
export type DriveStyle = 'normal' | 'speeder' | 'hogger';

/** Traffic window around the player (m). */
export const BEHIND = 250;
export const AHEAD = 650;
/** Where everything leaves the road at the top: round the bend past the finish, out of sight of it. */
export const LEAVE_S = UP.len - 20;
export const MAX_RAGING = 2;
export const ESCAPE_GAP = 150;

/** A racer, as traffic sees it. */
export interface RiderObstacle {
  s: number;
  x: number;
  v: number;
  w: number;
  len: number;
  /** On the road (not lying in it). */
  riding: boolean;
}

export interface TrafficHooks {
  honk(v: Veh, duration: number): void;
  say(v: Veh, text: string, kind: 'angry' | 'sorry'): void;
  rageOver(v: Veh, escaped: boolean): void;
  noSignalCutIn(v: Veh): void;
}

/** How hard each kind takes the bends (sideways m/s²): a bus or a laden lorry gently, a sports car hard. */
const BEND_GRIP: Record<VehKind, number> = { car: 4, lorry: 1.9, bus: 2.1, bike: 3.6, sports: 6.8 };
const PACE = new Map<VehKind, Float32Array>();
function paceOf(kind: VehKind) {
  let p = PACE.get(kind);
  if (!p) PACE.set(kind, (p = paceProfile(BEND_GRIP[kind], kind === 'sports' ? 5 : 2.6, 70)));
  return p;
}

let nextId = 1;

export class Veh {
  readonly id = nextId++;
  type!: CarType;
  kind!: VehKind;
  mesh!: CarMesh;
  s = 0;
  x = 0;
  v = 0;
  v0 = 20;
  a = 1.6;
  b = 3.5;
  T = 1.3;
  s0 = 2.5;
  lane = 0;
  temper = 0;
  style: DriveStyle = 'normal';
  flashedFromBehindAt = -99;
  flashCd = 0;
  flashes = 0;
  flashTarget = 0;
  flashRun = 0;
  brakeTapT = 0;
  /** A lane hogger that's been flashed or honked: when it finally gives in and moves over (race time, s), or -1. */
  giveWayAt = -1;
  swerve = 0;
  swerveV = 0;
  vx = 0;
  acc = 0;
  signal = 0;
  signalT = 0;
  pendingLane = -1;
  decideT = 0;
  flashedAt = -99;
  honkedAt = -99;
  punished = false;
  punishBits = 0;
  anger = 0;
  raging = false;
  rageT = 0;
  honkCd = 0;
  flashT = 0;
  shouts = 0;
  bubble: { text: string; kind: 'angry' | 'sorry'; life: number } | null = null;
  talkCd = 0;
  ps = 0;
  px = 0;
  pyaw = 0;
  yaw = 0;

  get len() { return this.type.length; }
  get w() { return this.type.width; }
  get heavy() { return !!this.type.heavy; }
  get isBike() { return this.kind === 'bike'; }

  say(text: string, kind: 'angry' | 'sorry', life = 2.6) {
    this.bubble = { text, kind, life };
    this.talkCd = 3;
  }
}

/** Lorries and buses keep to the left lane except to get round something stopped. */
const allowedLane = (kind: VehKind, lane: number) => lane >= 0 && lane < LANES && (kind === 'lorry' || kind === 'bus' ? lane === 0 : true);

/** Where a vehicle wants to be across the road: its lane; riders keep their own line by the edge. */
const laneTarget = (v: Veh) => (v.isBike ? v.x : laneX(v.lane));

/** For each 10 m of the race road, the nearest point of the way down within 400 m (its s), or -1. */
const UP_TO_DOWN = (() => {
  const step = 5;
  const out = new Float32Array(Math.ceil(UP.n / step) + 1).fill(-1);
  for (let i = 0, k = 0; i < UP.n; i += step, k++) {
    let bd = 400, bj = -1;
    for (let j = 0; j < DOWN.n; j += 3) {
      const d = Math.abs(DOWN.x[j] - UP.x[i]) + Math.abs(DOWN.z[j] - UP.z[i]);
      if (d < bd) { bd = d; bj = j; }
    }
    out[k] = bj < 0 ? -1 : bj * DOWN.ds;
  }
  return out;
})();
const downSFor = (s: number) => UP_TO_DOWN[Math.max(0, Math.min(UP_TO_DOWN.length - 1, Math.round(s / (5 * UP.ds))))];

/** Something on the way down: drawn together with the others of its kind (VehicleInstances). */
interface Oncoming {
  /** Along the way down (-1: not on the road just now). */
  s: number;
  lane: number;
  v: number;
  type: CarType;
  color: number;
  /** Where it's drawn, and level with where on the race road (for its lights). */
  m: THREE.Matrix4;
  upS: number;
  shown: boolean;
}
const ONE = new THREE.Vector3(1, 1, 1);

export class Traffic {
  cars: Veh[] = [];
  private scene: THREE.Object3D | null;
  private hooks: TrafficHooks;
  level!: LevelDef;
  time = 0;
  /** Speed factor for the weather (rain, mist). */
  weather = 1;
  /** Fewer vehicles (car races). */
  densityScale = 1;
  private f: Frame = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
  private p = { x: 0, y: 0, z: 0 };
  hoggerT = 0;
  sportsT = 0;
  /** Traffic coming down the other carriageway: no interaction. */
  readonly oncoming: Oncoming[] = [];
  private others = new VehicleInstances(true);
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private at = new THREE.Vector3();

  constructor(scene: THREE.Object3D | null, hooks: TrafficHooks) {
    this.scene = scene;
    this.hooks = hooks;
    scene?.add(this.others.group);
  }

  clear() {
    for (const c of this.cars) disposeCarMesh(c.mesh);
    this.cars = [];
    this.oncoming.length = 0;
  }

  get ragingCount() { return this.cars.reduce((n, c) => n + (c.raging ? 1 : 0), 0); }

  /** The first place traffic may be (clear of the starting grid until the race has moved on). */
  private floorS(player: RiderObstacle) {
    return player.s < START_S + 400 ? START_S + 90 : START_S - 200;
  }

  /** Fill the road around the player for a new race. */
  reset(level: LevelDef, riders: RiderObstacle[]) {
    this.clear();
    this.level = level;
    const player = riders[0];
    this.hoggerT = level.hoggerEvery * rand(0.3, 0.6);
    this.sportsT = level.sportsEvery * rand(0.4, 0.8);
    const mean = 1000 / (level.density * this.densityScale);
    // (None at all round the circuit.)
    for (let lane = 0; lane < (level.density > 0 ? LANES : 0); lane++) {
      let s = Math.max(this.floorS(player), player.s - BEHIND) + rand(0, mean);
      while (s < Math.min(player.s + AHEAD, UP.len - 40)) {
        const v = this.makeVeh(lane);
        if (v) {
          v.s = s;
          v.x = laneTarget(v);
          this.cars.push(v);
        }
        s += Math.max(16, -Math.log(1 - Math.random()) * mean) + (v?.len ?? 4);
      }
    }
    const nBikes = Math.round(level.bikes * (AHEAD + BEHIND) / 1000);
    for (let i = 0; i < nBikes; i++) {
      const v = this.makeBike();
      v.s = rand(Math.max(this.floorS(player), player.s - BEHIND), Math.min(player.s + AHEAD, UP.len - 40));
      this.cars.push(v);
    }
    this.cars.sort((a, b) => a.s - b.s);
    for (const c of this.cars) {
      c.v = this.flowSpeed(c) * rand(0.8, 1);
      c.ps = c.s;
      c.px = c.x;
    }
    // The way down.
    const nOn = Math.round(level.density * 0.6 * 2 * 900 / 1000);
    for (let i = 0; i < Math.min(nOn, 28); i++) {
      const t = this.randomType(i % 4 === 0 ? 0 : 1);
      this.oncoming.push({ s: -1, lane: i % 2, v: rand(35, 60) / 3.6, type: t, color: colorFor(t), m: new THREE.Matrix4(), upS: 0, shown: false });
    }
  }

  private randomType(lane: number): CarType {
    const L = this.level;
    const r = Math.random();
    if (lane === 0 && r < L.lorries) return randomLorryType();
    if (lane === 0 && r < L.lorries + L.buses) return randomBusType();
    return randomCarType();
  }

  private kindOf(t: CarType): VehKind {
    return t.bus ? 'bus' : t.sports ? 'sports' : t.heavy ? 'lorry' : t.bike ? 'bike' : 'car';
  }

  private makeVeh(lane: number, type?: CarType): Veh | null {
    const t = type ?? this.randomType(lane);
    const kind = this.kindOf(t);
    if (!allowedLane(kind, lane)) return null;
    const v = new Veh();
    this.setup(v, t, kind, lane);
    return v;
  }

  private makeBike(): Veh {
    const v = new Veh();
    this.setup(v, randomBikeType(), 'bike', 0);
    v.x = X_LEFT_LINE + rand(-0.2, 0.6);
    return v;
  }

  private setup(v: Veh, t: CarType, kind: VehKind, lane: number, style: DriveStyle = 'normal') {
    const L = this.level;
    v.type = t;
    v.kind = kind;
    v.lane = lane;
    v.style = style;
    v.temper = clamp(L.aggression + rand(-0.3, 0.3), 0, 1);
    const color = colorFor(t);
    v.mesh = kind === 'bike' ? buildBikeMesh(t, color, randomRider()) : kind === 'sports' ? buildSportsCar(color) : buildCarMesh(t, color);
    this.scene?.add(v.mesh.root);
    const kmh = (lo: number, hi: number) => rand(lo, hi) / 3.6;
    switch (kind) {
      case 'lorry':
        v.v0 = kmh(38, 55); v.a = 0.55; v.b = 2.5; v.T = 1.8; v.s0 = 4; break;
      case 'bus':
        v.v0 = kmh(45, 62); v.a = 0.75; v.b = 2.8; v.T = 1.5; v.s0 = 3.5; break;
      case 'bike':
        v.v0 = kmh(40, 65); v.a = 1.8; v.b = 4; v.T = 0.9; v.s0 = 2; break;
      case 'sports':
        v.v0 = kmh(130, 165); v.a = 3.6; v.b = 6; v.T = 0.6; v.s0 = 2; v.temper = Math.max(v.temper, 0.7); break;
      default: {
        const [lo, hi] = L.carKmh;
        const fast = L.fastLaneKmh;
        if (style === 'hogger') v.v0 = kmh(fast - 40, fast - 28);
        else if (lane === FAST_LANE) v.v0 = kmh(fast - 4, fast + 6);
        else v.v0 = kmh(lo, hi);
        v.a = rand(1.3, 2.1);
        v.T = lerp(1.6, 0.8, v.temper);
      }
    }
    v.decideT = rand(0.5, 3);
    v.anger = 0;
  }

  /** Quick enough for the fast lane. */
  fitForFastLane(v: Veh) {
    return v.style !== 'normal' || v.v0 * 3.6 >= this.level.fastLaneKmh - 8;
  }

  private homeLane(v: Veh): number {
    if (v.style !== 'normal') return FAST_LANE;
    return v.v0 * 3.6 >= this.level.fastLaneKmh - 8 ? FAST_LANE : 0;
  }

  /** The speed a vehicle settles at here: its own, slowed by the bends, the hill (heavy vehicles) and the weather. */
  flowSpeed(v: Veh): number {
    let v0 = v.v0;
    const f = frameAt(v.s, this.f);
    if (v.heavy && f.grade > 0.03) v0 *= clamp(1 - (f.grade - 0.03) * 4.5, 0.45, 1);
    v0 = Math.min(v0, paceAt(paceOf(v.raging ? 'sports' : v.kind), v.s + v.v * 0.5));
    if (!v.raging && v.kind !== 'sports') v0 *= this.weather;
    return Math.max(0.5, v0);
  }

  private overlaps(x: number, w: number, o: { x: number; w: number }, bike: boolean) {
    return Math.abs(o.x - x) < (o.w + w) / 2 + (bike ? 0.02 : 0.3);
  }

  /** Nearest thing ahead in v's path (a vehicle or a racer). */
  private leaderOf(v: Veh, i: number, riders: RiderObstacle[], xPath = v.x): { gap: number; v: number; isPlayer: boolean; veh: Veh | null } | null {
    let best: { gap: number; v: number; isPlayer: boolean; veh: Veh | null } | null = null;
    for (let j = i + 1; j < this.cars.length; j++) {
      const o = this.cars[j];
      if (o.s - v.s > 160) break;
      if (!this.overlaps(xPath, v.w, o, v.isBike || o.isBike)) continue;
      best = { gap: o.s - v.s - (o.len + v.len) / 2, v: o.v, isPlayer: false, veh: o };
      break;
    }
    for (let k = 0; k < riders.length; k++) {
      const r = riders[k];
      if (!r.riding || r.s <= v.s || r.s - v.s > 160 || !this.overlaps(xPath, v.w, r, true)) continue;
      const gap = r.s - v.s - (r.len + v.len) / 2;
      if (!best || gap < best.gap) best = { gap, v: r.v, isPlayer: k === 0, veh: null };
    }
    return best;
  }

  /** Gaps ahead and behind in a lane around s (for lane changes), counting the racers. */
  laneGaps(v: Veh, lane: number, riders: RiderObstacle[]) {
    const x = laneX(lane);
    let ahead = 999, aheadV = 99, behind = 999, behindV = 0;
    const consider = (os: number, ox: number, ow: number, olen: number, ov: number) => {
      if (Math.abs(ox - x) > (ow + v.w) / 2 + 0.6) return;
      const d = os - v.s;
      if (d >= 0) {
        const g = d - (olen + v.len) / 2;
        if (g < ahead) { ahead = g; aheadV = ov; }
      } else {
        const g = -d - (olen + v.len) / 2;
        if (g < behind) { behind = g; behindV = ov; }
      }
    };
    for (const o of this.cars) {
      if (o === v || Math.abs(o.s - v.s) > 140) continue;
      consider(o.s, o.x, o.w, o.len, o.v);
    }
    for (const r of riders) if (r.riding && Math.abs(r.s - v.s) < 140) consider(r.s, r.x, r.w, r.len, r.v);
    return { ahead, aheadV, behind, behindV };
  }

  private safeLane(v: Veh, lane: number, riders: RiderObstacle[], brave = 0) {
    const g = this.laneGaps(v, lane, riders);
    const needAhead = Math.max(6, v.v * 0.5) * (1 - brave * 0.6);
    const needBehind = Math.max(5, (g.behindV - v.v) * 2.2 + 4) * (1 - brave * 0.7);
    return g.ahead > needAhead && g.behind > needBehind;
  }

  startLaneChange(v: Veh, lane: number, signalled: boolean, riders: RiderObstacle[]) {
    if (!allowedLane(v.kind, lane) || v.pendingLane >= 0 || lane === v.lane) return false;
    v.flashedAt = v.honkedAt = -99;
    v.punished = false;
    v.punishBits = 0;
    if (!signalled) {
      v.lane = lane;
      v.signal = 0;
      v.pendingLane = -1;
      const p = riders[0];
      if (Math.abs(p.s - v.s) < 45 && Math.abs(p.x - laneX(lane)) < 2.4) this.hooks.noSignalCutIn(v);
      return true;
    }
    v.pendingLane = lane;
    v.signal = lane < v.lane ? 1 : -1;
    v.signalT = rand(1.3, 2.6) * (1 - v.temper * 0.35);
    return true;
  }

  cancelLaneChange(v: Veh) {
    v.pendingLane = -1;
    v.signal = 0;
    v.decideT = rand(5, 9);
  }

  update(dt: number, riders: RiderObstacle[]) {
    this.time += dt;
    const player = riders[0];
    this.hoggerT -= dt;
    if (this.hoggerT <= 0) this.placeHogger(player);
    this.sportsT -= dt;
    if (this.sportsT <= 0) this.placeSportsGroup(player);
    const cars = this.cars;
    for (let i = 1; i < cars.length; i++) {
      const c = cars[i];
      let j = i - 1;
      while (j >= 0 && cars[j].s > c.s) { cars[j + 1] = cars[j]; j--; }
      cars[j + 1] = c;
    }
    for (let i = 0; i < cars.length; i++) this.updateVeh(cars[i], i, dt, riders);
    this.recycle(player);
    this.updateOncoming(dt, player);
  }

  private updateOncoming(dt: number, player: RiderObstacle) {
    const ds = downSFor(player.s);
    for (const o of this.oncoming) {
      if (ds < 0) { o.s = -1; continue; }
      if (o.s < 0 || Math.abs(o.s - ds) > 520) {
        // Back into the window, somewhere it can't be seen arriving.
        o.s = Math.max(0, Math.min(DOWN.len - 5, ds + (o.s < 0 ? rand(-450, 450) : rand(-480, -380))));
      }
      o.s += o.v * dt;
      if (o.s > DOWN.len - 5) o.s = Math.max(0, ds - 450);
      o.upS = player.s - (o.s - ds);
    }
  }

  private updateVeh(v: Veh, i: number, dt: number, riders: RiderObstacle[]) {
    v.ps = v.s;
    v.px = v.x;
    v.pyaw = v.yaw;
    v.honkCd -= dt;
    v.talkCd -= dt;
    v.flashCd -= dt;
    v.flashT = Math.max(0, v.flashT - dt);
    v.brakeTapT = Math.max(0, v.brakeTapT - dt);
    if (v.bubble && (v.bubble.life -= dt) <= 0) v.bubble = null;
    const player = riders[0];

    if (v.raging) this.rage(v, dt, player, riders);
    else if (!v.isBike) this.laneLogic(v, i, dt, riders);

    const v0 = this.flowSpeed(v);
    const lead = this.leaderOf(v, i, riders);
    let acc = v.a * (1 - (v.v / v0) ** 4);
    if (lead) {
      const gap = Math.max(0.1, lead.gap);
      const T = v.raging && lead.isPlayer ? 0.35 : v.T;
      const s0 = v.raging && lead.isPlayer ? 1.2 : v.s0;
      const sStar = s0 + Math.max(0, v.v * T + (v.v * (v.v - lead.v)) / (2 * Math.sqrt(v.a * v.b)));
      const z = sStar / gap;
      if (v.v > v0) acc -= v.a * z * z;
      else acc = z >= 1 ? v.a * (1 - z * z) : acc * (1 - z ** ((2 * v.a) / Math.max(acc, 1e-3)));
      if (lead.isPlayer && !v.raging && gap < 18 && player.v < v0 * 0.75 && v.honkCd <= 0 && chance(0.4 + v.temper * 0.5)) {
        v.honkCd = rand(3, 7) * (1.3 - v.temper);
        this.hooks.honk(v, rand(0.25, 0.6));
        if (v.talkCd <= 0 && chance(TALK.tailgater)) { v.say(pick(TAILGATE_LINES), 'angry'); this.hooks.say(v, v.bubble!.text, 'angry'); }
        if (chance(v.temper)) v.flashT = 0.6;
      }
      if (v.style === 'speeder' && !v.raging && lead.gap < 40 && lead.v < v0 - 3 && v.flashCd <= 0) this.flashAhead(v, lead.veh, player);
    }
    v.acc = clamp(acc, -9, v.a);
    v.v = Math.max(0, v.v + v.acc * dt);
    v.s += v.v * dt;

    v.swerveV += (-v.swerve * 9 - v.swerveV * 4.5) * dt;
    v.swerve += v.swerveV * dt;
    const target = laneTarget(v) + v.swerve;
    const maxLat = v.raging ? 2.6 : v.isBike ? 1 : v.heavy ? 0.9 : v.kind === 'sports' ? 2 : 1.35;
    const want = clamp((target - v.x) * 1.4, -maxLat, maxLat);
    v.vx += (want - v.vx) * Math.min(1, dt * 3);
    v.x += v.vx * dt;
    v.yaw = Math.atan2(v.vx, Math.max(v.v, 4));
    if (v.pendingLane < 0 && v.signal !== 0 && Math.abs(laneTarget(v) - v.x) < 0.35) v.signal = 0;
  }

  /** A sports car on the tail of something slower: flash it (you too), sometimes honk. */
  private flashAhead(v: Veh, ahead: Veh | null, player: RiderObstacle) {
    v.flashCd = rand(1.2, 2.8);
    v.flashT = 0.5;
    v.flashes++;
    const id = ahead?.id ?? -1;
    if (v.flashTarget !== id) { v.flashTarget = id; v.flashRun = 0; }
    v.flashRun++;
    if (v.honkCd <= 0 && chance(0.3)) {
      v.honkCd = rand(3, 6);
      this.hooks.honk(v, rand(0.2, 0.5));
    }
    const near = Math.abs(player.s - v.s) < 60;
    if (ahead) {
      ahead.flashedFromBehindAt = this.time;
      ahead.decideT = Math.min(ahead.decideT, rand(0.4, 1.2));
      if (ahead.style === 'hogger') {
        this.moveOver(ahead);
        if (chance(0.3)) ahead.brakeTapT = 0.7;
        if (near && ahead.talkCd <= 0 && v.talkCd > 0 && chance(TALK.hogger)) { ahead.say(pick(HOGGER_LINES), 'sorry'); this.hooks.say(ahead, ahead.bubble!.text, 'sorry'); return; }
      }
    }
    if (near && v.talkCd <= 0 && chance(TALK.speeder)) { v.say(pick(SPEEDER_LINES), 'angry'); this.hooks.say(v, v.bubble!.text, 'angry'); }
  }

  private laneLogic(v: Veh, i: number, dt: number, riders: RiderObstacle[]) {
    if (v.pendingLane >= 0) {
      v.signalT -= dt;
      if (v.signalT <= 0) {
        const brave = v.temper * this.level.aggression;
        if (this.safeLane(v, v.pendingLane, riders, brave)) {
          v.lane = v.pendingLane;
          v.pendingLane = -1;
        } else if (v.signalT < -5) this.cancelLaneChange(v);
      }
      return;
    }
    v.decideT -= dt;
    if (v.decideT > 0) return;
    v.decideT = v.kind === 'sports' ? rand(0.3, 0.8) : rand(1, 2.5);
    const signalled = v.kind !== 'sports' && !chance(this.level.noSignal * (0.5 + v.temper));
    if (v.style === 'hogger') {
      // Flashed and honked long enough: it gives in, signals and moves over (and stops hogging).
      if (v.giveWayAt >= 0 && this.time >= v.giveWayAt && v.lane > 0) {
        v.style = 'normal';
        v.giveWayAt = -1;
        this.startLaneChange(v, v.lane - 1, true, riders);
        const p = riders[0];
        if (Math.abs(p.s - v.s) < 60 && v.talkCd <= 0 && chance(0.7)) { v.say(pick(HOGGER_GIVE_IN_LINES), 'sorry'); this.hooks.say(v, v.bubble!.text, 'sorry'); }
        return;
      }
      if (v.lane < FAST_LANE && this.safeLane(v, FAST_LANE, riders)) this.startLaneChange(v, FAST_LANE, signalled, riders);
      return;
    }
    // Flashed by something faster behind: move over when there's room.
    if (v.lane > 0 && this.time - v.flashedFromBehindAt < 3 && this.safeLane(v, v.lane - 1, riders)) {
      this.startLaneChange(v, v.lane - 1, signalled, riders);
      v.flashedFromBehindAt = -99;
      return;
    }
    const lead = this.leaderOf(v, i, riders);
    const v0 = this.flowSpeed(v);
    const sports = v.kind === 'sports';
    const waiting = sports && lead && (lead.veh?.pendingLane ?? -1) < 0 && (v.flashTarget !== (lead.veh?.id ?? -1) || v.flashRun < 2);
    const movingOver = sports && lead?.veh && lead.veh.pendingLane >= 0;
    if (lead && !waiting && !movingOver && lead.gap < 55 && lead.v < v0 - 2.5) {
      for (const to of [v.lane + 1, v.lane - 1]) {
        if (!allowedLane(v.kind, to)) continue;
        if (to === FAST_LANE && !this.fitForFastLane(v)) continue;
        const g = this.laneGaps(v, to, riders);
        if (g.ahead > lead.gap + 10 && g.aheadV > lead.v + 1 && this.safeLane(v, to, riders, sports ? 0.6 : 0)) {
          this.startLaneChange(v, to, signalled, riders);
          return;
        }
      }
    }
    // Keep left when it's clear (the fast-lane crowd stays right).
    if (v.lane > this.homeLane(v)) {
      const g = this.laneGaps(v, v.lane - 1, riders);
      if (g.ahead > 30 && this.safeLane(v, v.lane - 1, riders)) this.startLaneChange(v, v.lane - 1, signalled, riders);
    }
  }

  private rage(v: Veh, dt: number, player: RiderObstacle, riders: RiderObstacle[]) {
    v.rageT += dt;
    const ds = player.s - v.s;
    if (ds > ESCAPE_GAP || v.rageT > 40 || !player.riding && v.rageT > 8) {
      const escaped = ds > ESCAPE_GAP;
      v.raging = false;
      v.anger = 0.3;
      v.swerve = 0;
      if (chance(0.7)) { v.say(pick(GIVE_UP_LINES), 'angry'); this.hooks.say(v, v.bubble!.text, 'angry'); }
      this.hooks.rageOver(v, escaped);
      return;
    }
    const cap = v.heavy ? 18 : v.isBike ? 22 : 30;
    v.v0 = clamp(player.v + (ds > 12 ? 8 : 2), 8, cap);
    if (!v.isBike) {
      const want = laneOf(player.x);
      if (want !== v.lane && Math.abs(ds) < 90 && allowedLane(v.kind, want)) {
        if (this.safeLane(v, want, riders.slice(1), 0.8)) { v.lane = want; v.pendingLane = -1; }
      }
      if (Math.abs(ds) < v.len / 2 + 2 && Math.abs(player.x - v.x) < v.w / 2 + 2.4 && Math.abs(v.swerve) < 0.1 && chance(dt * 0.9)) {
        v.swerveV = Math.sign(player.x - v.x) * 3.2;
      }
    }
    if (v.honkCd <= 0) {
      v.honkCd = rand(1.2, 2.8);
      this.hooks.honk(v, rand(0.3, 1.1));
      v.flashT = 0.8;
      if (v.talkCd <= 0 && chance(TALK.raging)) { v.say(pick(RAGE_LINES), 'angry'); this.hooks.say(v, v.bubble!.text, 'angry'); }
    }
  }

  /** A lane hogger turns up in the right lane ahead of you, out of sight: slow, and not moving over for anyone. */
  private placeHogger(player: RiderObstacle) {
    this.hoggerT = this.level.hoggerEvery * rand(0.7, 1.3);
    const lo = player.s + 280, hi = Math.min(player.s + AHEAD - 40, FINISH_S - 200);
    if (hi <= lo) { this.hoggerT = 10; return; }
    if (this.cars.some((c) => c.style === 'hogger' && c.s > player.s - 50 && c.s < player.s + AHEAD)) { this.hoggerT = 10; return; }
    const kmh = (a: number, b: number) => rand(a, b) / 3.6;
    const fast = this.level.fastLaneKmh;
    const pickable = this.cars.filter((c) => c.kind === 'car' && c.lane === FAST_LANE && c.pendingLane < 0 && !c.raging && c.style === 'normal' && c.s > lo && c.s < hi);
    let v = pickable.length ? pick(pickable) : null;
    if (!v) {
      const s = rand(lo, hi);
      if (this.cars.some((o) => Math.abs(o.s - s) < 30 && Math.abs(o.x - laneX(FAST_LANE)) < LANE_W * 0.8)) { this.hoggerT = 4; return; }
      v = this.makeVeh(FAST_LANE, randomCarType());
      if (!v || v.kind !== 'car') { if (v) disposeCarMesh(v.mesh); this.hoggerT = 4; return; }
      v.s = v.ps = s;
      v.x = v.px = laneTarget(v);
      v.v = kmh(fast - 40, fast - 28);
      this.dropFurthestBehind(player);
      this.cars.push(v);
    }
    v.style = 'hogger';
    v.v0 = kmh(fast - 40, fast - 28);
    v.T = lerp(1.6, 1.1, v.temper);
  }

  /** A group of sports cars comes racing up from behind you (they join out of sight, well back). */
  private placeSportsGroup(player: RiderObstacle) {
    this.sportsT = this.level.sportsEvery * rand(0.6, 1.4);
    if (this.cars.some((c) => c.kind === 'sports' && c.s > player.s - BEHIND && c.s < player.s + AHEAD)) return;
    const n = chance(0.5) ? 2 : 3;
    const s0 = player.s - BEHIND + rand(30, 70);
    if (s0 < START_S + 100 || player.s > FINISH_S - 600) { this.sportsT = 8; return; }
    for (let k = 0; k < n; k++) {
      const s = s0 - k * 16;
      const lane = k % 2 ? 0 : FAST_LANE;
      if (this.cars.some((o) => Math.abs(o.s - s) < 18 && Math.abs(o.x - laneX(lane)) < LANE_W * 0.8)) continue;
      const v = new Veh();
      this.setup(v, SPORTS, 'sports', lane, 'speeder');
      v.s = v.ps = s;
      v.x = v.px = laneTarget(v);
      v.v = this.flowSpeed(v) * 0.9;
      this.dropFurthestBehind(player);
      this.cars.push(v);
    }
  }

  private dropFurthestBehind(player: RiderObstacle) {
    let k = -1;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (c.isBike || c.raging || c.kind === 'sports' || c.s > player.s - 120) continue;
      if (k < 0 || c.s < this.cars[k].s) k = i;
    }
    if (k >= 0) { disposeCarMesh(this.cars[k].mesh); this.cars.splice(k, 1); }
  }

  /** Put a vehicle on the road (tests, and the debug panel). */
  spawn(t: CarType, lane: number, s: number, v: number, x?: number, style: DriveStyle = 'normal'): Veh {
    const n = new Veh();
    this.setup(n, t, this.kindOf(t), lane, style);
    n.s = n.ps = s;
    n.x = n.px = x ?? laneTarget(n);
    n.v = v;
    n.v0 = Math.max(v, 1);
    this.cars.push(n);
    return n;
  }

  removeAll() {
    for (const c of this.cars) disposeCarMesh(c.mesh);
    this.cars = [];
  }

  /**
   * Flashed or honked from right behind (by you or a rival). In the right lane it signals left and moves over when
   * there's room ('over'); a lane hogger takes its time about it, a few seconds and the stubborn ones longer ('later').
   * In the left lane there's nowhere to go, so it stays put and you go round on the right ('stay'). Nothing for a bike
   * or a raging driver ('no').
   */
  moveOver(v: Veh): 'over' | 'later' | 'stay' | 'no' {
    if (v.isBike || v.raging) return 'no';
    if (v.lane === 0) return v.pendingLane > 0 ? 'no' : 'stay';
    if (v.style === 'hogger') {
      if (v.giveWayAt < 0) v.giveWayAt = this.time + rand(3, 8) * (0.6 + v.temper * 0.9);
      return 'later';
    }
    if (v.pendingLane < 0) this.startLaneChange(v, v.lane - 1, true, []);
    return v.pendingLane === v.lane - 1 ? 'over' : 'no';
  }

  honkFrom(v: Veh, duration: number) {
    this.hooks.honk(v, duration);
  }

  enrage(v: Veh) {
    if (v.raging || this.ragingCount >= MAX_RAGING) { v.anger = Math.min(v.anger, 0.95); return false; }
    v.raging = true;
    v.rageT = 0;
    v.pendingLane = -1;
    v.signal = 0;
    v.honkCd = 0;
    return true;
  }

  private recycle(player: RiderObstacle) {
    const floor = this.floorS(player);
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      const behind = c.s < player.s - BEHIND && !c.raging;
      const ahead = c.s > player.s + AHEAD + 160 || c.s > LEAVE_S;
      if (!behind && !ahead) continue;
      const toAhead = behind;
      const bike = c.isBike;
      let placed = false;
      for (let tries = 0; tries < 6; tries++) {
        const lane = bike ? 0 : Math.floor(Math.random() * LANES);
        const s = toAhead ? player.s + AHEAD - rand(0, 160) : player.s - BEHIND + rand(10, 70);
        if (s > UP.len - 30 || s < floor) continue;
        const t = bike ? randomBikeType() : this.randomType(lane);
        const kind = this.kindOf(t);
        if (!allowedLane(kind, lane)) continue;
        const x = bike ? X_LEFT_LINE + rand(-0.2, 0.6) : laneX(lane);
        let clear = true;
        for (const o of this.cars) {
          if (o !== c && Math.abs(o.s - s) < (o.len + t.length) / 2 + 14 && Math.abs(o.x - x) < LANE_W * 0.8) { clear = false; break; }
        }
        if (!clear) continue;
        disposeCarMesh(c.mesh);
        const n = new Veh();
        this.setup(n, t, kind, lane);
        n.s = n.ps = s;
        n.x = n.px = bike ? x : laneTarget(n);
        n.v = this.flowSpeed(n) * (toAhead ? rand(0.85, 1) : rand(1, 1.1));
        this.cars[i] = n;
        placed = true;
        break;
      }
      // Past the top with nowhere to go: just take it off the road.
      if (!placed && c.s > LEAVE_S) { disposeCarMesh(c.mesh); this.cars.splice(i, 1); i--; }
    }
  }

  /**
   * Positions, lean, lights and wheels for drawing, and the soft shadow under each (only the ones near enough to
   * see: `near` m from you, at `aroundS`).
   */
  sync(alpha: number, time: number, aroundS: number, near: number, shadows: ContactShadows) {
    const blink = Math.floor(time * 2.6) % 2 === 0;
    const you = worldAt(aroundS, 0, this.p), youX = you.x, youZ = you.z;
    for (const c of this.cars) {
      const s = lerp(c.ps, c.s, alpha), x = lerp(c.px, c.x, alpha);
      const p = worldAt(s, x, this.p), d = Math.hypot(p.x - youX, p.z - youZ), m = c.mesh;
      m.root.visible = d < near;
      if (!m.root.visible) continue;
      const f = frameAt(s, this.f), heavy = c.heavy ? 1.6 : 1;
      m.root.position.set(p.x, p.y, p.z);
      // (A bike leans into the bends as well as when it changes line.)
      m.root.rotation.set(-Math.atan(f.grade), f.h + lerp(c.pyaw, c.yaw, alpha), c.isBike ? -c.vx * 0.12 - Math.atan((c.v * c.v * f.k) / 9.81) : 0, 'YXZ');
      m.root.updateMatrix();
      setCarDetail(m, d);
      const flash = c.flashT > 0;
      setLights(m, {
        head: flash && Math.floor(time * 12) % 2 === 0 ? 4 : 0.25,
        flashing: flash,
        brake: Traffic.braking(c),
        left: blink && c.signal === 1,
        right: blink && c.signal === -1,
      });
      m.mat.wheels((s / c.type.wheelR) % (Math.PI * 2), clamp(c.yaw * 1.5 + f.k * c.len * 0.6, -0.45, 0.45));
      if (!c.isBike) {
        // The body on its springs: nose down as it brakes, over to the outside of a bend.
        const sway = m.mat.u.uSway.value;
        m.mat.sway(lerp(sway.x, clamp(-c.acc * 0.006, -0.012, 0.024), 0.12), lerp(sway.y, clamp(c.v * c.v * f.k * 0.009 * heavy, -0.05, 0.05), 0.12));
      }
      shadows.put(m.root.matrix, c.type);
    }
    this.others.begin();
    for (const o of this.oncoming) {
      o.shown = false;
      if (o.s < 0) continue;
      DOWN.frame(o.s, this.f);
      const p = downWorldAt(o.s, laneX(o.lane), this.p), d = Math.hypot(p.x - youX, p.z - youZ);
      if (d > near) continue;
      o.shown = true;
      o.m.compose(this.at.set(p.x, p.y, p.z), this.q.setFromEuler(this.e.set(-Math.atan(this.f.grade), this.f.h, 0)), ONE);
      this.others.put(o.type, o.color, o.m, d);
      shadows.put(o.m, o.type);
    }
    this.others.mat.wheels((time * 40) % (Math.PI * 2));
    this.others.end();
  }

  static braking(c: Veh) { return c.acc < -1.2 || c.v < 0.5 || c.brakeTapT > 0; }

  roofOf(c: Veh, out: { x: number; y: number; z: number }) {
    const p = worldAt(c.s, c.x, out);
    out.y = p.y + carHeight(c.type) + 0.5;
    return out;
  }
}
