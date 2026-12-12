import type * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Physics } from '../core/physics.ts';
import { clamp, damp, lerpAngle, pick, quatFromHeading, rand, wrapAngle } from '../core/math.ts';
import { BIKE, CAR_COLORS, CAR_TYPES, carHeight, randomCarType, type CarType } from '../vehicle/carTypes.ts';
import { buildBikeMesh, buildCarMesh, disposeCarMesh, randomRider, setLights, type CarMesh } from '../vehicle/carMesh.ts';
import {
  EDGES, LEGAL_EDGES, NODES, TERMINAL_STARTS, alongLane, distToLaneSpot, edgeToward, incoming, isDeadEnd, isGapLane, lanePoint, nextEdge, type GEdge,
} from './roadGraph.ts';
import { PathFollower, type TrackResult } from './pathFollower.ts';
import { inBay, noseInHeading, type Bay } from '../world/bays.ts';
import { TALK, CUT_IN_LINES, BIKE_SIGNAL_LINES, BIKE_WRONGWAY_LINES, FLASH_WRONGWAY, FLASH_AHEAD, FLASH_THANKS, SLOW_PEER, SLOW_RUDE, SLOW_SORRY } from '../game/lines.ts';

// AI cars are kinematic bodies: we compute their motion ourselves (pure pursuit
// along lanes) and Rapier only uses them to push/stop the player's car.
//
// Roles:
//   cruiser  - drives random routes through the lane graph. Some are
//              aggressive "tailgaters": they keep a short gap, and if they end
//              up right behind the player while the player dawdles, they honk,
//              flash and shout. They never follow the player anywhere: they're
//              on their own routes, so turn off and they just drive on.
//              Others are "slow drivers": crawling along hunting for a spot,
//              stopping now and then to peer at the shops. Traffic piles up
//              behind them and toots; honk or flash and they hurry up a bit.
//   hunter   - a "spot-snatcher": routes toward the free bays and grabs them,
//              flashing its indicator first so the player gets a fair warning.
//              Also waits to "chop" bays that a car is pulling out of.
//   leaver   - a parked car that backs out and frees its bay
//   wrongway - "lawan arus": drives a one-way street against the arrows. Gives
//              up and reverses out when blocked and honked at long enough.
//
// Positions near a bay are worked out in the bay's lane frame: distance along
// the lane, and sideways distance toward the bay.

export type AIRole = 'cruiser' | 'hunter' | 'leaver' | 'wrongway';
export type AIState = 'cruise' | 'signal' | 'park' | 'abort' | 'parked' | 'leave-wait' | 'leave-out' | 'leave-back' | 'retreat';

/** Obstacle ids at or below this are pedestrians (double-parkers are -100 and down). */
export const PED_ID_BASE = -10000;

/**
 * Parallel parking is scripted like a real driver does it, turning about the rear axle
 * (worked out offline against MPVs parked either side, 0.1 m off the middle of their bays):
 *  - in: pull up alongside the car in front, ~0.6 m from it, with the centre PAR_PULL m past the
 *    bay's, then reverse: full lock toward the kerb, straight, opposite lock, ending in the middle
 *    of the bay (the angle and the straight are solved from wherever the car actually stopped);
 *  - out: back up a little (PAR_BACK), full lock out for PAR_OUT_ANGLE, straight, straighten up.
 * PAR_R is the turning radius of the rear axle. An MPV is too long to get in in one go.
 */
const PAR_PULL = 5.25;
const PAR_GAP = 0.6;
const PAR_R = 2.8;
const PAR_BACK = 0.6;
const PAR_OUT_ANGLE = (55 * Math.PI) / 180;
const PAR_OUT_STRAIGHT = 1.5;
const PAR_MAX_LEN = 4.6;
/** Room a parallel parker wants behind it while it pulls up and reverses in (m). */
const PAR_ROOM = 7;
/** Motorbikes ride into a parallel bay forwards, turning this tight. */
const PAR_BIKE_R = 2.6;
/** Backing out of a half-done parallel park: [metres along, share of the way out to the lane line]. */
const PAR_OUT: [number, number][] = [[0.6, 0.06], [1.6, 0.22], [2.8, 0.45], [4.2, 0.68], [5.8, 0.86], [7.6, 0.97], [9.5, 1]];

/** Rear-axle kinematics: move `ds` (negative = reversing) along an arc of curvature `k` (+ = turning left). */
function arcStep(x: number, z: number, h: number, k: number, ds: number): [number, number, number] {
  if (Math.abs(k) < 1e-6) return [x + Math.sin(h) * ds, z + Math.cos(h) * ds, h];
  const h2 = h + k * ds;
  return [x + (Math.cos(h) - Math.cos(h2)) / k, z + (Math.sin(h2) - Math.sin(h)) / k, h2];
}

/**
 * Two equal arcs of radius `r` joined by a straight, moving the car `da` along and `dl` sideways and
 * ending parallel to where it started: the arc angle and the straight's length, or null if it can't.
 */
function sCurve(da: number, dl: number, r: number): { angle: number; straight: number } | null {
  if (da <= 0 || dl <= 0) return null;
  const tmax = Math.asin(Math.min(1, da / (2 * r)));
  const f = (t: number) => 2 * r * (1 - Math.cos(t)) + (da - 2 * r * Math.sin(t)) * Math.tan(t) - dl;
  if (f(tmax - 1e-6) < 0) return null;
  let lo = 1e-4, hi = tmax - 1e-6;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < 0) lo = mid;
    else hi = mid;
  }
  const t = (lo + hi) / 2;
  return { angle: t, straight: Math.max(0, (da - 2 * r * Math.sin(t)) / Math.cos(t)) };
}

/** How much frustration makes a wrong-way driver give up and reverse out. */
export const SHAME_LIMIT = 3;

export interface Obstacle {
  id: number;
  x: number;
  z: number;
  heading: number;
  halfW: number;
  halfL: number;
  isPlayer: boolean;
  /** World velocity, so followers can brake early for things coming toward them. */
  vx?: number;
  vz?: number;
  /** An AI car that has waited a while for people crossing in front of it: nobody new steps out in front of it. */
  nudging?: boolean;
  /** Extra room this car wants left behind it (it's about to reverse into a parallel bay). */
  room?: number;
}

export interface PlayerInfo extends Obstacle {
  speed: number;
  /** Your indicator (motorbikes behind you honk at it). */
  signal?: 'L' | 'R' | null;
}

export interface TrafficHooks {
  horn(car: AICar, duration: number, pitch: number): void;
  stolen(bay: Bay, car: AICar): void;
  aborted(bay: Bay, car: AICar): void;
  leaving(bay: Bay, car: AICar): void;
  bayFreed(bay: Bay, car: AICar): void;
  honkerStress(amount: number, car: AICar): void;
  hunting(bay: Bay, car: AICar): void;
  /** A car has been stuck behind double-parker `id` long enough (honking): it should drive off. */
  doubleParkerGivesUp(id: number): void;
  wrongWayEntered(car: AICar, street: string): void;
  wrongWayRetreat(car: AICar, byPlayer: boolean): void;
  /** A snatcher has settled into the bay it took (the game turns it into an ordinary parked car). */
  settled(car: AICar, bay: Bay): void;
  /** A driver said something (shown in a speech bubble over the car). */
  said(car: AICar, kind: CarSpeech): void;
}

/** Tone of a driver's line: rude (red bubble) or friendly (green). */
export type CarSpeech = 'angry' | 'sorry';


let nextId = 1;

export class AICar {
  readonly id = nextId++;
  role: AIRole;
  state: AIState = 'cruise';
  readonly type: CarType;
  readonly color: number;
  readonly mesh: CarMesh;
  readonly body: RAPIER.RigidBody;
  x: number;
  z: number;
  heading: number;
  px: number;
  pz: number;
  ph: number;
  speed = 0;
  reverse = false;
  readonly path = new PathFollower();
  cruise = 7;
  stateT = 0;
  waitT = 0;
  honkCd = rand(1, 3);
  honkT = 0;
  ignoreT = 0;
  /** Bumper gap this driver keeps when queuing (smaller = tailgating). */
  gapPref = 1.4;
  /** Speed multiplier on top of the lane's speed (aggressive drivers > 1). */
  speedMul = 1;
  /** id of whatever this car is currently queued behind, -1 if it isn't. */
  blockedBy = -1;
  /** During a gridlock turn: the one car we may drive past (still never touching it). */
  ignoreId = -999;
  huntCd = rand(0, 2);
  bay: Bay | null = null;
  signal: 'L' | 'R' | null = null;
  hazard = false;
  braking = false;
  impatience = 0;
  /** Aggressive driver: short gap, and gets on your case when stuck behind you. */
  aggressive = false;
  /** Slow driver: crawls along hunting for a spot, and stops now and then to peer at the shops. */
  slow = false;
  /** Slow driver: seconds left of the current stop, and until it stops again. */
  peerT = 0;
  peerCd = rand(3, 8);
  /** Slow driver: honked (or flashed) into hurrying up, seconds left. */
  hurryT = 0;
  /** How long this car has been crawling along stuck behind a slow driver (it toots after a while). */
  behindSlowT = 0;
  /** Seconds before this car may claim a gap between junctions again (after hogging one). */
  gapCd = 0;
  /** Motorbikes: which side of the lane it rides along (+1 left, -1 right; on a two-way road always the middle). */
  splitSide: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
  /** Motorbikes: how long it's been stuck on this side (it switches over), and until it honks at an indicator again. */
  sideT = 0;
  signalHonkCd = 0;
  /** Motorbikes: leaning into the turn (radians). */
  lean = 0;
  /** Getting round you: seconds before it tries again, and how long it's waited behind you before trying at all. */
  passCd = 0;
  passWait = rand(0.8, 1.25);
  /** Driving round you right now (it says something as it cuts back in). */
  passing = false;
  /** Last resort against knots: where it's been (x, z every 2 s, the last 2 minutes), and how long it's been stuck. */
  trail: number[] = [];
  trailT = 0;
  stuckT = 0;
  /** Right now: an aggressive driver sitting on the player's bumper. */
  tailing = false;
  /** How long the player has been dawdling in front of this tailgater. */
  tailT = 0;
  /** Times this car has honked (for tests and debugging). */
  honkCount = 0;
  /** Speech bubble over the car: what the driver is saying, and for how long. */
  bubble: string | null = null;
  bubbleKind: CarSpeech = 'angry';
  bubbleT = 0;
  /** Don't chatter: seconds until this driver says something again. */
  sayCd = 0;
  /** Headlight flash (seconds left). */
  flashT = 0;
  readonly colliderHandle: number;
  /** Gridlock: where this car was when it last got its turn, and how long it's backing up to untangle. */
  turnX = NaN;
  turnZ = NaN;
  backT = 0;
  /** How long it's been part of a gridlock (waiting in a loop of cars that all wait for each other). */
  gridT = 0;
  gridX = 0;
  gridZ = 0;
  /** Last resort for a gridlock near the player: squeeze past this one car (id) for a few seconds. */
  squeezeId = -999;
  squeezeT = 0;
  /** Knocked by the player: seconds the driver is stunned (stopped), and the slide it was given. */
  knockT = 0;
  kvx = 0;
  kvz = 0;
  kw = 0;
  /** Body rocking on its springs after a knock (radians, and their rates). */
  tiltRoll = 0;
  tiltPitch = 0;
  vRoll = 0;
  vPitch = 0;
  /** A leaver the player flashed through ("go ahead"): pulls out right away. */
  waved = false;
  calmT = 0;
  freedBay = false;
  leaveReverse = false;
  /** Parallel bay: pulled up past it and waiting for the road behind to clear before reversing in (s). */
  parWait = 0;
  /** Parallel bay: the drive past it has been planned. */
  parPlanned = false;
  /** A scripted manoeuvre (parallel parking): rear-axle pieces [curvature, signed length], in order. */
  man: [number, number][] | null = null;
  manI = 0;
  /** How far along the current piece; where the rear axle is. */
  manS = 0;
  manRX = 0;
  manRZ = 0;
  /** How many times this leaver has had to pull back in and retry. */
  leaveTries = 0;
  respawn = true;
  wheelRot = 0;
  settleX = 0;
  settleZ = 0;
  settleH = 0;
  /** Wrong-way drivers: frustration so far (and how much of it came from the player). */
  shame = 0;
  shameFromPlayer = 0;
  /** Road segment it's (illegally) driving down. */
  wrongStreet = -1;
  onWrong = false;
  announced = false;
  retreatNode = '';
  /** Lane it reverses into while retreating, then drives out along. */
  retreatLane = -1;
  /** Retreat: false while waiting (hazards on) for the junction behind to clear. */
  retreatGo = false;
  /** Seconds spent turning hard without reaching the target (circling a corner it can't make). */
  orbitT = 0;
  /** Remove this car at the end of the step (a wrong-way driver with nowhere to go, out of sight). */
  vanish = false;
  /** Snatchers: id of the bay it's currently driving toward (-1 = none). */
  targetBay = -1;
  /** A bay saver's friend: the bay (id) someone is standing in for this car, -1 = an ordinary car. */
  chopFor = -1;

  constructor(physics: Physics, role: AIRole, type: CarType, color: number, x: number, z: number, heading: number) {
    this.role = role;
    this.type = type;
    this.color = color;
    this.x = this.px = x;
    this.z = this.pz = z;
    this.heading = this.ph = heading;
    const R = physics.R;
    this.body = physics.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 0, z).setRotation(quatFromHeading(heading)),
    );
    const h = carHeight(type);
    const col = physics.world.createCollider(
      R.ColliderDesc.cuboid(type.width / 2, (h - 0.15) / 2, type.length / 2).setTranslation(0, 0.15 + (h - 0.15) / 2, 0),
      this.body,
    );
    physics.tag(col, 'car');
    this.colliderHandle = col.handle;
    this.mesh = type.bike ? buildBikeMesh(type, color, randomRider()) : buildCarMesh(type, color);
    this.mesh.root.rotation.order = 'YXZ'; // yaw, then the body rocking (pitch / roll) on top
    this.mesh.root.position.set(x, 0, z);
    this.mesh.root.rotation.y = heading;
  }

  get halfW() { return this.type.width / 2; }
  get halfL() { return this.type.length / 2; }
}

/**
 * The smallest push that separates two car rectangles: how far, and which way
 * (a unit vector pointing from a's side to b's). Null if they don't overlap.
 */
export function separation(
  ax: number, az: number, ah: number, aw: number, al: number,
  bx: number, bz: number, bh: number, bw: number, bl: number,
): { depth: number; nx: number; nz: number } | null {
  const dx = bx - ax, dz = bz - az;
  const sa = Math.sin(ah), ca = Math.cos(ah), sb = Math.sin(bh), cb = Math.cos(bh);
  let best: { depth: number; nx: number; nz: number } | null = null;
  for (const [ux, uz] of [[sa, ca], [ca, -sa], [sb, cb], [cb, -sb]]) {
    const ra = Math.abs(sa * ux + ca * uz) * al + Math.abs(ca * ux - sa * uz) * aw;
    const rb = Math.abs(sb * ux + cb * uz) * bl + Math.abs(cb * ux - sb * uz) * bw;
    const dist = dx * ux + dz * uz;
    const pen = ra + rb - Math.abs(dist);
    if (pen <= 0) return null;
    if (!best || pen < best.depth) best = { depth: pen, nx: dist >= 0 ? ux : -ux, nz: dist >= 0 ? uz : -uz };
  }
  return best;
}

