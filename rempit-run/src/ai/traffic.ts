import * as THREE from 'three';
import { chance, clamp, lerp, pick, rand } from '../core/math.ts';
import {
  FINISH_S, LANES, LANE_W, START_PLAZA_S, X_OUT, boothX, frameAt, laneOf, laneX, plazaAt, worldAt, type Frame,
} from '../route/route.ts';
import {
  carHeight, colorFor, randomBikeType, randomBusType, randomCarType, randomLorryType, randomSpeederType, type CarType,
} from '../vehicle/carTypes.ts';
import {
  ContactShadows, VEHICLE_NIGHT, VehicleInstances, buildBikeMesh, buildCarMesh, disposeCarMesh, setCarDetail, setLights, setStreetLight, type CarMesh,
} from '../vehicle/carMesh.ts';
import { randomRider } from '../vehicle/people.ts';
import { vehicleGeo, type LampSpots } from '../vehicle/vehicleGeo.ts';
import { streetLight } from '../world/streetLights.ts';
import type { LevelDef } from '../game/levels.ts';
import { GIVE_UP_LINES, HOGGER_LINES, RAGE_LINES, SPEEDER_LINES, TAILGATE_LINES, TALK } from '../game/lines.ts';

// Highway traffic in road coordinates (s along, x across; see route.ts).
//
// Every vehicle follows whatever is ahead of it in its path (the Intelligent
// Driver Model, in its "improved" form: keeps a time gap, brakes harder the
// faster it closes in, and with room ahead holds its own speed rather than
// hanging back) and
// changes lanes when stuck behind something slower. Most lane changes are
// signalled first (indicator on for 1-2.5 s), and that moment is when you can
// flash and honk them back out of it; some drivers never signal at all.
//
// The fast lane is the right one, by the median (Malaysia drives on the left).
// Most cars in it cruise at about 120; speeders come up much faster, sit on the
// tail of whatever is slower and flash it until it moves over, and now and then
// a lane hogger sits in it well under the speed and never moves over, so the
// traffic queues behind it and undertakes on the left.
//
// Annoy a driver enough (mirror, kick, shouting, flash + honk) and they start
// raging: they chase you, sit on your tail, honk, flash and swerve at you to box
// you in, until you get 150 m clear or they give up.
//
// Traffic lives in a window around you: a vehicle that falls far behind is
// recycled to somewhere up ahead, out of sight, as a new vehicle (and the other
// way round if you stop).

export type VehKind = 'car' | 'lorry' | 'bus' | 'tanker' | 'bike';
/** How a car drives: most are normal; speeders and lane hoggers live in the fast lane. */
export type DriveStyle = 'normal' | 'speeder' | 'hogger';

/** Traffic window around the player (m). */
export const BEHIND = 220;
export const AHEAD = 720;
/** At most this many raging drivers at once. */
export const MAX_RAGING = 3;
/** Get this far ahead of a raging driver and you've lost them (m). */
export const ESCAPE_GAP = 150;
/** How fast a raging driver can push its car (m/s): a kompak tops out well before a big bike. */
const RAGE_TOP: Record<string, number> = { kompak: 33, hatch: 38, sedan: 41, mpv: 36, suv: 40, alphard: 39, taxi: 38, keivan: 31, pickup: 37, van: 34 };

/** You, as traffic sees you. */
export interface PlayerObstacle {
  s: number;
  x: number;
  v: number;
  w: number;
  len: number;
  /** On the bike (not lying on the road). */
  riding: boolean;
}

export interface TrafficHooks {
  honk(v: Veh, duration: number): void;
  say(v: Veh, text: string, kind: 'angry' | 'sorry'): void;
  /** A raging driver gave up the chase: escaped (you got away) or calmed down. */
  rageOver(v: Veh, escaped: boolean): void;
  /** A vehicle near you changed lanes without signalling. */
  noSignalCutIn(v: Veh): void;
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
  /** Preferred speed (m/s). */
  v0 = 30;
  /** IDM: max acceleration, comfortable braking, time gap, minimum gap. */
  a = 1.6;
  b = 3.5;
  T = 1.3;
  s0 = 2.5;
  /** The lane it's in, or moving into. */
  lane = 0;
  /** Toll booth it heads for at a plaza. */
  booth = 0;
  /** Its own temper, 0..1. */
  temper = 0;
  style: DriveStyle = 'normal';
  /** When something faster behind it last flashed it (traffic time), and the flasher's own cooldown and count. */
  flashedFromBehindAt = -99;
  flashCd = 0;
  flashes = 0;
  /** What a speeder is flashing (vehicle id, -1 = you) and how many times in a row. */
  flashTarget = 0;
  flashRun = 0;
  /** Brake lights tapped (a hogger's answer to being flashed), seconds left. */
  brakeTapT = 0;
  /** Sideways offset on top of the lane (a swerve after a kick, or at you when raging). */
  swerve = 0;
  swerveV = 0;
  /** Sideways speed last step (for the yaw). */
  vx = 0;
  acc = 0;
  /** Indicator: +1 left, -1 right, 0 off. */
  signal = 0;
  signalT = 0;
  /** The lane it's signalling to move into (-1 = none). */
  pendingLane = -1;
  /** Seconds until it next thinks about changing lanes. */
  decideT = 0;
  /** When you last flashed / honked it during this signal (game time), and whether you've cashed it in. */
  flashedAt = -99;
  honkedAt = -99;
  punished = false;
  /** Points already given for this signal: 1 = flash, 2 = honk. */
  punishBits = 0;
  anger = 0;
  raging = false;
  rageT = 0;
  honkCd = 0;
  /** Headlights flashing at you (s left). */
  flashT = 0;
  mirrorsGone = [false, false];
  kicks = 0;
  shouts = 0;
  /** Already counted as a near miss / mirror clip on this pass. */
  nearMissed = false;
  bubble: { text: string; kind: 'angry' | 'sorry'; life: number } | null = null;
  talkCd = 0;
  /** For interpolation. */
  ps = 0;
  px = 0;
  pyaw = 0;
  yaw = 0;
  /** How it sits on its springs (rad): nose down under braking, leaning over in a lane change. */
  dive = 0;
  roll = 0;

