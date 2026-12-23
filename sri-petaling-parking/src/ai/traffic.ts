import type * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Physics } from '../core/physics.ts';
import { clamp, damp, lerpAngle, pick, quatFromHeading, rand, wrapAngle } from '../core/math.ts';
import { CAR_TYPES, carHeight, colorFor, randomBikeType, randomCarType, randomTrafficType, type CarType } from '../vehicle/carTypes.ts';
import { buildBikeMesh, buildCarMesh, disposeCarMesh, randomRider, setCarDetail, setLights, setWheels, type CarMesh } from '../vehicle/carMesh.ts';
import {
  EDGES, LEGAL_EDGES, NODES, TERMINAL_STARTS, alongLane, distToLaneSpot, edgeToward, incoming, isDeadEnd, isGapLane, lanePoint, nextEdge, type GEdge,
} from './roadGraph.ts';
import { PathFollower, type TrackResult } from './pathFollower.ts';
import { bendAt, inJunction, laneRoad, laneStart, lineBeside, linePoint, noFolds, onLine, roadLine, stretchAt, type OnLine } from './roadLine.ts';
import { inBay, noseInHeading, type Bay } from '../world/bays.ts';
import { TALK, CUT_IN_LINES, DP_LINES, DP_RUDE_LINES, DP_SORRY_LINES, DP_STOP_LINES, BIKE_SIGNAL_LINES, BIKE_WRONGWAY_LINES, FLASH_WRONGWAY, FLASH_AHEAD, FLASH_THANKS, SLOW_PEER, SLOW_RUDE, SLOW_SORRY } from '../game/lines.ts';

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
//   leaver   - a parked car that backs out and frees its bay, or a
//              double-parker whose driver is back: it signals, waits for a gap
//              and pulls out into the lane (then it's ordinary traffic)
//   wrongway - "lawan arus": drives a one-way street against the arrows. A car
//              gives up and reverses out when blocked and honked at long enough.
//              A motorbike, honked or flashed at, squeezes along the very side of
//              the road if there's room there; if not, it swings round in a tight
//              U-turn and rides off.
//
// Positions near a bay are worked out in the bay's lane frame: distance along
// the lane, and sideways distance toward the bay.

export type AIRole = 'cruiser' | 'hunter' | 'leaver' | 'wrongway';
export type AIState = 'cruise' | 'signal' | 'park' | 'abort' | 'parked' | 'leave-wait' | 'leave-out' | 'leave-back' | 'retreat' | 'u-turn'
  // A double-parker: waiting to pull out (driver coming back, then signalling), pulling out; and a driver pulling over to double-park.
  | 'dp-wait' | 'dp-out' | 'dp-in';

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

/** The bits of an AI car that one step of steering changes (a car, or the overtaking planner's dry run). */
interface Steered { x: number; z: number; heading: number; speed: number; reverse: boolean }

/**
 * One step of an AI car's speed and steering toward its pure-pursuit target (tx, tz): slows for sharp
 * turns, and turns no tighter than a real car can (a bit tighter at a crawl). Returns the speed it was
 * aiming for. Doesn't move it.
 */
function steerStep(c: Steered, tx: number, tz: number, vTarget: number, radius: number, dt: number, tightest = 2.6) {
  const desired = Math.atan2(tx - c.x, tz - c.z);
  const motion = c.reverse ? c.heading + Math.PI : c.heading;
  const diff = wrapAngle(desired - motion);
  // Slow right down for sharp turns, so tight real-world corners are taken at walking pace. (No slower than
  // that, on a motorbike.)
  let target = vTarget * clamp(1 - Math.abs(diff) / 1.2, 0.15, 1);
  if (vTarget > 2 || tightest < 2) target = Math.max(target, Math.min(vTarget, 2));
  const acc = target > c.speed ? 3.5 : 8;
  c.speed = Math.max(0, c.speed + clamp(target - c.speed, -acc * dt, acc * dt));
  // Like a real car: no turning on the spot. Crawling cars may turn a bit tighter.
  const r = c.speed < 3 ? Math.max(tightest, radius * Math.max(c.speed, 0.1) / 3) : radius;
  const maxRate = c.speed / r;
  c.heading = wrapAngle(c.heading + clamp(diff, -maxRate * dt, maxRate * dt));
  return { target, diff };
}

/** A motorbike riding along turns about its back wheel, this far behind its middle (m), so its tail hardly swings out; and how tight it can turn (m) at walking pace. */
const BIKE_PIVOT = 0.6;
const BIKE_TURN = 1.7;
/** Pulling out round you from behind, it creeps (m/s) till its nose is alongside you: a tighter turn, so it needs less run-up. */
const PASS_CREEP = 2;
/** The least room (m) a motorbike leaves between itself and another vehicle riding past it. (It only does that slowly: see filterV.) */
const BIKE_ROOM = 0.06;
/**
 * How far up its path (m) a car cruising along steers for: further the faster it goes, but close by ducking out of
 * a tight spot. (The same for a motorbike at any walking pace, so the way out it sees standing still is the one it rides.)
 */
const lookAhead = (car: AICar) =>
  car.tight > 0 ? 1.3 : car.type.bike ? 3 + Math.max(0, car.speed - 2) * 0.55 : 3 + car.speed * 0.45;
/** (Scratch, for rideAhead: the point it's steering for, and how far off that it's heading, in radians.) */
const AIM = { x: 0, z: 0, off: 0 };
/** How fast (m/s) a motorbike dares to ride past something with `gap` m between them: walking pace past mirrors, faster with more room. */
const squeezeSpeed = (gap: number) => Math.max(1.8, 2.2 + 11 * (gap - 0.1));
/** The room (m) a motorbike keeps from other vehicles at `speed` (m/s): 6 cm at walking pace, up to 20 cm. */
const bikeMargin = (speed: number) => clamp(0.04 + 0.025 * speed, 0.06, 0.2);

/** A double-parker pulling out into the lane (m/s): a car, a motorbike. */
const DP_OUT_V = 2.2;
const DP_OUT_V_BIKE = 2.8;

/** How much frustration makes a wrong-way driver give up and reverse out. */
export const SHAME_LIMIT = 3;

/**
 * Wrong-way motorbikes, told off. They squeeze by at one side of the road, HUG_CLEAR m in from its edge (that
 * clears the nose of a long car poking out of its bay, up to 0.24 m) and HUG_BY m from a parked car shoved out
 * further, if from there to just past you (or SQUEEZE_LOOK m on) there's SQUEEZE_SPARE m between that line and
 * everything in the road. They hold it for HUG_TIME s, and give it up after HUG_GIVE_UP s of getting nowhere.
 */
const SQUEEZE_SPARE = 0.15;
const SQUEEZE_LOOK = 14;
const HUG_CLEAR = 0.3;
const HUG_BY = 0.12;
const HUG_TIME = 8;
const HUG_GIVE_UP = 4;
/**
 * Their U-turn: how fast (m/s; and no faster round than UTURN_YAW rad/s), rolling back to make room for it, and
 * how far a wheel may go up over the edge of the road on the way round (m).
 */
const UTURN_V = 3;
const UTURN_YAW = 3.5;
const UTURN_BACK_V = 1.6;
const UTURN_OVER = 0.35;
/** ...and, if it can, ending up with this much clear road on from there (m): no good turning round into a spot it can't leave. */
const UTURN_EXIT = 2;
/**
 * ...what it tries, best first: [roll back m, radius of the turn m] (a radius of a few cm = walked round on the
 * spot). The long roll-backs are for getting out of a slot: alongside your car, say, with a queue in front.
 */
const UTURNS = [[0, 1.6], [0, 1.3], [0, 1], [0.6, 1.6], [0.6, 1.3], [0.6, 1], [0, 0.05], [0.6, 0.05], [1.2, 1.3], [1.2, 1], [2, 1.6], [2, 1.1], [3, 1.6], [3, 1.1], [2, 0.05], [3, 0.05], [4.5, 1.3], [4.5, 0.05], [6, 1.3], [6, 0.05]];
/** ...then they ride off in a hurry: this much over the street's usual speed, for this long (s). */
const FLEE_SPEED = 1.5;
const FLEE_TIME = 8;

/** [x, z, heading], and something standing somewhere: [x, z, heading, half width, half length]. */
type Pose = [number, number, number];
type Box = [number, number, number, number, number];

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
  /** A driver stuck behind double-parker (or jam blocker) `id` honked at it. */
  honkedAt(id: number, car: AICar): void;
  /**
   * A driver who pulled over to double-park (pullOverToDoublePark) has stopped by the kerb: the game
   * turns it into an ordinary double-parker (and takes the AI car away). False: it can't stay there,
   * and it drives on.
   */
  doubleParked(car: AICar): boolean;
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
  /** The last few junctions on its route (see nextEdge). */
  been: string[] = [];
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
  /** Motorbikes: until it honks at an indicator again. */
  signalHonkCd = 0;
  /** Motorbikes: the line it's picked through the traffic on lane `bikeLane` (sideways, + = left; NaN = its usual line), when it looks again, and how fast it dares filter there (m/s). */
  bikeL = NaN;
  bikeLane = -1;
  /** ...the lane it came from, and how much further (m) that line runs before it goes back to its usual line. */
  bikeFrom = -1;
  bikeRun = 0;
  planT = 0;
  filterV = Infinity;
  /** ...and how long it's been standing with its line clear, by the look of it (s). */
  clearT = 0;
  /** (A motorbike.) Squeezing past another one between two queues, or got stuck a moment ago (`slimT` s to go): every centimetre counts (see updateBikeLine). */
  slim = false;
  slimT = 0;
  /** ...and squeezing along right by the kerb. */
  byKerb = false;
  /** Motorbikes: ducking out from close behind something to its line, slowly and as tight as it can turn, for this much further (m). */
  tight = 0;
  /** Motorbikes: walking the bike sideways to this line (stopped too close behind something to ride over to it), NaN = not. */
  paddleL = NaN;
  paddleX = 0;
  paddleZ = 0;
  paddleH = 0;
  paddleT = 0;
  /** ...how far it may still roll back doing it (m); and the side that didn't work (1 = left, -1 = right), and for how long it won't try that again. */
  paddleBack = 0;
  paddleNo = 0;
  paddleNoT = 0;
  /** Motorbikes: leaning into the turn (radians). */
  lean = 0;
  /** Getting round you: seconds before it tries again, and how long it's waited behind you before trying at all. */
  passCd = 0;
  passWait = rand(0.8, 1.25);
  /** Driving round you right now (it says something as it cuts back in). */
  passing = false;
  /** ...and you'd pulled over to double-park or wait for a bay when it went (what it says as it cuts in). */
  passPulled = false;
  /** The car in front of it has just gone round you: seconds left in which it follows it round, without a long wait of its own. */
  convoyT = 0;
  /** The bumper gap it's stopping at this step (bigger behind you when you've pulled over, to leave room to drive round). */
  stopGap = 1.4;
  /** It's asked the queue behind it for room to get out round you: seconds left in which they keep back. */
  roomT = 0;
  /** Going round you: where it was a moment ago, to notice it's got wedged against your corner. */
  passX = 0;
  passZ = 0;
  passT = 0;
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
  /** Lane it reverses into while retreating, then drives out along... */
  retreatLane = -1;
  /** ...and the side roads at that junction it could pick from. */
  retreatRoads: number[] = [];
  /** Retreat: false until the junction behind is clear, and it's this one's turn to back into it. */
  retreatGo = false;
  /** Seconds spent turning hard without reaching the target (circling a corner it can't make). */
  orbitT = 0;
  /** Remove this car at the end of the step (a wrong-way driver with nowhere to go, out of sight). */
  vanish = false;
  /** Wrong-way motorbikes squeezing by at the side, told off: seconds left, and the line (sideways, + = left)... */
  hugT = 0;
  hugLat = 0;
  /** ...and how far along which lane it last got, and how long ago (to notice it's getting nowhere). */
  hugS = 0;
  hugLane = -1;
  hugStill = 0;
  /** U-turning: the wrong-way lane it's leaving, where this go at it started, how long something's been in the way, and until it may try again. */
  uTurnLane = -1;
  uTurnFrom: Pose = [0, 0, 0];
  uTurnWait = 0;
  uTurnCd = 0;
  /** Riding off after that U-turn: seconds left of hurrying. */
  fleeT = 0;
  /** Snatchers: id of the bay it's currently driving toward (-1 = none). */
  targetBay = -1;
  /** A bay saver's friend: the bay (id) someone is standing in for this car, -1 = an ordinary car. */
  chopFor = -1;
  /** The driver's voice, if it's been decided already (a double-parker's driver who shouted from the shop); '' = by id. */
  voice: '' | 'f1' | 'f2' | 'm1' | 'm2' = '';
  /** Double-parking (dp-wait / dp-out / dp-in): the lane, how far along it, and which kerb (+1 = left). */
  dpLane = -1;
  dpS = 0;
  dpSide: 1 | -1 = 1;
  /** dp-wait: when the driver is back in the car (stateT); what they say then (honked at), if anything. */
  dpReady = 0;
  dpTalk: 'sorry' | 'rude' | null = null;
  /** dp-wait: when the indicator went on (stateT, -1 = not yet); next look for a way out (s). */
  dpSignalAt = -1;
  dpCd = 0;
  /** dp-out: where the swing out into the lane ends (m along it); creeping out because nobody would make a gap. */
  dpEnd = 0;
  dpNose = false;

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

/** Something on the road a motorbike's about to ride (see updateBikeLine). */
interface OnRoad {
  /** From..to along the road, right..left across it. */
  a: number;
  b: number;
  r: number;
  l: number;
  /** How fast it's going the bike's way (m/s). */
  u: number;
  /** How far over the bike can ride there. */
  lo: number;
  hi: number;
  /** A motorbike, facing the other way (`far`: a good way off yet); something coming the other way. */
  bike: boolean;
  far?: boolean;
  coming: boolean;
  /** Right beside the bike now, and the room between them. */
  beside: boolean;
  gap: number;
  /** (Another motorbike, meeting it along the middle: see updateBikeLine.) How far over that'll be by then, and the room the two leave. */
  over?: number;
  room?: number;
}

/** On a two-way road: something in one of the lanes, from..to along the road, and how far it reaches toward the middle. */
interface Side { a: number; b: number; x: number; mine: boolean }
/** Motorbike `c` coming the other way along the middle of it at `u` m/s, from..to along the road. (`waits`: for this one to come through first.) */
interface Mate { a: number; b: number; u: number; c: AICar; ob?: OnRoad; waits?: boolean }
/** Two motorbikes meeting along the middle of the road start to make room for each other this far apart (m). */
const MEET = 22;

/** Something a motorbike might touch riding on (see bikeAhead). */
interface Near {
  o: Obstacle;
  /** The room it keeps from it; within `r` of it they might touch. */
  m: number;
  r: number;
  /** How far inside that room it is already, and how deep the two really overlap. */
  now: number;
  real: number;
}

/** What a motorbike riding on would touch, after how far (m), which way it's heading there, and how fast (m/s) it could ride on into it: as fast as that gets out of its way. */
interface Hit { d: number; o: Obstacle; h: number; u: number }

interface Blocked {
  gap: number;
  isPlayer: boolean;
  /** id of the obstacle (AI car id, 0 = player, negative = double-parker), -1 = none. */
  id: number;
  /** True if the obstacle is NOT in our lane: we're just off-line and would clip it. */
  offLine: boolean;
  /** (A motorbike.) How fast the obstacle gets out of its way: see Hit. */
  u?: number;
}