/** How deep two car rectangles overlap (0 if they don't). Smallest push that separates them. */
export function overlapDepth(
  ax: number, az: number, ah: number, aw: number, al: number,
  bx: number, bz: number, bh: number, bw: number, bl: number,
) {
  const dx = bx - ax, dz = bz - az;
  const sa = Math.sin(ah), ca = Math.cos(ah), sb = Math.sin(bh), cb = Math.cos(bh);
  let depth = Infinity;
  for (const [ux, uz] of [[sa, ca], [ca, -sa], [sb, cb], [cb, -sb]]) {
    const ra = Math.abs(sa * ux + ca * uz) * al + Math.abs(ca * ux - sa * uz) * aw;
    const rb = Math.abs(sb * ux + cb * uz) * bl + Math.abs(cb * ux - sb * uz) * bw;
    const d = ra + rb - Math.abs(dx * ux + dz * uz);
    if (d <= 0) return 0;
    depth = Math.min(depth, d);
  }
  return depth;
}

/** Radius around a junction that traffic keeps clear while a car reverses into it. */
const JUNCTION_BOX = 10.5;

/** How many cars over the level's count can be about (cars pulling out of bays, jam queues) before extras are dropped. */
const EXTRA_CARS = 8;
/** Queue spacing (bumper to bumper) when stopped. */
const QUEUE_GAP = 1.4;
/** Lanes a far-off car can be brought back onto, near the player (the current map's; the graph changes with the map). */
let recycleLanes: GEdge[] = [];
let recycleFor: GEdge[] | null = null;
function recycleLanesNow() {
  if (recycleFor !== LEGAL_EDGES) {
    recycleFor = LEGAL_EDGES;
    recycleLanes = LEGAL_EDGES.filter((e) => e.len > 25 && !isDeadEnd(e.id));
  }
  return recycleLanes;
}
/** Knocked cars: how fast their tyres scrub off a slide (m/s²), and the body-rock spring. */
export const SKID_DECEL = 7;
export const TILT_W = 13;
export const TILT_ZETA = 0.22;
/** Speed that still lets the car stop (at ~4 m/s²) before the gap closes. */
const gapSpeed = (gap: number, pref = QUEUE_GAP) => {
  const free = gap - pref;
  return free <= 0 ? 0 : Math.min(Math.sqrt(2 * 4 * free), free * 2);
};

interface Blocked {
  gap: number;
  isPlayer: boolean;
  /** id of the obstacle (AI car id, 0 = player, negative = double-parker), -1 = none. */
  id: number;
  /** True if the obstacle is NOT in our lane: we're just off-line and would clip it. */
  offLine: boolean;
}

export class Traffic {
  cars: AICar[] = [];
  /** Tailgaters following the player. */
  private settledCars: AICar[] = [];
  private playerX = 0;
  private playerZ = 0;
  private playerH = 0;
  private recycleT = 0;
  /** How many aggressive drivers (tailgaters) to keep in the traffic. */
  private tailgaters = 0;
  /** How many slow drivers to keep in the traffic. */
  private slowDrivers = 0;
  /** Motorbikes: how many in the traffic and among the snatchers, and the share of wrong-way riders that are on bikes. */
  private bikeCruisers = 0;
  private bikeHunters = 0;
  private bikeWrongWay = 0;
  /** How many cars the level wants on the streets (set by spawnInitial; 0 = no cap). */
  private target = 0;
  /** The player this step. */
  private player: PlayerInfo | null = null;
  /** 0..1, set per level: traffic speed, following distance, honk patience. */
  aggression = 0;
  private bays: Bay[] = [];
  private baysByLane = new Map<number, Bay[]>();
  private physics: Physics;
  private scene: THREE.Object3D;
  private hooks: TrafficHooks;
  private queue: { at: number; role: AIRole }[] = [];
  private time = 0;
  private globalHonkCd = 0;
  /** Everything AI cars steer around this step (cars, the player, double-parkers, people in the road). */
  readonly obstacles: Obstacle[] = [];
  private byId = new Map<number, AICar>();
  /** Junction node id -> id of the car reversing into it. Other traffic waits outside. */
  private junctionHold = new Map<string, number>();
  /**
   * Short two-way gaps between junctions (road segment id) -> the car crossing
   * it now, the lane (direction) it's taking, and since when. Traffic the other
   * way waits outside, and the first car that had to wait goes next.
   */
  private gapHold = new Map<number, { cars: Set<number>; lane: number; from: number; t: number }>();
  /** Gap (segment id) -> who goes next: the first car that had to wait, its lane through the gap and the road it comes from. */
  private gapNext = new Map<number, { car: number; lane: number; from: number }>();

  constructor(physics: Physics, scene: THREE.Object3D, hooks: TrafficHooks) {
    this.physics = physics;
    this.scene = scene;
    this.hooks = hooks;
  }

  setBays(bays: Bay[]) {
    this.bays = bays;
    this.baysByLane.clear();
    for (const b of bays) {
      if (!this.baysByLane.has(b.lane)) this.baysByLane.set(b.lane, []);
      this.baysByLane.get(b.lane)!.push(b);
    }
  }

  clear() {
    this.junctionHold.clear();
    this.gapHold.clear();
    this.gapNext.clear();
    for (const c of this.cars) this.destroy(c);
    this.cars = [];
    this.queue = [];
    this.time = 0;
    this.target = 0;
  }

  /** Take one AI car out of the world (used by tests and debugging). */
  remove(c: AICar) {
    this.destroy(c);
    this.cars = this.cars.filter((x) => x !== c);
  }

  private destroy(c: AICar) {
    if (this.junctionHold.get(c.retreatNode) === c.id) this.junctionHold.delete(c.retreatNode);
    this.physics.removeBody(c.body);
    disposeCarMesh(c.mesh);
    if (c.bay && c.bay.reservedBy === c.id) c.bay.reservedBy = -1;
  }

  /** Seconds since the round was set up. */
  get now() {
    return this.time;
  }

  /** A bay whose car started pulling out recently (not one that's been stuck for ages). */
  private freshLeaving(b: Bay) {
    return b.leaving && this.time - b.leavingSince < 10;
  }

  setAggression(a: number) {
    this.aggression = a;
  }

  /** Keep `n` aggressive drivers (tailgaters) in the traffic mix. */
  setTailgaters(n: number) {
    this.tailgaters = n;
  }

  /** Keep `n` slow drivers in the traffic mix. */
  setSlowDrivers(n: number) {
    this.slowDrivers = n;
  }

  /** Motorbikes: `cruisers` in the traffic, `hunters` of the snatchers, and this share (0..1) of the wrong-way riders. */
  setBikes(cruisers: number, hunters: number, wrongWayShare: number) {
    this.bikeCruisers = cruisers;
    this.bikeHunters = hunters;
    this.bikeWrongWay = wrongWayShare;
  }

  private countBikes(role: AIRole) {
    let n = 0;
    for (const c of this.cars) if (c.type.bike && c.role === role) n++;
    return n;
  }

  /**
   * Where a motorbike rides on lane `e`, sideways from the lane line (+ = left):
   * along the left or right edge of a one-way street (past the cars queuing in
   * the middle), between the two lanes of a wide two-way road, and close to the
   * edge when it's going the wrong way.
   */
  private splitLat(e: GEdge, side: 1 | -1) {
    if (e.oneway || e.wrongWay) return side * clamp(e.width / 2 - 0.75, 0, 2.2);
    // Down the middle only if there's room for bikes coming the other way to do the same (each
    // keeps 0.55 m off the centre line) and still get past a car in their lane; a narrower
    // two-way road (most are ~6.5 m) they ride like everyone else, in the lane.
    const mid = e.width / 4 - 0.55;
    return mid >= 0.3 + 0.9 + 0.2 ? -mid : 0;
  }

  /**
   * How far over a motorbike rides `s` m along lane `e`: fully out to its side
   * mid-block, easing back into the lane over the last 12 m before the junction
   * (and the first 6 m after one), where cars turn across and swing their tails.
   */
  private bikeLat(car: AICar, e: GEdge, s: number) {
    const L = e.len, a = Math.min(6, L / 3), b = Math.min(12, L / 3);
    return this.splitLat(e, car.splitSide) * clamp(Math.min(s / a, (L - s) / b), 0, 1);
  }

  /** The line a car follows along lane `e` from `from` m on: the lane itself, or a motorbike's line beside it. */
  private laneLine(car: AICar, e: GEdge, from = -1): [number, number][] {
    if (!car.type.bike) {
      const out: [number, number][] = [];
      let acc = 0;
      for (let k = 0; k < e.pts.length; k++) {
        if (k > 0) acc += Math.hypot(e.pts[k][0] - e.pts[k - 1][0], e.pts[k][1] - e.pts[k - 1][1]);
        if (acc > from + 0.5 || k === e.pts.length - 1) out.push(e.pts[k]);
      }
      return out;
    }
    const L = e.len, a = Math.min(6, L / 3), b = Math.min(12, L / 3);
    const ss = [0, a, L - b, L];
    for (let x = a + 8; x < L - b; x += 8) ss.push(x);
    let acc = 0;
    for (let k = 1; k < e.pts.length; k++) { acc += Math.hypot(e.pts[k][0] - e.pts[k - 1][0], e.pts[k][1] - e.pts[k - 1][1]); ss.push(acc); }
    ss.sort((x, y) => x - y);
    const out: [number, number][] = [];
    let last = -Infinity;
    for (const x of ss) {
      if ((x <= from + 0.5 && x < L) || x - last < 0.5 || x > L) continue;
      last = x;
      const p = lanePoint(e, x, this.bikeLat(car, e, x));
      out.push([p.x, p.z]);
    }
    return out;
  }

  private add(role: AIRole, type: CarType, color: number, x: number, z: number, heading: number) {
    const car = new AICar(this.physics, role, type, color, x, z, heading);
    if (role === 'cruiser' || role === 'hunter') {
      car.gapPref = QUEUE_GAP - 0.7 * this.aggression;
      car.speedMul = 1 + 0.3 * this.aggression;
    }
    this.scene.add(car.mesh.root);
    this.cars.push(car);
    return car;
  }

  private spaceFree(x: number, z: number, minDist: number, player: { x: number; z: number }, playerDist: number) {
    if (Math.hypot(player.x - x, player.z - z) < playerDist) return false;
    // Never pop a car into existence on top of someone crossing the road.
    if (this.obstacles.some((o) => o.id <= PED_ID_BASE && Math.hypot(o.x - x, o.z - z) < 8)) return false;
    return this.cars.every((c) => Math.hypot(c.x - x, c.z - z) >= minDist);
  }

  /** Append the rest of lane `e` (beyond distance `from`) to the car's path. */
  private pushLaneRest(car: AICar, e: GEdge, from: number) {
    for (const q of this.laneLine(car, e, from)) car.path.push(q[0], q[1], e.id);
  }

  /** Scatter cars over random lanes at round start. */
  spawnInitial(cruisers: number, hunters: number, player: { x: number; z: number }, bikes = 0) {
    const roles: AIRole[] = [...Array(cruisers + bikes).fill('cruiser'), ...Array(hunters).fill('hunter')];
    this.target = roles.length;
    const pool = LEGAL_EDGES.filter((e) => e.len > 12 && !isDeadEnd(e.id));
    for (const role of roles) {
      // Most of the traffic starts around you (that's where you'll meet it), the rest anywhere.
      const near = role === 'cruiser' && Math.random() < 0.75;
      for (let attempt = 0; attempt < 60; attempt++) {
        const e = pick(pool);
        const s = rand(0.1, 0.9) * e.len;
        const p = lanePoint(e, s);
        if (near && attempt < 45 && Math.hypot(p.x - player.x, p.z - player.z) > 200) continue;
        if (!this.spaceFree(p.x, p.z, 12, player, 45)) continue;
        this.spawnOnEdge(role, e, s);
        break;
      }
    }
  }

  /** Put an AI car on lane `laneId`, `s` metres along it (used by tests and debugging). A car unless `look` says otherwise. */
  spawnOnLane(laneId: number, s: number, role: AIRole = 'cruiser', look?: { type: CarType; color: number }) {
    return this.spawnOnEdge(role, EDGES[laneId], s, look ?? { type: role === 'hunter' ? CAR_TYPES.hatch : randomCarType(), color: pick(CAR_COLORS) });
  }

  private spawnOnEdge(role: AIRole, e: GEdge, s: number, look?: { type: CarType; color: number }) {
    // Keep the level's motorbikes on the road (in the traffic and among the snatchers).
    const bike = !look && (role === 'cruiser' ? this.countBikes('cruiser') < this.bikeCruisers : role === 'hunter' && this.countBikes('hunter') < this.bikeHunters);
    const type: CarType = look?.type ?? (bike ? BIKE : role === 'hunter' ? pick([CAR_TYPES.kompak, CAR_TYPES.hatch, CAR_TYPES.sedan]) : randomCarType());
    const side: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
    let p = lanePoint(e, s);
    const car = this.add(role, type, look?.color ?? pick(CAR_COLORS), p.x, p.z, Math.atan2(p.tx, p.tz));
    car.splitSide = side;
    if (type.bike) {
      p = lanePoint(e, s, this.bikeLat(car, e, s));
      car.x = car.px = p.x;
      car.z = car.pz = p.z;
      car.body.setTranslation({ x: p.x, y: 0, z: p.z }, true);
    }
    car.path.push(p.x, p.z, e.id);
    this.pushLaneRest(car, e, s);
    car.cruise = e.speed;
    car.speed = e.speed * 0.6;
    car.state = 'cruise';
    if (type.bike) {
      // Nippy, and they don't hang back.
      car.speedMul = rand(1.15, 1.4);
      car.gapPref = 0.9;
    } else if (role === 'cruiser' && this.cars.filter((c) => c.aggressive).length < this.tailgaters) {
      car.aggressive = true;
      car.gapPref = 0.6; // right on your bumper
      car.speedMul = 1.15 + 0.3 * this.aggression;
    } else if (role === 'cruiser' && this.cars.filter((c) => c.slow).length < this.slowDrivers) {
      car.slow = true;
      car.gapPref = QUEUE_GAP + 0.8;
      car.speedMul = rand(0.3, 0.42); // 6-9 km/h down a shop street
    }
    return car;
  }