  get len() { return this.type.length; }
  get w() { return this.type.width; }
  get heavy() { return !!this.type.heavy; }
  get isBike() { return this.kind === 'bike'; }

  say(text: string, kind: 'angry' | 'sorry', life = 2.6) {
    this.bubble = { text, kind, life };
    this.talkCd = 3;
  }
}

/** A vehicle on the other carriageway: no interaction, drawn all together (VehicleInstances). */
export interface Oncoming {
  s: number;
  lane: number;
  v: number;
  type: CarType;
  color: number;
  /** Where it is this frame. */
  m: THREE.Matrix4;
  spots: LampSpots;
}

/** Lanes a kind of vehicle may use (heavy vehicles, buses too, keep out of the fast lane, as the law says). */
const allowedLane = (kind: VehKind, lane: number) => lane >= 0 && lane < LANES && (kind === 'lorry' || kind === 'tanker' || kind === 'bus' ? lane <= 1 : true);
/** The fast lane (by the median). */
export const FAST_LANE = LANES - 1;

/** Booths each lane fans out to at a plaza (lane 2 by the median gets the first three). */
const boothFor = (lane: number) => (LANES - 1 - lane) * 3 + Math.floor(Math.random() * 3);

/** Where a vehicle wants to be across the road: its lane, fanned out to its booth at a plaza; bikes hug the left edge. */
function laneTarget(v: Veh): number {
  if (v.isBike) return v.x; // bikes keep their own line (set when placed)
  const p = plazaAt(v.s);
  const base = laneX(v.lane);
  return p > 0 ? lerp(base, boothX(v.booth), p) : base;
}

export class Traffic {
  cars: Veh[] = [];
  private scene: THREE.Object3D | null;
  private hooks: TrafficHooks;
  level!: LevelDef;
  time = 0;
  night = false;
  /** The lane closed by road works at s, or -1. Set by the game. */
  closedLane: (s: number) => number = () => -1;
  private f: Frame = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
  private p = { x: 0, y: 0, z: 0 };
  /** Seconds until the next lane hogger turns up ahead of you, and the next speeder comes up behind you. */
  hoggerT = 0;
  speederT = 0;
  /** The other carriageway. */
  readonly oncoming: Oncoming[] = [];
  private others = new VehicleInstances(true);
  /** The dark patch on the road under every vehicle. */
  private shadows = new ContactShadows();
  /** Indicators are in the lit half of their blink. */
  blink = false;
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private q = new THREE.Quaternion();
  private v3 = new THREE.Vector3();
  private v4 = new THREE.Vector3();
  private inv = new THREE.Matrix4();
  private one = new THREE.Vector3(1, 1, 1);

  constructor(scene: THREE.Object3D | null, hooks: TrafficHooks) {
    this.scene = scene;
    this.hooks = hooks;
    scene?.add(this.others.group, this.shadows.mesh);
  }

  clear() {
    for (const c of this.cars) disposeCarMesh(c.mesh);
    this.cars = [];
    this.oncoming.length = 0;
  }

  get ragingCount() { return this.cars.reduce((n, c) => n + (c.raging ? 1 : 0), 0); }

  /** Fill the road around the player for a new run. */
  reset(level: LevelDef, player: PlayerObstacle, night: boolean) {
    this.clear();
    this.level = level;
    this.night = night;
    this.hoggerT = level.hoggerEvery * rand(0.3, 0.6);
    this.speederT = rand(4, 10);
    // Lay vehicles out lane by lane with random gaps, around the player.
    const mean = 1000 / level.density;
    for (let lane = 0; lane < LANES; lane++) {
      let s = Math.max(START_PLAZA_S + 60, player.s - BEHIND) + rand(0, mean);
      while (s < player.s + AHEAD) {
        const v = this.makeVeh(lane);
        if (v) {
          v.s = s;
          v.x = laneTarget(v);
          this.cars.push(v);
        }
        s += Math.max(14, -Math.log(1 - Math.random()) * mean) + (v?.len ?? 4);
      }
    }
    // Riders on the left edge.
    const nBikes = Math.round(level.density * level.bikes * 3 * (AHEAD + BEHIND) / 1000);
    for (let i = 0; i < nBikes; i++) {
      const v = this.makeBike();
      v.s = rand(Math.max(START_PLAZA_S + 60, player.s - BEHIND), player.s + AHEAD);
      this.cars.push(v);
    }
    // Start everyone at a speed that fits the gap ahead.
    this.cars.sort((a, b) => a.s - b.s);
    for (const c of this.cars) {
      c.v = this.flowSpeed(c) * rand(0.8, 1);
      c.ps = c.s;
      c.px = c.x;
    }
    // The other carriageway.
    const nOn = Math.round(level.density * 0.7 * 3 * (AHEAD + 300) / 1000);
    for (let i = 0; i < Math.min(nOn, 48); i++) {
      const lane = i % LANES;
      const t = this.randomType(lane);
      this.oncoming.push({
        s: player.s + rand(-300, AHEAD), lane, v: (t.heavy ? rand(75, 95) : rand(90, 120)) / 3.6 * (level.jam > 0 ? 1.1 : 1),
        type: t, color: colorFor(t), m: new THREE.Matrix4(), spots: vehicleGeo(t).spots,
      });
    }
  }