export class Traffic {
  cars: AICar[] = [];
  /** Tailgaters following the player. */
  private settledCars: AICar[] = [];
  /** Drivers who've pulled over to double-park and stopped: handed to the game after this step. */
  private dpParked: AICar[] = [];
  private playerX = 0;
  private playerZ = 0;
  private playerH = 0;
  /** How long you've been stopped (s). */
  private playerStillT = 0;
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
  /** What's standing in the road (double-parkers, jams, people), as of the last update or setExtras. */
  private extras: readonly Obstacle[] = [];
  private byId = new Map<number, AICar>();
  /** Junction node id -> id of the car reversing into it. Other traffic waits outside. */
  private junctionHold = new Map<string, number>();
  /**
   * Short two-way gaps between junctions (road segment id) -> the car crossing
   * it now, the lane (direction) it's taking, and since when. Traffic the other
   * way waits outside, and the first car that had to wait goes next.
   */
  private gapHold = new Map<number, { cars: Map<number, number>; lane: number; from: number; t: number }>();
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

  /** What's standing in the road at the start of a round, before the first update: nothing's put on top of it. */
  setExtras(extra: readonly Obstacle[]) {
    this.extras = extra;
  }

  clear() {
    this.extras = [];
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
   * (On a street too short for that, only as far out as it gets.)
   */
  private bikeLat(car: AICar, e: GEdge, s: number) {
    if (car.hugT > 0 && e.wrongWay) {
      // (Told off and squeezing by: right out at the side, and it stays there through the junctions.)
      const max = Math.max(0, e.width / 2 - car.halfW - HUG_CLEAR);
      return clamp(car.hugLat, -max, max);
    }
    return this.sideLat(e, s, car.splitSide);
  }

  /** bikeLat, for a bike riding on `side`. */
  private sideLat(e: GEdge, s: number, side: 1 | -1) {
    return this.splitLat(e, side) * clamp(Math.min(s / 6, (e.len - s) / 12), 0, 1);
  }

  /** The line a car follows along lane `e` from `from` m on: the lane itself, or a motorbike's line beside it. */
  private laneLine(car: AICar, e: GEdge, from = -1): (readonly [number, number, number?])[] {
    if (!car.type.bike) {
      const out: [number, number][] = [];
      let acc = 0;
      for (let k = 0; k < e.pts.length; k++) {
        if (k > 0) acc += Math.hypot(e.pts[k][0] - e.pts[k - 1][0], e.pts[k][1] - e.pts[k - 1][1]);
        if (acc > from + 0.5 || k === e.pts.length - 1) out.push(e.pts[k]);
      }
      return out;
    }
    const R = laneRoad(e), L = R.s[R.s.length - 1], s1 = Math.max(0, from + 0.5);
    if (s1 >= L - 0.5) return [e.pts[e.pts.length - 1]];
    return noFolds(lineBeside(R, s1, L, (s) => this.bikeLat(car, e, s), [Math.min(6, L / 3), Math.max(L - 12, L / 3)]));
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
    // Never pop a car into existence on top of someone crossing the road, or of something standing in
    // it (a double-parker, a jam).
    if (this.obstacles.some((o) => o.id <= PED_ID_BASE && Math.hypot(o.x - x, o.z - z) < 8)) return false;
    if (this.extras.some((o) => o.id <= -100 && o.id > PED_ID_BASE && Math.hypot(o.x - x, o.z - z) < o.halfL + 4)) return false;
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
    const type = role === 'hunter' ? CAR_TYPES.hatch : randomCarType();
    return this.spawnOnEdge(role, EDGES[laneId], s, look ?? { type, color: colorFor(type) });
  }

  private spawnOnEdge(role: AIRole, e: GEdge, s: number, look?: { type: CarType; color: number }) {
    // Keep the level's motorbikes on the road (in the traffic and among the snatchers).
    const bike = !look && (role === 'cruiser' ? this.countBikes('cruiser') < this.bikeCruisers : role === 'hunter' && this.countBikes('hunter') < this.bikeHunters);
    const type: CarType = look?.type ?? (bike ? randomBikeType() : role === 'hunter' ? pick([CAR_TYPES.kompak, CAR_TYPES.hatch, CAR_TYPES.hatch, CAR_TYPES.sedan, CAR_TYPES.suv]) : randomTrafficType());
    let side: 1 | -1 = Math.random() < 0.5 ? 1 : -1;
    let p = lanePoint(e, s);
    if (type.bike) {
      // Not on top of a double-parker (they stand where bikes ride): the other side of the street then.
      const clear = (q: { x: number; z: number; tx: number; tz: number }) => !this.extras.some((o) => o.id <= -100 && o.id > PED_ID_BASE &&
        Math.abs(o.x - q.x) < 8 && Math.abs(o.z - q.z) < 8 &&
        overlapDepth(q.x, q.z, Math.atan2(q.tx, q.tz), type.width / 2 + 0.3, type.length / 2 + 0.3, o.x, o.z, o.heading, o.halfW, o.halfL) > 0);
      const at = [side, -side as 1 | -1].map((sd) => ({ sd, q: lanePoint(e, s, this.sideLat(e, s, sd)) })).find((c) => clear(c.q));
      if (at) {
        side = at.sd;
        p = at.q;
      }
    }
    const car = this.add(role, type, look?.color ?? colorFor(type), p.x, p.z, Math.atan2(p.tx, p.tz));
    car.splitSide = side;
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
   * A double-parker's driver is back (honked at, or done at the shop): the parked car (`type`,
   * `color`, at x, z facing `heading`, by the `side` kerb of lane `lane`, +1 = left) becomes an AI
   * car. Hazards on till the driver's in; then the indicator toward the lane, a look for a gap behind,
   * out into the lane, and it's ordinary traffic. `talk`: what the driver says as they get in
   * (sorry, or rude from a stubborn one), or nothing.
   */
  spawnDoubleParkLeaver(lane: number, side: 1 | -1, type: CarType, color: number, x: number, z: number, heading: number, talk: 'sorry' | 'rude' | null) {
    const car = this.add('leaver', type, color, x, z, heading);
    car.state = 'dp-wait';
    car.hazard = !type.bike; // (a parked motorbike just stands there)
    car.respawn = false;
    car.dpLane = lane;
    car.dpSide = side;
    car.dpS = alongLane(EDGES[lane], x, z);
    // (Honked at: they come running out of the shop.)
    car.dpReady = talk ? rand(1.2, 2.4) : rand(0.5, 1.5);
    car.dpTalk = talk;
    return car;
  }

  /**
   * Driver `car`, cruising along lane `lane`, decides to double-park: indicator on, it pulls over to
   * `lat` from the lane line (the `side` kerb, +1 = left) and stops with its centre `s` m along the
   * lane, hazards on. Then it's handed to the game (hooks.doubleParked). False if it can't from where
   * it is.
   */
  pullOverToDoublePark(car: AICar, lane: number, s: number, side: 1 | -1, lat: number) {
    const e = EDGES[lane];
    if (!e || car.state !== 'cruise' || car.role === 'wrongway' || car.passing || car.backT > 0 || car.knockT > 0 || car.path.currentTag !== lane) return false;
    const f = this.laneFrame(e, car.x, car.z);
    const run = car.type.bike ? 9 : 14;
    if (s - f.s < run + 6.5 || s > e.len - 4) return false;
    car.path.clear();
    car.path.push(car.x, car.z, lane);
    const s0 = s - 2.5 - run;
    for (let q = f.s + 6; q < s0 - 2; q += 6) {
      const p = lanePoint(e, q, f.lat);
      car.path.push(p.x, p.z, lane);
    }
    // A gentle swing in to the kerb, and on a little way along it (so it ends up lined up straight).
    for (const k of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      const p = lanePoint(e, s0 + run * k, f.lat + ((lat - f.lat) * (1 - Math.cos(Math.PI * k))) / 2);
      car.path.push(p.x, p.z, lane);
    }
    const end = lanePoint(e, Math.min(s + 3, e.len), lat);
    car.path.push(end.x, end.z, lane);
    car.state = 'dp-in';
    car.stateT = 0;
    car.waitT = 0;
    car.dpLane = lane;
    car.dpS = s;
    car.dpSide = side;
    car.signal = side > 0 ? 'L' : 'R';
    car.bikeL = NaN;
    car.bikeLane = -1;
    car.paddleL = NaN;
    car.filterV = Infinity;
    return true;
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
    const type: CarType = Math.random() < this.bikeWrongWay ? randomBikeType() : pick([CAR_TYPES.kompak, CAR_TYPES.hatch, CAR_TYPES.sedan, CAR_TYPES.suv]);
    const car = this.add('wrongway', type, colorFor(type), p.x, p.z, Math.atan2(p.tx, p.tz));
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
      // Must be roughly in front of you. A rider also hears it right beside you, or coming at you, whichever
      // way you're facing (you've turned your car across the road to block it).
      const heard = c.type.bike && (d < 8 || rx * Math.sin(c.heading) + rz * Math.cos(c.heading) < -0.7 * d);
      if (d > 25 || (rx * fx + rz * fz < d * 0.5 && !heard)) continue;
      // A driver takes a few of these to give up. A rider does something about it at once: see tellOff.
      const sh = c.type.bike ? 0.55 : 1.1;
      c.shame += sh;
      c.shameFromPlayer += sh;
      if (c.type.bike) {
        this.tellOff(c);
        if (c.state !== 'cruise') { n++; continue; } // (turning round: it's sorry, not arguing)
        if (c.sayCd <= 0 && n === 0 && Math.random() < TALK.honked) this.say(c, pick(BIKE_WRONGWAY_LINES), 'angry');
      }
      n++;
      // Some of them honk back the first time.
      if (c.shameFromPlayer < 1.2 && Math.random() < 0.5) this.honk(c, 0.3, 1.15);
    }
    return n;
  }