  /**
   * Keep the traffic where the player is: a car that has wandered off more
   * than 250 m away is taken off the map and put back on a road 130-210 m from
   * the player (round a corner, not in plain view), where it drives on as
   * usual. So the streets around you stay busy wherever you go. (One-off
   * extras that far away just leave.)
   */
  private recycleFar(player: { x: number; z: number }) {
    // One-off extras (cars that pulled out of a bay, a jam's lorry driving
    // off) only leave at the edge of the map, so on a busy level they'd pile
    // up. Past the level's count (plus a few), quietly drop a car well out of
    // view, not replaced: one of the extras if any are that far, else the
    // farthest ordinary car (the extras near you take its place).
    if (this.target > 0 && this.cars.length > this.target + EXTRA_CARS) {
      let extra: AICar | null = null, extraD = 100, any: AICar | null = null, anyD = 100;
      for (const c of this.cars) {
        if (c.role !== 'cruiser' || c.state !== 'cruise' || c.knockT > 0) continue;
        const d = Math.hypot(c.x - player.x, c.z - player.z);
        if (!c.respawn && d > extraD) { extra = c; extraD = d; }
        if (d > anyD && !c.type.bike) { any = c; anyD = d; } // (the level's motorbikes stay)
      }
      const drop = extra ?? any;
      if (drop) {
        this.remove(drop);
        return;
      }
    }
    let far: AICar | null = null, farD = 250;
    for (const c of this.cars) {
      if (c.role !== 'cruiser' || c.state !== 'cruise' || c.knockT > 0) continue;
      const d = Math.hypot(c.x - player.x, c.z - player.z);
      if (d > farD) { far = c; farD = d; }
    }
    if (!far) return;
    if (!far.respawn) {
      // A one-off extra (a car that pulled out of a bay, a jam's lorry): it's driven off somewhere.
      this.remove(far);
      return;
    }
    for (let attempt = 0; attempt < 25; attempt++) {
      const e = pick(recycleLanesNow());
      const s = rand(0.15, 0.85) * e.len;
      const p = lanePoint(e, s);
      const d = Math.hypot(p.x - player.x, p.z - player.z);
      if (d < 130 || d > 210 || !this.spaceFree(p.x, p.z, 14, player, 0)) continue;
      const look = { type: far.type, color: far.color };
      this.remove(far);
      this.spawnOnEdge('cruiser', e, s, look);
      return;
    }
  }

  private trySpawnAtTerminal(role: AIRole, player: { x: number; z: number }) {
    const starts = TERMINAL_STARTS.filter((e) => this.spaceFree(e.pts[0][0], e.pts[0][1], 14, player, 25));
    if (starts.length === 0) return false;
    this.spawnOnEdge(role, pick(starts), 0).respawn = true;
    return true;
  }

  /** Turn a parked car into an AI car that backs out of `bay`. */
  spawnLeaver(bay: Bay, type: CarType, color: number, x: number, z: number, heading: number) {
    const car = this.add('leaver', type, color, x, z, heading);
    car.bay = bay;
    car.state = 'leave-wait';
    car.hazard = true;
    car.respawn = false;
    // (Parallel bays: always pull out forwards.)
    car.leaveReverse = !bay.parallel && Math.cos(heading - noseInHeading(bay)) > 0;
    bay.leavingSince = this.time;
    car.settleX = x;
    car.settleZ = z;
    car.settleH = heading;
    this.hooks.leaving(bay, car);
    return car;
  }

  /**
   * A bay saver's friend turns up: a car that drives straight for bay `bay`
   * (the one their friend is standing in). It comes from 45-130 m away,
   * preferably from behind you (so it races you for the bay), out of view,
   * and it's an impatient driver: it sits on your bumper if you dawdle in
   * front of it. Null if there's nowhere sensible to start it.
   */
  spawnFriend(bay: Bay, player: { x: number; z: number; heading: number }): AICar | null {
    const target = EDGES[bay.lane];
    const fx = Math.sin(player.heading), fz = Math.cos(player.heading);
    let best: { e: GEdge; s: number } | null = null, bestScore = Infinity;
    // Every lane: the stretch of it that's 45-130 m of driving from the bay (if any), a random spot on that.
    for (const e of recycleLanesNow()) {
      let lo: number, hi: number, base: number;
      if (e.id === target.id) { lo = bay.s - 130; hi = bay.s - 45; base = bay.s; } else {
        base = e.len + 3 + distToLaneSpot(e.to, target, bay.s);
        if (!Number.isFinite(base)) continue;
        lo = base - 130; hi = base - 45;
      }
      lo = Math.max(lo, 0.1 * e.len);
      hi = Math.min(hi, 0.9 * e.len);
      if (hi <= lo) continue;
      const s = rand(lo, hi);
      const route = base - s;
      const p = lanePoint(e, s);
      const dx = p.x - player.x, dz = p.z - player.z, d = Math.hypot(dx, dz);
      if (d < 22 || !this.spaceFree(p.x, p.z, 12, player, 22)) continue;
      const behind = dx * fx + dz * fz < -0.3 * d;
      const score = route + (behind ? 0 : 60) + (!behind && d < 60 ? 200 : 0);
      if (score < bestScore) { bestScore = score; best = { e, s }; }
    }
    if (!best) return null;
    const car = this.spawnOnEdge('hunter', best.e, best.s);
    car.chopFor = bay.id;
    car.targetBay = bay.id;
    car.respawn = false;
    car.aggressive = true;
    car.gapPref = 0.6;
    car.speedMul = 1.1 + 0.2 * this.aggression;
    car.speed = best.e.speed;
    return car;
  }

  wrongWayCount() {
    return this.cars.filter((c) => c.role === 'wrongway').length;
  }

  /**
   * Send a "lawan arus" driver down a one-way street the wrong way: it comes
   * along a normal lane, turns into the one-way street against the arrows and
   * keeps going (up to three blocks of the same street). Prefers streets near
   * the player. Returns null if there's no room right now.
   */
  spawnWrongWay(player: { x: number; z: number }, onlySeg?: number): AICar | null {
    const busy = new Set(this.cars.filter((c) => c.role === 'wrongway').map((c) => c.wrongStreet));
    const options: { a: GEdge; s0: number; chain: GEdge[]; near: boolean }[] = [];
    for (const w of EDGES) {
      if (!w.wrongWay || busy.has(w.seg) || (onlySeg !== undefined && w.seg !== onlySeg) || w.len < 15) continue;
      for (const a of incoming(w.from)) {
        if (a.seg === w.seg || a.len < 10) continue;
        const ad = lanePoint(a, a.len), wd = lanePoint(w, 0);
        if (ad.tx * wd.tx + ad.tz * wd.tz < -0.6) continue; // no hairpin turns into it
        const s0 = Math.max(0, a.len - 30);
        const p = lanePoint(a, s0);
        if (!this.spaceFree(p.x, p.z, 14, player, 50)) continue;
        const chain = [w];
        let cur = w;
        for (let k = 0; k < 2 && cur.name; k++) {
          const nxt = EDGES.find((x) => x.wrongWay && x.from === cur.to && x.name === cur.name && x.seg !== cur.seg);
          if (!nxt) break;
          chain.push(nxt);
          cur = nxt;
        }
        const mid = lanePoint(w, w.len / 2);
        options.push({ a, s0, chain, near: Math.hypot(mid.x - player.x, mid.z - player.z) < 160 });
      }
    }
    const near = options.filter((o) => o.near);
    const pickFrom = near.length ? near : options;
    if (pickFrom.length === 0) return null;
    const { a, s0, chain } = pick(pickFrom);
    const p = lanePoint(a, s0);
    const type: CarType = Math.random() < this.bikeWrongWay ? BIKE : pick([CAR_TYPES.kompak, CAR_TYPES.hatch, CAR_TYPES.sedan]);
    const car = this.add('wrongway', type, pick(CAR_COLORS), p.x, p.z, Math.atan2(p.tx, p.tz));
    car.splitSide = 1; // (a rider hugs the edge, squeezing past the oncoming cars)
    car.respawn = false;
    car.wrongStreet = chain[0].seg;
    if (type.bike) {
      const q = lanePoint(a, s0, this.bikeLat(car, a, s0));
      car.x = car.px = q.x;
      car.z = car.pz = q.z;
      car.body.setTranslation({ x: q.x, y: 0, z: q.z }, true);
    }
    car.path.push(car.x, car.z, a.id);
    this.pushLaneRest(car, a, s0);
    for (const e of chain) for (const q of this.laneLine(car, e)) car.path.push(q[0], q[1], e.id);
    car.cruise = a.speed;
    car.speed = a.speed * 0.6;
    return car;
  }

  /**
   * The player pressed the horn. Wrong-way drivers in front of the player get
   * more frustrated. Returns how many were affected.
   */
  playerHonk(px: number, pz: number, heading: number) {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    let n = 0;
    for (const c of this.cars) {
      if (c.role !== 'wrongway' || c.state !== 'cruise' || !c.onWrong) continue;
      const rx = c.x - px, rz = c.z - pz;
      const d = Math.hypot(rx, rz);
      if (d > 25 || rx * fx + rz * fz < d * 0.5) continue; // must be roughly in front of you
      // A rider is sure they're in the right: it takes twice the honking, and they answer back.
      const sh = c.type.bike ? 0.55 : 1.1;
      c.shame += sh;
      c.shameFromPlayer += sh;
      if (c.type.bike && c.sayCd <= 0 && n === 0 && Math.random() < TALK.honked) this.say(c, pick(BIKE_WRONGWAY_LINES), 'angry');
      n++;
      // Some of them honk back the first time.
      if (c.shameFromPlayer < 1.2 && Math.random() < 0.5) this.honk(c, 0.3, 1.15);
    }
    return n;
  }