  private randomType(lane: number): CarType {
    const L = this.level;
    const r = Math.random();
    if (r < L.lorries && lane <= 1) return randomLorryType();
    if (r < L.lorries + L.buses && lane <= 1) return randomBusType();
    return randomCarType();
  }

  private kindOf(t: CarType): VehKind {
    return t.bus ? 'bus' : t.tank ? 'tanker' : t.heavy ? 'lorry' : t.bike ? 'bike' : 'car';
  }

  /** A new vehicle for a lane (with its mesh), or null if that lane can't take what was rolled. */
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
    // Along the edge of the slow lane or in the emergency lane.
    v.x = X_OUT + rand(-0.4, 1.6);
    return v;
  }

  /** Fit a vehicle out: type, temper, speed (by its lane and style). */
  private setup(v: Veh, t: CarType, kind: VehKind, lane: number, style: DriveStyle = 'normal') {
    const L = this.level;
    v.type = t;
    v.kind = kind;
    v.lane = lane;
    v.booth = boothFor(lane);
    v.temper = clamp(L.aggression + rand(-0.3, 0.3), 0, 1);
    v.mesh = kind === 'bike' ? buildBikeMesh(t, colorFor(t), randomRider()) : buildCarMesh(t, colorFor(t));
    this.scene?.add(v.mesh.root);
    const kmh = (lo: number, hi: number) => rand(lo, hi) / 3.6;
    switch (kind) {
      case 'lorry':
      case 'tanker':
        v.v0 = kmh(72, 92); v.a = 0.6; v.b = 2.5; v.T = 1.7; v.s0 = 4; break;
      case 'bus':
        v.v0 = kmh(88, 115); v.a = 0.8; v.b = 3; v.T = 1.3; v.s0 = 3.5; break;
      case 'bike':
        v.v0 = kmh(70, 100); v.a = 2.2; v.b = 4; v.T = 0.9; v.s0 = 2; break;
      default: {
        // The fast lane: most cruise at about the fast-lane speed, a few go much
        // faster (speeders) and the odd one sits well under it (a lane hogger).
        // The slow lane takes the lower half of the level's range, the middle lane the upper half.
        const [lo, hi] = L.carKmh;
        const fast = L.fastLaneKmh;
        v.style = style;
        const mid = (lo + hi) / 2;
        if (style === 'speeder') v.v0 = kmh(fast + 20, fast + 50);
        else if (style === 'hogger') v.v0 = kmh(fast - 25, fast - 12);
        else if (lane === FAST_LANE) v.v0 = kmh(fast, fast + 6); // settles a few km/h under this with traffic ahead
        else v.v0 = lane === 0 ? kmh(lo, mid) : kmh(mid, hi);
        if (style === 'speeder') v.temper = Math.max(v.temper, 0.6);
        v.a = style === 'speeder' ? rand(2.2, 3) : rand(1.4, 2.3);
        v.T = style === 'speeder' ? rand(0.5, 0.75) : lerp(1.6, 0.7, v.temper);
      }
    }
    if (L.jam > 0 && kind !== 'bike') v.v0 = Math.min(v.v0, kmh(L.carKmh[0], L.carKmh[1]));
    v.decideT = rand(0.5, 3);
    v.anger = 0;
  }

  /** Quick enough for the fast lane (in a jam every lane crawls, so anyone is). */
  fitForFastLane(v: Veh) {
    return v.style !== 'normal' || this.level.jam > 0 || v.v0 * 3.6 >= this.level.fastLaneKmh - 6;
  }

  /** The lane a car's speed belongs in: it keeps left down to this one when the road is clear. */
  private homeLane(v: Veh): number {
    if (v.style !== 'normal') return FAST_LANE;
    const [lo, hi] = this.level.carKmh;
    const kmh = v.v0 * 3.6;
    return kmh >= this.level.fastLaneKmh - 6 ? FAST_LANE : kmh >= (lo + hi) / 2 ? 1 : 0;
  }

  /** The speed a vehicle settles at here (its preference, slowed by the jam waves and the plazas). */
  flowSpeed(v: Veh): number {
    let v0 = v.v0;
    if (v.raging) return v0;
    const L = this.level;
    if (L.jam > 0 && v.kind !== 'bike') {
      // Stop-go waves rolling back through the traffic.
      const wave = 0.5 + 0.75 * Math.sin(v.s / 170 - this.time * 0.32) + 0.25 * Math.sin(v.s / 61 + this.time * 0.11);
      v0 *= clamp(lerp(1, wave, L.jam), 0.04, 1);
    }
    // Slow down for the booths at the finish, speed up away from the start plaza.
    const toBooth = FINISH_S - v.s;
    if (toBooth > -20 && toBooth < 220) v0 = Math.min(v0, lerp(3.5, v0, clamp((toBooth - 15) / 200, 0, 1)));
    const fromStart = v.s - START_PLAZA_S;
    if (fromStart > -30 && fromStart < 180) v0 = Math.min(v0, lerp(7, v0, clamp(fromStart / 180, 0, 1)));
    return Math.max(0.5, v0);
  }

  /** Is the lateral space at x (width w) taken by o? */
  private overlaps(x: number, w: number, o: { x: number; w: number }, bike: boolean) {
    return Math.abs(o.x - x) < (o.w + w) / 2 + (bike ? 0.02 : 0.3);
  }

  /** Nearest thing ahead in v's path (a vehicle or you): gap (m) and its speed. */
  private leaderOf(v: Veh, i: number, player: PlayerObstacle, xPath = v.x): { gap: number; v: number; isPlayer: boolean; veh: Veh | null } | null {
    let best: { gap: number; v: number; isPlayer: boolean; veh: Veh | null } | null = null;
    for (let j = i + 1; j < this.cars.length; j++) {
      const o = this.cars[j];
      if (o.s - v.s > 160) break;
      if (!this.overlaps(xPath, v.w, o, v.isBike || o.isBike)) continue;
      best = { gap: o.s - v.s - (o.len + v.len) / 2, v: o.v, isPlayer: false, veh: o };
      break;
    }
    if (player.riding && player.s > v.s && player.s - v.s < 160 && this.overlaps(xPath, v.w, player, true)) {
      const gap = player.s - v.s - (player.len + v.len) / 2;
      if (!best || gap < best.gap) best = { gap, v: player.v, isPlayer: true, veh: null };
    }
    return best;
  }

  /** Gaps ahead and behind in a lane around s (for lane changes): includes you when you're in that lane. */
  laneGaps(v: Veh, lane: number, player: PlayerObstacle) {
    const x = laneX(lane);
    let ahead = 999, aheadV = 99, behind = 999, behindV = 0, playerBehind = false;
    const consider = (os: number, ox: number, ow: number, olen: number, ov: number, isPlayer: boolean) => {
      if (Math.abs(ox - x) > (ow + v.w) / 2 + 0.6) return;
      const d = os - v.s;
      if (d >= 0) {
        const g = d - (olen + v.len) / 2;
        if (g < ahead) { ahead = g; aheadV = ov; }
      } else {
        const g = -d - (olen + v.len) / 2;
        if (g < behind) { behind = g; behindV = ov; playerBehind = isPlayer; }
      }
    };
    for (const o of this.cars) {
      if (o === v || Math.abs(o.s - v.s) > 140) continue;
      consider(o.s, o.x, o.w, o.len, o.v, false);
    }
    if (player.riding) consider(player.s, player.x, player.w, player.len, player.v, true);
    return { ahead, aheadV, behind, behindV, playerBehind };
  }

  /** Safe to move into `lane` now? */
  private safeLane(v: Veh, lane: number, player: PlayerObstacle, brave = 0) {
    const g = this.laneGaps(v, lane, player);
    const needAhead = Math.max(6, v.v * 0.5) * (1 - brave * 0.6);
    const needBehind = Math.max(5, (g.behindV - v.v) * 2.2 + 4) * (1 - brave * 0.7);
    return g.ahead > needAhead && g.behind > needBehind;
  }

  /** Put the indicator on to move into `lane` (or go straight there, unsignalled). */
  startLaneChange(v: Veh, lane: number, signalled: boolean, player: PlayerObstacle) {
    if (!allowedLane(v.kind, lane) || v.pendingLane >= 0 || lane === v.lane) return false;
    v.flashedAt = v.honkedAt = -99;
    v.punished = false;
    v.punishBits = 0;
    if (!signalled) {
      v.lane = lane;
      v.booth = boothFor(lane);
      v.signal = 0;
      v.pendingLane = -1;
      if (Math.abs(player.s - v.s) < 45 && Math.abs(player.x - laneX(lane)) < 2.4) this.hooks.noSignalCutIn(v);
      return true;
    }
    v.pendingLane = lane;
    v.signal = lane < v.lane ? 1 : -1; // lower lane number = further left
    v.signalT = rand(1.3, 2.6) * (1 - v.temper * 0.35);
    return true;
  }

  /** You flashed and honked it out of its lane change: it gives up (and sulks). */
  cancelLaneChange(v: Veh) {
    v.pendingLane = -1;
    v.signal = 0;
    v.decideT = rand(5, 9);
  }

  update(dt: number, player: PlayerObstacle) {
    this.time += dt;
    this.hoggerT -= dt;
    if (this.hoggerT <= 0) this.placeHogger(player);
    this.speederT -= dt;
    if (this.speederT <= 0) this.placeSpeeder(player);
    const cars = this.cars;
    // Keep the list sorted by s (it nearly always is already).
    for (let i = 1; i < cars.length; i++) {
      const c = cars[i];
      let j = i - 1;
      while (j >= 0 && cars[j].s > c.s) { cars[j + 1] = cars[j]; j--; }
      cars[j + 1] = c;
    }
    for (let i = 0; i < cars.length; i++) this.updateVeh(cars[i], i, dt, player);
    this.recycle(player);
    for (const o of this.oncoming) {
      o.s -= o.v * dt;
      if (o.s < player.s - 300) o.s = player.s + AHEAD + rand(0, 200);
      if (o.s > player.s + AHEAD + 300) o.s = player.s - 200;
    }
  }

  private updateVeh(v: Veh, i: number, dt: number, player: PlayerObstacle) {
    v.ps = v.s;
    v.px = v.x;
    v.pyaw = v.yaw;
    v.honkCd -= dt;
    v.talkCd -= dt;
    v.flashCd -= dt;
    v.flashT = Math.max(0, v.flashT - dt);
    v.brakeTapT = Math.max(0, v.brakeTapT - dt);
    if (v.bubble && (v.bubble.life -= dt) <= 0) v.bubble = null;

    if (v.raging) this.rage(v, dt, player);
    else if (!v.isBike) this.laneLogic(v, i, dt, player);

    // Follow what's ahead (IDM).
    const v0 = this.flowSpeed(v);
    const lead = this.leaderOf(v, i, player);
    let acc = v.a * (1 - (v.v / v0) ** 4);
    if (lead) {
      const gap = Math.max(0.1, lead.gap);
      const T = v.raging && lead.isPlayer ? 0.35 : v.T;
      const s0 = v.raging && lead.isPlayer ? 1.2 : v.s0;
      const sStar = s0 + Math.max(0, v.v * T + (v.v * (v.v - lead.v)) / (2 * Math.sqrt(v.a * v.b)));
      const z = sStar / gap;
      if (v.v > v0) acc -= v.a * z * z;
      // Improved IDM: closer than it wants to be, brake; further, keep (nearly) its own speed.
      // (The plain IDM eases off long before that, so a whole lane settles well under its speed.)
      else acc = z >= 1 ? v.a * (1 - z * z) : acc * (1 - z ** ((2 * v.a) / Math.max(acc, 1e-3)));
      // Stuck behind you while you dawdle: toot, and the impatient ones say something.
      if (lead.isPlayer && !v.raging && gap < 18 && player.v < v0 * 0.75 && v.honkCd <= 0 && chance(0.4 + v.temper * 0.5)) {
        v.honkCd = rand(3, 7) * (1.3 - v.temper);
        this.hooks.honk(v, rand(0.25, 0.6));
        if (v.talkCd <= 0 && chance(TALK.tailgater)) { v.say(pick(TAILGATE_LINES), 'angry'); this.hooks.say(v, v.bubble!.text, 'angry'); }
        if (chance(v.temper)) v.flashT = 0.6;
      }
      if (v.style === 'speeder' && !v.raging && v.lane === FAST_LANE && lead.gap < 40 && lead.v < v0 - 3 && v.flashCd <= 0) this.flashAhead(v, lead.veh, player);
    }
    v.acc = clamp(acc, -9, v.a);
    v.v = Math.max(0, v.v + v.acc * dt);
    v.s += v.v * dt;

    // Sideways: glide toward the lane (or booth), plus any swerve.
    v.swerveV += (-v.swerve * 9 - v.swerveV * 4.5) * dt;
    v.swerve += v.swerveV * dt;
    const target = laneTarget(v) + v.swerve;
    const maxLat = v.raging ? 2.6 : v.isBike ? 1 : v.heavy ? 0.9 : 1.35;
    const want = clamp((target - v.x) * 1.4, -maxLat, maxLat);
    v.vx += (want - v.vx) * Math.min(1, dt * 3);
    v.x += v.vx * dt;
    v.yaw = Math.atan2(v.vx, Math.max(v.v, 4));
    // On its springs: nose down on the brakes, tail down pulling away, over to the outside as it swings across.
    const soft = v.heavy ? 0.45 : 1;
    v.dive += (clamp(-v.acc * 0.0075, -0.018, 0.05) * soft - v.dive) * Math.min(1, dt * 5);
    v.roll += (clamp((want - v.vx) * 0.045, -0.05, 0.05) - v.roll) * Math.min(1, dt * 6);
    // Indicator goes off once it's arrived.
    if (v.pendingLane < 0 && v.signal !== 0 && Math.abs(laneTarget(v) - v.x) < 0.35) v.signal = 0;
  }

  /** A speeder on the tail of something slower in the fast lane: flash it (you too, if it's you), sometimes honk. */
  private flashAhead(v: Veh, ahead: Veh | null, player: PlayerObstacle) {
    v.flashCd = rand(1.2, 2.8);
    v.flashT = 0.5;
    v.flashes++;
    const id = ahead?.id ?? -1;
    if (v.flashTarget !== id) { v.flashTarget = id; v.flashRun = 0; }
    v.flashRun++;
    if (v.honkCd <= 0 && chance(0.25)) {
      v.honkCd = rand(3, 6);
      this.hooks.honk(v, rand(0.2, 0.5));
    }
    const near = Math.abs(player.s - v.s) < 60;
    if (ahead) {
      ahead.flashedFromBehindAt = this.time;
      ahead.decideT = Math.min(ahead.decideT, rand(0.4, 1.2)); // notices, and thinks about moving over
      if (ahead.style === 'hogger') {
        // Doesn't budge. Taps the brakes at you, or answers back.
        if (chance(0.3)) ahead.brakeTapT = 0.7;
        if (near && ahead.talkCd <= 0 && v.talkCd > 0 && chance(TALK.hogger)) { ahead.say(pick(HOGGER_LINES), 'sorry'); this.hooks.say(ahead, ahead.bubble!.text, 'sorry'); return; }
      }
    }
    if (near && v.talkCd <= 0 && chance(TALK.speeder)) { v.say(pick(SPEEDER_LINES), 'angry'); this.hooks.say(v, v.bubble!.text, 'angry'); }
  }

  private laneLogic(v: Veh, i: number, dt: number, player: PlayerObstacle) {
    // Signalling: wait, then go when there's room (or barge in if it's that kind of driver).
    if (v.pendingLane >= 0) {
      v.signalT -= dt;
      if (v.signalT <= 0) {
        const brave = v.temper * this.level.aggression;
        if (this.safeLane(v, v.pendingLane, player, brave)) {
          v.lane = v.pendingLane;
          v.booth = boothFor(v.lane);
          v.pendingLane = -1;
        } else if (v.signalT < -5) this.cancelLaneChange(v);
      }
      return;
    }
    if (plazaAt(v.s) > 0.3) return; // no lane changes in the plaza fan
    v.decideT -= dt;
    if (v.decideT > 0) return;
    v.decideT = rand(1, 2.5);
    const L = this.level;
    const signalled = !chance(L.noSignal * (0.5 + v.temper));
    // Road works ahead: everyone in the closed lane has to get out.
    const closed = this.closedLane(v.s + 220);
    if (closed === v.lane) {
      const to = v.lane === 0 ? 1 : v.lane === 2 ? 1 : chance(0.5) ? 0 : 2;
      if (this.safeLane(v, to, player, 0.5)) this.startLaneChange(v, to, signalled, player);
      v.decideT = 0.6;
      return;
    }
    // A lane hogger stays put, whatever is behind it (and goes back to the fast lane after road works).
    if (v.style === 'hogger') {
      if (v.lane < FAST_LANE && closed !== FAST_LANE && this.closedLane(v.s) !== FAST_LANE && this.safeLane(v, v.lane + 1, player)) this.startLaneChange(v, v.lane + 1, signalled, player);
      return;
    }
    // Flashed by something faster behind: move over when there's room.
    if (v.lane > 0 && this.time - v.flashedFromBehindAt < 3 && closed !== v.lane - 1 && this.safeLane(v, v.lane - 1, player)) {
      this.startLaneChange(v, v.lane - 1, signalled, player);
      v.flashedFromBehindAt = -99;
      return;
    }
    const lead = this.leaderOf(v, i, player);
    const v0 = this.flowSpeed(v);
    // A speeder flashes first and gives the car in front the chance to move over;
    // it only undertakes once that's clearly not happening (a hogger, or no room).
    const waiting = v.style === 'speeder' && lead && (lead.veh?.pendingLane ?? -1) < 0 &&
      (v.flashTarget !== (lead.veh?.id ?? -1) || v.flashRun < 3);
    const movingOver = v.style === 'speeder' && lead?.veh && lead.veh.pendingLane >= 0;
    // Stuck behind something slower: try to the right, then (this is Malaysia) the left.
    // Only a car that can keep up with the fast lane pulls out into it.
    if (lead && !waiting && !movingOver && lead.gap < 55 && lead.v < v0 - 2.5) {
      for (const to of [v.lane + 1, v.lane - 1]) {
        if (!allowedLane(v.kind, to) || closed === to) continue;
        if (to === FAST_LANE && !this.fitForFastLane(v)) continue;
        const g = this.laneGaps(v, to, player);
        if (g.ahead > lead.gap + 10 && g.aheadV > lead.v + 1 && this.safeLane(v, to, player)) {
          this.startLaneChange(v, to, signalled, player);
          return;
        }
      }
    }
    // Keep left when it's clear, down to the lane that suits its speed (fast-lane
    // cruisers stay in the fast lane). Out of the fast lane as soon as there's room.
    const fromFast = v.lane === FAST_LANE;
    if (v.lane > this.homeLane(v) && closed !== v.lane - 1 && (fromFast || chance(0.45))) {
      const g = this.laneGaps(v, v.lane - 1, player);
      if (g.ahead > (fromFast ? 30 : 55) && this.safeLane(v, v.lane - 1, player)) this.startLaneChange(v, v.lane - 1, signalled, player);
    }
  }

  /** Raging: chase you, sit on your tail, swerve at you, honk and flash. */
  private rage(v: Veh, dt: number, player: PlayerObstacle) {
    v.rageT += dt;
    const ds = player.s - v.s;
    if (ds > ESCAPE_GAP || v.rageT > 45 || !player.riding && v.rageT > 8) {
      const escaped = ds > ESCAPE_GAP;
      v.raging = false;
      v.anger = 0.3;
      v.v0 = Math.min(v.v0, 38);
      v.swerve = 0;
      if (chance(0.7)) { v.say(pick(GIVE_UP_LINES), 'angry'); this.hooks.say(v, v.bubble!.text, 'angry'); }
      this.hooks.rageOver(v, escaped);
      return;
    }
    const cap = v.heavy ? 26 : v.isBike ? 30 : RAGE_TOP[v.type.key] ?? 38;
    v.v0 = clamp(player.v + (ds > 12 ? 8 : 2), 8, cap);
    // Into your lane, no signal, no mercy.
    if (!v.isBike) {
      const want = laneOf(player.x);
      if (want !== v.lane && Math.abs(ds) < 90 && allowedLane(v.kind, want)) {
        const step = want > v.lane ? v.lane + 1 : v.lane - 1;
        if (this.safeLane(v, step, { ...player, riding: false }, 0.8)) { v.lane = step; v.booth = boothFor(step); v.pendingLane = -1; }
      }
      // Alongside: swerve at you.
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

  /**
   * A lane hogger turns up in the fast lane ahead of you, out of sight: one of the cars already there settles
   * well under the fast-lane speed and stops moving over (or a new one, if the lane's empty up there).
   */
  private placeHogger(player: PlayerObstacle) {
    this.hoggerT = this.level.hoggerEvery * rand(0.7, 1.3);
    const lo = player.s + 280, hi = Math.min(player.s + AHEAD - 40, FINISH_S - 400);
    if (hi <= lo || plazaAt(player.s) > 0.3) { this.hoggerT = 5; return; }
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
      v.v = kmh(fast - 25, fast - 12);
      this.dropFurthestBehind(player);
      this.cars.push(v);
    }
    v.style = 'hogger';
    v.v0 = kmh(fast - 25, fast - 12);
    if (this.level.jam > 0) v.v0 = Math.min(v.v0, kmh(this.level.carKmh[0], this.level.carKmh[1]));
    v.T = lerp(1.6, 1.1, v.temper);
  }

  /** A speeder comes up the fast lane from behind you (it joins out of sight, well back). */
  private placeSpeeder(player: PlayerObstacle) {
    this.speederT = this.level.speederEvery * rand(0.6, 1.4);
    // Some, not a convoy: at most two about at once.
    if (this.cars.filter((c) => c.style === 'speeder' && c.s > player.s - BEHIND && c.s < player.s + AHEAD).length >= 2) return;
    const s = player.s - BEHIND + rand(20, 80);
    if (s < START_PLAZA_S + 300 || player.s > FINISH_S - 500) { this.speederT = 5; return; }
    if (this.cars.some((o) => Math.abs(o.s - s) < 40 && Math.abs(o.x - laneX(FAST_LANE)) < LANE_W * 0.8)) { this.speederT = 3; return; }
    const t = randomSpeederType();
    const v = new Veh();
    this.setup(v, t, this.kindOf(t), FAST_LANE, 'speeder');
    if (v.kind !== 'car') { disposeCarMesh(v.mesh); this.speederT = 2; return; }
    v.s = v.ps = s;
    v.x = v.px = laneTarget(v);
    v.v = this.flowSpeed(v) * 0.92;
    this.dropFurthestBehind(player);
    this.cars.push(v);
  }

  /** Make room for a new vehicle: the car furthest back behind you goes (it was about to be recycled anyway). */
  private dropFurthestBehind(player: PlayerObstacle) {
    let k = -1;
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      if (c.isBike || c.raging || c.s > player.s - 120) continue;
      if (k < 0 || c.s < this.cars[k].s) k = i;
    }
    if (k >= 0) { disposeCarMesh(this.cars[k].mesh); this.cars.splice(k, 1); }
  }

  /** Put a vehicle on the road (tests, and the debug panel): a normal driver unless a style is given. */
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

  /** Take every vehicle off the road (tests). */
  removeAll() {
    for (const c of this.cars) disposeCarMesh(c.mesh);
    this.cars = [];
  }

  /** A driver leans on the horn. */
  honkFrom(v: Veh, duration: number) {
    this.hooks.honk(v, duration);
  }

  /** Make a driver rage at you (if there's room for another). */
  enrage(v: Veh) {
    if (v.raging || this.ragingCount >= MAX_RAGING) { v.anger = Math.min(v.anger, 0.95); return false; }
    v.raging = true;
    v.rageT = 0;
    v.pendingLane = -1;
    v.signal = 0;
    v.honkCd = 0;
    return true;
  }

  private recycle(player: PlayerObstacle) {
    for (let i = 0; i < this.cars.length; i++) {
      const c = this.cars[i];
      const behind = c.s < player.s - BEHIND && !c.raging;
      const ahead = c.s > player.s + AHEAD + 160 || c.s > FINISH_S + 260;
      if (!behind && !ahead) continue;
      // Respawn as a new vehicle, out of sight: ahead if it fell behind, behind if it got too far ahead.
      const toAhead = behind;
      const bike = c.isBike;
      for (let tries = 0; tries < 6; tries++) {
        const lane = bike ? 0 : Math.floor(Math.random() * LANES);
        const s = toAhead ? player.s + AHEAD - rand(0, 160) : player.s - BEHIND + rand(10, 70);
        if (s > FINISH_S + 200 || s < START_PLAZA_S + 40) continue;
        const t = bike ? randomBikeType() : this.randomType(lane);
        const kind = this.kindOf(t);
        if (!allowedLane(kind, lane)) continue;
        const x = bike ? X_OUT + rand(-0.4, 1.6) : laneX(lane);
        // Room there?
        let clear = true;
        for (const o of this.cars) {
          if (o !== c && Math.abs(o.s - s) < (o.len + t.length) / 2 + 12 && Math.abs(o.x - x) < LANE_W * 0.8) { clear = false; break; }
        }
        if (!clear) continue;
        disposeCarMesh(c.mesh);
        const n = new Veh();
        this.setup(n, t, kind, lane);
        n.s = n.ps = s;
        n.x = n.px = bike ? x : laneTarget(n);
        n.v = this.flowSpeed(n) * (toAhead ? rand(0.85, 1) : rand(1, 1.1));
        this.cars[i] = n;
        break;
      }
    }
  }

  /** Positions, lean, lights and wheels for drawing (alpha = interpolation between physics steps), as seen from `atS`. `you`: your bike. */
  /** Whatever stands between the camera and you turns see-through (a lorry right behind you hides everything). */
  clearView(cam: THREE.Vector3, you: THREE.Vector3, atS: number, dt: number) {
    for (const c of this.cars) {
      const m = c.mesh.mat;
      if (c.isBike || (Math.abs(c.s - atS) > 30 && !m.fade)) continue;
      // The line from the camera to your bike, as the vehicle sees it: does it go through the box around it?
      this.inv.copy(c.mesh.root.matrix).invert();
      const a = this.v3.copy(cam).applyMatrix4(this.inv), b = this.v4.set(you.x, you.y + 0.5, you.z).applyMatrix4(this.inv).sub(a);
      const w = c.type.width / 2 + 0.1, l = c.type.length / 2 + 0.3, h = carHeight(c.type) + 0.1;
      let t0 = 0, t1 = 1;
      for (const [o, d, lo, hi] of [[a.x, b.x, -w, w], [a.y, b.y, 0, h], [a.z, b.z, -l, l]]) {
        if (Math.abs(d) < 1e-6) { if (o < lo || o > hi) t1 = -1; continue; }
        const p = (lo - o) / d, q = (hi - o) / d;
        t0 = Math.max(t0, Math.min(p, q));
        t1 = Math.min(t1, Math.max(p, q));
      }
      const want = t1 > t0 ? 0.86 : 0, k = m.fade + (want - m.fade) * Math.min(1, dt * 9);
      m.fade = k < 0.02 && !want ? 0 : k;
    }
  }

  sync(alpha: number, time: number, atS: number, you: THREE.Object3D | null = null) {
    const blink = (this.blink = Math.floor(time * 2.6) % 2 === 0);
    this.shadows.begin();
    if (you) {
      you.updateMatrix();
      this.shadows.put(you.matrix, { width: 0.5, length: 1.75 });
    }
    for (const c of this.cars) {
      const s = lerp(c.ps, c.s, alpha), x = lerp(c.px, c.x, alpha);
      const f = frameAt(s, this.f);
      const p = worldAt(s, x, this.p);
      const m = c.mesh;
      m.root.position.set(p.x, p.y, p.z);
      m.root.rotation.set(-Math.atan(f.grade), f.h + lerp(c.pyaw, c.yaw, alpha), c.isBike ? -c.vx * 0.12 : 0, 'YXZ');
      m.root.updateMatrix();
      setCarDetail(m, Math.abs(s - atS));
      if (VEHICLE_NIGHT.on) setStreetLight(m, streetLight(s, x, 1.2));
      const flash = c.flashT > 0;
      setLights(m, {
        head: flash && Math.floor(time * 12) % 2 === 0 ? 4 : 0.25,
        flashing: flash,
        brake: Traffic.braking(c),
        left: blink && c.signal === 1,
        right: blink && c.signal === -1,
      });
      m.mat.wheels((s / c.type.wheelR) % (Math.PI * 2), clamp(c.yaw * 1.5, -0.3, 0.3));
      if (!c.isBike) m.mat.sway(c.dive, c.roll);
      this.shadows.put(m.root.matrix, c.type);
    }
    this.others.begin();
    for (const o of this.oncoming) {
      const f = frameAt(o.s, this.f);
      const p = worldAt(o.s, -laneX(o.lane), this.p);
      this.q.setFromEuler(this.e.set(Math.atan(f.grade), f.h + Math.PI, 0));
      o.m.compose(this.v3.set(p.x, p.y, p.z), this.q, this.one);
      this.others.put(o.type, o.color, o.m, Math.abs(o.s - atS), VEHICLE_NIGHT.on ? streetLight(o.s, -laneX(o.lane), 1.2) : undefined);
      this.shadows.put(o.m, o.type);
    }
    this.others.mat.wheels((time * 80) % (Math.PI * 2));
    this.others.end();
    this.shadows.end();
  }

  /** Brake lights on: braking, stopped, or a hogger tapping them at you. */
  static braking(c: Veh) { return c.acc < -1.2 || c.v < 0.5 || c.brakeTapT > 0; }

  /** Where a vehicle's roof is, for its speech bubble. */
  roofOf(c: Veh, out: { x: number; y: number; z: number }) {
    const p = worldAt(c.s, c.x, out);
    out.y = p.y + carHeight(c.type) + 0.5;
    return out;
  }
}