  update(dt: number, player: PlayerInfo, extra: Obstacle[]) {
    this.extras = extra;
    this.time += dt;
    this.playerX = player.x;
    this.playerZ = player.z;
    this.playerH = player.heading;
    this.player = player;
    this.playerStillT = player.speed < 0.5 ? this.playerStillT + dt : 0;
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
      for (const [id, lane] of h.cars) {
        const c = this.byId.get(id);
        if (!c || c.state !== 'cruise' || c.path.tags.indexOf(lane, c.path.seg) < 0) h.cars.delete(id);
      }
      if (h.cars.size && this.time - h.t < 20) continue;
      this.gapHold.delete(seg);
      for (const id of h.cars.keys()) { const c = this.byId.get(id); if (c) c.gapCd = 6; }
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
      car.convoyT -= dt;
      car.roomT -= dt;
      car.dpCd -= dt;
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
        case 'u-turn': this.updateUTurn(car, dt); break;
        case 'dp-wait': this.updateDpWait(car); break;
        case 'dp-out': this.updateDpOut(car, dt); break;
        case 'dp-in': this.updateDpIn(car, dt); break;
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
    for (const c of this.dpParked.splice(0)) {
      if (!this.cars.includes(c) || c.state !== 'dp-in') continue;
      const respawn = c.respawn, role = c.role;
      if (this.hooks.doubleParked(c)) {
        // (It's a double-parker now: someone else takes its place in the traffic.)
        if (respawn && !this.cars.includes(c)) this.queue.push({ at: this.time + rand(2, 5), role: role === 'hunter' ? 'hunter' : 'cruiser' });
      } else {
        c.hazard = false;
        c.signal = null;
        this.resumeCruise(c, c.dpLane);
      }
    }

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
        const fixed = (c: AICar) => c.state === 'parked' || c.state === 'leave-wait' || c.state === 'dp-wait';
        let mover = b, dir = 1;
        if (fixed(b) || (!fixed(a) && (a.type.bike && !b.type.bike || (a.type.bike === b.type.bike && a.speed > b.speed)))) { mover = a; dir = -1; }
        if (fixed(mover)) continue;
        const push = sep.depth - 0.02;
        // (Not out of the one and into another: then the other of the two makes room, or nobody.)
        const into = (c: AICar, way: number) => {
          const x = c.x + sep.nx * push * way, z = c.z + sep.nz * push * way;
          return this.obstacles.some((o) => o.id !== a.id && o.id !== b.id && Math.abs(o.x - x) < 14 && Math.abs(o.z - z) < 14 &&
            overlapDepth(x, z, c.heading, c.halfW, c.halfL, o.x, o.z, o.heading, o.halfW, o.halfL) > Math.max(0.01, overlapDepth(c.x, c.z, c.heading, c.halfW, c.halfL, o.x, o.z, o.heading, o.halfW, o.halfL)));
        };
        if (into(mover, dir)) {
          mover = mover === a ? b : a;
          dir = -dir;
          if (fixed(mover) || into(mover, dir)) continue;
        }
        mover.x += sep.nx * push * dir;
        mover.z += sep.nz * push * dir;
        mover.body.setNextKinematicTranslation({ x: mover.x, y: 0, z: mover.z });
      }
    }
  }

  // ---------- motion ----------

  private move(car: AICar, dt: number, tr: TrackResult, vTarget: number, radius: number, pivot = 0) {
    const h = car.heading;
    const { target, diff } = steerStep(car, tr.tx, tr.tz, vTarget, radius, dt, pivot ? BIKE_TURN : undefined);
    // Watchdog: circling around a corner too tight to make? Move on to the next waypoint.
    if (Math.abs(diff) > 1.2 && car.speed > 0.5) car.orbitT += dt;
    else car.orbitT = Math.max(0, car.orbitT - dt);
    if (car.orbitT > 4) {
      car.orbitT = 0;
      car.path.seg = Math.min(car.path.seg + 1, Math.max(0, car.path.length - 2));
    }
    const mh = car.reverse ? car.heading + Math.PI : car.heading;
    car.x += Math.sin(mh) * car.speed * dt + pivot * (Math.sin(car.heading) - Math.sin(h));
    car.z += Math.cos(mh) * car.speed * dt + pivot * (Math.cos(car.heading) - Math.cos(h));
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
    this.junctionWait(car, res);
    this.gapWait(car, res);
    const M = 0.1; // personal space margin
    // A motorbike squeezing past keeps a bit more space from other vehicles (their back ends swing out in a
    // turn): 20 cm at speed, down to 6 cm filtering past mirrors at walking pace, like a real rider.
    const Mv = car.type.bike ? bikeMargin(car.speed) : M;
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

  /** A car is reversing out into a junction on our route: wait outside it. */
  private junctionWait(car: AICar, res: Blocked) {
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
  }

  /**
   * gapAhead for a motorbike riding along. A bike is narrow and spends its life with something right
   * beside it, so instead of asking "is it near my path?" it rides its path ahead in its head, in small
   * steps, and looks where its own outline would really touch something. Something beside it can only
   * stop it from turning that way, never from riding straight on: it turns as far as there's room for,
   * and carries on past. Returns what's in its way, and where to steer. (It doesn't wait outside a junction
   * for a car reversing out, as cars do: it rides round it if there's room.)
   */
  private bikeAhead(car: AICar, tr: TrackResult): { blocked: Blocked; tr: TrackResult } {
    const res: Blocked = { gap: Infinity, isPlayer: false, id: -1, offLine: false };
    this.gapWait(car, res);
    const h = car.heading, hw = car.halfW, hl = car.halfL;
    const see = clamp((car.speed * car.speed) / 8 + 4, 5, 26); // (as far as it takes to stop)
    const near = this.nearBike(car, see);
    if (!near.length) return { blocked: res, tr };
    let hit = this.rideAhead(car, near, see), to = tr;
    // Something right beside it is in the way of its turn? Then it turns less, straight on if it must
    // (or a touch away from it, if that's leaning in), as long as that takes it no further off the road.
    const beside = (o: Obstacle) => overlapDepth(car.x, car.z, h, hw + 2.5, hl + 0.15, o.x, o.z, o.heading, o.halfW, o.halfL) > 0;
    if (hit && hit.d < 2.5 + car.speed * 0.5 && beside(hit.o)) {
      const turn = clamp(wrapAngle(Math.atan2(tr.tx - car.x, tr.tz - car.z) - h), -0.8, 0.8);
      const away = turn > 0 ? -1 : 1;
      const far = Math.max(2, car.speed * 0.4), off = this.offRoad(car, car.x, car.z);
      let best = hit.d, next: Hit | null = hit;
      for (const [course, run] of [[turn * 0.6, far], [turn * 0.3, far], [0, far], [0, 0.7], [0, 0.35], [away * 0.12, far], [away * 0.3, far], [away * 0.55, far]]) {
        const try1 = this.rideAhead(car, near, see, h + course, run, hit.o.id);
        const d = try1 ? try1.d : Infinity;
        if (d < best + 0.3 || this.offRoad(car, car.x + Math.sin(h + course) * run, car.z + Math.cos(h + course) * run) > off + 0.02) continue;
        best = d;
        next = try1;
        to = { tx: car.x + Math.sin(h + course) * 3, tz: car.z + Math.cos(h + course) * 3, remaining: tr.remaining };
        if (d > run) break;
      }
      // Nowhere to go but into it: it waits, and eases itself straight (see handleBlocked).
      if (to === tr) res.offLine = true;
      hit = next;
    }
    if (hit) {
      const o = hit.o;
      // Anticipate things moving toward us, and leave a parallel parker the room it wants.
      const closing = Math.max(0, -((o.vx ?? 0) * Math.sin(hit.h) + (o.vz ?? 0) * Math.cos(hit.h)));
      Object.assign(res, { gap: hit.d - closing * 0.9 - (o.room ?? 0), isPlayer: o.isPlayer, id: o.id, u: hit.u });
    }
    return { blocked: res, tr: to };
  }

  /** Everything motorbike `car` might touch in the next `see` m. */
  private nearBike(car: AICar, see: number) {
    const near: Near[] = [];
    const h = car.heading, hw = car.halfW, hl = car.halfL, fx = Math.sin(h), fz = Math.cos(h);
    const obs = this.obstacles, far = see + 10; // (the longest thing on the road, a container lorry, is 16.3 m)
    for (let i = 0; i < obs.length; i++) {
      const o = obs[i], rx = o.x - car.x, rz = o.z - car.z;
      if (rx > far || rx < -far || rz > far || rz < -far) continue;
      if (o.id === car.id || (car.squeezeT > 0 && o.id === car.squeezeId)) continue;
      const size = Math.hypot(o.halfW, o.halfL);
      if (rx * rx + rz * rz > (see + size + 1.5) ** 2 || rx * fx + rz * fz < -(hl + size + 0.5)) continue;
      // (Riders shoulder to shoulder hardly mind, going the same way or turning.)
      const mate = o.id > 0 && !!this.byId.get(o.id)?.type.bike;
      const m = o.id <= PED_ID_BASE ? 0.1 : BIKE_ROOM * (car.slim ? (mate ? 0.25 : 0.33) : mate ? 0.5 : 1);
      const n: Near = { o, m, r: hl + hw + size + m, now: 0, real: mate && Math.cos(o.heading - h) > -0.5 ? 0.015 : 0 };
      if (rx * rx + rz * rz < n.r * n.r) {
        n.now = overlapDepth(car.x, car.z, h, hw + m, hl + m, o.x, o.z, o.heading, o.halfW, o.halfL);
        n.real = Math.max(n.real, overlapDepth(car.x, car.z, h, hw, hl, o.x, o.z, o.heading, o.halfW, o.halfL));
      }
      near.push(n);
    }
    return near;
  }

  /**
   * Motorbike `car` rides on from where it is for up to `dist` m, turning no tighter than it can: along its
   * path, or first `run` m on heading `course`. How far until its outline touches one of `near` (or comes any
   * closer to something it's already squeezed up against), what that is and which way it's heading there; null
   * if nothing. `skip`: something beside it that only counts for that first bit (it's past it after that).
   */
  private rideAhead(car: AICar, near: readonly Near[], dist: number, course?: number, run = 0, skip = NaN): Hit | null {
    const P = car.path, seg = P.seg, hw = car.halfW, hl = car.halfL;
    const look = lookAhead(car), curl = 1 / clamp(car.speed, BIKE_TURN, 3);
    let x = car.x, z = car.z, h = car.heading, d = 0;
    let hit: Hit | null = null;
    AIM.off = 0;
    while (d < dist && !hit) {
      const ds = car.tight > 0 ? 0.08 : d < 0.1 ? 0.15 : d < 3 ? 0.35 : 0.6; // (ducking out of a tight spot, centimetres count)
      let want = course ?? 0;
      if (course === undefined || d >= run) {
        if (!P.aim(x, z, look, AIM, h, 1 / curl)) break; // (the end of the road)
        want = Math.atan2(AIM.x - x, AIM.z - z);
      }
      const h0 = h;
      h += clamp(wrapAngle(want - h), -ds * curl, ds * curl);
      AIM.off = Math.abs(wrapAngle(want - h));
      x += Math.sin(h) * ds + BIKE_PIVOT * (Math.sin(h) - Math.sin(h0));
      z += Math.cos(h) * ds + BIKE_PIVOT * (Math.cos(h) - Math.cos(h0));
      for (const n of near) {
        const o = n.o, dx = o.x - x, dz = o.z - z;
        if (dx * dx + dz * dz > n.r * n.r || (o.id === skip && d > run)) continue;
        if (car.ignoreT > 0 && o.id === car.ignoreId && d > 0.6) continue; // (its turn in a gridlock: only not right into it)
        const dep = overlapDepth(x, z, h, hw + n.m, hl + n.m, o.x, o.z, o.heading, o.halfW, o.halfL);
        if (dep <= 0) continue;
        // Inside its personal space already, moves that don't go deeper are fine, but the bodies themselves must never touch more.
        const real = overlapDepth(x, z, h, hw, hl, o.x, o.z, o.heading, o.halfW, o.halfL);
        if (dep <= Math.max(n.now, n.real > 0 ? n.m + n.real : 0) + 1e-3 && (real <= 1e-3 || real <= n.real + 1e-4)) continue;
        // How fast it gets out of the way, there: something in front as fast as it goes on, something beside
        // it that it's turning into only as fast as that moves over.
        const c = separation(x, z, h, hw + n.m, hl + n.m, o.x, o.z, o.heading, o.halfW, o.halfL), vx = o.vx ?? 0, vz = o.vz ?? 0;
        const to = c ? Math.sin(h) * c.nx + Math.cos(h) * c.nz : 0;
        const u = c && to > 0.02 ? (vx * c.nx + vz * c.nz) / to : vx * Math.sin(h) + vz * Math.cos(h);
        hit = { d, o, h, u: Math.max(0, u) };
        break;
      }
      d += ds;
    }
    P.seg = seg;
    return hit;
  }

  /**
   * Could motorbike `car` ride its path for the next `dist` m, touching none of `near`, and be heading along it by
   * then (not still turning towards a point it can't get round to)?
   */
  private canRide(car: AICar, near: readonly Near[], dist: number) {
    return !this.rideAhead(car, near, dist) && AIM.off < 1;
  }

  /**
   * How far (m) off the road motorbike `car` is riding (x, z) is: outside the kerbs of its lane (on a two-way road:
   * its own side, or as far over as the line it's picked), and not in the junction at either end of it. 0 on it.
   */
  private offRoad(car: AICar, x: number, z: number) {
    const e = EDGES[car.path.currentTag];
    if (!e) return Infinity;
    const f = this.laneFrame(e, x, z), n = NODES[f.s < e.len / 2 ? e.from : e.to];
    const out = Math.max(0, Math.hypot(x - n.x, z - n.z) - n.r - 0.5);
    if (Math.abs(f.over) > 2) return out;
    const room = car.halfW + 0.15, hi = (e.oneway ? e.width / 2 : e.offset) - room;
    const lo = e.oneway ? -e.width / 2 + room : Math.min(-e.offset, Number.isNaN(car.bikeL) ? 0 : car.bikeL) - 0.4;
    return Math.min(out, Math.max(0, f.lat - hi, lo - f.lat));
  }

  /**
   * How fast motorbike `car` can ride with that in front of it (see limitForGap, which is for cars). Behind
   * something that's moving it matches its speed, and eases off if it's a bit close: it only stops for
   * something that has stopped.
   */
  private bikeLimit(car: AICar, blocked: Blocked, dt: number) {
    car.stopGap = car.gapPref;
    if (blocked.gap === Infinity) return Infinity;
    // The car in front asked for room to get out round you: keep back.
    if (blocked.id > 0 && (this.byId.get(blocked.id)?.roomT ?? 0) > 0) car.stopGap = car.gapPref + 3.5;
    const u = blocked.u ?? 0;
    // About to run into it (something cut in very close): slam the brakes.
    if (blocked.gap < 0.1 + Math.max(0, car.speed - u) * dt * 2) car.speed = Math.min(car.speed, u);
    const free = blocked.gap - car.stopGap;
    if (free <= 0) return u > 0.4 ? u * (1 + (0.35 * Math.max(free, -car.stopGap)) / car.stopGap) : 0;
    return Math.max(gapSpeed(blocked.gap, car.stopGap), u > 0.4 ? Math.sqrt(u * u + 8 * free) : 0);
  }

  /** Speed limit for the gap ahead; also slams the brakes if something cut in very close. */
  private limitForGap(car: AICar, blocked: Blocked) {
    if (blocked.gap < car.gapPref * 0.5) car.speed = 0;
    // Pulling up behind you when you've stopped to double-park (or wait for a bay), or just stopped a while: leave room to drive round you.
    car.stopGap = blocked.isPlayer && car.state === 'cruise' && !car.type.bike && (this.playerStillT > 2.5 || this.pulledOver(EDGES[car.path.currentTag])) ? car.gapPref + 3.4 : car.gapPref;
    // The car in front asked for room to get out round you: keep back.
    if (blocked.id > 0 && (this.byId.get(blocked.id)?.roomT ?? 0) > 0) car.stopGap = car.gapPref + 3.5;
    return gapSpeed(blocked.gap, car.stopGap);
  }

  /**
   * Where (x, z) is on lane `e`: distance along it, sideways (+ = left), and the lane's direction there.
   * `over`: how far past the end of the lane it is (or, < 0, short of where it starts); 0 on it.
   */
  private laneFrame(e: GEdge, x: number, z: number) {
    const s = alongLane(e, x, z);
    const p = lanePoint(e, s);
    const along = s < 0.01 || s > e.len - 0.01 ? (x - p.x) * p.tx + (z - p.z) * p.tz : 0;
    return { s, lat: (x - p.x) * p.tz - (z - p.z) * p.tx, tx: p.tx, tz: p.tz, over: s < 0.01 ? Math.min(0, along) : Math.max(0, along) };
  }

  /**
   * You've stopped to double-park or to wait for a bay, as a driver behind you on lane `e` sees it:
   * stopped, with your indicator on or pulled over toward the kerb (the left, on a two-way road).
   * Drivers behind you leave room to get round you, and go round sooner.
   */
  private pulledOver(e: GEdge | undefined) {
    const pl = this.player;
    if (!pl || !e || pl.speed > 0.5) return false;
    if (pl.signal) return true;
    const lat = this.laneFrame(e, pl.x, pl.z).lat;
    return e.oneway ? Math.abs(lat) > 0.45 : lat > 0.45;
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
   * (and go next). Motorbikes don't wait: there's room for one beside whoever's
   * coming the other way.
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
      const bike = car.type.bike;
      if (bike && hold && !sameWay(hold) && [...hold.cars.keys()].some((k) => !this.byId.get(k)?.type.bike)) return; // (a car's: it stays that car's)
      // Our turn: nobody crossing and we're next (or nobody's waiting), or
      // cars from our road are crossing our way and nobody else is waiting yet.
      const ourTurn = !hold ? !next || sameWay(next) : sameWay(hold) && !next;
      // Already past the stop line (we'd only block the junction by stopping now): go.
      const committed = g < -1.5;
      if (committed && hold && !sameWay(hold)) return;
      if (bike || (ourTurn && car.gapCd <= 0) || committed) {
        if (hold) {
          hold.cars.set(car.id, id);
          if (!sameWay(hold)) hold.lane = -1; // (bikes going both ways: cars wait)
        } else this.gapHold.set(e.seg, { cars: new Map([[car.id, id]]), lane: id, from, t: this.time });
        if (next?.car === car.id) this.gapNext.delete(e.seg);
        return;
      }
      // Wait at the stop line (and be next, if nobody is yet).
      if (!next && hold && !sameWay(hold)) this.gapNext.set(e.seg, { car: car.id, lane: id, from });
      const blocker = hold ? [...hold.cars.keys()][0] : next ? next.car : -1;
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
    if (car.speed < 0.3 && blocked.gap < Math.max(car.gapPref, car.stopGap) + 2.5) {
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
        // Stuck behind a double-parker (or a jam): lean on the horn. Its driver hears it (the game
        // counts the honks): sooner or later they come running and move it.
        if (car.waitT > 2.5 && car.honkCd <= 0 && this.globalHonkCd <= 0) {
          this.honk(car, rand(0.3, 0.8), rand(0.9, 1.25));
          car.honkCd = rand(2.5, 4);
          this.globalHonkCd = 0.8;
          this.hooks.honkedAt(blocked.id, car);
        }
      }
      if (car.type.bike && (blocked.offLine || car.clearT > 1) && car.waitT > 0.8 && (car.paddleT -= dt) <= 0) {
        car.paddleT = 0.4;
        if (this.stepAside(car, blocked.id)) return;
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
      // Going round you and nose to nose with someone coming the other way (or stuck a while): get back in.
      if (car.passing && ((blocker && Math.cos(blocker.heading - car.heading) < -0.5 && car.waitT > 1.5) || car.waitT > 6)) {
        this.abandonPass(car);
        return;
      }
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
      const pullOut = c.state === 'leave-wait' || (c.state === 'dp-wait' && c.stateT >= c.dpReady);
      if (ahead < (pullOut ? 0.3 : 0.8)) continue;
      const same = Math.sin(c.heading) * fx + Math.cos(c.heading) * fz;
      if (c.role === 'wrongway' && c.state === 'cruise' && c.onWrong) {
        if (d > 30) continue;
        const sh = c.type.bike ? 0.35 : 0.7;
        c.shame += sh;
        c.shameFromPlayer += sh;
        if (c.type.bike) this.tellOff(c);
        if (c.sayCd <= 0 && c.state === 'cruise') this.say(c, pick(c.type.bike ? BIKE_WRONGWAY_LINES : FLASH_WRONGWAY), 'angry');
        if (Math.random() < 0.4) c.flashT = 0.45;
        n++;
      } else if (pullOut) {
        if (!giveWay || c.waved || d > 30) continue;
        c.waved = true;
        this.say(c, pick(FLASH_THANKS), 'sorry');
        n++;
      } else if (c.state === 'parked' || c.state === 'dp-wait') {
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
      car.been.push(last.from);
      if (car.been.length > 6) car.been.shift();
      const ne = (target && edgeToward(last, EDGES[target.lane], target.s)) || nextEdge(last, car.been);
      if (!ne) return;
      const lp = car.path.last!;
      for (const p of this.laneLine(car, ne)) car.path.push(p[0], p[1], ne.id);
      remaining += Math.hypot(ne.pts[0][0] - lp.x, ne.pts[0][1] - lp.z) + ne.len;
    }
  }

  private updateCruise(car: AICar, dt: number, player: PlayerInfo) {
    if (car.type.bike) {
      this.updateBikeLine(car, dt);
      if (!Number.isNaN(car.paddleL) && this.paddle(car, dt)) return;
    }
    let tr = car.path.track(car.x, car.z, lookAhead(car));
    // (Where it's steering for; past a corner it cut or overshot, the next bit of its path it can turn to: see aim.)
    const turn = car.type.bike ? clamp(car.speed, BIKE_TURN, 3) : clamp(car.speed * 1.5, 2.6, 4.5);
    if (car.path.aim(car.x, car.z, lookAhead(car), AIM, car.heading, turn)) {
      tr.tx = AIM.x;
      tr.tz = AIM.z;
    }
    this.extendRoute(car, tr.remaining);
    car.path.compact();
    const e = EDGES[car.path.currentTag];
    car.fleeT -= dt;
    car.uTurnCd -= dt;
    if (e) car.cruise = e.speed * (e.wrongWay ? 1 : car.slow && car.hurryT > 0 ? 0.75 : car.fleeT > 0 ? FLEE_SPEED : car.speedMul);
    let blocked: Blocked;
    if (car.type.bike) ({ blocked, tr } = this.bikeAhead(car, tr));
    else blocked = this.gapAhead(car, tr);
    let v = Math.min(car.cruise, car.type.bike ? this.bikeLimit(car, blocked, dt) : this.limitForGap(car, blocked), car.filterV);
    if (car.slow && this.updateSlow(car, dt, e)) v = 0;
    if (car.passing && e && this.player && alongLane(e, car.x, car.z) < this.laneFrame(e, this.player.x, this.player.z).s - this.player.halfL) v = Math.min(v, PASS_CREEP);
    if (car.tight > 0) v = Math.min(v, BIKE_TURN);
    if (car.type.bike) this.move(car, dt, tr, v, 3, BIKE_PIVOT);
    else this.move(car, dt, tr, v, 4.5);
    this.handleBlocked(car, dt, blocked);
    car.signal = null;
    if (car.type.bike) this.updateBike(car, dt, player);
    if (car.passing) this.updatePassing(car, dt);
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
   * one-way street. Sooner if you've pulled over (double-parking, or waiting
   * for a bay), and the next car in the queue follows the first one round.
   * Needs nothing coming (where oncoming traffic will be by then, not just
   * where it is now), nobody crossing, and room to get past you before the
   * junction (cutting back in there, or taking its turn from out there). The
   * queue behind it doesn't matter. True if it's going for it.
   */
  private tryPassing(car: AICar, dt: number): boolean {
    car.passCd -= dt;
    const pl = this.player;
    if (!pl || car.passCd > 0 || car.passing || car.type.bike || car.role === 'wrongway' || car.role === 'leaver' || car.state !== 'cruise') return false;
    const e = EDGES[car.path.currentTag];
    if (!e || e.wrongWay) return false;
    const pulled = this.pulledOver(e);
    let wait = pulled ? (car.aggressive ? 1.5 : 4 - 1.5 * this.aggression) : car.aggressive ? 3 : 7 - 3 * this.aggression;
    if (car.convoyT > 0) wait = Math.min(wait, 1.2);
    if (car.waitT < wait * car.passWait || pl.speed > 0.5) return false;
    car.passCd = 2; // (if it can't now, look again in a bit)
    const me = this.laneFrame(e, car.x, car.z), you = this.laneFrame(e, pl.x, pl.z);
    const ahead = you.s - me.s;
    if (ahead < 2 || ahead > 18) return false;
    // Out fully before your back bumper, stay out till 3 m clear of your front, then back in over 8 m.
    const pastYou = you.s + pl.halfL + car.halfL + 3;
    let merge = pastYou + 8;
    // Not enough street left to cut back in before the junction: it still goes if it gets past you
    // before the junction, and then takes its turn from out there.
    const corner = merge > e.len - 4;
    if (corner && pastYou > e.len - 0.5) return false;
    if (corner) merge = e.len;
    // Which side: round you to the right (into the oncoming lane) on a two-way road; either side of a one-way one.
    // As much clearance as the road allows (up to 0.8 m), but at least half a metre.
    const lo = e.oneway ? -(e.width / 2 - car.halfW - 0.1) : -(e.width - e.offset) + car.halfW + 0.1;
    const hi = e.oneway ? e.width / 2 - car.halfW - 0.1 : e.offset - car.halfW - 0.1;
    const sum = pl.halfW + car.halfW;
    const sides: number[] = [];
    const right = Math.max(you.lat - sum - 0.8, lo);
    if (right <= you.lat - sum - 0.5) sides.push(right);
    const left = Math.min(you.lat + sum + 0.8, hi);
    if (e.oneway && left >= you.lat + sum + 0.5) sides.push(left);
    if (sides.length === 2 && Math.abs(sides[1] - you.lat) > Math.abs(sides[0] - you.lat)) sides.reverse(); // (the roomier side first)
    const T = 9; // the whole thing, backing off included, takes up to about this long (s)
    let behindPasser = false;
    for (const L of sides) {
      // Nothing in the strip of road it'll drive along (cars, people, double-parkers, jams), from its
      // own back bumper to well past where it cuts back in, nor anything coming the other way that
      // will be there by then. Behind it, only something coming up that strip (a bike filtering past,
      // a car already going round): the queue it's in doesn't count.
      let free = true;
      for (const o of this.obstacles) {
        if (o.id === car.id || o.isPlayer || Math.abs(o.x - car.x) > 90 || Math.abs(o.z - car.z) > 90) continue;
        const f = this.laneFrame(e, o.x, o.z);
        const u = (o.vx ?? 0) * f.tx + (o.vz ?? 0) * f.tz; // its speed along our lane (+ = our way)
        const dh = o.heading - Math.atan2(f.tx, f.tz);
        const c = Math.abs(Math.cos(dh)), sn = Math.abs(Math.sin(dh));
        const extAlong = c * o.halfL + sn * o.halfW, extLat = sn * o.halfL + c * o.halfW;
        const room = 0.15 + 0.03 * Math.max(0, -u); // (more room from things coming at it)
        if (f.lat + extLat < L - car.halfW - room || f.lat - extLat > L + car.halfW + room) continue;
        if (f.s + extAlong < me.s - car.halfL + 0.3) {
          if (u > 1 && f.s > me.s - 15) { free = false; break; }
          continue;
        }
        if (f.s - extAlong > merge + 20 + Math.max(0, -u) * T) continue;
        // Someone going our way who's already past you (the car in front that went round first): follow it.
        if (u > 1.5 && f.s - extAlong > you.s + pl.halfL) continue;
        if (this.byId.get(o.id)?.passing) behindPasser = true;
        free = false;
        break;
      }
      if (!free) continue;
      // Plan it: back up first if it must (as far as there's room behind), then out round you in a
      // smooth S that has it clear of your back corner before its nose gets there, past you and back
      // in. Dry-run the steering first: if it would clip you from here, it doesn't go, and asks the
      // queue behind it to shuffle back and give it a run-up.
      const h = car.heading;
      let backMax = 0;
      while (backMax < 8 && this.poseClear(car, car.x - Math.sin(h) * (backMax + 0.5), car.z - Math.cos(h) * (backMax + 0.5), h)) backMax += 0.5;
      const outAt = you.s - pl.halfL - car.halfL + 0.4; // (its nose just past your back bumper)
      const tail = corner ? this.routeAfter(car, e.id) : [];
      let plan: [number, number][] | null = null, back = 0;
      for (let b = 0; b <= backMax && !plan; b += 0.5) {
        const x0 = car.x - Math.sin(h) * b, z0 = car.z - Math.cos(h) * b;
        const f0 = this.laneFrame(e, x0, z0);
        if (outAt - f0.s < 2.5) continue;
        const pts: [number, number][] = [];
        for (const k of [0.2, 0.4, 0.6, 0.8, 1]) pts.push([f0.s + (outAt - f0.s) * k, f0.lat + (L - f0.lat) * (1 - Math.cos(Math.PI * k)) / 2]);
        pts.push([Math.min(pastYou, e.len), L]);
        if (!corner) pts.push([merge, 0]);
        if (this.dryRunPass(car, x0, z0, h, e, pts, you.s)) { plan = pts; back = b; }
      }
      if (!plan) {
        // Stopped too close behind you to get out: the queue behind shuffles back to give it a run-up.
        this.makeRoom(car);
        car.passCd = 1;
        return false;
      }
      if (back > 0) car.backT = back / 1.1;
      car.path.clear();
      car.path.push(car.x - Math.sin(h) * back, car.z - Math.cos(h) * back, e.id);
      for (const [s, lat] of plan) {
        const q = lanePoint(e, s, lat);
        car.path.push(q.x, q.z, e.id);
      }
      if (!corner) this.pushLaneRest(car, e, merge + 1);
      else for (const [x, z, tag] of tail) car.path.push(x, z, tag); // (the turn it was going to take, from out here)
      car.passX = car.x;
      car.passZ = car.z;
      car.passT = 0;
      car.passing = true;
      car.passPulled = pulled;
      car.waitT = 0;
      car.passCd = 8;
      // The car behind it follows it round.
      for (const c of this.cars) if (c !== car && c.blockedBy === car.id) c.convoyT = 8;
      return true;
    }
    // Waiting for the car in front to get round you first: look again very soon.
    if (behindPasser) car.passCd = 0.5;
    return false;
  }

  /** The points of the car's route after the stretch along lane `laneId` (the one it's on now, or one further on): [x, z, lane]. */
  private routeAfter(car: AICar, laneId: number): [number, number, number][] {
    const P = car.path.pts, tags = car.path.tags;
    let i = Math.min(car.path.seg + 1, P.length);
    while (i < P.length && tags[i] !== laneId) i++;
    while (i < P.length && tags[i] === laneId) i++;
    const out: [number, number, number][] = [];
    for (; i < P.length; i++) out.push([P[i].x, P[i].z, tags[i]]);
    return out;
  }

  /**
   * Would the car get round you along these lane points (s, lat on lane `e`), starting stopped at
   * (x, z) facing h? A dry run of its own steering (as in updateCruise), from there until it's past
   * you: no if it'd come within a whisker of you on the way.
   */
  private dryRunPass(car: AICar, x: number, z: number, h: number, e: GEdge, pts: [number, number][], youS: number) {
    const pl = this.player;
    if (!pl) return false;
    const pf = new PathFollower();
    pf.push(x, z, e.id);
    for (const [s, lat] of pts) {
      const q = lanePoint(e, s, lat);
      pf.push(q.x, q.z, e.id);
    }
    const c: Steered = { x, z, heading: h, speed: 0, reverse: false };
    const dt = 0.05;
    let s = alongLane(e, x, z);
    for (let t = 0; t < 12; t += dt) {
      const tr = pf.track(c.x, c.z, 3 + c.speed * 0.45);
      steerStep(c, tr.tx, tr.tz, s < youS - pl.halfL ? Math.min(car.cruise, PASS_CREEP) : car.cruise, 4.5, dt);
      c.x += Math.sin(c.heading) * c.speed * dt;
      c.z += Math.cos(c.heading) * c.speed * dt;
      if (overlapDepth(c.x, c.z, c.heading, car.halfW + 0.2, car.halfL + 0.2, pl.x, pl.z, pl.heading, pl.halfW, pl.halfL) > 0) return false;
      s = alongLane(e, c.x, c.z);
      if (s - car.halfL > youS + pl.halfL) return true;
    }
    return false;
  }

  /**
   * The car stuck right behind `car` (and the one behind that...) backs up a little, if there's room,
   * and keeps back for a bit, so `car` gets the run-up it needs to drive round you.
   */
  private makeRoom(car: AICar) {
    let front = car;
    for (let k = 0; k < 4; k++) {
      front.roomT = 6;
      const next = this.cars.find((c) => c !== front && c.blockedBy === front.id && c.state === 'cruise' && c.speed < 0.3);
      if (!next) return;
      if (next.backT <= 0) next.backT = 2.5;
      front = next;
    }
  }

  /**
   * Going round you, it's met someone coming the other way nose to nose (or got wedged on your
   * corner): get back in. Already past you, it cuts in right away; its tail still behind yours, it
   * backs up a little and gets back in the queue behind you, and tries again (soon, if it was only
   * wedged). Right alongside you, it can only wait.
   */
  private abandonPass(car: AICar, wedged = false) {
    const pl = this.player, e = EDGES[car.path.currentTag];
    if (!pl || !e) return;
    const me = this.laneFrame(e, car.x, car.z), you = this.laneFrame(e, pl.x, pl.z);
    const past = me.s - car.halfL > you.s + pl.halfL + 0.5;
    const before = me.s - car.halfL < you.s - pl.halfL - 0.3;
    if (!past && !before) return;
    car.passing = false;
    car.passCd = wedged ? 0.5 : 6;
    car.waitT = 0;
    if (wedged) car.convoyT = 4; // (tries again as soon as it's backed up)
    if (before) car.backT = wedged ? 2 : 1.6;
    const s = before ? me.s - 1.5 : me.s;
    car.path.clear();
    car.path.push(car.x, car.z, e.id);
    const q = lanePoint(e, Math.min(e.len, s + 5), 0);
    car.path.push(q.x, q.z, e.id);
    this.pushLaneRest(car, e, s + 6);
  }

  /**
   * Driving round you: once it's past, a toot (and now and then a word) as it cuts back in. Hardly
   * moved in two seconds (wedged on your corner: you'd moved, say)? It backs out and tries again.
   */
  private updatePassing(car: AICar, dt: number) {
    const pl = this.player;
    if (!pl) return;
    car.passT += dt;
    if (car.passT > 2) {
      const moved = Math.hypot(car.x - car.passX, car.z - car.passZ);
      car.passT = 0;
      car.passX = car.x;
      car.passZ = car.z;
      if (moved < 0.6) {
        this.abandonPass(car, true);
        if (!car.passing) return;
      }
    }
    const fx = Math.sin(pl.heading), fz = Math.cos(pl.heading);
    if ((car.x - pl.x) * fx + (car.z - pl.z) * fz < pl.halfL + car.halfL) return; // not past yet
    car.passing = false;
    if (car.honkCd <= 0 && Math.random() < 0.6) {
      this.honk(car, rand(0.15, 0.3), rand(1, 1.2));
      car.honkCd = 4;
    }
    // (Double-parked? They say so.)
    if (car.sayCd <= 0 && Math.random() < TALK.honked) this.say(car, pick(car.passPulled && Math.random() < 0.6 ? DP_LINES : CUT_IN_LINES), 'angry');
  }

  /**
   * A motorbike picks its line through the traffic, about four times a second. It looks at the road it's
   * about to ride (its lane, across the junction, the next lane: see roadLine) and what's on it, from just
   * behind it to 44 m ahead: queued and stopped cars, you, double-parkers, jams, and whatever's right beside
   * it, moving or not. (Traffic going its way at a fair lick is just traffic, and something coming the other
   * way counts all the way from where it is to the bike.) It tries lines 20 cm apart: kerb to kerb on a one-way
   * street; its own lane, the centre line or (only with nothing coming for as far as it needs, and a gap to
   * duck back into) the other lane on a two-way road. Each line scores how far it could ride along it, less how
   * far it is from its usual line and from where it is now, and less for squeezing right past things when there's
   * room not to; it can only reach a line if the sidestep there is clear too, and it only changes line for a
   * clearly better one. It filters at walking pace past mirrors, faster with more room. (Riding the wrong way
   * too: its usual line is along the edge, and it goes round whoever's double-parked there.)
   */
  private updateBikeLine(car: AICar, dt: number) {
    car.bikeRun -= car.speed * dt;
    car.tight -= car.speed * dt;
    car.paddleNoT -= dt;
    car.slimT -= dt;
    car.planT -= dt;
    if (car.planT > 0) return;
    car.planT = 0.25;
    car.filterV = Infinity;
    const e = EDGES[car.path.currentTag];
    if (!e) return;
    if (car.bikeLane !== e.id) {
      const was = EDGES[car.bikeLane];
      car.bikeFrom = was && was.to === e.from ? was.id : -1;
      car.bikeLane = e.id;
    }
    const hw = car.halfW, hl = car.halfL;
    const R = this.roadAhead(car, e);
    const me = onLine(R, car.x, car.z);
    const s0 = me.s, lat0 = me.lat;
    // How far over it can ride on a lane: kerb to kerb on a one-way street, its own side of a two-way road (`all`: and
    // the other one). Not right along the kerb, unless it's over there already and stuck, or squeezing along there.
    const [kr, kl] = e.oneway ? [-e.width / 2, e.width / 2] : [e.offset - e.width, e.offset];
    const hugging = car.hugT > 0 && e.wrongWay;
    const kerb = hugging || ((car.slimT > 0 || car.byKerb) && Math.min(lat0 - kr, kl - lat0) < hw + 0.6) ? 0.1 : 0.35;
    const across = (l: GEdge, all = false): [number, number] => l.oneway
      ? [-l.width / 2 + hw + kerb, l.width / 2 - hw - kerb]
      : [all ? -(l.width - l.offset) + hw + kerb : -l.offset + hw + 0.05, l.offset - hw - kerb];
    let [lo, hi] = across(e, true);
    // (Squeezing by: no further out than the line it picked.)
    if (hugging && car.hugLat > 0) hi = Math.min(hi, car.hugLat);
    if (hugging && car.hugLat < 0) lo = Math.max(lo, car.hugLat);
    if (hi < lo) return;
    const two = !e.oneway;
    const c = -e.offset; // (the centre line of a two-way road)
    // ...and on each stretch of the road ahead. In a junction: as far over as either road goes, but not over the inside corner of a turn.
    const ranges: [number, number][] = [];
    const range = (i: number) => ranges[i] ??= (() => {
      const l = R.lane[i], p = R.lane[i - 1];
      const [a, b] = across(l, l === e);
      if (!inJunction(R, i)) return [Math.min(a, b), b];
      const [a2, b2] = across(p), turn = bendAt(R, i - 1) + bendAt(R, i);
      return [Math.max(Math.min(a, a2), turn < -0.5 ? -0.8 : -Infinity), Math.min(Math.max(b, b2), turn > 0.5 ? 0.8 : Infinity)];
    })() as [number, number];
    // What's on the road.
    const obs: OnRoad[] = [];
    const pl = this.player;
    let you: OnLine | null = null;
    // Meeting something coming the other way down the middle of a two-way road (another bike
    // filtering, a car going round something): both keep to their own side of it (see below).
    let meeting = false;
    const sides: Side[] = [], mates: Mate[] = [];
    let mate: Mate | undefined;
    const put = (o: OnRoad) => { obs.push(o); if (mate) mate.ob = o; };
    for (const o of this.obstacles) {
      mate = undefined;
      if (o.id === car.id || o.id <= PED_ID_BASE || Math.abs(o.x - car.x) > 72 || Math.abs(o.z - car.z) > 72) continue;
      const vx = o.vx ?? 0, vz = o.vz ?? 0;
      // (Straight on down its own street, junction or not: that's where things come at it from.)
      const own = two ? this.laneFrame(e, o.x, o.z) : null;
      const uo = own ? vx * own.tx + vz * own.tz : 0;
      if (own && !own.over) {
        const w = this.byId.get(o.id), turned = o.heading - Math.atan2(own.tx, own.tz);
        const c1 = Math.abs(Math.cos(turned)), s1 = Math.abs(Math.sin(turned));
        const along = c1 * o.halfL + s1 * o.halfW, wide = s1 * o.halfL + c1 * o.halfW, a = own.s - along, b = own.s + along;
        if (b > s0 - hl - 3 && a < s0 + hl + 70) {
          if (!w?.type.bike) {
            const mine = own.lat > c;
            if (own.lat + wide > lo - hw && own.lat - wide < hi + hw) sides.push({ a, b, x: mine ? own.lat - wide : own.lat + wide, mine });
          } else if (Math.cos(turned) < -0.5 && own.lat + wide > c - 0.6) mates.push(mate = { a, b, u: -uo, c: w });
        }
      }
      const f = onLine(R, o.x, o.z);
      const u = vx * f.tx + vz * f.tz;
      const dh = o.heading - Math.atan2(f.tx, f.tz);
      const cs = Math.abs(Math.cos(dh)), sn = Math.abs(Math.sin(dh));
      const ea = cs * o.halfL + sn * o.halfW, el = sn * o.halfL + cs * o.halfW;
      // Another bike coming the other way, even one stopped, squeezing through; a car only on the move.
      const bike = o.id > 0 && Math.cos(dh) < -0.5 && !!this.byId.get(o.id)?.type.bike;
      const coming = u < -1 || (bike && u < -0.2);
      if (coming || (own && uo < -1)) {
        const g = coming ? f : own!, s = coming ? f.s : own!.s + own!.over;
        if (s + ea > s0 - hl && s < s0 + 70 && g.lat + el > lo - 0.9 && g.lat - el < hi + 0.9) {
          const [a, b] = coming ? range(f.i) : [lo, hi];
          put({ a: s - ea, b: s + ea, r: g.lat - el, l: g.lat + el, u: Math.min(u, uo), lo: a, hi: b, bike, far: s - ea > s0 + hl + MEET, coming: true, beside: false, gap: 0 });
          if (two && !bike && f.s + ea > s0 - 2 && f.lat + el > c - 0.6 && Math.cos(dh) < -0.5) meeting = true;
          continue;
        }
      }
      if (f.s < s0 - 8 || f.s > s0 + 46) continue;
      const [a, b] = range(f.i);
      const ob: OnRoad = { a: f.s - ea, b: f.s + ea, r: f.lat - el, l: f.lat + el, u, lo: a, hi: b, bike, far: f.s - ea > s0 + hl + MEET, coming: false, beside: false, gap: 0 };
      // (Behind it, and a bumper just about level with its tail is too, if it isn't coming past; or off the road, in a bay.)
      if (ob.b < s0 - hl + (u < car.speed + 1 ? 0.3 : 0) || ob.r > b + hw + 0.3 || ob.l < a - hw - 0.3) continue;
      if (two && !bike && u < -0.2 && Math.cos(dh) < -0.5 && ob.b > s0 - 2 && ob.l > c - 0.6) meeting = true;
      ob.beside = ob.a < s0 + hl + 0.1;
      ob.gap = Math.max(lat0 - hw - ob.l, ob.r - lat0 - hw);
      if (u > 2.5 && ob.a > s0 + hl + 1) continue; // (moving along with the traffic)
      // Crossing the road up ahead: gone by the time the bike's there?
      const w = vx * f.tz - vz * f.tx;
      if (Math.abs(w) > 1.5 && !ob.beside) {
        const by = Math.min(3, (ob.a - s0 - hl) / Math.max(car.speed, 3)) * w;
        if (ob.r + by > b + hw + 0.3 || ob.l + by < a - hw - 0.3) continue;
      }
      put(ob);
      if (o.isPlayer) you = f;
    }
    // The room it wants beside it. (More if it's got stuck: see below.)
    let M = 0.12;
    // Another motorbike coming the other way along the middle: they share what room there is between what's standing
    // on either side, each keeping to its own half of that (`edge`: how far over its side of the bike may be), mirror
    // to mirror (`Ms`: what it leaves on the other side). Somewhere the two of them don't fit past each other, one
    // goes first and the other waits just short of it.
    let edge = meeting ? c + 0.05 : -Infinity, Ms = M, waitAt = Infinity;
    if (mates.length) {
      const front = s0 + hl, back = s0 - hl;
      // (With a couple of metres before and after it, for the one coming out to get back to its own side. One right after the other? Then that's one long one.)
      const narrow: [number, number][] = [];
      for (const p of sides) for (const q of sides) {
        const z1 = Math.max(p.a, q.a) - 2.5, z2 = Math.min(p.b, q.b) + 2.5;
        if (p.mine && !q.mine && z2 >= z1 + 4.4 && p.x - q.x <= 4 * hw + 0.11) narrow.push([z1, z2]);
      }
      narrow.sort((a, b) => a[0] - b[0]);
      for (let i = 0; i < narrow.length; i++) {
        const z1 = narrow[i][0];
        let z2 = narrow[i][1];
        while (i + 1 < narrow.length && narrow[i + 1][0] < z2) z2 = Math.max(z2, narrow[++i][1]);
        if (z2 < back) continue;
        // In there already? On it goes, with all the room there is: whoever's coming waits at the far end.
        if (z1 < front) {
          if (z2 - 2.5 > s0) for (const m of mates) if (m.a > z2 - 0.5) { m.waits = true; if (m.ob) Object.assign(m.ob, { coming: false, u: 0 }); }
          continue;
        }
        for (const m of mates) {
          if (m.b < z1) continue;
          const stuck = m.c.speed < 0.3 && m.c.waitT > 1.5;
          const first = m.c.path.currentTag < e.id && !stuck && (m.a - z2) / Math.max(m.u, 3) < (z2 - back) / Math.max(car.speed, 3) + 1;
          if (m.a < z2 || first) waitAt = Math.min(waitAt, z1 - front);
        }
      }
      for (const m of mates) {
        if (m.waits || m.b < s0 - 0.5 || m.a > front + MEET) continue; // (or it's past it, but for its tail; or it's a good way off yet)
        // Where do they pass each other? Where the other one's standing, or where it's standing itself (both of
        // them? One goes first, or else the other one, once that's been standing there a while); both riding, about
        // halfway, at the speed they're going. What's there, on either side?
        const still = car.speed < 0.3, goes = m.c.speed < 0.3 && (!still || e.id < m.c.path.currentTag || m.c.waitT > 3);
        const v = Math.max(car.speed, 0.3), gap = Math.max(0, m.a - front);
        const at = m.a > front ? front + Math.min((gap * v) / (v + Math.max(m.u, 0.3)), waitAt) : (Math.max(back, m.a) + Math.min(front, m.b)) / 2;
        const [r1, r2, l1, l2] = goes ? [m.a - 2, m.b + 2, m.a, m.b] : still ? [back, front, back - 2, front + 2] : [at - 2.2, at + 2.2, at - 2.2, at + 2.2];
        let r = Infinity, l = -Infinity;
        for (const q of sides) { if (q.mine) { if (q.b > r1 && q.a < r2) r = Math.min(r, q.x); } else if (q.b > l1 && q.a < l2) l = Math.max(l, q.x); }
        const each = 2 * hw + 0.15, half = clamp(r - l < 2 * each ? (r + l) / 2 : clamp(c, l + each, r - each), c - 0.35, c + 0.35);
        const spare = r - half - 2 * hw, room = clamp(spare / 3, 0.01, 0.05);
        if (spare < 0.17) Ms = Math.min(Ms, Math.max((spare * 2) / 3 - 0.004, 0.025));
        // (Standing there? Then a hand's breadth will do. One a few metres off yet: roughly its own side will do for now.)
        const over = Math.min(goes && m.ob ? m.ob.l : Infinity, half - room) - (m.a > front + 4 ? 0.12 : 0), between = goes ? Math.min(2 * room, 0.035) : 2 * room;
        edge = Math.max(edge, over + between);
        if (m.ob) {
          m.ob.over = over;
          m.ob.room = between - 0.01;
        }
        meeting = true;
      }
    }
    // (Got stuck for a second? Then for the next few it makes do with less too.)
    if (car.speed < 0.3 && car.waitT > 1) car.slimT = 3;
    car.slim = Ms < M || car.slimT > 0;
    // Its usual line (NaN, below) as it really runs: out to its side, and back to the middle of the lane at each junction.
    const usualAt = (s: number) => { const i = stretchAt(R, s), l = R.lane[i]; return clamp(this.bikeLat(car, l, s - laneStart(R, l)), ...range(i)); };
    // The room between it and `o` if it rides along line L (less than none: `o` is in its way).
    const gapAt = (o: OnRoad, x: number) => Math.max(x - hw - (o.over ?? o.l), o.r - x - hw);
    const gapTo = (o: OnRoad, L: number) => Number.isNaN(L)
      ? Math.min(...[Math.max(o.a, s0), Math.max((o.a + o.b) / 2, s0), Math.max(o.b, s0)].map((s) => gapAt(o, usualAt(s))))
      : gapAt(o, clamp(L, o.lo, o.hi));
    // How far it can ride along line L (from its front) before it's held up: behind something on the move it
    // gets along too, so up to where that'll be in `secs`. (`still`: counting only what's standing or going its
    // way, not what's coming the other way.)
    const free = (L: number, still = false, secs = 4) => {
      let d = 44;
      for (const o of obs) {
        if (still && o.coming) continue;
        // (Another bike coming along the middle, a good way off yet: they'll get out of each other's way. Not out in the other lane.)
        if (two && o.bike && o.far && !(L + hw * 0.2 < c)) continue;
        if (o.b < s0 - 0.5 && !o.coming) continue; // (beside just its tail: it's past that in no time)
        const m = o.room ?? (Math.abs(o.u) < 1 ? Math.min(M, Ms) : M);
        // (Right beside it and closer than that already: just no closer. Unless its nose is up against it.)
        if (gapTo(o, L) >= (o.beside && o.room === undefined ? Math.min(m, Math.max(o.gap - 0.01, o.b < s0 + hl ? -1 : 0.03)) : m)) continue;
        if (o.coming || o.beside) return 0;
        d = Math.min(d, Math.max(0, o.a - s0 - hl) + Math.max(0, o.u) * secs);
      }
      return d;
    };
    const cur = Number.isNaN(car.bikeL) ? NaN : clamp(car.bikeL, lo, hi);
    // (Standing there a while with its line clear, by the look of it? Too close to some corner, then.)
    car.clearT = car.speed < 0.6 && Number.isNaN(car.paddleL) && free(cur) > 2 ? car.clearT + 0.25 : 0;
    if (car.clearT > 1) { M = 0.24; Ms = Math.max(Ms, 0.06); }
    // The room it'd have on line L, over the first `d` m (or 20) of it.
    const roomOn = (L: number, d: number) => {
      let g = 1;
      for (const o of obs) if (!(o.coming && o.a > s0 + 25) && o.a < s0 + hl + Math.min(d, 20)) { const q = gapTo(o, L); if (q > -0.02) g = Math.min(g, Math.max(q, 0)); }
      return g;
    };
    const lines: number[] = [];
    for (let L = lo; L <= hi + 1e-6; L += 0.2) lines.push(L);
    if (lat0 > lo && lat0 < hi) lines.push(lat0);
    // (And the lines that just clear each thing, for the tight squeezes; meeting, its own side of the centre line.)
    for (const o of obs) {
      if (o.a > s0 + 30) continue;
      const m = Math.abs(o.u) < 1 ? Math.min(M, Ms) : M;
      for (const L of [o.r - hw - m - 0.001, o.l + hw + m + 0.001]) if (L > lo && L < hi) lines.push(L);
    }
    if (meeting && edge + hw > lo && edge + hw < hi) lines.push(edge + hw);
    const fr = new Map<number, number>();
    for (const L of lines) fr.set(L, free(L));
    // Into the other lane only past something short, with a gap to duck back into after it (before the
    // junction), and only with nothing coming in that lane (not even something that would just miss it).
    let backIn = Infinity;
    if (two) {
      let end = s0;
      for (const o of obs.filter((o) => !o.coming && o.u < 2.5 && o.l > c).sort((x, y) => x.a - y.a)) {
        if (o.a > end + 8) break;
        end = Math.max(end, o.b);
      }
      backIn = end > e.len - 6 ? Infinity : end - s0;
    }
    const oncoming = (L: number) => obs.some((o) => o.coming && o.l > L - hw - 0.6 && o.r < L + hw + 0.6);
    // (Out there already, and the queue it was passing has closed up beside it? Then on along it, rather than stand there.)
    const outThere = two && lat0 + hw * 0.2 < c;
    // Its own side blocked up ahead, and kept out of the other lane only by what's coming in it: it
    // waits by the centre line, ready to go once that's gone by.
    const base = clamp(this.usualLat(car, e, s0), lo, hi);
    const held = two && backIn <= 28 && free(base, true) < 30 && lines.some((L) => L + hw * 0.2 < c && oncoming(L) && free(L, true) >= backIn + 8);
    const usual = held ? clamp(Math.max(edge, c + 0.05) + hw, lo, hi) : base;
    fr.set(NaN, free(NaN));
    // (Where line L is, here and now.)
    const now = (L: number) => (Number.isNaN(L) ? base : L);
    // (You signalling: it goes round you on the other side.)
    const sig = pl?.signal && you && you.s > s0 ? pl.signal : null;
    const score = (line: number) => {
      const d = free(line, false, 8), L = now(line);
      let pen = 0;
      if (L - hw < edge - 0.01) return -Infinity;
      if (two && L - hw < c) {
        if (L + hw * 0.2 < c) {
          if (!outThere && (backIn > 28 || d < backIn + 8 || oncoming(L))) return -Infinity;
          pen = 6;
        } else pen = 1;
      }
      if (sig && you && ((sig === 'L' && L > you.lat) || (sig === 'R' && L < you.lat))) pen += 4;
      return Math.min(d, 40) - (held ? 3 : 2) * Math.abs(L - usual) - 0.5 * Math.abs(L - lat0) - 10 * Math.max(0, 0.5 - roomOn(line, d)) - pen;
    };
    // Reachable: every line on the way over is clear for the sidestep to it. Stopped close behind
    // something, it can walk the bike sideways instead (3 m at most), if nothing's beside it there.
    const stopped = car.speed < 0.6;
    // (Standing in another bike's way? Then it walks over to its own side just for that.)
    const inWay = lat0 - hw < edge - 0.02;
    const reachRide = (line: number) => {
      const L = now(line);
      for (const L2 of lines) {
        if ((L2 - lat0) * (L2 - L) > 0) continue; // (not between here and there)
        const dl = Math.abs(L2 - lat0);
        if ((fr.get(L2) ?? 0) < 0.5 + 2 * Math.sqrt(Math.max(0, 2.6 * dl - dl * dl / 4))) return false;
      }
      return true;
    };
    const reachWalk = (line: number) => {
      const L = now(line);
      if (!stopped || Math.abs(L - lat0) > 3.2 || (fr.get(line) ?? free(line)) < (inWay ? 0.01 : 2)) return false;
      if (car.paddleNoT > 0 && Math.sign(L - lat0) === car.paddleNo) return false; // (just tried that side)
      return obs.every((o) => !o.beside || o.a > s0 + hl - 0.1 || (o.r + o.l > 2 * lat0 ? L < Math.max(lat0, o.r - hw) + 0.01 : L > Math.min(lat0, o.l + hw) - 0.01));
    };
    const reach = (L: number) => reachRide(L) || reachWalk(L);
    // (Ducking out of a tight spot? It's done once it's there, and straight again, or can ride on from here like it
    // normally does.)
    const off = Math.abs(lat0 - now(cur)), skew = Math.abs(wrapAngle(car.heading - Math.atan2(me.tx, me.tz)));
    if (off < 0.05 && skew < 0.2) car.tight = 0;
    const ducking = car.tight > 0, clear = () => this.canRide(car, this.nearBike(car, 6), 6);
    if (ducking) {
      const left = car.tight;
      car.tight = 0;
      if (!clear()) car.tight = left;
    }
    // (On its way over to its line, with nothing in the way there? Then it's still the line it wants. Or nearly
    // there, and only just short of something.)
    const keep = ducking || reach(cur) || (off < 0.3 && (fr.get(cur) ?? free(cur)) > 2) || clear();
    let best = cur, bestU = keep ? score(cur) : -Infinity;
    for (const L of [NaN, ...lines]) {
      const u = score(L);
      if (u > bestU + 2.5 && reach(L)) { best = L; bestU = u; }
    }
    car.byKerb = best < lo + 0.34 - kerb || best > hi - 0.34 + kerb;
    // How close it passes things: that's how fast it filters. (Past something that's moving too, only the
    // difference counts.) It slows down for a squeeze by the time it gets there.
    for (const o of obs) {
      const ahead = o.a - s0 - hl;
      if (o.coming && ahead > (car.speed - o.u) * 1.2) continue;
      const gap = o.beside && !o.coming ? Math.max(o.gap, 0) : gapTo(o, best);
      if (gap < -0.05 || gap > 1) continue;
      const v = Math.max(0, o.u) + squeezeSpeed(gap);
      car.filterV = Math.min(car.filterV, ahead > 0 ? Math.sqrt(v * v + 6 * ahead) : v);
    }
    if (waitAt < Infinity) car.filterV = Math.min(car.filterV, Math.sqrt(6 * Math.max(0, waitAt - 0.3)));
    // (The same line as before: just keep it going further along, when it's close to running out.
    // Unless it's got stuck short of it, its nose to some car's corner: then it walks the bike over.
    // Stopped between two queues with another bike to get past, a centimetre or two off its line? Then those count.)
    const wedged = stopped && car.waitT > 0.6 && Math.abs(lat0 - now(best)) > (car.slim ? 0.008 : 0.05) && reachWalk(best);
    const home = Number.isNaN(best);
    if ((home ? Number.isNaN(cur) : Math.abs(best - cur) < 0.05 && car.bikeRun > 15) && !wedged) return;
    // Over to the new line, along it, then its usual line again for the rest of the way.
    const to = now(best), end = R.s[R.s.length - 1];
    const old = { pts: car.path.pts, tags: car.path.tags, seg: car.path.seg };
    const lay = (from: number, side: number, ks: readonly number[]) => {
      const sEnd = home ? s0 + side : Math.min(s0 + 45, end), last = R.lane[stretchAt(R, sEnd)];
      Object.assign(car.path, old);
      const pts: [number, number, number][] = [[car.x, car.z, e.id]];
      for (const k of ks) {
        const s = s0 + side * k, i = stretchAt(R, s), over = home ? usualAt(s) : best;
        const q = linePoint(R, s, clamp(from + ((over - from) * (1 - Math.cos(Math.PI * k))) / 2, ...range(i)), i);
        pts.push([q.x, q.z, R.lane[i].id]);
      }
      if (!home) pts.push(...lineBeside(R, s0 + side + 1, sEnd, (_, i) => clamp(best, ...range(i)), junctions));
      if (sEnd < end) for (const [x, z] of this.laneLine(car, last, sEnd - laneStart(R, last) + (home ? 1 : 3))) pts.push([x, z, last.id]);
      pts.push(...this.routeAfter(car, last.id));
      car.path.clear();
      for (const [x, z, id] of noFolds(pts)) car.path.push(x, z, id);
      car.bikeRun = sEnd - s0;
    };
    const junctions = R.s.map((s, i) => (inJunction(R, i) ? (s + R.s[i - 1]) / 2 : NaN));
    const dl = Math.abs(to - lat0);
    const side = Math.max(1.5, 0.5 + 2 * Math.sqrt(Math.max(0, 2.6 * dl - dl * dl / 4)), car.speed * 0.8);
    if (s0 + side > end) return;
    car.bikeL = best;
    car.paddleL = NaN;
    car.tight = 0;
    const near = this.nearBike(car, side + 3), smooth = !wedged && reachRide(best);
    if (smooth) {
      lay(lat0, side, [0.35, 0.7, 1]);
      if (skew < 0.3 || this.canRide(car, near, side + 2.5)) return;
    }
    // Too close behind something for that (or still at an angle from the last time): it ducks out round it,
    // slowly and as tight as it can turn.
    car.tight = side + 2.5;
    for (const k of [0.8, 0.55, 0.35, 0.15]) {
      lay(lat0, Math.max(side * k, 0.3), [1]);
      if (this.canRide(car, near, side + 2.5)) return;
    }
    // Not even that? Then it walks the bike over.
    car.tight = 0;
    if (smooth) return lay(lat0, side, [0.35, 0.7, 1]);
    lay(to, 1.5, [1]);
    car.paddleL = to;
    car.paddleX = car.x + me.tz * (to - lat0);
    car.paddleZ = car.z - me.tx * (to - lat0);
    car.paddleH = Math.atan2(me.tx, me.tz);
    car.paddleBack = 0.8;
  }

  /** The road motorbike `car` is about to ride, from the lane it's on (`e`): see roadLine. (Up to where it turns back down the same street, if it does.) */
  private roadAhead(car: AICar, e: GEdge) {
    const lanes = [e], tags = car.path.tags;
    let far = e.len - alongLane(e, car.x, car.z);
    for (let i = car.path.seg + 1; i < tags.length && far < 75; i++) {
      const last = lanes[lanes.length - 1];
      if (tags[i] < 0 || tags[i] === last.id) continue;
      const l = EDGES[tags[i]];
      if (l.from !== last.to || l.seg === last.seg) break;
      lanes.push(l);
      far += l.len;
    }
    const from = EDGES[car.bikeFrom];
    return from && from.seg !== e.seg ? roadLine([from, ...lanes], 1) : roadLine(lanes);
  }

  /** Where a motorbike likes to ride by now: its usual line (see bikeLat), but out to its side as soon as it's coming out of a junction. */
  private usualLat(car: AICar, e: GEdge, s: number) {
    return this.bikeLat(car, e, Math.min(s + 6, Math.max(s, e.len / 2)));
  }

  /**
   * A stopped motorbike walking its bike sideways (feet down, not quite a metre a second) to the line it's
   * picked, straightening up as it goes, until it can ride on from there. No room to straighten up, its nose
   * against something? Then it rolls back a little first. True while it's doing that (it doesn't ride meanwhile).
   */
  private paddle(car: AICar, dt: number) {
    const dx = car.paddleX - car.x, dz = car.paddleZ - car.z, d = Math.hypot(dx, dz);
    const h = car.heading, turn = wrapAngle(car.paddleH - h), there = d < (car.slim ? 0.004 : 0.03);
    if ((there && Math.abs(turn) < 0.05) || this.canRideOff(car, dt)) { car.paddleL = NaN; return false; }
    const over = d > 0 ? Math.min(1, (0.85 * dt) / d) : 0, straighter = wrapAngle(h + clamp(turn, -0.6 * dt, 0.6 * dt));
    const back = car.paddleBack > 0 ? 0.4 * dt : 0, bx = -Math.sin(car.paddleH) * back, bz = -Math.cos(car.paddleH) * back;
    const go = (mx: number, mz: number, to: number) => {
      if (!this.noCloser(car, car.x + mx, car.z + mz, to)) return false;
      car.x += mx;
      car.z += mz;
      car.heading = to;
      car.speed = 0;
      car.braking = true;
      return true;
    };
    if (go(dx * over, dz * over, straighter)) return true;
    if (back > 0 && (go(bx, bz, straighter) || go(bx, bz, h))) {
      car.paddleBack -= back;
      car.paddleX += bx;
      car.paddleZ += bz;
      return true;
    }
    if (!there && go(dx * over, dz * over, h)) return true;
    // Something's in the way that side: it forgets it, and has a look at the other side.
    car.paddleL = NaN;
    car.bikeL = NaN;
    car.paddleNo = Math.sign(dx * Math.cos(car.paddleH) - dz * Math.sin(car.paddleH));
    car.paddleNoT = 2;
    return false;
  }

  /**
   * A motorbike right up against `from`, with no way to ride out: could it ride on if it turned the bike on the
   * spot, or from a step back or to one side? Then it walks it round, or there. Two of them stuck against each
   * other (side by side in a junction, one going left and one going right): the one that's behind makes room for
   * the other to go first.
   */
  private stepAside(car: AICar, from: number) {
    const { x, z, heading: h } = car, off = this.offRoad(car, x, z) + 0.3;
    const mate = this.byId.get(from), both = !!mate && mate.type.bike && mate.blockedBy === car.id;
    if (both && car.waitT < 4) {
      const ahead = (x - mate.x) * (Math.sin(h) + Math.sin(mate.heading)) + (z - mate.z) * (Math.cos(h) + Math.cos(mate.heading));
      if (ahead > 0.1 || (ahead > -0.1 && car.id > mate.id)) return false;
    }
    const walk = (nx: number, nz: number, to: number) => {
      car.paddleL = 0;
      car.paddleX = nx;
      car.paddleZ = nz;
      car.paddleH = to;
      car.paddleBack = 0;
      car.waitT = 0;
      return true;
    };
    if (car.path.aim(x, z, 3, AIM)) {
      const to = Math.atan2(AIM.x - x, AIM.z - z);
      if (Math.abs(wrapAngle(to - h)) > 0.3 && this.noCloser(car, x, z, to)) {
        car.heading = to;
        const clear = this.canRide(car, this.nearBike(car, 5), 4);
        car.heading = h;
        if (clear) return walk(x, z, to);
      }
    }
    const me = this.obstacles.find((o) => o.id === car.id);
    for (const d of [0.35, 0.7, 1.05, 1.5]) {
      for (const a of [Math.PI, Math.PI / 2, -Math.PI / 2, Math.PI * 0.75, -Math.PI * 0.75]) {
        const dx = Math.sin(h + a), dz = Math.cos(h + a), nx = x + dx * d, nz = z + dz * d;
        if (this.offRoad(car, nx, nz) > off) continue;
        let clear = true;
        for (let s = d; s > 0.05 && clear; s -= 0.175) clear = this.noCloser(car, x + dx * s, z + dz * s, h);
        if (!clear) continue;
        if (both && me) {
          me.x = nx;
          me.z = nz;
          clear = this.canRide(mate, this.nearBike(mate, 5), 4);
          me.x = x;
          me.z = z;
        } else {
          car.x = nx;
          car.z = nz;
          clear = this.canRide(car, this.nearBike(car, 5), 4);
          car.x = x;
          car.z = z;
        }
        if (clear) return walk(nx, nz, h);
      }
    }
    return false;
  }

  /** Walking its bike sideways: far enough over by now to ride on to its line, steering as tight as it can? (It looks ten times a second.) */
  private canRideOff(car: AICar, dt: number) {
    car.paddleT -= dt;
    if (car.paddleT > 0) return false;
    car.paddleT = 0.1;
    car.tight = 5;
    if (this.canRide(car, this.nearBike(car, 6), 5)) return true;
    car.tight = 0;
    return false;
  }

  /** A motorbike in traffic honks at anyone up ahead with their indicator or hazards on. (Its line: see updateBikeLine.) */
  private updateBike(car: AICar, dt: number, player: PlayerInfo) {
    car.signalHonkCd -= dt;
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
      car.hugT = 0;
      return;
    }
    if (!car.onWrong) return;
    // Stuck head-on with something: frustration slowly builds.
    if (car.speed < 0.3 && blocked.gap < car.gapPref + 2.5) {
      car.shame += 0.2 * dt;
      if (blocked.isPlayer) car.shameFromPlayer += 0.2 * dt;
    }
    if (!car.type.bike) {
      if (car.shame >= SHAME_LIMIT) this.startRetreat(car);
    } else if (car.hugT > 0 && e) {
      // Squeezing by at the side. Getting nowhere after all? Then it turns round instead.
      car.hugT -= dt;
      const s = this.laneFrame(e, car.x, car.z).s;
      if (car.hugLane !== e.id || s > car.hugS + 1) {
        car.hugLane = e.id;
        car.hugS = s;
        car.hugStill = 0;
      } else if ((car.hugStill += dt) > HUG_GIVE_UP) this.startUTurn(car);
    } else if (car.shame >= SHAME_LIMIT) this.tellOff(car);
  }

  /**
   * A wrong-way rider told off (honked or flashed at, or fed up): with room to get by, it squeezes along the
   * very side of the road and carries on against the traffic; without, it swings round and rides off.
   */
  private tellOff(car: AICar) {
    // (Already squeezing by, and getting on with it: it carries on.)
    if (car.hugT > 0 && car.speed >= 0.3) {
      car.hugT = HUG_TIME;
      return;
    }
    const line = this.sideLine(car);
    if (line === null) {
      this.startUTurn(car);
      return;
    }
    if (car.hugT <= 0) car.hugLane = -1;
    car.hugT = HUG_TIME;
    car.hugLat = line;
    car.splitSide = line >= 0 ? 1 : -1;
    // Over there now: don't wait for the next look at the road.
    car.bikeL = line;
    car.paddleL = NaN;
    car.bikeRun = car.planT = 0;
  }

  /**
   * Is there room for wrong-way rider `car` to get past at the side of the road? It looks from where it is to
   * just past you: on each side, how far the road goes (to its edge, or to a parked car poking out past it),
   * and whether everything in the road leaves it enough there. Returns the line to ride (sideways from the
   * middle, + = left of the way it's going), its own side first; null if neither side will do.
   */
  private sideLine(car: AICar): number | null {
    const e = EDGES[car.path.currentTag];
    if (!e) return null;
    const me = this.laneFrame(e, car.x, car.z), s0 = me.s + me.over, hw = car.halfW;
    const pl = this.player, you = pl && this.laneFrame(e, pl.x, pl.z);
    const toYou = you ? you.s + you.over - s0 : 0;
    const see = pl && toYou > 0 && toYou < 35 ? toYou + pl.halfL + 4 : SQUEEZE_LOOK;
    // Something that size, seen across the road: where its middle is and how far it reaches either way (null: not on this stretch).
    const across = (x: number, z: number, heading: number, w: number, l: number) => {
      if (Math.abs(x - car.x) > see + 10 || Math.abs(z - car.z) > see + 10) return null;
      const f = this.laneFrame(e, x, z), turned = heading - Math.atan2(f.tx, f.tz);
      const c = Math.abs(Math.cos(turned)), s = Math.abs(Math.sin(turned));
      const along = c * l + s * w, at = f.s + f.over;
      return at + along < s0 - car.halfL || at - along > s0 + see ? null : { lat: f.lat, wide: s * l + c * w };
    };
    const mine = me.lat >= 0 ? 1 : -1;
    for (const side of [mine, -mine]) {
      let out = e.width / 2;
      // (A parked car you've rammed can end up sticking into the road, and it isn't traffic.)
      for (const b of this.bays) {
        const p = b.parked;
        const a = p && across(p.x, p.z, p.heading, p.type.width / 2, p.type.length / 2);
        if (a && a.lat * side > 0) out = Math.min(out, a.lat * side - a.wide);
      }
      const line = Math.min(e.width / 2 - HUG_CLEAR, out - HUG_BY) - hw;
      const room = line > 0 && this.obstacles.every((o) => {
        if (o.id === car.id || o.id <= PED_ID_BASE) return true;
        const a = across(o.x, o.z, o.heading, o.halfW, o.halfL);
        return !a || Math.abs(a.lat) - a.wide > e.width / 2 || line - hw - (a.lat * side + a.wide) >= SQUEEZE_SPARE;
      });
      if (room) return side * line;
    }
    return null;
  }

  /**
   * No way past: a rider swings round and rides off the way the street goes. (Nothing it can do without
   * touching something? It tries again shortly.)
   */
  private startUTurn(car: AICar) {
    const e = EDGES[car.path.currentTag];
    if (!e || !e.wrongWay || car.uTurnCd > 0) return;
    const man = this.planUTurn(car, e);
    if (!man) {
      car.uTurnCd = 0.5;
      return;
    }
    car.state = 'u-turn';
    car.stateT = 0;
    car.uTurnLane = e.id;
    car.uTurnWait = 0;
    car.uTurnFrom = [car.x, car.z, car.heading];
    car.man = man;
    car.manI = 0;
    car.manS = 0;
    car.speed = man[0][1] < 0 ? 0 : Math.min(car.speed, UTURN_V);
    car.onWrong = false;
    car.hugT = 0;
    car.bikeL = car.paddleL = NaN;
    car.tight = car.bikeRun = 0;
    this.hooks.wrongWayRetreat(car, car.shameFromPlayer >= 0.35);
  }

  /**
   * A U-turn from where the rider is, on wrong-way lane `e`, as rear-wheel pieces [curvature (+ = left), length
   * (- = rolling back)] that touch nothing: round away from the near kerb if it can, as wide as there's room
   * for, walking it round on the spot or rolling back first if its nose is up against something (see UTURNS).
   * One that it can ride on from (UTURN_EXIT), else any that gets it round.
   */
  private planUTurn(car: AICar, e: GEdge): [number, number][] | null {
    const me = this.laneFrame(e, car.x, car.z);
    const want = Math.atan2(-me.tx, -me.tz);
    const toCentre = me.lat > 0 ? -1 : 1;
    const from: Pose = [car.x, car.z, car.heading], near = this.boxesNear(car);
    for (const exit of [UTURN_EXIT, 0]) for (const [back, r] of UTURNS) {
      for (const way of [toCentre, -toCentre]) {
        const angle = (wrapAngle(want - car.heading) * way + 2 * Math.PI) % (2 * Math.PI);
        const man: [number, number][] = back ? [[0, -back], [way / r, r * angle]] : [[way / r, r * angle]];
        const tried: [number, number][] = exit ? [...man, [0, exit]] : man; // (the way on is checked, not ridden here)
        let x = car.x, z = car.z, h = car.heading, clear = true;
        for (let i = 0; i < tried.length && clear; i++) {
          const [k, len] = tried[i], n = Math.max(1, Math.ceil(Math.max(Math.abs(len), Math.abs(k * len)) / 0.12));
          for (let j = 0; j < n && clear; j++) {
            [x, z, h] = this.turnStep(car, x, z, h, k, len / n);
            clear = this.uTurnFits(car, e, x, z, h, from, near, 1e-4);
          }
        }
        if (clear) return man;
      }
    }
    return null;
  }

  /** `car` moving `ds` (negative = back) along an arc of curvature `k` about its rear wheel, from (x, z) heading h. */
  private turnStep(car: AICar, x: number, z: number, h: number, k: number, ds: number): [number, number, number] {
    const d = this.rearOff(car);
    const [rx, rz, h2] = arcStep(x - Math.sin(h) * d, z - Math.cos(h) * d, h, k, ds);
    return [rx + Math.sin(h2) * d, rz + Math.cos(h2) * d, h2];
  }

  /** Everything standing within reach of `car`: what's on the road, and the cars parked in the bays. */
  private boxesNear(car: AICar): Box[] {
    const near: Box[] = [];
    const add = (x: number, z: number, h: number, hw: number, hl: number) => {
      if (Math.abs(x - car.x) < 14 && Math.abs(z - car.z) < 14) near.push([x, z, h, hw, hl]);
    };
    for (const o of this.obstacles) if (o.id !== car.id) add(o.x, o.z, o.heading, o.halfW, o.halfL);
    for (const b of this.bays) if (b.parked) add(b.parked.x, b.parked.z, b.parked.heading, b.parked.type.width / 2, b.parked.type.length / 2);
    return near;
  }

  /**
   * Could the rider be there, part way round: on the road (or just over its edge), and into nothing? Both are
   * judged against `from`, where this go at the turn started (planning it and riding it must agree, or it's
   * stuck half way for good): no further over, and no further into anything, than there, give or take `slack`.
   */
  private uTurnFits(car: AICar, e: GEdge, x: number, z: number, h: number, from: Pose, near: Box[], slack: number) {
    const hw = car.halfW, hl = car.halfL;
    const wide = (px: number, pz: number, ph: number) => {
      const f = this.laneFrame(e, px, pz), turned = ph - Math.atan2(f.tx, f.tz);
      return f.over ? 0 : Math.abs(f.lat) + Math.abs(Math.sin(turned)) * hl + Math.abs(Math.cos(turned)) * hw;
    };
    if (wide(x, z, h) > Math.max(e.width / 2 + UTURN_OVER, wide(...from)) + slack) return false;
    return near.every(([ox, oz, oh, ow, ol]) => {
      const d = overlapDepth(x, z, h, hw + 0.05, hl + 0.05, ox, oz, oh, ow, ol);
      return d <= 0 || d <= overlapDepth(from[0], from[1], from[2], hw + 0.05, hl + 0.05, ox, oz, oh, ow, ol) + slack;
    });
  }

  private updateUTurn(car: AICar, dt: number) {
    const e = EDGES[car.uTurnLane], [k, len] = car.man![car.manI];
    const back = len < 0;
    car.reverse = back;
    const top = back ? UTURN_BACK_V : Math.min(UTURN_V, UTURN_YAW / Math.max(Math.abs(k), 1e-6));
    car.speed = Math.min(top, car.speed + 6 * dt);
    const ds = Math.min(car.speed * dt, Math.abs(len) - car.manS);
    const [x, z, h] = this.turnStep(car, car.x, car.z, car.heading, k, back ? -ds : ds);
    car.braking = false;
    if (!this.uTurnFits(car, e, x, z, h, car.uTurnFrom, this.boxesNear(car), 0.01)) {
      // Something's come into the way: it waits a moment, then thinks again from here.
      car.speed = 0;
      car.braking = true;
      if ((car.uTurnWait += dt) > 0.8) {
        car.uTurnWait = 0;
        const man = this.planUTurn(car, e);
        if (man) {
          car.uTurnFrom = [car.x, car.z, car.heading];
          car.man = man;
          car.manI = car.manS = 0;
        }
      }
      return;
    }
    car.uTurnWait = 0;
    car.x = x;
    car.z = z;
    car.heading = wrapAngle(h);
    car.manS += ds;
    if (car.manS < Math.abs(len) - 1e-4) return;
    car.manI++;
    car.manS = 0;
    if (car.manI >= car.man!.length) this.rideOff(car, e);
    else if (back) car.speed = 0;
  }

  /** Turned round, off wrong-way lane `e`: now it's ordinary traffic, in a hurry to be somewhere else. */
  private rideOff(car: AICar, e: GEdge) {
    const L = EDGES.find((x) => !x.wrongWay && x.seg === e.seg)!;
    const f = this.laneFrame(L, car.x, car.z);
    car.man = null;
    car.state = 'cruise';
    car.stateT = 0;
    car.role = 'cruiser';
    car.reverse = false;
    car.shame = car.shameFromPlayer = 0;
    car.splitSide = f.lat >= 0 ? 1 : -1;
    car.bikeLane = car.bikeFrom = -1;
    car.planT = 0;
    car.fleeT = FLEE_TIME;
    car.path.clear();
    car.path.push(car.x, car.z, L.id);
    this.pushLaneRest(car, L, f.s + 3);
    car.cruise = L.speed * FLEE_SPEED;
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
    const roads = sideways.length ? sideways : arms;
    const L = pick(roads);
    car.path.clear();
    car.path.push(car.x, car.z);
    for (const e of back) {
      const st = lanePoint(e, 0);
      if (Math.hypot(st.x - car.x, st.z - car.z) > 3) car.path.push(st.x, st.z);
    }
    this.pushBackInto(car, L);
    car.bikeL = car.paddleL = NaN;
    car.bikeRun = car.tight = 0;
    car.reverse = true;
    car.state = 'retreat';
    car.stateT = 0;
    car.retreatNode = node.id;
    car.retreatRoads = roads.map((l) => l.id);
    car.retreatGo = false;
    car.hazard = true;
    car.speed = 0;
    car.onWrong = false;
    this.hooks.wrongWayRetreat(car, car.shameFromPlayer >= 1);
  }

  /** The end of a retreating car's path: backing into side road `L`, off the junction at the end of it. */
  private pushBackInto(car: AICar, L: GEdge) {
    const end = lanePoint(L, L.len), inside = lanePoint(L, Math.max(0, L.len - 7.5));
    car.path.push(end.x, end.z);
    car.path.push(inside.x, inside.z);
    car.retreatLane = L.id;
  }

  /** Is the end of side road `l` empty (no queue there, nor you), so `car` can back into it? */
  private roomToBackInto(l: GEdge, car: AICar) {
    const n = NODES[l.to];
    return !this.obstacles.some((o) => {
      if (o.id === car.id || o.id <= PED_ID_BASE || Math.hypot(o.x - n.x, o.z - n.z) > n.r + 18) return false;
      const f = this.laneFrame(l, o.x, o.z);
      return f.s > l.len - 12 && Math.abs(f.over) < 1 && Math.abs(f.lat) < o.halfW + car.halfW + 0.2;
    });
  }

  private updateRetreat(car: AICar, dt: number) {
    let wait = Infinity;
    if (!car.retreatGo) {
      // Hazards on, it backs up to the junction. Once it's nearly there (not from all the way up the street,
      // with everyone waiting for it) it claims it, and waits just outside (up to 8 s) for it to empty, and
      // until it's its turn if someone else is already reversing into it. (Riders don't wait for it.)
      const n = NODES[car.retreatNode];
      wait = Math.max(0, Math.hypot(n.x - car.x, n.z - car.z) - JUNCTION_BOX - car.halfL);
      if (wait > 5) car.stateT = 0;
      else {
        // Into whichever side road has room. (A queue in every one of them? That has to get out first.)
        const road = [car.retreatLane, ...car.retreatRoads].find((id) => this.roomToBackInto(EDGES[id], car));
        if (road !== undefined && road !== car.retreatLane) {
          car.path.pop();
          car.path.pop();
          this.pushBackInto(car, EDGES[road]);
        }
        const late = car.stateT > 8;
        if (road !== undefined || late) {
          if (!this.junctionHold.has(n.id)) this.junctionHold.set(n.id, car.id);
          const clear = this.cars.every((c) => c === car || c.state === 'parked' || (c.type.bike && c.state === 'cruise') || Math.hypot(c.x - n.x, c.z - n.z) > 9);
          if (this.junctionHold.get(n.id) === car.id && (clear || late)) {
            car.retreatGo = true;
            car.stateT = 0;
            wait = Infinity;
          }
        }
      }
      if (wait < 0.1) {
        car.speed = 0;
        car.braking = true;
        return;
      }
    }
    const tr = car.path.track(car.x, car.z, 2.4);
    const blocked = this.gapAhead(car, tr);
    const v = Math.min(3, Math.sqrt(2 * 2.5 * Math.max(0, tr.remaining - 0.05)) + 0.3, Math.sqrt(2 * 2.5 * wait), this.limitForGap(car, blocked));
    this.move(car, dt, tr, v, 3.0);
    this.handleBlocked(car, dt, blocked);
    // In the side road, but it can't back up any further (a queue's come up behind it, or you have)? That'll do.
    const L = EDGES[car.retreatLane], f = this.laneFrame(L, car.x, car.z);
    const enough = car.retreatGo && car.waitT > 1 && f.over === 0 && Math.sin(car.heading) * f.tx + Math.cos(car.heading) * f.tz > 0.85;
    if (tr.remaining > 0.8 && !enough && (!car.retreatGo || car.stateT < 30)) return;
    // Backed into the side road: now drive out of it legally.
    if (this.junctionHold.get(car.retreatNode) === car.id) this.junctionHold.delete(car.retreatNode);
    car.hazard = false;
    car.reverse = false;
    car.role = 'cruiser';
    car.state = 'cruise';
    car.path.clear();
    car.path.push(car.x, car.z, L.id);
    this.pushLaneRest(car, L, f.s);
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
    const resting = car.state === 'parked' || car.state === 'leave-wait' || car.state === 'leave-out' || car.state === 'leave-back' || car.state === 'dp-wait';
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

  /** Would standing there put `car` into anything, or further into something it's already touching? */
  private noCloser(car: AICar, x: number, z: number, h: number) {
    for (const o of this.obstacles) {
      if (o.id === car.id || Math.abs(o.x - x) > 12 || Math.abs(o.z - z) > 12) continue;
      const d = overlapDepth(x, z, h, car.halfW, car.halfL, o.x, o.z, o.heading, o.halfW, o.halfL);
      if (d > 0 && d > overlapDepth(car.x, car.z, car.heading, car.halfW, car.halfL, o.x, o.z, o.heading, o.halfW, o.halfL)) return false;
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

  /**
   * A double-parker whose driver is on the way back: hazards on till they're in, then the indicator
   * toward the lane for a couple of blinks, and out as soon as there's a gap behind (or you flash
   * it out). No gap for a while: it noses out slowly and makes one (the traffic stops for it).
   */
  private updateDpWait(car: AICar) {
    car.speed = 0;
    car.braking = false;
    if (car.stateT < car.dpReady) return;
    car.braking = true; // (in, foot on the brake)
    const e = EDGES[car.dpLane];
    if (car.dpSignalAt < 0) {
      car.dpSignalAt = car.stateT;
      car.hazard = false;
      car.signal = car.dpSide > 0 ? 'R' : 'L';
      if (car.dpTalk) this.say(car, pick(car.dpTalk === 'rude' ? DP_RUDE_LINES : DP_SORRY_LINES), car.dpTalk === 'rude' ? 'angry' : 'sorry');
      return;
    }
    const waited = car.stateT - car.dpSignalAt;
    if ((waited < 1.2 && !car.waved) || car.dpCd > 0) return;
    const gap = this.dpGap(car, e);
    if (gap === 'blocked' || (gap === 'busy' && waited < 8 && !car.waved)) return;
    if (!this.planDpOut(car, e)) {
      // Boxed in (someone's right on its bumper): look again in a moment. Out of sight, it gets out somehow.
      car.dpCd = 1;
      if (waited > 30 && this.outOfView(car)) car.vanish = true;
      return;
    }
    car.dpNose = gap === 'busy';
    car.state = 'dp-out';
    car.stateT = 0;
    car.waitT = 0;
  }

  /**
   * Can double-parker `car` pull out now? 'blocked': something going by right beside it, where it
   * would swing out; 'busy': traffic coming up behind it (or a wrong-way driver coming at it) that would have to
   * brake for it; 'clear'. (Anything standing still in front of it is the way-out planner's business,
   * and anything waiting behind it isn't in its way: it pulls out forwards.)
   */
  private dpGap(car: AICar, e: GEdge): 'clear' | 'busy' | 'blocked' {
    const f = this.laneFrame(e, car.x, car.z);
    // The band it swings through: from where it is out to the lane line.
    const lo = Math.min(f.lat, 0) - car.halfW - 0.4, hi = Math.max(f.lat, 0) + car.halfW + 0.4;
    const lh = Math.atan2(f.tx, f.tz);
    let res: 'clear' | 'busy' | 'blocked' = 'clear';
    for (const o of this.obstacles) {
      if (o.id === car.id || o.id <= PED_ID_BASE) continue; // (it waits for people crossing on the way)
      const dx = o.x - car.x, dz = o.z - car.z;
      if (Math.abs(dx) > 45 || Math.abs(dz) > 45) continue;
      const u = dx * f.tx + dz * f.tz, lat = f.lat + dx * f.tz - dz * f.tx;
      const c = Math.abs(Math.cos(o.heading - lh)), sn = Math.abs(Math.sin(o.heading - lh));
      const wl = sn * o.halfL + c * o.halfW, wu = c * o.halfL + sn * o.halfW;
      if (lat + wl < lo || lat - wl > hi) continue;
      const vu = (o.vx ?? 0) * f.tx + (o.vz ?? 0) * f.tz;
      // (Standing still beside it, like someone double-parked opposite: the way-out planner's business too.)
      if (u + wu > -car.halfL + 0.3 && u - wu < car.halfL + 0.3) {
        if (Math.hypot(o.vx ?? 0, o.vz ?? 0) > 0.5) return 'blocked';
        continue;
      }
      if (u < 0 && vu > 0.5 && -car.halfL - (u + wu) < vu * 3 + 5) res = 'busy';
      else if (u > 0 && vu < -0.5 && u - wu - car.halfL < 25) res = 'busy';
    }
    return res;
  }

  /**
   * The way out for double-parker `car`: a smooth swing from the kerb out onto the lane line,
   * dry-run against everything standing still nearby (the car parked in front of it, a queue going
   * round it). If it can't make it from where it is, it backs up a little first, if there's room;
   * with someone double-parked right opposite, it goes straight on along the kerb past them first.
   * False: no way out right now.
   */
  private planDpOut(car: AICar, e: GEdge) {
    const h = car.heading;
    const still = this.obstacles.filter((o) => o.id !== car.id && Math.abs(o.x - car.x) < 16 && Math.abs(o.z - car.z) < 16 && Math.hypot(o.vx ?? 0, o.vz ?? 0) < 0.5);
    let room = 0;
    while (room < 3.5 && this.poseClear(car, car.x - Math.sin(h) * (room + 0.5), car.z - Math.cos(h) * (room + 0.5), h)) room += 0.5;
    const backMax = Math.max(0, room - 0.5); // (not right up to whoever's behind)
    const lat0 = this.laneFrame(e, car.x, car.z).lat;
    const runs = car.type.bike ? [5, 3.5] : [9, 7, 5.5];
    for (let b = 0; b <= backMax; b += 0.5) for (const pre of [0, 5, 10]) {
      const x0 = car.x - Math.sin(h) * b, z0 = car.z - Math.cos(h) * b;
      const s0 = alongLane(e, x0, z0), s1 = s0 + pre;
      for (const run of runs) {
        const sEnd = Math.min(s1 + run, e.len - 1);
        if (sEnd - s1 < 3) continue;
        const pts: [number, number][] = pre > 0 ? [[s1, lat0]] : [];
        for (const k of [0.2, 0.4, 0.6, 0.8, 1]) pts.push([s1 + (sEnd - s1) * k, (lat0 * (1 + Math.cos(Math.PI * k))) / 2]);
        const on = Math.min(sEnd + 4, e.len);
        pts.push([on, 0]);
        if (!this.dryRunOut(car, x0, z0, h, e, pts, sEnd, still)) continue;
        if (b > 0) car.backT = b / 1.1;
        car.path.clear();
        car.path.push(x0, z0, e.id);
        for (const [s, lat] of pts) {
          const q = lanePoint(e, s, lat);
          car.path.push(q.x, q.z, e.id);
        }
        this.pushLaneRest(car, e, on + 1);
        car.dpEnd = sEnd;
        return true;
      }
    }
    return false;
  }

  /**
   * Would `car`, starting stopped at (x, z) facing h, follow the lane points `pts` (s, lat on lane
   * e) out to `sDone` m along it without touching any of `still`? A dry run of its own steering, as
   * in updateDpOut.
   */
  private dryRunOut(car: AICar, x: number, z: number, h: number, e: GEdge, pts: [number, number][], sDone: number, still: readonly Obstacle[]) {
    const pf = new PathFollower();
    pf.push(x, z, e.id);
    for (const [s, lat] of pts) {
      const q = lanePoint(e, s, lat);
      pf.push(q.x, q.z, e.id);
    }
    const c: Steered = { x, z, heading: h, speed: 0, reverse: false };
    const hw = car.halfW + 0.12, hl = car.halfL + 0.12;
    // (Something already closer than that, e.g. the car queued behind it: just don't get any closer.)
    const start = still.map((o) => overlapDepth(x, z, h, hw, hl, o.x, o.z, o.heading, o.halfW, o.halfL));
    const dt = 0.05, radius = car.type.bike ? 3 : 4.5, v = car.type.bike ? DP_OUT_V_BIKE : DP_OUT_V;
    for (let t = 0; t < 14; t += dt) {
      const tr = pf.track(c.x, c.z, 3 + c.speed * 0.45);
      steerStep(c, tr.tx, tr.tz, v, radius, dt);
      c.x += Math.sin(c.heading) * c.speed * dt;
      c.z += Math.cos(c.heading) * c.speed * dt;
      for (let i = 0; i < still.length; i++) {
        const o = still[i];
        const d = overlapDepth(c.x, c.z, c.heading, hw, hl, o.x, o.z, o.heading, o.halfW, o.halfL);
        if (d > 0 && d > start[i] + 1e-3) return false;
      }
      if (alongLane(e, c.x, c.z) >= sDone) return true;
    }
    return false;
  }

  /** A double-parker pulling out into the lane: along its swing out, then it's ordinary traffic. */
  private updateDpOut(car: AICar, dt: number) {
    const e = EDGES[car.dpLane];
    const tr = car.path.track(car.x, car.z, 3 + car.speed * 0.45);
    const blocked = this.gapAhead(car, tr);
    const v = Math.min(car.dpNose ? 1.2 : car.type.bike ? DP_OUT_V_BIKE : DP_OUT_V, this.limitForGap(car, blocked));
    this.move(car, dt, tr, v, car.type.bike ? 3 : 4.5);
    this.handleBlocked(car, dt, blocked);
    const s = alongLane(e, car.x, car.z);
    if (s >= car.dpEnd || car.path.currentTag !== e.id || car.stateT > 20) {
      car.signal = null;
      car.dpNose = false;
      car.role = 'cruiser';
      this.resumeCruise(car, e.id);
    }
  }

  /** Pulling over to double-park: in to the kerb, stop, hazards on; then it's the game's (hooks.doubleParked). */
  private updateDpIn(car: AICar, dt: number) {
    const e = EDGES[car.dpLane];
    const left = car.dpS - alongLane(e, car.x, car.z);
    if (left <= 0.1) {
      car.speed = 0;
      car.braking = true;
      if (car.hazard) return; // (stopped: the game takes it after this step)
      car.signal = null;
      car.hazard = !car.type.bike;
      if (car.sayCd <= 0 && Math.hypot(car.x - this.playerX, car.z - this.playerZ) < 50) this.say(car, pick(DP_STOP_LINES), 'sorry');
      this.dpParked.push(car);
      return;
    }
    const tr = car.path.track(car.x, car.z, 3 + car.speed * 0.45);
    const blocked = this.gapAhead(car, tr);
    const v = Math.min(car.cruise, Math.sqrt(5 * left) + 0.3, this.limitForGap(car, blocked));
    this.move(car, dt, tr, v, car.type.bike ? 3 : 4.5);
    this.handleBlocked(car, dt, blocked);
    if (car.waitT > 4 || car.stateT > 20) {
      // Something's in the way: forget it and drive on.
      car.signal = null;
      this.resumeCruise(car, e.id);
    }
  }

  /** Re-join traffic along lane `laneId` from wherever the car is now. */
  private resumeCruise(car: AICar, laneId: number) {
    car.bikeL = car.paddleL = NaN;
    car.bikeRun = 0;
    car.tight = 0;
    let e = EDGES[laneId];
    if (!e || e.wrongWay) e = EDGES.find((x) => !x.wrongWay && x.seg === e?.seg) ?? LEGAL_EDGES[0];
    car.reverse = false;
    car.state = 'cruise';
    car.stateT = 0;
    car.path.clear();
    car.path.push(car.x, car.z, e.id);
    const s = alongLane(e, car.x, car.z);
    if (e.len - s < 4) {
      const ne = nextEdge(e, car.been);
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

  /** Place and light every car (`px`, `pz`: where you are: the cars near you are drawn in full). */
  syncVisuals(alpha: number, time: number, px = 0, pz = 0) {
    const blink = Math.floor(time * 2.6) % 2 === 0;
    const flash = Math.floor(time * 12) % 2 === 0;
    for (const c of this.cars) {
      const r = c.mesh.root;
      setCarDetail(c.mesh, c.x - px, c.z - pz);
      r.position.set(c.px + (c.x - c.px) * alpha, 0, c.pz + (c.z - c.pz) * alpha);
      r.rotation.set(c.tiltPitch, lerpAngle(c.ph, c.heading, alpha), c.tiltRoll + c.lean);
      // (Nobody in it yet: parked, or a double-parker whose driver is still on the way back.)
      const empty = c.state === 'parked' || (c.state === 'dp-wait' && c.stateT < c.dpReady);
      if (c.mesh.rider) c.mesh.rider.visible = !empty;
      setWheels(c.mesh, c.wheelRot);
      const ind = blink && (c.signal !== null || c.hazard);
      const flashing = c.honkT > 0 || c.flashT > 0 || (c.role === 'wrongway' && c.onWrong);
      setLights(c.mesh, {
        off: c.state === 'parked',
        flashing,
        head: flashing ? (flash ? 4 : 0.2) : empty ? 0 : 0.3,
        brake: !empty && c.braking,
        reverse: c.reverse || (c.state === 'leave-wait' && c.leaveReverse),
        left: ind && (c.hazard || c.signal === 'L'),
        right: ind && (c.hazard || c.signal === 'R'),
      });
    }
  }
}