  update(dt: number, player: PlayerInfo, extra: Obstacle[]) {
    this.time += dt;
    this.playerX = player.x;
    this.playerZ = player.z;
    this.playerH = player.heading;
    this.player = player;
    this.recycleT -= dt;
    if (this.recycleT <= 0) {
      this.recycleT = 0.8;
      this.recycleFar(player);
    }
    this.globalHonkCd -= dt;

    for (let i = this.queue.length - 1; i >= 0; i--) {
      const q = this.queue[i];
      if (q.at > this.time) continue;
      if (this.trySpawnAtTerminal(q.role, player)) this.queue.splice(i, 1);
      else q.at = this.time + 1;
    }

    this.byId.clear();
    for (const c of this.cars) this.byId.set(c.id, c);
    // Gaps between junctions: free once every car crossing it this way is
    // through (or they've been at it so long something's wrong: let the other side go).
    for (const [seg, h] of this.gapHold) {
      for (const id of h.cars) {
        const c = this.byId.get(id);
        if (!c || c.state !== 'cruise' || c.path.tags.indexOf(h.lane, c.path.seg) < 0) h.cars.delete(id);
      }
      if (h.cars.size && this.time - h.t < 20) continue;
      this.gapHold.delete(seg);
      for (const id of h.cars) { const c = this.byId.get(id); if (c) c.gapCd = 6; }
    }
    for (const [seg, w] of this.gapNext) {
      const c = this.byId.get(w.car);
      if (!c || c.state !== 'cruise' || c.path.tags.indexOf(w.lane, c.path.seg) < 0) this.gapNext.delete(seg);
    }
    const obs = this.obstacles;
    obs.length = 0;
    for (const c of this.cars) {
      const mh = c.reverse ? c.heading + Math.PI : c.heading;
      obs.push({
        id: c.id, x: c.x, z: c.z, heading: c.heading, halfW: c.halfW, halfL: c.halfL, isPlayer: false,
        vx: Math.sin(mh) * c.speed, vz: Math.cos(mh) * c.speed,
        // Waited a while for people crossing, or just pulling away after that wait. (On a busy street
        // people would otherwise keep crossing in front of a stopped car for ever.) Queued behind
        // another car doesn't count: people still weave between cars in a jam.
        nudging: c.waitT > 5 && c.speed < 2.5 && (c.blockedBy <= PED_ID_BASE || c.blockedBy === -1),
        room: (c.state === 'signal' || c.state === 'park') && c.bay?.parallel && !c.type.bike ? PAR_ROOM : undefined,
      });
    }
    obs.push(player);
    for (const o of extra) obs.push(o);

    for (let ci = 0; ci < this.cars.length; ci++) {
      const car = this.cars[ci];
      car.px = car.x;
      car.pz = car.z;
      car.ph = car.heading;
      car.stateT += dt;
      car.honkCd -= dt;
      car.honkT -= dt;
      car.ignoreT -= dt;
      car.squeezeT -= dt;
      // It got going (rocking back and forth taking turns doesn't count).
      if (car.gridT > 0 && Math.hypot(car.x - car.gridX, car.z - car.gridZ) > 4) car.gridT = 0;
      car.huntCd -= dt;
      car.sayCd -= dt;
      car.flashT -= dt;
      car.gapCd -= dt;
      if (car.bubbleT > 0) {
        car.bubbleT -= dt;
        if (car.bubbleT <= 0) car.bubble = null;
      }
      car.blockedBy = -1;
      this.rock(car, dt);

      if (car.knockT > 0) {
        // Just got rammed: sliding to a stop, driver stunned.
        car.knockT -= dt;
        this.slide(car, dt);
        car.speed = 0;
        car.braking = true;
      } else if (car.backT > 0) {
        // Untangling a gridlock: reversing slowly straight back, as far as there's room.
        car.backT -= dt;
        this.backUp(car, dt);
      } else switch (car.state) {
        case 'cruise': this.updateCruise(car, dt, player); break;
        case 'signal': this.updateSignal(car, dt, player); break;
        case 'park': this.updatePark(car, dt, player); break;
        case 'abort': this.updateAbort(car, dt); break;
        case 'parked': this.updateParked(car, dt); break;
        case 'leave-wait': this.updateLeaveWait(car); break;
        case 'leave-out': this.updateLeaveOut(car, dt); break;
        case 'leave-back': this.updateLeaveBack(car, dt); break;
        case 'retreat': this.updateRetreat(car, dt); break;
      }
      this.watchStuck(car, dt);
      if (car.type.bike) {
        const yaw = wrapAngle(car.heading - car.ph) / dt;
        car.lean = damp(car.lean, clamp(-yaw * car.speed * 0.07, -0.45, 0.45), 6, dt);
      }
      car.wheelRot += ((car.reverse ? -1 : 1) * car.speed * dt) / car.type.wheelR;
      car.body.setNextKinematicTranslation({ x: car.x, y: 0, z: car.z });
      car.body.setNextKinematicRotation(quatFromHeading(car.heading));
      // Everyone after this car in this step sees where it is now, not where it was: two cars
      // each making a safe little move at the same moment mustn't add up to touching.
      const o = obs[ci];
      const mh = car.reverse ? car.heading + Math.PI : car.heading;
      o.x = car.x;
      o.z = car.z;
      o.heading = car.heading;
      o.vx = Math.sin(mh) * car.speed;
      o.vz = Math.cos(mh) * car.speed;
    }

    this.separate();
    for (const c of this.settledCars.splice(0)) if (c.bay && this.cars.includes(c)) this.hooks.settled(c, c.bay);

    // Remove cars that reached the edge of the map (or slipped away); queue replacements.
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      if (c.vanish) {
        this.destroy(c);
        this.cars.splice(i, 1);
        continue;
      }
      if (c.state !== 'cruise' || c.path.length < 2) continue;
      const lastEdge = EDGES[c.path.lastTag];
      if (!lastEdge || !NODES[lastEdge.to].terminal) continue;
      const tr = c.path.track(c.x, c.z, 0);
      if (tr.remaining < 2) {
        this.destroy(c);
        this.cars.splice(i, 1);
        if (c.respawn) this.queue.push({ at: this.time + rand(1.5, 4), role: c.role === 'hunter' ? 'hunter' : 'cruiser' });
      }
    }
  }

  /**
   * Last line of defence: AI cars never end up inside each other. The driving
   * rules already keep them apart; if two have somehow come to overlap anyway
   * (two little moves at once, a turn swinging a back end round), nudge one of
   * them out: a motorbike or the one moving, never a car settled in a bay.
   */
  private separate() {
    const cars = this.cars;
    for (let i = 0; i < cars.length; i++) {
      const a = cars[i];
      for (let j = i + 1; j < cars.length; j++) {
        const b = cars[j];
        if (Math.abs(a.x - b.x) > 6 || Math.abs(a.z - b.z) > 6) continue;
        const sep = separation(a.x, a.z, a.heading, a.halfW, a.halfL, b.x, b.z, b.heading, b.halfW, b.halfL);
        if (!sep || sep.depth < 0.03) continue;
        const fixed = (c: AICar) => c.state === 'parked' || c.state === 'leave-wait';
        let mover = b, dir = 1;
        if (fixed(b) || (!fixed(a) && (a.type.bike && !b.type.bike || (a.type.bike === b.type.bike && a.speed > b.speed)))) { mover = a; dir = -1; }
        if (fixed(mover)) continue;
        const push = sep.depth - 0.02;
        mover.x += sep.nx * push * dir;
        mover.z += sep.nz * push * dir;
        mover.body.setNextKinematicTranslation({ x: mover.x, y: 0, z: mover.z });
      }
    }
  }

  // ---------- motion ----------

  private move(car: AICar, dt: number, tr: TrackResult, vTarget: number, radius: number) {
    const desired = Math.atan2(tr.tx - car.x, tr.tz - car.z);
    const motion = car.reverse ? car.heading + Math.PI : car.heading;
    const diff = wrapAngle(desired - motion);
    // Slow right down for sharp turns, so tight real-world corners are taken at walking pace.
    let target = vTarget * clamp(1 - Math.abs(diff) / 1.2, 0.15, 1);
    if (vTarget > 2) target = Math.max(target, Math.min(vTarget, 2));
    const acc = target > car.speed ? 3.5 : 8;
    car.speed = Math.max(0, car.speed + clamp(target - car.speed, -acc * dt, acc * dt));
    // Like a real car: no turning on the spot. Crawling cars may turn a bit tighter.
    const r = car.speed < 3 ? Math.max(2.6, radius * Math.max(car.speed, 0.1) / 3) : radius;
    const maxRate = car.speed / r;
    car.heading = wrapAngle(car.heading + clamp(diff, -maxRate * dt, maxRate * dt));
    // Watchdog: circling around a corner too tight to make? Move on to the next waypoint.
    if (Math.abs(diff) > 1.2 && car.speed > 0.5) car.orbitT += dt;
    else car.orbitT = Math.max(0, car.orbitT - dt);
    if (car.orbitT > 4) {
      car.orbitT = 0;
      car.path.seg = Math.min(car.path.seg + 1, Math.max(0, car.path.length - 2));
    }
    const mh = car.reverse ? car.heading + Math.PI : car.heading;
    car.x += Math.sin(mh) * car.speed * dt;
    car.z += Math.cos(mh) * car.speed * dt;
    car.braking = target < car.speed - 0.4 || car.speed < 0.15;
  }

  /**
   * Free distance to the nearest obstacle on the road ahead. "Ahead" means
   * along the car's own path (so it works round corners and ignores cars
   * parked at the kerb or in the oncoming lane), plus a safety net that never
   * lets the car move into anything it would touch.
   */
  private gapAhead(car: AICar, tr: TrackResult, opts: { skipPlayer?: boolean; onlyPlayer?: boolean } = {}): Blocked {
    const mh = car.reverse ? car.heading + Math.PI : car.heading;
    const fx = Math.sin(mh), fz = Math.cos(mh);
    const res: Blocked = { gap: Infinity, isPlayer: false, id: -1, offLine: false };
    // Where the car will be a moment from now, including how far it turns, so
    // the safety net also catches the corners swinging out in a turn. `tr` is
    // the same steering target move() uses, so the turn is predicted in the
    // right direction. Over the next 0.6 m a car turns at most ~0.6/R radians;
    // check the straight-on pose plus points along the turn, because the back
    // end swings out mid-turn and checking only the end point can miss a clip.
    const turn = clamp(wrapAngle(Math.atan2(tr.tx - car.x, tr.tz - car.z) - mh), -0.2, 0.2);
    // At a crawl a car turns almost on the spot, swinging its back end out more than it moves
    // forward: check that too (a little turn with hardly any forward motion).
    const poses: [number, number, number][] = [
      [car.x + fx * 0.6, car.z + fz * 0.6, car.heading],
      ...[0.25, 0.5, 1].map((f): [number, number, number] => [car.x + fx * 0.6 * f, car.z + fz * 0.6 * f, car.heading + turn * f]),
      [car.x + fx * 0.05, car.z + fz * 0.05, car.heading + turn * 0.25],
    ];
    const reach = car.halfL + 3.5;
    // A car is reversing out into a junction on our route: wait outside it.
    const myEdge = EDGES[car.path.currentTag];
    for (const [nodeId, holder] of this.junctionHold) {
      if (holder === car.id) continue;
      const n = NODES[nodeId];
      // Cars on the street the reversing car is backing out of are heading out
      // through the junction, away from it: let them clear it.
      if (myEdge && myEdge.seg === this.byId.get(holder)?.wrongStreet) continue;
      if (Math.hypot(n.x - car.x, n.z - car.z) < JUNCTION_BOX) continue; // already inside: clear out
      const pr = car.path.probe(car.x, car.z, n.x, n.z, 30);
      if (pr && pr.lat < 6) {
        const g = pr.along - car.halfL - JUNCTION_BOX;
        if (g < res.gap) { res.gap = g; res.isPlayer = false; res.id = holder; res.offLine = false; }
      }
    }
    this.gapWait(car, res);
    const M = 0.1; // personal space margin
    // A motorbike squeezing past keeps a bit more space from other vehicles (their back ends swing out in a turn).
    const Mv = car.type.bike ? 0.2 : M;
    for (const o of this.obstacles) {
      if (o.id === car.id || (car.squeezeT > 0 && o.id === car.squeezeId)) continue;
      const rx = o.x - car.x, rz = o.z - car.z;
      if (rx * rx + rz * rz > 34 * 34) continue;
      let g = Infinity;
      // 1. Is it in our lane, down the road we're about to drive? (The options
      //    only filter this "should I queue behind it" check.)
      const consider = !(opts.skipPlayer && o.isPlayer) && !(opts.onlyPlayer && !o.isPlayer);
      if (consider && !(car.ignoreT > 0 && o.id === car.ignoreId)) {
        const pr = car.path.probe(car.x, car.z, o.x, o.z, 30);
        if (pr) {
          const dh = o.heading - Math.atan2(pr.dx, pr.dz);
          const c = Math.abs(Math.cos(dh)), s = Math.abs(Math.sin(dh));
          const extAlong = c * o.halfL + s * o.halfW;
          const extLat = s * o.halfL + c * o.halfW;
          if (pr.lat <= car.halfW + extLat + 0.05) { // tight: double-parkers leave just enough room to squeeze past
            // Anticipate things moving toward us (e.g. the player reversing out of a bay).
            const closing = Math.max(0, -((o.vx ?? 0) * pr.dx + (o.vz ?? 0) * pr.dz));
            g = pr.along - car.halfL - extAlong - closing * 0.9 - (o.room ?? 0);
          }
        }
      }
      // 2. Safety net, for everything, always: never make contact with anything
      //    worse. Already touching? Only moves that don't dig in deeper are allowed.
      let offLine = false;
      let next = 0;
      const m = o.id > PED_ID_BASE && !o.isPlayer ? Mv : M;
      if (rx * rx + rz * rz < (reach + o.halfL) ** 2) {
        for (const [px, pz, ph] of poses) next = Math.max(next, overlapDepth(px, pz, ph, car.halfW + m, car.halfL + m, o.x, o.z, o.heading, o.halfW, o.halfL));
      }
      if (next > 0) {
        const now = overlapDepth(car.x, car.z, car.heading, car.halfW + m, car.halfL + m, o.x, o.z, o.heading, o.halfW, o.halfL);
        // Inside its personal space already, moves that don't go deeper are fine, but the bodies
        // themselves must never touch more. (Depth is measured along the axis that overlaps least,
        // so a long vehicle's back end swinging into someone in a turn can look "no deeper".)
        let real = 0;
        for (const [px, pz, ph] of poses) real = Math.max(real, overlapDepth(px, pz, ph, car.halfW, car.halfL, o.x, o.z, o.heading, o.halfW, o.halfL));
        const touching = real > 1e-3 && real > overlapDepth(car.x, car.z, car.heading, car.halfW, car.halfL, o.x, o.z, o.heading, o.halfW, o.halfL) + 1e-4;
        if (next > now + 1e-4 || touching) {
          offLine = g === Infinity;
          g = Math.min(g, 0);
        }
      }
      if (g < res.gap) { res.gap = g; res.isPlayer = o.isPlayer; res.id = o.id; res.offLine = offLine; }
    }
    return res;
  }

  /** Speed limit for the gap ahead; also slams the brakes if something cut in very close. */
  private limitForGap(car: AICar, blocked: Blocked) {
    if (blocked.gap < car.gapPref * 0.5) car.speed = 0;
    return gapSpeed(blocked.gap, car.gapPref);
  }

  /**
   * If the chain of "who is waiting for whom" starting at this car loops back
   * to it (A waits for B, B waits for A), return the cars in that loop. A queue
   * that ends at the player, a double-parker or a moving car is NOT a gridlock.
   */
  private gridlockCycle(car: AICar): number[] | null {
    const ids = [car.id];
    let id = car.blockedBy;
    for (let i = 0; i < 12; i++) {
      if (id === car.id) return ids;
      const next = this.byId.get(id);
      if (!next || next.blockedBy < 0) return null;
      ids.push(next.id);
      id = next.blockedBy;
    }
    return null;
  }

  /**
   * A short two-way gap between two junctions coming up on our route (a
   * break in a central divider): one direction at a time. Claim it when we're
   * close; if a car is crossing it the other way, wait outside the junction
   * (and go next).
   */
  private gapWait(car: AICar, res: Blocked) {
    if (car.state !== 'cruise') return;
    const tags = car.path.tags;
    for (let i = car.path.seg + 1, prev = car.path.currentTag; i < tags.length && i < car.path.seg + 40; i++) {
      const id = tags[i];
      if (id === prev) continue;
      const from = prev; // the road we come into the junction on
      prev = id;
      if (id < 0 || !isGapLane(id)) continue;
      const e = EDGES[id];
      const hold = this.gapHold.get(e.seg);
      if (hold?.cars.has(car.id)) return; // we're crossing
      if (car.path.currentTag === id) return; // in there already (shouldn't happen): get out
      const start = e.pts[0];
      const pr = car.path.probe(car.x, car.z, start[0], start[1], 30);
      if (!pr) return;
      // Stop line: outside the junction before the gap.
      const n = NODES[e.from];
      const box = Math.hypot(n.x - start[0], n.z - start[1]) + n.r + 1;
      const g = pr.along - car.halfL - box;
      if (g > 3) return; // not there yet
      const next = this.gapNext.get(e.seg);
      const sameWay = (w: { lane: number; from: number }) => w.lane === id && w.from === from;
      // Our turn: nobody crossing and we're next (or nobody's waiting), or
      // cars from our road are crossing our way and nobody else is waiting yet.
      const ourTurn = !hold ? !next || sameWay(next) : sameWay(hold) && !next;
      // Already past the stop line (we'd only block the junction by stopping now): go.
      const committed = g < -1.5;
      if (committed && hold && !sameWay(hold)) return;
      if ((ourTurn && car.gapCd <= 0) || committed) {
        if (hold) hold.cars.add(car.id);
        else this.gapHold.set(e.seg, { cars: new Set([car.id]), lane: id, from, t: this.time });
        if (next?.car === car.id) this.gapNext.delete(e.seg);
        return;
      }
      // Wait at the stop line (and be next, if nobody is yet).
      if (!next && hold && !sameWay(hold)) this.gapNext.set(e.seg, { car: car.id, lane: id, from });
      const blocker = hold ? [...hold.cars][0] : next ? next.car : -1;
      const gg = Math.max(g, 0);
      if (gg < res.gap) { res.gap = gg; res.isPlayer = false; res.id = blocker; res.offLine = false; }
      return;
    }
  }

  /** Slide gently toward the path line and turn to match its direction. */
  private easeOntoPath(car: AICar, dt: number) {
    const P = car.path.pts;
    if (P.length < 2) return;
    const i = Math.min(car.path.seg, P.length - 2);
    const a = P[i], b = P[i + 1];
    const abx = b.x - a.x, abz = b.z - a.z;
    const len = Math.hypot(abx, abz) || 1;
    const t = Math.max(0, Math.min(len, ((car.x - a.x) * abx + (car.z - a.z) * abz) / len));
    const qx = a.x + (abx / len) * t, qz = a.z + (abz / len) * t;
    const dx = qx - car.x, dz = qz - car.z;
    const d = Math.hypot(dx, dz);
    const step = Math.min(d, 0.7 * dt);
    const want = car.reverse ? Math.atan2(-abx, -abz) : Math.atan2(abx, abz);
    const x2 = d > 1e-3 ? car.x + (dx / d) * step : car.x;
    const z2 = d > 1e-3 ? car.z + (dz / d) * step : car.z;
    const h2 = wrapAngle(car.heading + clamp(wrapAngle(want - car.heading), -0.5 * dt, 0.5 * dt));
    // Only adjust if there's room to do it (and never so the bodies touch more: see gapAhead).
    for (const o of this.obstacles) {
      if (o.id === car.id) continue;
      if (Math.abs(o.x - car.x) > 8 || Math.abs(o.z - car.z) > 8) continue;
      const next = overlapDepth(x2, z2, h2, car.halfW + 0.05, car.halfL + 0.05, o.x, o.z, o.heading, o.halfW, o.halfL);
      if (next > 0 && next > overlapDepth(car.x, car.z, car.heading, car.halfW + 0.05, car.halfL + 0.05, o.x, o.z, o.heading, o.halfW, o.halfL) + 1e-4) return;
      const real = overlapDepth(x2, z2, h2, car.halfW, car.halfL, o.x, o.z, o.heading, o.halfW, o.halfL);
      if (real > 1e-3 && real > overlapDepth(car.x, car.z, car.heading, car.halfW, car.halfL, o.x, o.z, o.heading, o.halfW, o.halfL) + 1e-4) return;
    }
    car.x = x2;
    car.z = z2;
    car.heading = h2;
  }

  /** Waiting behind something: honk at the player, or take turns to untangle a gridlock. */
  private handleBlocked(car: AICar, dt: number, blocked: Blocked) {
    if (car.speed < 0.3 && blocked.gap < car.gapPref + 2.5) {
      car.blockedBy = blocked.id;
      car.waitT += dt;
      if (blocked.id <= PED_ID_BASE) {
        // Someone crossing in front: wait, and the impatient ones toot at them.
        if (car.waitT > 2.4 - 1.4 * this.aggression && car.honkCd <= 0 && this.globalHonkCd <= 0) {
          this.honk(car, rand(0.2, 0.4), rand(0.95, 1.3));
          car.honkCd = rand(3, 5);
          this.globalHonkCd = 1;
        }
        return;
      }
      if (blocked.id <= -100) {
        // Stuck behind a double-parker: lean on the horn, and eventually it moves.
        if (car.waitT > 2.5 && car.honkCd <= 0 && this.globalHonkCd <= 0) {
          this.honk(car, rand(0.3, 0.8), rand(0.9, 1.25));
          car.honkCd = rand(2.5, 4);
          this.globalHonkCd = 0.8;
        }
        if (car.waitT > 12) {
          car.waitT = 0;
          this.hooks.doubleParkerGivesUp(blocked.id);
          return;
        }
      }
      if (blocked.offLine && car.waitT > 0.8 && car.waitT < 8) {
        // Our lane is clear; we just came out of a turn off-line next to
        // something. Ease back onto the lane centre, like a driver adjusting.
        // (If that hasn't worked in a few seconds, e.g. two cars merging
        // into the same lane side by side, fall through and take turns.)
        this.easeOntoPath(car, dt);
        return;
      }
      const blocker = this.byId.get(blocked.id);
      const wrongBlocker = !!blocker && blocker.role === 'wrongway' && blocker.onWrong && blocker.state === 'cruise';
      // You've stopped in the road and they've waited long enough: drive round you if there's room.
      if (blocked.isPlayer && this.tryPassing(car, dt)) return;
      if (blocked.isPlayer && car.aggressive) return; // a tailgater: see updateTailgate
      if (blocked.isPlayer || wrongBlocker) {
        // At a wrong-way driver: lean on it. At you: a short toot now and then, not a constant blare.
        if (car.waitT > (wrongBlocker ? 1.2 : 3.5 - 1.5 * this.aggression) && car.honkCd <= 0 && this.globalHonkCd <= 0) {
          this.honk(car, wrongBlocker ? rand(0.25, 0.6) : rand(0.18, 0.4), rand(0.9, 1.25));
          car.honkCd = (wrongBlocker ? rand(3.5, 6) : rand(6, 10)) * (1 - 0.3 * this.aggression);
          this.globalHonkCd = wrongBlocker ? 1.2 - 0.6 * this.aggression : 2.2 - 0.8 * this.aggression;
          if (wrongBlocker) blocker.shame += blocker.type.bike ? 0.3 : 0.6;
        }
      } else if (car.waitT > 3 && !car.onWrong) {
        const cycle = this.gridlockCycle(car);
        if (cycle) {
          if (car.gridT === 0) { car.gridX = car.x; car.gridZ = car.z; }
          car.gridT += dt;
        }
        if (cycle && car.gridT > 20 && this.resolveGridlock(car, cycle, blocked.id)) return;
        if (cycle) {
          // Everyone in the loop agrees on whose turn it is; the turn rotates
          // every 3 s in case the chosen car still can't get past.
          cycle.sort((a, b) => a - b);
          if (cycle[Math.floor(this.time / 3) % cycle.length] === car.id) {
            // My last turn got me nowhere (e.g. the other car can't swing its
            // tail round because I'm right behind it): back up a little first.
            const wasted = Number.isFinite(car.turnX) && Math.hypot(car.x - car.turnX, car.z - car.turnZ) < 0.3;
            car.turnX = car.x;
            car.turnZ = car.z;
            if (wasted && car.state === 'cruise') car.backT = 1.4;
            car.ignoreId = blocked.id;
            car.ignoreT = 3;
            car.waitT = 0;
          }
        }
      }
    } else {
      car.waitT = Math.max(0, car.waitT - dt);
    }
  }

  /**
   * The player rammed this car: it slides off (vx, vz m/s, w rad/s), rocks on
   * its springs, and the driver stops for `stun` seconds (then honks and
   * carries on along its route).
   */
  knock(car: AICar, vx: number, vz: number, w: number, roll: number, pitch: number, stun: number) {
    car.kvx += vx;
    car.kvz += vz;
    car.kw = clamp(car.kw + w, -1.5, 1.5);
    car.vRoll += roll * TILT_W;
    car.vPitch += pitch * TILT_W;
    car.knockT = Math.max(car.knockT, stun);
    car.speed = 0;
  }

  /** Lean on the horn at the player (after being rammed). */
  honkBack(car: AICar) {
    this.honk(car, rand(0.6, 1.1), rand(0.85, 1.05));
    car.honkCd = 3;
  }

  /** The driver says something: a speech bubble over the car (and a muffled voice). */
  say(car: AICar, text: string, kind: CarSpeech, secs = 2.6) {
    car.bubble = text;
    car.bubbleKind = kind;
    car.bubbleT = secs;
    car.sayCd = secs + rand(1.5, 3);
    this.hooks.said(car, kind);
  }

  /**
   * The player flashed their headlights. Cars in the beam react: a car waiting
   * to pull out of a bay takes it as "go ahead" (only if you've stopped for
   * it), wrong-way drivers get the message (a bit gentler than a honk), the
   * car you're stuck behind grumbles, and oncoming drivers sometimes flash
   * back. Returns how many drivers reacted.
   */
  playerFlash(px: number, pz: number, heading: number, giveWay: boolean) {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    let n = 0;
    for (const c of this.cars) {
      const rx = c.x - px, rz = c.z - pz;
      const d = Math.hypot(rx, rz);
      if (d > 40 || d < 1) continue;
      const ahead = (rx * fx + rz * fz) / d;
      // In the beam (about 35° either side). A driver waiting to pull out
      // also sees you in their mirror, so anywhere well in front counts.
      if (ahead < (c.state === 'leave-wait' ? 0.3 : 0.8)) continue;
      const same = Math.sin(c.heading) * fx + Math.cos(c.heading) * fz;
      if (c.role === 'wrongway' && c.state === 'cruise' && c.onWrong) {
        if (d > 30) continue;
        const sh = c.type.bike ? 0.35 : 0.7;
        c.shame += sh;
        c.shameFromPlayer += sh;
        if (c.sayCd <= 0) this.say(c, pick(c.type.bike ? BIKE_WRONGWAY_LINES : FLASH_WRONGWAY), 'angry');
        if (Math.random() < 0.4) c.flashT = 0.45;
        n++;
      } else if (c.state === 'leave-wait') {
        if (!giveWay || c.waved || d > 30) continue;
        c.waved = true;
        this.say(c, pick(FLASH_THANKS), 'sorry');
        n++;
      } else if (c.state === 'parked') {
        continue;
      } else if (same < -0.6) {
        if (Math.random() < 0.35) c.flashT = 0.45; // oncoming: flashes back
      } else if (same > 0.6 && d < 22 && c.slow && c.state === 'cruise') {
        this.hurry(c);
        n++;
      } else if (same > 0.6 && d < 22 && c.sayCd <= 0) {
        this.say(c, pick(FLASH_AHEAD), 'angry');
        n++;
      }
    }
    return n;
  }

  private honk(car: AICar, duration: number, pitch: number) {
    car.honkT = duration;
    car.honkCount++;
    this.hooks.horn(car, duration, pitch);
  }

  // ---------- states ----------

  private extendRoute(car: AICar, remaining: number) {
    let guard = 0;
    while (remaining < 35 && guard++ < 6) {
      const last = EDGES[car.path.lastTag];
      if (!last || NODES[last.to].terminal) return;
      const target = car.role !== 'hunter' ? null : car.chopFor >= 0 ? this.bays[car.chopFor] : this.huntTarget(last.to, car);
      if (car.role === 'hunter') car.targetBay = target?.id ?? -1;
      const ne = (target && edgeToward(last, EDGES[target.lane], target.s)) || nextEdge(last);
      if (!ne) return;
      const lp = car.path.last!;
      for (const p of this.laneLine(car, ne)) car.path.push(p[0], p[1], ne.id);
      remaining += Math.hypot(ne.pts[0][0] - lp.x, ne.pts[0][1] - lp.z) + ne.len;
    }
  }

  private updateCruise(car: AICar, dt: number, player: PlayerInfo) {
    const tr = car.path.track(car.x, car.z, 3 + car.speed * 0.45);
    this.extendRoute(car, tr.remaining);
    car.path.compact();
    const e = EDGES[car.path.currentTag];
    if (e) car.cruise = e.speed * (e.wrongWay ? 1 : car.slow && car.hurryT > 0 ? 0.75 : car.speedMul);
    const blocked = this.gapAhead(car, tr);
    let v = Math.min(car.cruise, this.limitForGap(car, blocked));
    if (car.slow && this.updateSlow(car, dt, e)) v = 0;
    this.move(car, dt, tr, v, car.type.bike ? 3 : 4.5);
    this.handleBlocked(car, dt, blocked);
    car.signal = null;
    if (car.type.bike) this.updateBike(car, dt, blocked, player);
    if (car.passing) this.updatePassing(car);
    if (!car.slow) this.tootAtSlow(car, dt, blocked);
    if (car.aggressive) this.updateTailgate(car, dt, blocked, player);
    if (car.role === 'wrongway') this.updateWrongWay(car, dt, e, blocked);
    if (car.role === 'hunter' && car.huntCd <= 0) {
      car.huntCd = 0.15;
      this.tryHunt(car, player);
    }
  }

  /**
   * Stuck behind you (you've stopped in the road): after waiting a while,
   * if the road beside you is clear, swing out round you and cut back in just
   * in front: the oncoming lane on a two-way road, either side of a wide
   * one-way street. Needs nothing coming, nobody crossing, and enough street
   * left to get back in before the junction. True if it's going for it.
   */
  private tryPassing(car: AICar, dt: number): boolean {
    car.passCd -= dt;
    const pl = this.player;
    if (!pl || car.passCd > 0 || car.passing || car.type.bike || car.role === 'wrongway' || car.role === 'leaver' || car.state !== 'cruise') return false;
    const wait = (car.aggressive ? 3 : 7 - 3 * this.aggression) * car.passWait;
    if (car.waitT < wait || pl.speed > 0.5) return false;
    car.passCd = 2; // (if it can't now, look again in a bit)
    const e = EDGES[car.path.currentTag];
    if (!e || e.wrongWay) return false;
    // Everything in this lane's frame: distance along it, and sideways (+ = left).
    const frame = (x: number, z: number) => {
      const s = alongLane(e, x, z);
      const p = lanePoint(e, s);
      return { s, lat: (x - p.x) * p.tz - (z - p.z) * p.tx };
    };
    const me = frame(car.x, car.z), you = frame(pl.x, pl.z);
    const ahead = you.s - me.s;
    if (ahead < 2 || ahead > 16) return false;
    // Out fully before your back bumper, stay out till 3 m clear of your front, then back in over 8 m.
    const pastYou = you.s + pl.halfL + car.halfL + 3;
    const merge = pastYou + 8;
    if (merge > e.len - 4) return false; // not enough street left before the junction
    // Which side: round you to the right (into the oncoming lane) on a two-way road; either side of a one-way one.
    // As much clearance as the road allows (up to a metre), but at least half a metre.
    const lo = e.oneway ? -(e.width / 2 - car.halfW - 0.1) : -(e.width - e.offset) + car.halfW + 0.1;
    const hi = e.oneway ? e.width / 2 - car.halfW - 0.1 : e.offset - car.halfW - 0.1;
    const sum = pl.halfW + car.halfW;
    const sides: number[] = [];
    const right = Math.max(you.lat - sum - 1, lo);
    if (right <= you.lat - sum - 0.55) sides.push(right);
    const left = Math.min(you.lat + sum + 1, hi);
    if (e.oneway && left >= you.lat + sum + 0.55) sides.push(left);
    const h = Math.atan2(lanePoint(e, me.s).tx, lanePoint(e, me.s).tz);
    for (const L of sides) {
      // Nothing beside you or coming the other way along there (cars, people, double-parkers, jams).
      let free = true;
      for (const o of this.obstacles) {
        if (o.id === car.id || o.isPlayer || Math.abs(o.x - car.x) > 70 || Math.abs(o.z - car.z) > 70) continue;
        const f = frame(o.x, o.z);
        if (f.s > me.s - 8 && f.s < merge + 30 && Math.abs(f.lat - L) < car.halfW + o.halfW + 1.6) { free = false; break; }
      }
      if (!free) continue;
      // Go: back off to a 6 m gap first (if there's room behind), then out (fully out before
      // its nose reaches your back bumper), past and back in.
      const gap = ahead - pl.halfL - car.halfL;
      let back = Math.max(0, 6 - gap);
      if (back > 0.2 && this.poseClear(car, car.x - Math.sin(h) * back, car.z - Math.cos(h) * back, h)) car.backT = back / 1.1;
      else back = 0;
      const sFrom = me.s - back;
      const outAt = Math.max(sFrom + 4, you.s - pl.halfL - car.halfL - 0.5);
      car.path.clear();
      car.path.push(car.x, car.z, e.id);
      for (const [s, lat] of [[(sFrom + outAt) / 2, L * 0.55], [outAt, L], [pastYou, L], [merge, 0]] as [number, number][]) {
        const q = lanePoint(e, s, lat);
        car.path.push(q.x, q.z, e.id);
      }
      this.pushLaneRest(car, e, merge + 1);
      car.passing = true;
      car.waitT = 0;
      car.passCd = 8;
      return true;
    }
    return false;
  }

  /** Driving round you: once it's past, a toot (and now and then a word) as it cuts back in. */
  private updatePassing(car: AICar) {
    const pl = this.player;
    if (!pl) return;
    const fx = Math.sin(pl.heading), fz = Math.cos(pl.heading);
    if ((car.x - pl.x) * fx + (car.z - pl.z) * fz < pl.halfL + car.halfL) return; // not past yet
    car.passing = false;
    if (car.honkCd <= 0 && Math.random() < 0.6) {
      this.honk(car, rand(0.15, 0.3), rand(1, 1.2));
      car.honkCd = 4;
    }
    if (car.sayCd <= 0 && Math.random() < TALK.honked) this.say(car, pick(CUT_IN_LINES), 'angry');
  }

  /**
   * A motorbike in traffic. Stuck on its side of a one-way street (a
   * double-parker, a car hugging that edge)? Switch to the other side. And it
   * honks at anyone up ahead with their indicator or hazards on.
   */
  private updateBike(car: AICar, dt: number, blocked: Blocked, player: PlayerInfo) {
    car.signalHonkCd -= dt;
    const stuck = car.speed < 0.5 && blocked.gap < 3 && blocked.id !== -1 && blocked.id > PED_ID_BASE;
    car.sideT = stuck ? car.sideT + dt : Math.min(0, car.sideT + dt);
    const e = EDGES[car.path.currentTag];
    if (car.sideT > 1.2 && e && e.oneway && car.role === 'cruiser') {
      car.sideT = -2; // (give the new side a go before switching back)
      car.splitSide = car.splitSide === 1 ? -1 : 1;
      car.path.clear();
      car.path.push(car.x, car.z, e.id);
      this.pushLaneRest(car, e, alongLane(e, car.x, car.z) + 3);
    }
    if (car.signalHonkCd > 0 || car.role === 'wrongway') return;
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const ahead = (x: number, z: number, h: number) => {
      const rx = x - car.x, rz = z - car.z, d = Math.hypot(rx, rz);
      return d > 1 && d < 15 && rx * fx + rz * fz > d * 0.7 && Math.cos(h - car.heading) > 0.5;
    };
    let target = !!player.signal && ahead(player.x, player.z, player.heading);
    if (!target) for (const c of this.cars) if (c !== car && (c.signal || c.hazard) && c.state !== 'parked' && ahead(c.x, c.z, c.heading)) { target = true; break; }
    if (!target) return;
    car.signalHonkCd = rand(4, 7);
    if (car.sayCd <= 0 && Math.random() < TALK.bikeSignal) this.say(car, pick(BIKE_SIGNAL_LINES), 'angry', 2.2);
    this.honk(car, rand(0.25, 0.5), 1.45);
  }

  /**
   * A slow driver: every so often it stops dead mid-street for a few seconds
   * to peer at the shops (never in a junction, and not while hurried). True
   * while it's stopped.
   */
  private updateSlow(car: AICar, dt: number, e: GEdge | undefined) {
    car.hurryT -= dt;
    if (car.peerT > 0) {
      car.peerT -= dt;
      return car.peerT > 0;
    }
    car.peerCd -= dt;
    if (car.peerCd > 0 || car.hurryT > 0 || !e) return false;
    car.peerCd = rand(6, 13);
    // Mid-block only: well clear of the junctions at both ends of the street.
    const a = NODES[e.from], b = NODES[e.to];
    if (!a || !b || Math.hypot(car.x - a.x, car.z - a.z) < a.r + 10 || Math.hypot(car.x - b.x, car.z - b.z) < b.r + 14) return false;
    car.peerT = rand(1.8, 3.8);
    if (car.sayCd <= 0 && Math.hypot(car.x - this.playerX, car.z - this.playerZ) < 35 && Math.random() < 0.6) {
      this.say(car, pick(SLOW_PEER), 'sorry', 2.4);
    }
    return true;
  }

  /** Crawling along behind a slow driver: after a while, a toot (the impatient ones sooner). */
  private tootAtSlow(car: AICar, dt: number, blocked: Blocked) {
    const ahead = blocked.id > 0 && blocked.gap < 8 ? this.byId.get(blocked.id) : undefined;
    if (!ahead?.slow || ahead.state !== 'cruise' || car.role === 'wrongway') {
      car.behindSlowT = Math.max(0, car.behindSlowT - dt);
      return;
    }
    car.behindSlowT += dt;
    if (car.behindSlowT > (car.aggressive ? 2.5 : 5) && car.honkCd <= 0 && this.globalHonkCd <= 0) {
      car.behindSlowT = 0;
      this.honk(car, rand(0.25, 0.6), rand(0.9, 1.25));
      car.honkCd = rand(4, 7);
      this.globalHonkCd = 1.2 - 0.6 * this.aggression;
      if (Math.random() < 0.35) this.hurry(ahead, TALK.honkedByCar);
    }
  }

  /** Honked or flashed at: the slow driver speeds up for a bit (and, with chance `talk`, says something). */
  private hurry(car: AICar, talk = 1) {
    car.peerT = 0;
    car.peerCd = rand(8, 14);
    car.hurryT = rand(6, 9);
    if (car.sayCd <= 0 && Math.random() < talk) {
      const rude = Math.random() < 0.5;
      this.say(car, pick(rude ? SLOW_RUDE : SLOW_SORRY), rude ? 'angry' : 'sorry');
    }
  }

  /**
   * The player honked: a slow driver up ahead (in front of you, within 25 m)
   * gets the message and hurries up for a bit. Returns how many did.
   */
  hurrySlow(px: number, pz: number, heading: number) {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    let n = 0;
    for (const c of this.cars) {
      if (!c.slow || c.state !== 'cruise') continue;
      const rx = c.x - px, rz = c.z - pz;
      const d = Math.hypot(rx, rz);
      if (d > 25 || d < 1 || rx * fx + rz * fz < d * 0.6) continue;
      this.hurry(c, n === 0 ? TALK.honked : 0); // (only one answers)
      n++;
    }
    return n;
  }

  private updateWrongWay(car: AICar, dt: number, e: GEdge | undefined, blocked: Blocked) {
    car.onWrong = !!e && e.wrongWay;
    if (car.onWrong && e) car.wrongStreet = e.seg;
    if (car.onWrong && !car.announced && e) {
      car.announced = true;
      this.hooks.wrongWayEntered(car, e.name || 'a one-way street');
    }
    if (car.announced && !car.onWrong) {
      car.role = 'cruiser'; // made it out the far end: just normal traffic now
      return;
    }
    if (!car.onWrong) return;
    // Stuck head-on with something: frustration slowly builds.
    if (car.speed < 0.3 && blocked.gap < car.gapPref + 2.5) {
      car.shame += 0.2 * dt;
      if (blocked.isPlayer) car.shameFromPlayer += 0.2 * dt;
    }
    if (car.shame >= SHAME_LIMIT) this.startRetreat(car);
  }

  /**
   * Give up: reverse back to the junction the car came in from and back into a
   * side road there, so it ends up facing a legal way out. If that junction
   * has no side road, keep reversing back up the street, block by block.
   */
  private startRetreat(car: AICar) {
    const w = EDGES[car.path.currentTag];
    if (!w || !w.wrongWay) return;
    const back: GEdge[] = [w]; // wrong lanes to reverse along, nearest first
    let arms: GEdge[] = [];
    for (let k = 0; k < 4; k++) {
      const cur = back[back.length - 1];
      arms = incoming(cur.from).filter((l) => l.seg !== cur.seg && l.len > 9);
      if (arms.length) break;
      const prev = EDGES.find((x) => x.wrongWay && x.to === cur.from && x.name === cur.name && x.seg !== cur.seg);
      if (!prev) break;
      back.push(prev);
    }
    if (arms.length === 0) {
      // Truly nowhere to back into. Out of the player's sight it just slips
      // away; otherwise it waits a bit and tries again.
      const p = this.obstacles.find((o) => o.isPlayer);
      if (!p || Math.hypot(p.x - car.x, p.z - car.z) > 70) car.vanish = true;
      else car.shame = SHAME_LIMIT - 1;
      return;
    }
    const last = back[back.length - 1];
    const node = NODES[last.from];
    const s0 = lanePoint(last, 0);
    const sideways = arms.filter((l) => {
      const end = lanePoint(l, l.len);
      return Math.abs(end.tx * s0.tx + end.tz * s0.tz) < 0.8;
    });
    const L = pick(sideways.length ? sideways : arms);
    car.path.clear();
    car.path.push(car.x, car.z);
    for (const e of back) {
      const st = lanePoint(e, 0);
      if (Math.hypot(st.x - car.x, st.z - car.z) > 3) car.path.push(st.x, st.z);
    }
    const lEnd = lanePoint(L, L.len), lIn = lanePoint(L, Math.max(0, L.len - 7.5));
    car.path.push(lEnd.x, lEnd.z);
    car.path.push(lIn.x, lIn.z);
    car.reverse = true;
    car.state = 'retreat';
    car.stateT = 0;
    car.retreatNode = node.id;
    car.retreatLane = L.id;
    car.retreatGo = false;
    car.hazard = true;
    car.speed = 0;
    car.onWrong = false;
    if (!this.junctionHold.has(node.id)) this.junctionHold.set(node.id, car.id);
    this.hooks.wrongWayRetreat(car, car.shameFromPlayer >= 1);
  }

  private updateRetreat(car: AICar, dt: number) {
    if (!car.retreatGo) {
      // Hazards on; wait (up to 8 s) for the junction behind us to empty, and
      // until it's ours if someone else is already reversing into it.
      const n = NODES[car.retreatNode];
      const mine = this.junctionHold.get(n.id) === car.id || (!this.junctionHold.has(n.id) && (this.junctionHold.set(n.id, car.id), true));
      const clear = mine && this.cars.every((c) => c === car || c.state === 'parked' || Math.hypot(c.x - n.x, c.z - n.z) > 9);
      car.speed = 0;
      car.braking = true;
      if (!mine || (!clear && car.stateT < 8)) return;
      car.retreatGo = true;
    }
    const tr = car.path.track(car.x, car.z, 2.4);
    const blocked = this.gapAhead(car, tr);
    const v = Math.min(3, Math.sqrt(2 * 2.5 * Math.max(0, tr.remaining - 0.05)) + 0.3, this.limitForGap(car, blocked));
    this.move(car, dt, tr, v, 3.0);
    this.handleBlocked(car, dt, blocked);
    if (tr.remaining > 0.8 && car.stateT < 30) return;
    // Backed into the side road: now drive out of it legally.
    if (this.junctionHold.get(car.retreatNode) === car.id) this.junctionHold.delete(car.retreatNode);
    car.hazard = false;
    car.reverse = false;
    car.role = 'cruiser';
    car.state = 'cruise';
    const L = EDGES[car.retreatLane];
    car.path.clear();
    car.path.push(car.x, car.z, L.id);
    this.pushLaneRest(car, L, alongLane(L, car.x, car.z));
    car.cruise = L.speed;
  }

  private tryHunt(car: AICar, player: PlayerInfo) {
    const e = EDGES[car.path.currentTag];
    if (!e || e.wrongWay) return;
    const carS = alongLane(e, car.x, car.z);
    let best: Bay | null = null;
    let bestAhead = Infinity;
    for (const b of this.baysByLane.get(e.id) ?? []) {
      if ((b.occupied && !this.freshLeaving(b)) || b.reservedBy >= 0 || b.blocked || b.aiAvoid) continue;
      // Someone standing in it saving it: only their friend goes for it (and the friend only for that one).
      if (car.chopFor >= 0 ? b.id !== car.chopFor : b.saver >= 0) continue;
      const ahead = b.s - carS;
      // A bay being vacated: commit from further back and wait for it to clear.
      // On real streets bays often start right after the junction, so commit from close in too.
      if (ahead < (b.leaving ? 13 : car.chopFor >= 0 ? 10 : 5) || ahead > (b.leaving ? 40 : 34)) continue;
      if (Math.hypot(player.x - b.x, player.z - b.z) < 4.5) continue;
      if (b.parallel && (b.s + PAR_PULL + 1 > e.len || car.type.length > PAR_MAX_LEN)) continue;
      if (ahead < bestAhead) { bestAhead = ahead; best = b; }
    }
    if (!best) return;
    best.reservedBy = car.id;
    car.bay = best;
    car.state = 'signal';
    car.stateT = 0;
    car.parPlanned = false;
    car.parWait = 0;
    car.signal = best.side > 0 ? 'L' : 'R';
    this.hooks.hunting(best, car);
  }

  /** The free (or about-to-be-free) bay a snatcher can reach soonest from junction `node`. */
  private huntTarget(node: string, me: AICar): Bay | null {
    // Spread out: a bay another snatcher is already heading for counts as further away.
    const chasing = new Map<number, number>();
    for (const c of this.cars) if (c !== me && c.role === 'hunter' && c.targetBay >= 0) chasing.set(c.targetBay, (chasing.get(c.targetBay) ?? 0) + 1);
    let best: Bay | null = null;
    let bestD = Infinity;
    for (const b of this.bays) {
      if ((b.occupied && !this.freshLeaving(b)) || b.reservedBy >= 0 || b.blocked || b.aiAvoid || b.saver >= 0) continue;
      if (b.s < 5.5) continue; // right at the start of its lane: no room for an AI to swing in
      if (b.parallel && (b.s + PAR_PULL + 1 > EDGES[b.lane].len || me.type.length > PAR_MAX_LEN)) continue; // no room to pull up past it, or too long to get in
      const d = distToLaneSpot(node, EDGES[b.lane], b.s) + 150 * (chasing.get(b.id) ?? 0);
      if (d < bestD) { bestD = d; best = b; }
    }
    return best;
  }

  /** World point at distance `a` along the bay's lane, `l` metres sideways toward the bay. */
  private bayPt(bay: Bay, a: number, l: number) {
    return lanePoint(EDGES[bay.lane], a, bay.side * l);
  }

  /** How far (x, z) is from the bay's lane line, measured toward the bay. */
  private latTowardBay(bay: Bay, x: number, z: number) {
    const e = EDGES[bay.lane];
    const p = lanePoint(e, alongLane(e, x, z));
    return ((x - p.x) * p.tz - (z - p.z) * p.tx) * bay.side;
  }

  private bayStillValid(car: AICar, player: PlayerInfo) {
    const b = car.bay;
    if (!b || (b.occupied && !b.leaving) || b.reservedBy !== car.id) return false;
    return !inBay(b, player.x, player.z, 0.8);
  }

  private updateSignal(car: AICar, dt: number, player: PlayerInfo) {
    const bay = car.bay!;
    if (!this.bayStillValid(car, player)) return this.abort(car);
    if (bay.parallel) return this.updateSignalParallel(car, dt);
    const tr = car.path.track(car.x, car.z, 4);
    const blocked = this.gapAhead(car, tr);
    const carS = alongLane(EDGES[bay.lane], car.x, car.z);
    const ahead = bay.s - carS;
    // "Chop": the car in the bay is still pulling out. Wait 12 m back with the
    // indicator on so it has room, then go for it.
    const waitForLeaver = bay.occupied;
    if (waitForLeaver && car.stateT > 18) return this.abort(car);
    // Creep up to the turn-in point (5-7.5 m before the bay) while the indicator blinks.
    const hold = waitForLeaver ? Math.max(0, Math.min(3.5, (ahead - 12) * 1.2)) : clamp((ahead - 4.5) * 1.5, 0, 3.5);
    this.move(car, dt, tr, Math.min(car.cruise, hold, this.limitForGap(car, blocked)), 5);
    this.handleBlocked(car, dt, blocked);
    if (car.stateT > 1.0 && ahead <= 7.5 && !waitForLeaver) {
      if (ahead < 3) return this.abort(car); // overshot
      const m = bay.mouthLat;
      // Swing out a little, turn in through the bay mouth, stop at the back.
      const pts = [
        this.bayPt(bay, carS + 1.5, -0.5),
        this.bayPt(bay, bay.s - 2.0, m - 2.3),
        this.bayPt(bay, bay.s - 0.25, m + 0.1),
        this.bayPt(bay, bay.s, m + 1.5),
      ];
      car.path.clear();
      car.path.push(car.x, car.z);
      for (const p of pts) car.path.push(p.x, p.z);
      car.path.push(bay.x + bay.ux * 0.15, bay.z + bay.uz * 0.15);
      car.state = 'park';
      car.stateT = 0;
    }
  }

  /**
   * Parallel bay: drive on past it, pull up alongside the car parked in front of it with the
   * indicator on (traffic behind keeps back), and once nothing is close behind, reverse in.
   */
  private updateSignalParallel(car: AICar, dt: number) {
    const bay = car.bay!;
    const e = EDGES[bay.lane];
    const carS = alongLane(e, car.x, car.z);
    const m = bay.mouthLat, l0 = this.parLat(bay, car);
    // The bay is being vacated: wait 12 m back, in the lane, while it pulls out.
    const waitForLeaver = bay.occupied;
    if (waitForLeaver && car.stateT > 18) return this.abort(car);
    if (car.type.bike) {
      // A motorbike just rides in, forwards.
      const tr = car.path.track(car.x, car.z, 4);
      const blocked = this.gapAhead(car, tr);
      const ahead = bay.s - carS;
      // Turn in where a ~50° swing from where we're riding ends up in the middle of the bay.
      const dl = m + bay.bd / 2 - this.latTowardBay(bay, car.x, car.z), a50 = (50 * Math.PI) / 180;
      const turnIn = 2 * PAR_BIKE_R * Math.sin(a50) + Math.max(0, (dl - 2 * PAR_BIKE_R * (1 - Math.cos(a50))) / Math.tan(a50));
      const hold = waitForLeaver ? clamp((ahead - 12) * 1.2, 0, 3.5) : clamp((ahead - turnIn) * 1.5 + 0.6, 0.6, 3.5);
      this.move(car, dt, tr, Math.min(car.cruise, hold, this.limitForGap(car, blocked)), 4);
      this.handleBlocked(car, dt, blocked);
      if (waitForLeaver || car.stateT < 0.5 || ahead > turnIn + 0.4) return;
      const sc = sCurve(ahead, dl, PAR_BIKE_R);
      if (!sc) return ahead < turnIn - 1.5 ? this.abort(car) : undefined;
      const k = bay.side / PAR_BIKE_R;
      this.startManeuver(car, [[k, PAR_BIKE_R * sc.angle], [0, sc.straight], [-k, PAR_BIKE_R * sc.angle]]);
      car.state = 'park';
      car.stateT = 0;
      return;
    }
    if (!car.parPlanned) {
      car.parPlanned = true;
      // Drift over toward the parked cars as we pass the bay.
      const a = this.bayPt(bay, Math.max(carS + 3, bay.s - 4), l0 * 0.5), b = this.bayPt(bay, bay.s + 1, l0), c = this.bayPt(bay, bay.s + PAR_PULL + 6, l0);
      car.path.clear();
      car.path.push(car.x, car.z, bay.lane);
      for (const q of [a, b, c]) car.path.push(q.x, q.z, bay.lane);
    }
    const tr = car.path.track(car.x, car.z, 3.5);
    const blocked = this.gapAhead(car, tr);
    const stopAt = waitForLeaver ? bay.s - 12 : bay.s + PAR_PULL;
    this.move(car, dt, tr, Math.min(car.cruise, clamp((stopAt - carS) * 1.2, 0, 3.5), this.limitForGap(car, blocked)), 4);
    this.handleBlocked(car, dt, blocked);
    if (waitForLeaver || carS < bay.s + PAR_PULL - 0.6 || car.speed > 0.15) return;
    if (carS > bay.s + PAR_PULL + 2.5) return this.abort(car); // overshot
    // Pulled up. Anyone (or anything) where we'd reverse? Wait for them, but not for ever.
    if (!this.reverseClear(car, bay, carS)) {
      car.parWait += dt;
      if (car.parWait > 10) { car.parWait = 0; this.abort(car); }
      return;
    }
    car.parWait = 0;
    // Reverse in: full lock toward the kerb, straight, opposite lock, ending in the middle of the bay.
    const sc = sCurve(carS - bay.s, m + bay.bd / 2 - this.latTowardBay(bay, car.x, car.z), PAR_R);
    if (!sc) return this.abort(car);
    const k = bay.side / PAR_R;
    this.startManeuver(car, [[k, -PAR_R * sc.angle], [0, -sc.straight], [-k, -PAR_R * sc.angle]]);
    car.signal = bay.side > 0 ? 'L' : 'R';
    car.state = 'park';
    car.stateT = 0;
  }

  /** Rear axle this far behind the centre (scripted manoeuvres turn about it, like a real car). */
  private rearOff(car: AICar) {
    return Math.max(0, car.halfL - 0.85);
  }

  /** Start a scripted manoeuvre: rear-axle pieces [curvature (+ = turning left), signed length (- = reversing)]. */
  private startManeuver(car: AICar, pieces: [number, number][]) {
    car.man = pieces.filter(([, len]) => Math.abs(len) > 1e-3);
    car.manI = 0;
    car.manS = 0;
    const d = this.rearOff(car);
    car.manRX = car.x - Math.sin(car.heading) * d;
    car.manRZ = car.z - Math.cos(car.heading) * d;
    car.reverse = (car.man[0]?.[1] ?? 1) < 0;
    this.manPath(car);
  }

  /** car.path = where the centre goes for the rest of this direction of travel (for queueing and the safety net). */
  private manPath(car: AICar) {
    const man = car.man!, d = this.rearOff(car);
    let rx = car.manRX, rz = car.manRZ, h = car.heading;
    car.path.clear();
    car.path.push(car.x, car.z);
    const dir = Math.sign(man[car.manI]?.[1] ?? 1);
    for (let i = car.manI; i < man.length && Math.sign(man[i][1]) === dir; i++) {
      const [k, len] = man[i];
      const rest = Math.abs(len) - (i === car.manI ? car.manS : 0);
      const n = Math.max(1, Math.ceil(rest / 0.4));
      for (let j = 0; j < n; j++) {
        [rx, rz, h] = arcStep(rx, rz, h, k, (dir * rest) / n);
        car.path.push(rx + Math.sin(h) * d, rz + Math.cos(h) * d);
      }
    }
  }

  /** One step of the scripted manoeuvre, at walking pace, stopping for anything in the way. True when it's done. */
  private runManeuver(car: AICar, dt: number): boolean {
    const man = car.man!;
    if (car.manI >= man.length) return true;
    const [k, len] = man[car.manI];
    const dir = len < 0 ? -1 : 1;
    car.reverse = dir < 0;
    const tr = car.path.track(car.x, car.z, 1.5);
    const blocked = this.gapAhead(car, tr);
    // Ease to a near-stop where it changes direction (and at the end).
    let ease = Math.abs(len) - car.manS;
    for (let i = car.manI + 1; i < man.length && Math.sign(man[i][1]) === dir; i++) ease += Math.abs(man[i][1]);
    const target = Math.min(dir < 0 ? 1.1 : 1.4, Math.sqrt(3 * ease) + 0.12, this.limitForGap(car, blocked));
    car.speed = Math.max(0, car.speed + clamp(target - car.speed, -6 * dt, 2 * dt));
    car.braking = target < car.speed - 0.3 || car.speed < 0.15;
    this.handleBlocked(car, dt, blocked);
    const ds = Math.min(car.speed * dt, Math.abs(len) - car.manS);
    let h: number;
    [car.manRX, car.manRZ, h] = arcStep(car.manRX, car.manRZ, car.heading, k, dir * ds);
    car.heading = wrapAngle(h);
    const d = this.rearOff(car);
    car.x = car.manRX + Math.sin(car.heading) * d;
    car.z = car.manRZ + Math.cos(car.heading) * d;
    car.manS += ds;
    if (car.manS >= Math.abs(len) - 1e-4) {
      car.manI++;
      car.manS = 0;
      if (car.manI < man.length && Math.sign(man[car.manI][1]) !== dir) this.manPath(car);
    }
    return car.manI >= man.length;
  }

  /** How far out toward the bay a parallel parker drives past it (PAR_GAP from the parked cars). */
  private parLat(bay: Bay, car: AICar) {
    return Math.max(0, bay.mouthLat + bay.bd / 2 - 0.95 - PAR_GAP - car.halfW);
  }

  /** Nothing in the way of reversing from where the car is now into parallel bay `bay`? */
  private reverseClear(car: AICar, bay: Bay, carS: number) {
    const e = EDGES[bay.lane];
    const lo = bay.s - bay.bw / 2 - 1, hi = carS - car.halfL + 0.2;
    for (const o of this.obstacles) {
      if (o.id === car.id || Math.hypot(o.x - car.x, o.z - car.z) > 20) continue;
      const os = alongLane(e, o.x, o.z);
      const lat = this.latTowardBay(bay, o.x, o.z);
      const r = Math.max(o.halfL, o.halfW);
      if (os + r > lo && os - r < hi && lat + r > -1.4 && lat - r < bay.mouthLat + bay.bd) return false;
    }
    return true;
  }

  private updatePark(car: AICar, dt: number, player: PlayerInfo) {
    const bay = car.bay!;
    if (!this.bayStillValid(car, player)) return this.abort(car);
    if (car.man) {
      // Parallel bay: the scripted manoeuvre.
      if (!this.runManeuver(car, dt)) {
        if (car.stateT > 30) this.abort(car); // stuck behind something for ages
        return;
      }
      car.man = null;
      return this.settleIn(car, bay, bay.x, bay.z);
    }
    const tr = car.path.track(car.x, car.z, 2.2);
    const blocked = this.gapAhead(car, tr, { onlyPlayer: true });
    const v = Math.min(3.2, Math.sqrt(2 * 2.5 * Math.max(0, tr.remaining - 0.05)), this.limitForGap(car, blocked));
    this.move(car, dt, tr, v, 3.2);
    this.handleBlocked(car, dt, blocked);
    // Taking ages (wedged at an angle)? Settle in anyway, but only if nobody is
    // standing where the car would end up; otherwise give up on this bay.
    const forced = car.stateT > 14 && tr.remaining >= 0.3;
    const sx = bay.x + bay.ux * 0.1, sz = bay.z + bay.uz * 0.1;
    if (forced && !this.poseClear(car, sx, sz, noseInHeading(bay))) {
      if (car.stateT > 20) this.abort(car);
      return;
    }
    if (tr.remaining < 0.3 || forced) this.settleIn(car, bay, sx, sz);
  }

  /** In: the bay is taken (settling at (sx, sz), give or take a few cm). */
  private settleIn(car: AICar, bay: Bay, sx: number, sz: number) {
    car.state = 'parked';
    car.stateT = 0;
    car.signal = null;
    car.speed = 0;
    car.reverse = false;
    const j = rand(-0.08, 0.08) * (bay.parallel ? 0.5 : 1);
    car.settleX = sx - bay.uz * j;
    car.settleZ = sz + bay.ux * j;
    car.settleH = noseInHeading(bay);
    bay.occupied = true;
    bay.reservedBy = -1;
    this.hooks.stolen(bay, car);
    this.honk(car, 0.12, 1.35);
    if (car.chopFor < 0) this.queue.push({ at: this.time + rand(6, 12), role: 'hunter' });
  }

  /** Could the car sit at this pose without touching anything? */
  /** Body rocking on its springs (a damped spring on roll and pitch). */
  private rock(car: AICar, dt: number) {
    if (car.tiltRoll === 0 && car.vRoll === 0 && car.tiltPitch === 0 && car.vPitch === 0) return;
    const k = TILT_W * TILT_W, c = 2 * TILT_ZETA * TILT_W;
    car.vRoll += (-k * car.tiltRoll - c * car.vRoll) * dt;
    car.vPitch += (-k * car.tiltPitch - c * car.vPitch) * dt;
    car.tiltRoll += car.vRoll * dt;
    car.tiltPitch += car.vPitch * dt;
    if (Math.abs(car.tiltRoll) + Math.abs(car.vRoll) * 0.1 + Math.abs(car.tiltPitch) + Math.abs(car.vPitch) * 0.1 < 1e-3) {
      car.tiltRoll = car.tiltPitch = car.vRoll = car.vPitch = 0;
    }
  }

  /** Skid along after a knock, tyres scrubbing it to a stop; never into anything else. */
  private slide(car: AICar, dt: number) {
    const sp = Math.hypot(car.kvx, car.kvz);
    if (sp === 0 && car.kw === 0) return;
    const nx = car.x + car.kvx * dt, nz = car.z + car.kvz * dt, nh = car.heading + car.kw * dt;
    if (this.poseClear(car, nx, nz, nh, true) && this.clearOfParked(car, nx, nz, nh)) {
      car.x = nx;
      car.z = nz;
      car.heading = nh;
    } else {
      car.kvx = car.kvz = car.kw = 0;
      return;
    }
    const left = Math.max(0, sp - SKID_DECEL * dt);
    const f = sp > 0 ? left / sp : 0;
    car.kvx *= f;
    car.kvz *= f;
    car.kw *= Math.exp(-4 * dt);
    if (Math.abs(car.kw) < 0.02) car.kw = 0;
  }

  /**
   * A gridlock nobody has untangled for a while (two cars head-on in a tight
   * junction, each with a queue behind it). Out of the player's sight, one of
   * them quietly turns off somewhere (it's replaced at the map edge as usual).
   * In front of the player, the drivers argue a while longer, then one squeezes past.
   */
  /** Far away, or well behind the player (out of the chase camera's view). */
  private outOfView(car: AICar) {
    const dx = car.x - this.playerX, dz = car.z - this.playerZ, d = Math.hypot(dx, dz);
    const behind = dx * Math.sin(this.playerH) + dz * Math.cos(this.playerH) < -0.3 * d;
    return d > 70 || (d > 35 && behind);
  }

  /**
   * Last resort: a car that's been stuck within 3 m of the same spot for 90 s
   * is in some knot the gridlock rules didn't untangle (a wrong-way driver, a
   * snatcher swinging in and two queues all waiting on each other). If you
   * can't see it, it quietly leaves (and is replaced, like a car driving off the
   * map); after 110 s it goes even if it might be in view, unless it's close to you.
   * (Cars waiting behind you stay: that's your doing.)
   */
  private watchStuck(car: AICar, dt: number) {
    // (Parked, or pulling out of a bay, is sitting still on purpose. A snatcher
    // wedged trying to park, giving up and trying again on the spot, is stuck.)
    const resting = car.state === 'parked' || car.state === 'leave-wait' || car.state === 'leave-out' || car.state === 'leave-back';
    if (resting || car.knockT > 0) { car.trail.length = 0; car.stuckT = 0; return; }
    // A breadcrumb every 2 s: stuck for as long as every one since then is within 3.5 m of here
    // (rocking back and forth, or circling a tight corner, isn't getting anywhere).
    car.trailT -= dt;
    if (car.trailT > 0) return;
    car.trailT = 2;
    const T = car.trail;
    T.push(car.x, car.z);
    if (T.length > 120) T.splice(0, 2); // the last 2 minutes
    let k = T.length - 2;
    while (k >= 0 && Math.hypot(T[k] - car.x, T[k + 1] - car.z) < 3.5) k -= 2;
    car.stuckT = ((T.length - 2 - k) / 2 - 1) * 2;
    const far = Math.hypot(car.x - this.playerX, car.z - this.playerZ) > 40;
    if (!car.vanish && car.blockedBy !== 0 && ((car.stuckT > 90 && this.outOfView(car)) || (car.stuckT > 110 && far))) {
      car.vanish = true;
      if (car.respawn) this.queue.push({ at: this.time + rand(2, 5), role: car.role === 'hunter' ? 'hunter' : 'cruiser' });
    }
  }

  private resolveGridlock(car: AICar, cycle: number[], blockerId: number) {
    const lowest = Math.min(...cycle);
    if (car.id !== lowest) return false; // one decision per gridlock
    if (this.outOfView(car)) {
      car.vanish = true;
      if (car.respawn) this.queue.push({ at: this.time + rand(2, 5), role: car.role === 'hunter' ? 'hunter' : 'cruiser' });
      return true;
    }
    if (car.gridT > 30 && car.squeezeT <= 0) {
      car.squeezeId = blockerId;
      car.squeezeT = 4;
      car.gridT = 0;
      return true;
    }
    return false;
  }

  private backUp(car: AICar, dt: number) {
    const v = 1.1;
    const nx = car.x - Math.sin(car.heading) * v * dt, nz = car.z - Math.cos(car.heading) * v * dt;
    if (car.backT > 0 && this.poseClear(car, nx, nz, car.heading) && this.clearOfParked(car, nx, nz, car.heading)) {
      car.x = nx;
      car.z = nz;
      car.speed = v;
      car.reverse = true;
    } else {
      car.backT = 0;
    }
    if (car.backT <= 0) {
      car.speed = 0;
      car.reverse = false;
    }
  }

  /** Not sliding into a car parked in a bay (only matters for knocked cars: AI never drives into bays it isn't using). */
  private clearOfParked(car: AICar, x: number, z: number, h: number) {
    for (const b of this.bays) {
      const pc = b.parked;
      if (!pc || Math.abs(pc.x - x) > 8 || Math.abs(pc.z - z) > 8) continue;
      const now = overlapDepth(x, z, h, car.halfW, car.halfL, pc.x, pc.z, pc.heading, pc.type.width / 2, pc.type.length / 2);
      if (now > 0 && now > overlapDepth(car.x, car.z, car.heading, car.halfW, car.halfL, pc.x, pc.z, pc.heading, pc.type.width / 2, pc.type.length / 2) + 1e-3) return false;
    }
    return true;
  }

  private poseClear(car: AICar, x: number, z: number, h: number, skipPlayer = false) {
    for (const o of this.obstacles) {
      if (o.id === car.id || (skipPlayer && o.isPlayer)) continue;
      if (Math.abs(o.x - x) > 8 || Math.abs(o.z - z) > 8) continue;
      if (overlapDepth(x, z, h, car.halfW, car.halfL, o.x, o.z, o.heading, o.halfW, o.halfL) > 0) return false;
    }
    return true;
  }

  private abort(car: AICar) {
    const bay = car.bay;
    car.signal = null;
    car.huntCd = 6;
    if (!bay) return this.resumeCruise(car, car.path.currentTag);
    if (bay.reservedBy === car.id) bay.reservedBy = -1;
    this.hooks.aborted(bay, car);
    if (car.chopFor >= 0) {
      // A bay saver's friend who lost the bay: just traffic now, driving off.
      car.chopFor = -1;
      car.targetBay = -1;
      car.role = 'cruiser';
      car.respawn = false;
    }
    this.honk(car, 0.15, 1.4);
    const m = bay.mouthLat;
    car.man = null;
    if (bay.parallel && car.state === 'park') {
      // Half reversed into a parallel bay: drive back out forwards.
      const s0 = alongLane(EDGES[bay.lane], car.x, car.z), L = this.latTowardBay(bay, car.x, car.z);
      car.path.clear();
      car.path.push(car.x, car.z);
      for (const [a, f] of PAR_OUT) {
        const q = this.bayPt(bay, s0 + a, L * (1 - f));
        car.path.push(q.x, q.z);
      }
      car.reverse = false;
      car.state = 'abort';
      car.stateT = 0;
      return;
    }
    if (!bay.parallel && this.latTowardBay(bay, car.x, car.z) > m - 0.6) {
      // Partly into the bay already: back out into the lane first.
      const p1 = this.bayPt(bay, bay.s - 1.0, m - 1.3);
      const p2 = this.bayPt(bay, bay.s - 3.5, Math.max(m - 3.2, -0.5));
      car.path.clear();
      car.path.push(car.x, car.z);
      car.path.push(p1.x, p1.z);
      car.path.push(p2.x, p2.z);
      car.reverse = true;
      car.state = 'abort';
      car.stateT = 0;
    } else {
      car.bay = null;
      this.resumeCruise(car, bay.lane);
    }
  }

  private updateAbort(car: AICar, dt: number) {
    const tr = car.path.track(car.x, car.z, 1.8);
    const blocked = this.gapAhead(car, tr, { onlyPlayer: true });
    this.move(car, dt, tr, Math.min(2, Math.sqrt(4 * Math.max(0, tr.remaining)) + 0.3, this.limitForGap(car, blocked)), 3);
    this.handleBlocked(car, dt, blocked);
    if (tr.remaining < 0.4 || car.stateT > 8) {
      const lane = car.bay?.lane ?? car.path.currentTag;
      car.bay = null;
      this.resumeCruise(car, lane);
    }
  }

  private updateParked(car: AICar, dt: number) {
    car.x = damp(car.x, car.settleX, 5, dt);
    car.z = damp(car.z, car.settleZ, 5, dt);
    car.heading = lerpAngle(car.heading, car.settleH, 1 - Math.exp(-5 * dt));
    car.speed = 0;
    car.braking = false;
    // Settled: hand it over to the game after this update (it removes the AI car).
    if (car.stateT > 2.5 && car.bay && car.knockT <= 0 && car.tiltRoll === 0 && car.tiltPitch === 0 && !this.settledCars.includes(car)) this.settledCars.push(car);
  }

  private updateLeaveWait(car: AICar) {
    car.speed = 0;
    if (car.stateT < 2.2 && !car.waved) return;
    const bay = car.bay!;
    const m = bay.mouthLat;
    // Like a real driver: don't pull out while a wrong-way driver is close by,
    // or while a car is passing right by the bay (but don't wait forever).
    // Flashed through by the player: they're holding the traffic, go now.
    if (car.stateT < 12 && !car.waved) {
      const mouth = this.bayPt(bay, bay.s, Math.min(2, m));
      const swing = this.bayPt(bay, bay.s + (car.leaveReverse ? -3 : 3), 0);
      for (const c of this.cars) {
        if (c === car || c.state === 'parked') continue;
        if (c.role === 'wrongway' && Math.hypot(c.x - bay.x, c.z - bay.z) < 25) return;
        if (c.speed > 0.5 && Math.hypot(c.x - mouth.x, c.z - mouth.z) < 10) return;
        // someone waiting right where we'd swing out into the lane
        if (c.state !== 'leave-wait' && Math.hypot(c.x - swing.x, c.z - swing.z) < 5.5) return;
      }
    }
    car.path.clear();
    car.path.push(car.x, car.z);
    if (bay.parallel) {
      // Out of a parallel bay: back up a little (as far as the car behind allows), full lock out, straighten up.
      const e = EDGES[bay.lane], rear = alongLane(e, car.x, car.z) - car.halfL;
      let back = PAR_BACK;
      for (const b of this.baysByLane.get(bay.lane) ?? []) {
        const pk = b.parked;
        if (!pk || b === bay || Math.abs(b.s - bay.s) > bay.bw + 1) continue;
        const front = alongLane(e, pk.x, pk.z) + pk.type.length / 2;
        if (front < rear + 0.5) back = Math.min(back, Math.max(0, rear - front - 0.25));
      }
      const k = -bay.side / PAR_R;
      this.startManeuver(car, [[0, -back], [k, PAR_R * PAR_OUT_ANGLE], [0, PAR_OUT_STRAIGHT], [-k, PAR_R * PAR_OUT_ANGLE]]);
    } else if (car.leaveReverse) {
      car.reverse = true;
      const a = this.bayPt(bay, bay.s, m - 0.1), b = this.bayPt(bay, bay.s - 3.2, Math.max(m - 3.1, -0.6));
      car.path.push(a.x, a.z);
      car.path.push(b.x, b.z);
    } else {
      car.reverse = false;
      const a = this.bayPt(bay, bay.s, m - 0.5), b = this.bayPt(bay, bay.s + 4, 0);
      car.path.push(a.x, a.z);
      car.path.push(b.x, b.z);
    }
    car.state = 'leave-out';
    car.stateT = 0;
  }

  private updateLeaveOut(car: AICar, dt: number) {
    const bay = car.bay!;
    if (car.man) {
      // Pulling out of a parallel bay (scripted).
      const done = this.runManeuver(car, dt);
      if (!car.freedBay && Math.hypot(car.x - bay.x, car.z - bay.z) > 4.2) {
        car.freedBay = true;
        bay.occupied = false;
        bay.leaving = false;
        bay.parked = null;
        this.hooks.bayFreed(bay, car);
      }
      if (!done && car.waitT < 12) return;
      // Out (or stuck half out for ages: just drive off from here).
      car.man = null;
      if (!car.freedBay) {
        car.freedBay = true;
        bay.occupied = false;
        bay.leaving = false;
        bay.parked = null;
        this.hooks.bayFreed(bay, car);
      }
      car.hazard = false;
      car.reverse = false;
      car.role = 'cruiser';
      car.bay = null;
      return this.resumeCruise(car, bay.lane);
    }
    const tr = car.path.track(car.x, car.z, 1.8);
    const blocked = this.gapAhead(car, tr);
    const v = Math.min(2.2, Math.sqrt(4 * Math.max(0, tr.remaining - 0.05)) + 0.3, this.limitForGap(car, blocked));
    this.move(car, dt, tr, v, 3);
    this.handleBlocked(car, dt, blocked);
    const player = this.obstacles.find((o) => o.isPlayer);
    const bayStillOurs = !car.freedBay || (bay.reservedBy < 0 && !bay.occupied && !(player && inBay(bay, player.x, player.z, 1)));
    if (car.waitT > 3 && bayStillOurs && Math.hypot(car.x - car.settleX, car.z - car.settleZ) < 6) {
      // Someone's stopped in our way: give way, pull back into the bay, and
      // try again when the road is clear.
      if (car.freedBay) {
        car.freedBay = false;
        bay.occupied = true;
        bay.leaving = true;
      }
      car.leaveTries++;
      const p = bay.parallel ? this.bayPt(bay, bay.s + 1.2, bay.mouthLat + bay.bd / 2 - 0.3) : this.bayPt(bay, bay.s, bay.mouthLat + 0.3);
      car.path.clear();
      car.path.push(car.x, car.z);
      car.path.push(p.x, p.z);
      car.path.push(car.settleX, car.settleZ);
      car.reverse = bay.parallel || !car.leaveReverse;
      car.state = 'leave-back';
      car.stateT = 0;
      car.waitT = 0;
      return;
    }
    if (car.freedBay && car.waitT > 5) {
      // Out in the lane but stuck reversing (something behind us): drive off forwards instead.
      car.hazard = false;
      car.role = 'cruiser';
      car.bay = null;
      return this.resumeCruise(car, bay.lane);
    }
    if (!car.freedBay && Math.hypot(car.x - bay.x, car.z - bay.z) > 4.2) {
      car.freedBay = true;
      bay.occupied = false;
      bay.leaving = false;
      bay.parked = null;
      this.hooks.bayFreed(bay, car);
    }
    if (tr.remaining < 0.3) {
      if (!car.freedBay) {
        car.freedBay = true;
        bay.occupied = false;
        bay.leaving = false;
        bay.parked = null;
        this.hooks.bayFreed(bay, car);
      }
      car.hazard = false;
      car.role = 'cruiser';
      car.bay = null;
      this.resumeCruise(car, bay.lane);
    }
  }

  private updateLeaveBack(car: AICar, dt: number) {
    const tr = car.path.track(car.x, car.z, 1.6);
    const blocked = this.gapAhead(car, tr, { onlyPlayer: true });
    const v = Math.min(1.8, Math.sqrt(4 * Math.max(0, tr.remaining - 0.05)) + 0.25, this.limitForGap(car, blocked));
    this.move(car, dt, tr, v, 3);
    if (tr.remaining < 0.35 || car.stateT > 8) {
      // Back in the bay: settle and wait for a gap.
      car.speed = 0;
      car.reverse = false;
      car.x = car.settleX;
      car.z = car.settleZ;
      car.heading = car.settleH;
      car.state = 'leave-wait';
      car.stateT = 0;
      if (car.leaveTries >= 3) {
        // Too jammed out there: forget it and stay parked.
        car.state = 'parked';
        car.hazard = false;
        car.bay!.leaving = false;
      }
    }
  }

  /** Re-join traffic along lane `laneId` from wherever the car is now. */
  private resumeCruise(car: AICar, laneId: number) {
    let e = EDGES[laneId];
    if (!e || e.wrongWay) e = EDGES.find((x) => !x.wrongWay && x.seg === e?.seg) ?? LEGAL_EDGES[0];
    car.reverse = false;
    car.state = 'cruise';
    car.stateT = 0;
    car.path.clear();
    car.path.push(car.x, car.z, e.id);
    const s = alongLane(e, car.x, car.z);
    if (e.len - s < 4) {
      const ne = nextEdge(e);
      if (ne) for (const p of this.laneLine(car, ne)) car.path.push(p[0], p[1], ne.id);
      else this.pushLaneRest(car, e, s);
    } else {
      const ahead = lanePoint(e, s + 6);
      car.path.push(ahead.x, ahead.z, e.id);
      this.pushLaneRest(car, e, s + 6);
    }
    car.cruise = e.speed;
  }

  /**
   * An aggressive driver who has ended up right behind the player: the longer
   * the player dawdles in front of it, the angrier it gets (honks, flashes,
   * shouts, and the player's stress goes up). It's still just traffic on its
   * own route: speed up or turn off and it calms down and drives on.
   */
  private updateTailgate(car: AICar, dt: number, blocked: Blocked, player: PlayerInfo) {
    car.tailing = blocked.isPlayer && blocked.gap < 9;
    if (car.tailing && player.speed < 2.5) car.tailT += dt;
    else car.tailT = Math.max(0, car.tailT - dt * 2);
    const a = this.aggression;
    // Angrier the longer you dawdle, but a honk every couple of seconds at most, none of them endless.
    const threshold = car.impatience === 0 ? 3.5 - 0.5 * a : Math.max(3.5 - 0.5 * a, 5 - car.impatience * 0.3 - 0.5 * a);
    if (car.tailing && car.tailT > threshold) {
      car.tailT = 0;
      car.impatience = Math.min(car.impatience + 1, 6);
      this.honk(car, Math.min(0.6, 0.2 + car.impatience * 0.08), 0.82);
      car.honkCd = 1;
      if (car.impatience >= 2) car.flashT = 0.45; // and the high beams
      this.hooks.honkerStress(3 + car.impatience * 1.5, car);
    }
    if (!car.tailing || player.speed > 4) {
      car.calmT += dt;
      if (car.calmT > 5) {
        car.calmT = 0;
        car.impatience = Math.max(0, car.impatience - 1);
      }
    } else car.calmT = 0;
  }

  // ---------- visuals ----------

  syncVisuals(alpha: number, time: number) {
    const blink = Math.floor(time * 2.6) % 2 === 0;
    const flash = Math.floor(time * 12) % 2 === 0;
    for (const c of this.cars) {
      const r = c.mesh.root;
      r.position.set(c.px + (c.x - c.px) * alpha, 0, c.pz + (c.z - c.pz) * alpha);
      r.rotation.set(c.tiltPitch, lerpAngle(c.ph, c.heading, alpha), c.tiltRoll + c.lean);
      if (c.mesh.rider) c.mesh.rider.visible = c.state !== 'parked';
      for (const w of c.mesh.wheels) w.children[0].rotation.x = c.wheelRot;
      c.mesh.wheels[0].rotation.y = c.mesh.wheels[1].rotation.y = 0;
      const ind = blink && (c.signal !== null || c.hazard);
      setLights(c.mesh, {
        head: c.honkT > 0 || c.flashT > 0 || (c.role === 'wrongway' && c.onWrong) ? (flash ? 4 : 0.2) : c.state === 'parked' ? 0 : 0.3,
        brake: c.state !== 'parked' && c.braking,
        reverse: c.reverse || (c.state === 'leave-wait' && c.leaveReverse),
        left: ind && (c.hazard || c.signal === 'L'),
        right: ind && (c.hazard || c.signal === 'R'),
      });
    }
  }
}
