import * as THREE from 'three';
import type { Physics, ColliderTag } from '../core/physics.ts';
import { chance, clamp, pick, quatFromHeading, rand, shuffle, wrapAngle } from '../core/math.ts';
import { PlayerCar, NO_CONTROLS, type CarControls } from '../vehicle/playerCar.ts';
import { PED_ID_BASE, SKID_DECEL, TILT_W, TILT_ZETA, Traffic, overlapDepth, type AICar, type Obstacle, type PlayerInfo } from '../ai/traffic.ts';
import { HEAD_ON, ParkedInstances, buildCarMesh, disposeCarMesh, setCarDetail, setLights, type CarMesh } from '../vehicle/carMesh.ts';
import type { LampVehicle, NightLights } from '../world/nightLights.ts';
import { carHeight, colorFor, randomBikeType, randomCarType, randomDoubleParkerType, type CarType } from '../vehicle/carTypes.ts';
import { bayLocal, createBays, inBay, noseInHeading, type Bay } from '../world/bays.ts';
import { BAY_DEPTH, MAP, MAP_DEF, ROADS } from '../world/mapData.ts';
import { levelOn, type MapDef } from '../world/maps.ts';
import { EDGES, LEGAL_EDGES, alongLane, lanePoint, type GEdge } from '../ai/roadGraph.ts';
import { LEVELS, type LevelDef } from './levels.ts';
import { startSpawn } from '../world/startPoints.ts';
import { Pedestrians, type Ped, type VoiceKind } from '../ai/pedestrians.ts';
import { PedInstances } from '../world/pedMesh.ts';
import { JAM_LABEL, Jams, type Jam } from './jams.ts';
import { MAX_SAVERS, Savers, type Saver, type SaverExit } from './savers.ts';
import { TALK, BIKE_STOLEN_LINES, HONKER_LINES, BLOCKED_LINES, PED_HONK_LINES, DP_LINES, WRONGWAY_HONK_LINES, STOLEN_LINES, FOILED_LINES, RETREAT_LINES, BIKE_UTURN_LINES, RAMMED_LINES, WITNESS_LINES, PLAYER_SAVER_LINES, FRIEND_PARKED_LINES, PLAYER_SLOW_LINES, PLAYER_WRONGWAY_LINES, PLAYER_DP_LINES, DP_STOP_LINES } from './lines.ts';

export type GameState = 'menu' | 'countdown' | 'playing' | 'paused' | 'result';
export type SoundName = 'crash' | 'success' | 'fail' | 'count' | 'go' | 'stolen' | 'freed';
export type PopupKind = 'good' | 'bad' | 'info' | 'warn';

/** Side effects the game asks for. The browser wires these to the HUD and audio. */
export interface GameEvents {
  popup(text: string, kind: PopupKind, big?: boolean): void;
  sound(name: SoundName, intensity?: number): void;
  horn(x: number, z: number, duration: number, pitch: number): void;
  /** A pedestrian said something (scolding, sorry, a yelp). */
  /** Someone said something at (x, z): `talk` is the line and the recorded voice to say it in (babble without one). */
  voice(kind: VoiceKind, x: number, z: number, pitch: number, talk?: Talker): void;
  /** A parked car you rammed: its alarm goes off. */
  alarm(x: number, z: number): void;
  stateChanged(state: GameState): void;
}

/** Someone saying something right now, for the speech-bubble layer. */
export interface Speaker {
  key: string;
  /** Where the bubble's tail points (world position, above the head or roof). */
  x: number;
  y: number;
  z: number;
  text: string;
  /** angry = red, sorry = green (polite / thanks), player = what you say. */
  kind: 'angry' | 'sorry' | 'player';
  /** Seconds left (the bubble fades out at the end). */
  life: number;
  /** A driver: keep the bubble on screen, pinned to the edge, while the car is off-screen nearby. */
  pin: boolean;
}

export interface DoubleParker {
  /** Lane it's stopped in, how far along, and which side it hugs (+1 left). */
  lane: number;
  s: number;
  side: 1 | -1;
  obstacle: Obstacle;
  mesh: CarMesh;
  colliderHandle: number;
  type: CarType;
  color: number;
  /**
   * Its driver, in one of the shops: how many of your honks bring them running (1-2; 4-6 for a
   * stubborn one), how many they've heard so far (other drivers' honks count for less), and when you
   * last honked at it (simulation time).
   */
  need: number;
  pressure: number;
  youHonked: number;
  /** When the driver comes back by themselves (simulation time). */
  leaveAt: number;
  /** What the driver shouted back from the shop (a stubborn one, honked at), and their voice. */
  bubble: string | null;
  bubbleT: number;
  sayAt: number;
  voice: 'f1' | 'f2' | 'm1' | 'm2';
}

/** A double-parker's driver hears another driver's honk as this much of the honks it takes from you (1/6). */
const DP_AI_HONK = 1 / 6;
/** A double-parker leaving within this distance of you pulls out for real; farther off it just goes. */
const DP_SHOW_D = 110;

/** A parked car or double-parker you've rammed: still sliding and/or rocking on its springs. */
interface Shove {
  bay?: Bay;
  dp?: DoubleParker;
  type: CarType;
  x: number;
  z: number;
  h: number;
  vx: number;
  vz: number;
  w: number;
  roll: number;
  pitch: number;
  vr: number;
  vp: number;
}

/** A rammed parked car moves at most this far from where it was parked (m), and turns at most this much. */
const MAX_PUSH = 0.8;
const MAX_TWIST = 0.18;
/** How far a shoved car may scrape into a neighbour as it slides past (m). */
const SCRAPE = 0.12;

export interface ResultInfo {
  win: boolean;
  title: string;
  reason: string;
  total: number;
  stars: number;
  lines: { label: string; value: number }[];
  best: number;
  newBest: boolean;
  /** Seconds it took to park, and the best (lowest) time on this level. 0 = none. */
  time: number;
  bestTime: number;
  newBestTime: boolean;
}

/** m:ss.s */
export function fmtTime(t: number) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

/** Time bonus: 1500 points for an instant park, 10 fewer per second, never below 0. */
const timeBonus = (t: number) => Math.max(0, Math.round(1500 - t * 10));

export const SCRATCH_FORCE = 22000;
const PARK_HOLD = 1.0;
const PARK_MAX_ANGLE = 10;
const PARK_MAX_SPEED = 0.3;


/** A line to say out loud in a recorded voice: f1/f2 women, m1/m2 men, p = you. */
export interface Talker {
  text: string;
  voice: 'f1' | 'f2' | 'm1' | 'm2' | 'p';
  /** Playback speed (nudges the pitch, so two people with the same voice don't sound identical). */
  rate: number;
  /** Shouted from inside a car. */
  muffled?: boolean;
}

/** A pedestrian's line in their voice: a woman's or a man's (by look and pitch), older people a bit lower and slower. */
function pedTalker(p: Ped): Talker | undefined {
  if (!p.bubble) return undefined;
  const female = p.look.scarf >= 0 || p.voice >= 1.4;
  const voice = female ? (p.id % 2 ? 'f1' : 'f2') : p.id % 2 ? 'm1' : 'm2';
  const rate = clamp(female ? 1 + (p.voice - 1.62) * 0.2 : 1 + (p.voice - 1) * 0.3, 0.92, 1.08) * (p.look.elder ? 0.94 : 1);
  return { text: p.bubble, voice, rate };
}

/** A driver's line, from inside their car (a motorbike rider's isn't muffled). */
function carTalker(c: AICar): Talker | undefined {
  if (!c.bubble) return undefined;
  const voice = c.voice || (c.id % 3 === 0 ? (c.id % 2 ? 'f1' : 'f2') : c.id % 2 ? 'm1' : 'm2');
  return { text: c.bubble, voice, rate: 0.96 + (c.id % 5) * 0.02, muffled: !c.type.bike };
}

export class Game {
  state: GameState = 'menu';
  levelIndex = 0;
  level: LevelDef = LEVELS[0];
  /** The round's clock: counts up from 0 once the countdown says JOM. */
  elapsed = 0;
  countdown = 0;
  bays: Bay[] = [];
  readonly player: PlayerCar;
  readonly traffic: Traffic;
  /** Random traffic jams (lorry unloading, breakdown, accident). */
  readonly jams: Jams;
  readonly parkedInst: ParkedInstances;
  readonly peds: Pedestrians;
  readonly pedInst: PedInstances;
  /** People standing in free bays "saving" them for a car that's on the way. */
  readonly savers: Savers;
  doubleParkers: DoubleParker[] = [];
  stats = { scratches: 0, damage: 0, stress: 0, sentBack: 0, bumped: 0, shooed: 0, dpMoved: 0 };
  park = { bay: null as Bay | null, hold: 0, status: '', angleErr: 0 };
  nearestFree: Bay | null = null;
  freeCount = 0;
  wrongWay = false;
  result: ResultInfo | null = null;
  /** Debug: stop the clock. */
  infiniteTime = false;

  private physics: Physics;
  private scene: THREE.Object3D;
  private events: GameEvents;
  private dpObstacles: Obstacle[] = [];
  private extraObs: Obstacle[] = [];
  private scratchCd = 0;
  private crashSoundCd = 0;
  private leaverT = 0;
  private lawanArusT = 0; // countdown to the next wrong-way NPC
  private replenishT = 0;
  private huntWarnCd = 0;
  private lastCount = 0;
  /** What you're saying (speech bubble over your car). */
  playerBubble: string | null = null;
  private playerBubbleT = 0;
  private flashCd = 0;
  /** When you last shouted something (simulation time). */
  private lastShout = -Infinity;
  private speakerList: Speaker[] = [];
  /** Cars you've rammed that are still sliding / rocking, where each was before, and cooldowns. */
  private shoves = new Map<Bay | DoubleParker, Shove>();
  private homes = new Map<Bay | DoubleParker, { x: number; z: number; h: number }>();
  private knockCd = new Map<object, number>();
  private alarmCd = new Map<object, number>();
  private simTime = 0;
  /** Countdown to the next random traffic jam. */
  private jamT = 0;
  /** Double-parkers: the next id; the ones that drove off, to be replaced (when, and by a motorbike or a car); a driver pulling over to double-park right now. */
  private dpSeq = 0;
  private dpDue: { at: number; bike: boolean }[] = [];
  private dpPending: AICar | null = null;
  private lastPullOver = -Infinity;
  /** Player's velocity going into this physics step (the contact response has already changed it after). */
  private preVx = 0;
  private preVz = 0;

  constructor(physics: Physics, scene: THREE.Object3D, events: GameEvents) {
    this.physics = physics;
    this.scene = scene;
    this.events = events;
    this.player = new PlayerCar(physics);
    scene.add(this.player.object);
    this.parkedInst = new ParkedInstances(createBays().length);
    scene.add(this.parkedInst.group);
    this.traffic = new Traffic(physics, scene, {
      horn: (car, d, p) => this.onHorn(car, d, p),
      stolen: (bay, car) => this.onStolen(bay, car),
      aborted: (bay, car) => this.onAborted(bay, car),
      leaving: (bay) => this.onLeaving(bay),
      bayFreed: (bay) => this.onBayFreed(bay),
      wrongWayEntered: (car, street) => this.onWrongWayEntered(car, street),
      wrongWayRetreat: (car, byPlayer) => this.onWrongWayRetreat(car, byPlayer),
      hunting: (bay, car) => this.onHunting(bay, car),
      honkedAt: (id) => this.onHonkedAt(id),
      doubleParked: (car) => this.onDoubleParked(car),
      honkerStress: (amount) => {
        if (this.state === 'playing') this.stats.stress = Math.min(100, this.stats.stress + amount);
      },
      // Drivers sound a bit lower and muffled (they're inside their cars).
      settled: (car, bay) => this.parkSnatcher(car, bay),
      said: (car, kind) => this.events.voice(kind, car.x, car.z, 0.78 + (car.id % 5) * 0.05, carTalker(car)),
    });
    this.jams = new Jams(scene, physics, this.traffic, {
      started: (j) => this.onJamStarted(j),
      cleared: (j) => this.onJamCleared(j),
      said: (x, z, kind, text, voice) => this.events.voice(kind, x, z, 0.82, { text, voice, rate: 1 }),
    });
    this.peds = new Pedestrians({
      said: (p, kind) => this.events.voice(kind, p.x, p.z, p.voice, pedTalker(p)),
      bumped: (p, hard) => this.onPedBumped(p, hard),
    });
    this.pedInst = new PedInstances(140);
    scene.add(this.pedInst.group);
    this.savers = new Savers(this.peds, this.traffic, {
      said: (p, kind) => this.events.voice(kind, p.x, p.z, p.voice, pedTalker(p)),
      spotted: (sv) => this.onSaverSpotted(sv),
      friendComing: (sv) => this.onSaverFriendComing(sv),
      left: (sv, why) => this.onSaverLeft(sv, why),
    });
  }

  // ---------------------------------------------------------------- setup

  /** Build a fresh round. `countdown` = false leaves it idling behind the menu. */
  loadLevel(index: number, countdown: boolean) {
    this.levelIndex = clamp(index, 0, LEVELS.length - 1);
    this.level = levelOn(LEVELS[this.levelIndex], MAP_DEF); // (some maps have more double-parkers, jams...)
    this.clearRound();

    this.bays = createBays();
    this.traffic.setBays(this.bays);
    // Every round starts at one of the real start points, picked at random.
    const spawn = startSpawn(pick(MAP_DEF.starts)) ?? pick(MAP.spawns);
    this.player.reset(spawn.x, spawn.z, spawn.heading);

    // Every bay is taken except a handful, spread out and not right at the start.
    for (const b of this.bays) this.addParked(b);
    const opened: Bay[] = [];
    for (const b of shuffle(this.bays.slice())) {
      if (opened.length >= this.level.freeBays) break;
      if (Math.hypot(b.x - spawn.x, b.z - spawn.z) < 80) continue;
      if (opened.some((o) => Math.hypot(o.x - b.x, o.z - b.z) < 70)) continue;
      this.removeParked(b);
      opened.push(b);
    }
    this.placeDoubleParkers(this.level.doubleParkers);
    // ...and motorbikes parked in the lane, across the bay mouths.
    this.placeDoubleParkers(this.level.doubleParkers + this.level.bikeDoubleParkers, true);
    // Behind the menu nobody is driving: wait in a bay near the start instead of
    // sitting in the lane, where the traffic would queue up behind an empty car.
    if (!countdown) this.parkPlayerNear(spawn.x, spawn.z);
    this.parkedInst.flush();

    this.traffic.setAggression(this.level.aggression);
    // The first jam a little while into the round (none behind the menu).
    this.jamT = countdown ? this.level.jamFirst * rand(0.75, 1.25) : Infinity;
    this.traffic.setTailgaters(this.level.tailgaters);
    this.traffic.setSlowDrivers(this.level.slowDrivers);
    this.traffic.setBikes(this.level.bikes, this.level.bikeHunters, this.level.bikeWrongWay);
    this.traffic.setExtras(this.dpObstacles); // (nobody starts on top of a double-parker)
    this.traffic.spawnInitial(this.level.cruisers, this.level.hunters, spawn, this.level.bikes);
    this.peds.setBays(this.bays);
    this.peds.populate(this.level.pedestrians, this.level.pedCross, spawn.x, spawn.z);
    // Some of the free bays already have someone standing in them, saving them.
    this.savers.clear();
    this.savers.aggression = this.level.aggression;
    for (const b of opened) if (chance(this.level.savers)) this.savers.add(b, true);

    this.stats = { scratches: 0, damage: 0, stress: 0, sentBack: 0, bumped: 0, shooed: 0, dpMoved: 0 };
    this.park = { bay: null, hold: 0, status: '', angleErr: 0 };
    this.elapsed = 0;
    this.countdown = 3;
    this.lastCount = 4;
    this.leaverT = this.level.leaverEvery * rand(0.4, 0.8);
    this.replenishT = 0;
    this.huntWarnCd = 0;
    this.lawanArusT = rand(6, 10); // first one shows up early
    this.result = null;
    this.updateNearestFree();
    this.setState(countdown ? 'countdown' : 'menu');
  }

  private clearRound() {
    this.savers.clear();
    this.jams.clear();
    this.shoves.clear();
    this.homes.clear();
    this.knockCd.clear();
    this.alarmCd.clear();
    this.playerBubble = null;
    this.playerBubbleT = 0;
    this.traffic.clear();
    this.peds.clear();
    for (const b of this.bays) {
      if (!b.parked) continue;
      this.physics.removeCollider(b.parked.colliderHandle);
      if (b.parked.mesh) disposeCarMesh(b.parked.mesh);
    }
    this.parkedInst.clear();
    for (const dp of this.doubleParkers) {
      this.physics.removeCollider(dp.colliderHandle);
      disposeCarMesh(dp.mesh);
    }
    this.doubleParkers = [];
    this.dpObstacles = [];
    this.dpSeq = 0;
    this.dpDue = [];
    this.dpPending = null;
    this.lastPullOver = -Infinity;
  }

  private addParked(bay: Bay) {
    const type = randomCarType();
    const color = colorFor(type);
    const base = noseInHeading(bay);
    if (bay.parallel) {
      // Along the kerb, facing the way the traffic goes, roughly in the middle of the bay.
      // (Within 0.1 m of the middle: the AI's parallel parking is worked out for that.)
      const along = rand(-0.1, 0.1), out = rand(-0.05, 0.05);
      this.placeParked(bay, type, color, bay.x + bay.tx * along + bay.ux * out, bay.z + bay.tz * along + bay.uz * out, wrapAngle(base + rand(-0.03, 0.03)));
      return;
    }
    const heading = wrapAngle((chance(0.7) ? base : base + Math.PI) + rand(-0.05, 0.05));
    const depth = BAY_DEPTH / 2 - type.length / 2 - 0.2 + rand(-0.1, 0.1);
    const across = rand(-0.1, 0.1);
    const x = bay.x + bay.ux * depth - bay.uz * across;
    const z = bay.z + bay.uz * depth + bay.ux * across;
    this.placeParked(bay, type, color, x, z, heading);
  }

  /**
   * A snatcher has settled into the bay it took: from now on it's just a
   * parked car like the others (cheap to draw, and it may pull out again
   * later), not an AI car.
   */
  private parkSnatcher(car: AICar, bay: Bay) {
    if (bay.parked) return;
    this.traffic.remove(car);
    this.placeParked(bay, car.type, car.color, car.x, car.z, car.heading);
    this.parkedInst.flush();
  }

  private placeParked(bay: Bay, type: CarType, color: number, x: number, z: number, heading: number) {
    let mesh: CarMesh | undefined;
    if (type.bike) {
      // A motorbike in a car bay: its own model (the instanced parked cars are all cars).
      mesh = buildCarMesh(type, color);
      mesh.root.rotation.order = 'YXZ';
      mesh.root.position.set(x, 0, z);
      mesh.root.rotation.y = heading;
      setLights(mesh, { off: true });
      this.scene.add(mesh.root);
    }
    const instance = mesh ? -1 : this.parkedInst.add(type, color, x, z, heading);
    const h = carHeight(type);
    const col = this.physics.addStaticBox(x, 0.15 + (h - 0.15) / 2, z, type.width / 2, (h - 0.15) / 2, type.length / 2, 'parked', heading);
    bay.parked = { type, color, x, z, heading, instance, colliderHandle: col.handle, mesh };
    bay.occupied = true;
  }

  /** Put the player's car in the nearest taken bay (its parked car makes way); the bay stays taken. */
  private parkPlayerNear(x: number, z: number) {
    let best: Bay | null = null, bestD = Infinity;
    for (const b of this.bays) {
      if (!b.parked || b.blocked || b.aiAvoid) continue;
      const d = Math.hypot(b.x - x, b.z - z);
      if (d < bestD) { bestD = d; best = b; }
    }
    if (!best) return;
    this.removeParked(best);
    best.occupied = true;
    const depth = best.parallel ? 0 : BAY_DEPTH / 2 - 2.3;
    this.player.reset(best.x + best.ux * depth, best.z + best.uz * depth, noseInHeading(best));
  }

  private removeParked(bay: Bay) {
    if (!bay.parked) return;
    if (bay.parked.mesh) disposeCarMesh(bay.parked.mesh);
    this.parkedInst.remove(bay.parked.instance);
    this.physics.removeCollider(bay.parked.colliderHandle);
    bay.parked = null;
    bay.occupied = false;
  }

  /**
   * Cars stopped in the lane with hazards on, in front of legal bays. They sit
   * half across the bay mouths on one-way streets, leaving just enough room for
   * traffic to squeeze past (two-way roads would push traffic into the
   * oncoming lane, so they're skipped).
   */
  private placeDoubleParkers(n: number, bikes = false) {
    const lanes = this.dpLanes();
    let attempts = 0;
    while (this.doubleParkers.length < n && attempts++ < Math.max(500, n * 10) && lanes.length) {
      const prev = this.doubleParkers[this.doubleParkers.length - 1];
      const e = pick(lanes);
      // Sometimes one directly opposite the previous one: a one-car-wide squeeze (wide streets only).
      const squeeze = !bikes && !!prev && chance(0.35) && EDGES[prev.lane].width >= 6;
      const lane = squeeze ? EDGES[prev.lane] : e;
      const side: 1 | -1 = squeeze ? (-prev.side as 1 | -1) : chance(0.5) ? 1 : -1;
      const s = squeeze ? prev.s + rand(-1, 1) : rand(14, lane.len - 14);
      // (A car that leaves enough of the lane, if there is one.)
      let type = bikes ? randomBikeType() : randomDoubleParkerType();
      for (let k = 0; k < 3 && !bikes && lane.width / 2 + 0.45 - type.width < 1.15; k++) type = randomDoubleParkerType();
      const lat = this.dpSpot(lane, s, side, type);
      if (lat === null) continue;
      // Not on top of (or right in front of) the player's start.
      const at = lanePoint(lane, s);
      if (Math.hypot(at.x - this.player.x, at.z - this.player.z) < 25) continue;
      const p = lanePoint(lane, s, side * lat);
      // (They've been there a while already: some leave soon.)
      this.addDoubleParker(lane, s, side, type, colorFor(type), p.x, p.z, Math.atan2(p.tx, p.tz) + rand(-0.04, 0.04), rand(0.15, 1.6));
    }
  }

  /** Streets with double-parking: one-way, long enough, with bays (and not too narrow). */
  private dpLanes() {
    return LEGAL_EDGES.filter((e) => e.oneway && e.len > 30 && !MAP.segments[e.seg].noDP && this.bays.some((b) => b.lane === e.id));
  }

  /**
   * Can a `type` double-park by the `side` kerb of `lane`, `s` m along it? How far from the lane line
   * it would stand, or null. Only on straight stretches (on a curve, passing cars' corners wouldn't
   * fit), hugging the kerb 0.45 m into the bay mouths, leaving at least 1.15 m of lane either side of
   * the lane line so traffic can squeeze past; never across the free bays (so snatchers, and you, can
   * still get into them: on a narrow street one opposite is in the way of swinging in too).
   */
  private dpSpot(lane: GEdge, s: number, side: 1 | -1, type: CarType): number | null {
    if (s < 12 || s > lane.len - 12) return null;
    const t0 = lanePoint(lane, s - 7), t1 = lanePoint(lane, s), t2 = lanePoint(lane, s + 7);
    if (t0.tx * t1.tx + t0.tz * t1.tz < 0.995 || t2.tx * t1.tx + t2.tz * t1.tz < 0.995) return null;
    const lat = lane.width / 2 + 0.45 - type.width / 2;
    if (lat - type.width / 2 < 1.15) return null;
    if (this.doubleParkers.some((d) => d.lane === lane.id && d.side === side && Math.abs(d.s - s) < 7)) return null;
    if (this.bays.some((b) => !b.occupied && b.lane === lane.id && (b.side === side || lane.width < 6.5) && Math.abs(b.s - s) < 10)) return null;
    const blocks = this.bays.filter((b) => b.lane === lane.id && b.side === side && Math.abs(b.s - s) < type.length / 2 + 0.9);
    const freeBlocked = blocks.filter((b) => !b.occupied && !b.blocked).length;
    if (freeBlocked > 0 && this.bays.filter((b) => !b.occupied && !b.blocked).length - freeBlocked < this.level.freeBays) return null;
    return lat;
  }

  /**
   * Somewhere free for a new double-parker to turn up during a round: also clear of bays a car is
   * pulling out of or about to swing into, jams, people crossing, and traffic (other than `except`).
   */
  private dpSpotNow(lane: GEdge, s: number, side: 1 | -1, type: CarType, except: AICar | null = null): number | null {
    const lat = this.dpSpot(lane, s, side, type);
    if (lat === null) return null;
    if (this.bays.some((b) => b.lane === lane.id && (b.side === side || lane.width < 6.5) && Math.abs(b.s - s) < 10 && (b.leaving || b.reservedBy >= 0))) return null;
    const p = lanePoint(lane, s, side * lat);
    if (this.jams.obstacles().some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 25)) return null;
    if (this.peds.obstacles().some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 6)) return null;
    // (Nor right in front of a car on the move, which couldn't stop for it.)
    if (this.traffic.cars.some((c) => c !== except && Math.hypot(c.x - p.x, c.z - p.z) < type.length / 2 + c.halfL + 2 + c.speed * 1.5)) return null;
    if (Math.hypot(this.player.x - p.x, this.player.z - p.z) < type.length / 2 + 6) return null;
    return lat;
  }

  /** A new double-parker (a `type` in `color`, at x, z facing `heading`): it stays about `stay` × the level's time, unless honked away. */
  private addDoubleParker(lane: GEdge, s: number, side: 1 | -1, type: CarType, color: number, x: number, z: number, heading: number, stay = rand(0.4, 1.6)) {
    const mesh = buildCarMesh(type, color); // (a motorbike: parked, nobody on it)
    mesh.root.position.set(x, 0, z);
    mesh.root.rotation.order = 'YXZ';
    mesh.root.rotation.y = heading;
    this.scene.add(mesh.root);
    const h = carHeight(type);
    const col = this.physics.addStaticBox(x, 0.15 + (h - 0.15) / 2, z, type.width / 2, (h - 0.15) / 2, type.length / 2, 'car', heading);
    const obstacle: Obstacle = { id: this.nextDpId(), x, z, heading, halfW: type.width / 2, halfL: type.length / 2, isPlayer: false };
    const stubborn = chance(this.level.dpStubborn);
    const dp: DoubleParker = {
      lane: lane.id, s, side, obstacle, mesh, colliderHandle: col.handle, type, color,
      need: stubborn ? 4 + Math.floor(rand(0, 3)) : 1 + Math.floor(rand(0, 2)), pressure: 0, youHonked: -Infinity,
      leaveAt: this.simTime + this.level.dpStay * stay, bubble: null, bubbleT: 0, sayAt: 0, voice: pick(['f1', 'f2', 'm1', 'm2'] as const),
    };
    this.doubleParkers.push(dp);
    this.dpObstacles.push(obstacle);
    this.markDoubleParker(dp);
    return dp;
  }

  /** Double-parkers' ids: -100, -101... (jams' blockers start at -5000), skipping any still in use. */
  private nextDpId() {
    for (;;) {
      const id = -100 - (this.dpSeq++ % 4800);
      if (!this.dpObstacles.some((o) => o.id === id)) return id;
    }
  }

  /** Flag the bays a double-parker blocks, and the ones AI shouldn't try to swing into/out of. */
  private markDoubleParker(dp: DoubleParker) {
    const lane = EDGES[dp.lane];
    for (const b of this.bays) {
      if (b.lane !== dp.lane) continue;
      const d = Math.abs(b.s - dp.s);
      if (b.side === dp.side && d < dp.obstacle.halfL + 0.9) b.blocked = true;
      // On narrow streets it gets in the way of cars swinging in/out on BOTH sides.
      if ((b.side === dp.side || lane.width < 6.5) && d < 9) b.aiAvoid = true;
    }
  }

  /** Take a double-parker away (it's driven off, or a test wants the street clear). */
  private removeDoubleParker(id: number) {
    const i = this.doubleParkers.findIndex((d) => d.obstacle.id === id);
    if (i < 0) return;
    const dp = this.doubleParkers[i];
    this.shoves.delete(dp);
    this.homes.delete(dp);
    this.physics.removeCollider(dp.colliderHandle);
    disposeCarMesh(dp.mesh);
    this.doubleParkers.splice(i, 1);
    this.dpObstacles = this.dpObstacles.filter((o) => o.id !== id);
    for (const b of this.bays) { b.blocked = false; b.aiAvoid = false; }
    for (const d of this.doubleParkers) this.markDoubleParker(d);
  }

  /**
   * Double-parkers come and go. One whose driver has heard enough honking, or is done at the shop,
   * leaves; new ones turn up to take the place of those that left.
   */
  private updateDoubleParkers(dt: number) {
    for (const dp of this.doubleParkers.slice()) {
      if (dp.bubbleT > 0) {
        dp.bubbleT -= dt;
        if (dp.bubbleT <= 0) dp.bubble = null;
      }
      if (dp.pressure >= dp.need - 1e-6) this.dpLeaves(dp, true);
      else if (this.simTime >= dp.leaveAt) this.dpLeaves(dp, false);
    }
    this.dpArrivals();
  }

  /**
   * Double-parker `dp` leaves: its driver came running (`honked`), or is done at the shop. Near you
   * it pulls out for real: the parked car becomes an AI car that signals, waits for a gap and drives
   * off. Out of the way it just goes. Another one turns up somewhere later.
   */
  private dpLeaves(dp: DoubleParker, honked: boolean) {
    const o = dp.obstacle;
    const byYou = honked && this.simTime - dp.youHonked < 6;
    this.removeDoubleParker(o.id);
    this.dpDue.push({ at: this.simTime + rand(3, 12), bike: !!dp.type.bike });
    if (this.near(o.x, o.z, DP_SHOW_D)) {
      const car = this.traffic.spawnDoubleParkLeaver(dp.lane, dp.side, dp.type, dp.color, o.x, o.z, o.heading, honked ? (dp.need >= 4 ? 'rude' : 'sorry') : null);
      car.voice = dp.voice;
    }
    if (byYou && this.state === 'playing') {
      this.stats.dpMoved++;
      this.events.popup("📢 The double-parker's driver came running: it's moving off  +30", 'good');
    }
  }

  /**
   * Replace the double-parkers that left, a few seconds after each. Now and then, while you're
   * driving, a car in front of you pulls over and double-parks; otherwise one just turns up somewhere
   * well away from you.
   */
  private dpArrivals() {
    const pend = this.dpPending;
    if (pend && (pend.state !== 'dp-in' || !this.traffic.cars.includes(pend))) {
      // (It thought better of it and drove on: someone else will turn up instead.)
      this.dpPending = null;
      this.dpDue.push({ at: this.simTime + rand(2, 6), bike: !!pend.type.bike });
    }
    let done = false;
    for (const due of this.dpDue) {
      if (due.at > this.simTime) continue;
      const pull = !this.dpPending && this.player.speed() > 3 && this.simTime - this.lastPullOver > 20 && chance(0.6);
      if ((pull && this.pullOverAhead(due.bike)) || this.placeFarDoubleParker(due.bike)) {
        due.at = Infinity;
        done = true;
      } else due.at = this.simTime + rand(1, 3); // (nowhere just now: try again in a moment)
    }
    if (done) this.dpDue = this.dpDue.filter((d) => d.at < Infinity);
  }

  /** A driver 30-90 m in front of you (a motorbike rider if `bike`) pulls over to double-park. */
  private pullOverAhead(bike: boolean) {
    const p = this.player, fx = Math.sin(p.heading), fz = Math.cos(p.heading);
    const lanes = new Set(this.dpLanes().map((e) => e.id));
    for (const c of shuffle(this.traffic.cars.slice())) {
      // (Not a rider still hurrying off from being told it's going the wrong way.)
      if (!!c.type.bike !== bike || c.role !== 'cruiser' || c.state !== 'cruise' || c.chopFor >= 0 || c.speed < 2 || c.fleeT > 0) continue;
      const lane = c.path.currentTag;
      if (!lanes.has(lane)) continue;
      const rx = c.x - p.x, rz = c.z - p.z, d = Math.hypot(rx, rz);
      if (d < 30 || d > 90 || rx * fx + rz * fz < d * 0.7) continue;
      const e = EDGES[lane], sc = alongLane(e, c.x, c.z);
      for (let k = 0; k < 4; k++) {
        const s = sc + rand(20, 40);
        const side: 1 | -1 = chance(0.5) ? 1 : -1;
        const lat = this.dpSpotNow(e, s, side, c.type, c);
        if (lat === null || !this.traffic.pullOverToDoublePark(c, lane, s, side, side * lat)) continue;
        this.dpPending = c;
        this.lastPullOver = this.simTime;
        return true;
      }
    }
    return false;
  }

  /** A double-parker turns up well away from you (at least 100 m off, and not in front of you). */
  private placeFarDoubleParker(bike: boolean) {
    const lanes = this.dpLanes();
    const p = this.player, fx = Math.sin(p.heading), fz = Math.cos(p.heading);
    for (let k = 0; k < 30 && lanes.length; k++) {
      const lane = pick(lanes);
      const side: 1 | -1 = chance(0.5) ? 1 : -1;
      const s = rand(14, lane.len - 14);
      let type = bike ? randomBikeType() : randomDoubleParkerType();
      for (let j = 0; j < 3 && !bike && lane.width / 2 + 0.45 - type.width < 1.15; j++) type = randomDoubleParkerType();
      const at = lanePoint(lane, s), rx = at.x - p.x, rz = at.z - p.z, d = Math.hypot(rx, rz);
      if (d < 100 || (d < 180 && rx * fx + rz * fz > d * 0.3)) continue;
      const lat = this.dpSpotNow(lane, s, side, type);
      if (lat === null) continue;
      const q = lanePoint(lane, s, side * lat);
      this.addDoubleParker(lane, s, side, type, colorFor(type), q.x, q.z, Math.atan2(q.tx, q.tz) + rand(-0.04, 0.04));
      return true;
    }
    return false;
  }

  /** A driver who pulled over (pullOverAhead) has stopped by the kerb: now it's an ordinary double-parker. */
  private onDoubleParked(car: AICar) {
    const mine = this.dpPending === car;
    if (mine) this.dpPending = null;
    const e = EDGES[car.dpLane];
    // (Somebody else double-parked right there in the meantime: drive on, and someone else turns up.)
    if (!e || this.doubleParkers.some((d) => Math.hypot(d.obstacle.x - car.x, d.obstacle.z - car.z) < d.obstacle.halfL + car.halfL + 1)) {
      if (mine) this.dpDue.push({ at: this.simTime + rand(2, 6), bike: !!car.type.bike });
      return false;
    }
    this.traffic.remove(car);
    this.addDoubleParker(e, alongLane(e, car.x, car.z), car.dpSide, car.type, car.color, car.x, car.z, car.heading);
    return true;
  }

  /** A driver stuck behind double-parker (or jam) `id` honked at it. */
  private onHonkedAt(id: number) {
    const dp = this.doubleParkers.find((d) => d.obstacle.id === id);
    if (dp) dp.pressure += dp.need * DP_AI_HONK; // (it leaves at the end of this step: see updateDoubleParkers)
    else this.jams.hurry(id);
  }

  /** Your horn: the drivers of double-parkers up to 25 m in front of you hear it. How many did. */
  private honkDoubleParkers() {
    const p = this.player, fx = Math.sin(p.heading), fz = Math.cos(p.heading);
    let n = 0;
    for (const dp of this.doubleParkers) {
      const o = dp.obstacle, rx = o.x - p.x, rz = o.z - p.z, d = Math.hypot(rx, rz);
      if (d > 25 || rx * fx + rz * fz < d * 0.5) continue;
      n++;
      if (this.simTime - dp.youHonked < 0.8) continue; // (mashing the horn counts once a second or so)
      dp.pressure += 1;
      dp.youHonked = this.simTime;
      // Not yet: a stubborn one shouts back from the shop ("Sekejap je!").
      if (dp.pressure < dp.need - 1e-6 && dp.need >= 4 && this.simTime >= dp.sayAt && chance(TALK.honked)) {
        dp.bubble = pick(DP_STOP_LINES);
        dp.bubbleT = 2.2;
        dp.sayAt = this.simTime + 6;
        this.events.voice('angry', o.x, o.z, 1, { text: dp.bubble, voice: dp.voice, rate: 1 });
      }
    }
    return n;
  }

  // ---------------------------------------------------------------- state

  private setState(s: GameState) {
    this.state = s;
    this.events.stateChanged(s);
  }

  pause() {
    if (this.state === 'playing' || this.state === 'countdown') this.setState('paused');
  }

  resume() {
    if (this.state === 'paused') this.setState(this.countdown > 0 ? 'countdown' : 'playing');
  }

  toMenu() {
    this.setState('menu');
  }

  playerInfo(): PlayerInfo {
    const p = this.player;
    const v = p.body.linvel();
    return { id: 0, x: p.x, z: p.z, heading: p.heading, halfW: p.halfW, halfL: p.halfL, isPlayer: true, speed: p.speed(), vx: v.x, vz: v.z, signal: p.signal };
  }

  // ---------------------------------------------------------------- simulation

  fixedUpdate(dt: number, controls: CarControls) {
    if (this.state === 'paused') return;
    const playing = this.state === 'playing';
    this.player.fixedUpdate(dt, playing ? controls : NO_CONTROLS);
    const info = this.playerInfo();
    this.peds.update(dt, { player: info, cars: this.traffic.obstacles });
    this.savers.update(dt, info);
    const extra = this.extraObs;
    extra.length = 0;
    for (const o of this.dpObstacles) extra.push(o);
    for (const o of this.peds.obstacles()) extra.push(o);
    for (const o of this.jams.obstacles()) extra.push(o);
    this.traffic.update(dt, info, extra);
    this.updateShoves(dt);
    this.jams.update(dt, this.player.x, this.player.z);
    this.simTime += dt;
    const pv = this.player.body.linvel();
    this.preVx = pv.x;
    this.preVz = pv.z;
    this.physics.step();
    this.player.captureState();
    this.scratchCd -= dt;
    this.crashSoundCd -= dt;
    this.flashCd -= dt;
    if (this.playerBubbleT > 0) {
      this.playerBubbleT -= dt;
      if (this.playerBubbleT <= 0) this.playerBubble = null;
    }
    this.handleContacts();
    this.updateNearestFree();

    if (this.state === 'countdown') {
      this.countdown -= dt;
      const n = Math.ceil(this.countdown);
      if (n < this.lastCount && n > 0) {
        this.lastCount = n;
        this.events.sound('count');
      }
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.setState('playing');
        this.events.sound('go');
        this.events.popup('JOM! Find a bay!', 'good', true);
      }
    }
    if (this.state !== 'playing') return;

    if (!this.infiniteTime) this.elapsed += dt;
    this.updateJams(dt);
    this.updateDoubleParkers(dt);
    this.checkWrongWay();
    this.checkParking(dt);
    this.updateLeavers(dt);
    this.updateLawanArus(dt);
  }

  private handleContacts() {
    const me = this.player.collider.handle;
    this.physics.queue.drainContactForceEvents((e) => {
      const h1 = e.collider1(), h2 = e.collider2();
      const other = h1 === me ? h2 : h2 === me ? h1 : -1;
      if (other < 0) return;
      const tag = this.physics.tagOf(other);
      if (tag === 'car' || tag === 'parked') {
        const d = e.maxForceDirection();
        this.knockCar(other, d.x, d.z);
      }
      const f = e.totalForceMagnitude();
      if (f < SCRATCH_FORCE) return;
      this.registerHit(f, tag);
    });
  }

  /**
   * You drove into another car: it gets shoved away from you (about half your
   * closing speed, spinning a little if you hit it off-centre), rocks on its
   * springs, and somebody reacts: the driver stops, honks and yells, or a
   * parked car's alarm goes off and a passer-by tells you off.
   */
  private knockCar(handle: number, fx: number, fz: number) {
    const p = this.player;
    const ai = this.traffic.cars.find((c) => c.colliderHandle === handle);
    const dp = ai ? undefined : this.doubleParkers.find((d) => d.colliderHandle === handle);
    const bay = ai || dp ? undefined : this.bays.find((b) => b.parked?.colliderHandle === handle);
    const key = ai ?? dp ?? bay;
    if (!key) return;
    let ox: number, oz: number, oh: number, ovx = 0, ovz = 0;
    if (ai) {
      const mh = ai.reverse ? ai.heading + Math.PI : ai.heading;
      ox = ai.x; oz = ai.z; oh = ai.heading;
      ovx = Math.sin(mh) * ai.speed + ai.kvx;
      ovz = Math.cos(mh) * ai.speed + ai.kvz;
    } else if (dp) {
      ox = dp.obstacle.x; oz = dp.obstacle.z; oh = dp.obstacle.heading;
    } else {
      const pc = bay!.parked!;
      ox = pc.x; oz = pc.z; oh = pc.heading;
    }
    // Push direction: along the contact force, pointing from you to them.
    let nx = fx, nz = fz, l = Math.hypot(nx, nz);
    if (l < 0.3) { nx = ox - p.x; nz = oz - p.z; l = Math.hypot(nx, nz) || 1; }
    nx /= l;
    nz /= l;
    if (nx * (ox - p.x) + nz * (oz - p.z) < 0) { nx = -nx; nz = -nz; }
    const closing = (this.preVx - ovx) * nx + (this.preVz - ovz) * nz;
    if (closing < 0.5) return; // just touching
    if ((this.knockCd.get(key) ?? -1) > this.simTime) return;
    this.knockCd.set(key, this.simTime + 0.25);

    const u = closing * 0.5; // similar weights: it takes about half your speed
    const rx = (p.x - ox) * 0.5, rz = (p.z - oz) * 0.5; // roughly where you hit it, from its centre
    const w = clamp((rz * nx - rx * nz) * u * 0.35, -1.2, 1.2);
    const amp = clamp(closing * 0.016, 0.005, 0.13);
    const lx = nx * Math.cos(oh) - nz * Math.sin(oh), lz = nx * Math.sin(oh) + nz * Math.cos(oh); // push in its own frame
    const roll = lx * amp, pitch = -lz * amp;
    let gaveWay = true;
    if (ai) {
      this.traffic.knock(ai, nx * u, nz * u, w, roll, pitch, closing > 1.2 ? 1.4 : 0.5);
      if (closing > 1.2) {
        this.traffic.say(ai, pick(RAMMED_LINES), 'angry', 2.8);
        this.traffic.honkBack(ai);
      }
    } else {
      const target = (dp ?? bay)!;
      const home = this.homes.get(target) ?? { x: ox, z: oz, h: oh };
      this.homes.set(target, home);
      let sh = this.shoves.get(target);
      if (!sh) {
        sh = { bay, dp, type: dp ? dp.type : bay!.parked!.type, x: ox, z: oz, h: oh, vx: 0, vz: 0, w: 0, roll: 0, pitch: 0, vr: 0, vp: 0 };
        this.shoves.set(target, sh);
      }
      sh.vx += nx * u;
      sh.vz += nz * u;
      sh.w = clamp(sh.w + w, -1.2, 1.2);
      sh.vr += roll * TILT_W;
      sh.vp += pitch * TILT_W;
      gaveWay = Math.hypot(ox - home.x, oz - home.z) < MAX_PUSH * 0.8;
      if (closing > 1.5 && (this.alarmCd.get(target) ?? -1) < this.simTime) {
        this.alarmCd.set(target, this.simTime + 6);
        this.events.alarm(ox, oz);
        this.witness(ox, oz);
      }
    }
    // It gave way, so you keep rolling a bit instead of stopping dead like against a wall.
    if (gaveWay && closing > 1.5) {
      const v = p.body.linvel();
      p.body.setLinvel({ x: v.x + nx * closing * 0.3, y: v.y, z: v.z + nz * closing * 0.3 }, true);
    }
  }

  /** Somebody walking past tells you off for ramming a parked car. */
  private witness(x: number, z: number) {
    let best: Ped | null = null, bestD = 14;
    for (const q of this.peds.peds) {
      const d = Math.hypot(q.x - x, q.z - z);
      if (d < bestD && !q.bubble) { best = q; bestD = d; }
    }
    if (!best) return;
    best.say(pick(WITNESS_LINES), 'angry', 2.4);
    best.faceH = Math.atan2(x - best.x, z - best.z);
    this.events.voice('angry', best.x, best.z, best.voice, pedTalker(best));
  }

  /** Rammed parked cars / double-parkers: skid to a stop near their spot, rock, settle. */
  private updateShoves(dt: number) {
    let flush = false;
    for (const [target, sh] of this.shoves) {
      const home = this.homes.get(target)!;
      const sp = Math.hypot(sh.vx, sh.vz);
      if (sp > 0 || sh.w !== 0) {
        let nx = sh.x + sh.vx * dt, nz = sh.z + sh.vz * dt, nh = sh.h + sh.w * dt;
        const dx = nx - home.x, dz = nz - home.z, d = Math.hypot(dx, dz);
        if (d > MAX_PUSH) { nx = home.x + (dx / d) * MAX_PUSH; nz = home.z + (dz / d) * MAX_PUSH; sh.vx = sh.vz = 0; }
        if (sh.bay) {
          // Only a little deeper into its bay (else it'd end up across the five-foot way).
          const ux = sh.bay.ux, uz = sh.bay.uz;
          const deep = (nx - home.x) * ux + (nz - home.z) * uz;
          if (deep > 0.5) { nx -= ux * (deep - 0.5); nz -= uz * (deep - 0.5); sh.vx = sh.vz = 0; }
        }
        const dh = wrapAngle(nh - home.h);
        if (Math.abs(dh) > MAX_TWIST) { nh = home.h + Math.sign(dh) * MAX_TWIST; sh.w = 0; }
        if (this.roomFor(target, sh, nx, nz, nh)) {
          sh.x = nx;
          sh.z = nz;
          sh.h = nh;
        } else sh.vx = sh.vz = sh.w = 0;
        const left = Math.max(0, sp - SKID_DECEL * dt);
        const f = sp > 0 ? left / sp : 0;
        sh.vx *= f;
        sh.vz *= f;
        sh.w *= Math.exp(-4 * dt);
        if (Math.abs(sh.w) < 0.02) sh.w = 0;
      }
      const k = TILT_W * TILT_W, c = 2 * TILT_ZETA * TILT_W;
      sh.vr += (-k * sh.roll - c * sh.vr) * dt;
      sh.vp += (-k * sh.pitch - c * sh.vp) * dt;
      sh.roll += sh.vr * dt;
      sh.pitch += sh.vp * dt;
      const settled = sh.vx === 0 && sh.vz === 0 && sh.w === 0 &&
        Math.abs(sh.roll) + Math.abs(sh.pitch) + (Math.abs(sh.vr) + Math.abs(sh.vp)) * 0.1 < 1e-3;
      if (settled) sh.roll = sh.pitch = 0;
      // Put the car (collider, AI obstacle, mesh) where it now is.
      const handle = sh.dp ? sh.dp.colliderHandle : sh.bay!.parked!.colliderHandle;
      const col = this.physics.world.getCollider(handle);
      if (col) {
        col.setTranslation({ x: sh.x, y: col.translation().y, z: sh.z });
        col.setRotation(quatFromHeading(sh.h));
      }
      if (sh.dp) {
        const o = sh.dp.obstacle;
        o.x = sh.x;
        o.z = sh.z;
        o.heading = sh.h;
        sh.dp.mesh.root.position.set(sh.x, 0, sh.z);
        sh.dp.mesh.root.rotation.set(sh.pitch, sh.h, sh.roll);
      } else {
        const pc = sh.bay!.parked!;
        pc.x = sh.x;
        pc.z = sh.z;
        pc.heading = sh.h;
        if (pc.mesh) {
          pc.mesh.root.position.set(sh.x, 0, sh.z);
          pc.mesh.root.rotation.set(sh.pitch, sh.h, sh.roll);
        } else {
          this.parkedInst.pose(pc.instance, pc.type, sh.x, sh.z, sh.h, sh.pitch, sh.roll);
          flush = true;
        }
      }
      if (settled) this.shoves.delete(target);
    }
    if (flush) this.parkedInst.flush();
  }

  /**
   * Can a shoved car move here without going into another car or a person?
   * (You don't count: you're pushing it.) Something it already touches, like a
   * double-parker's neighbours, only blocks it if the move would dig in deeper
   * than a scrape.
   */
  private roomFor(target: Bay | DoubleParker, sh: Shove, x: number, z: number, h: number) {
    const hw = sh.type.width / 2, hl = sh.type.length / 2;
    const worse = (ox: number, oz: number, oh: number, ow: number, ol: number) => {
      const now = overlapDepth(x, z, h, hw, hl, ox, oz, oh, ow, ol);
      // (A few cm of scraping along a neighbour is fine; ploughing into it isn't.)
      return now > Math.max(SCRAPE, overlapDepth(sh.x, sh.z, sh.h, hw, hl, ox, oz, oh, ow, ol)) + 1e-3;
    };
    for (const b of this.bays) {
      if (b === target || !b.parked || Math.abs(b.x - x) > 9 || Math.abs(b.z - z) > 9) continue;
      const pc = b.parked;
      if (worse(pc.x, pc.z, pc.heading, pc.type.width / 2, pc.type.length / 2)) return false;
    }
    for (const o of this.traffic.obstacles) {
      if (o.isPlayer || (sh.dp && o === sh.dp.obstacle) || Math.abs(o.x - x) > 9 || Math.abs(o.z - z) > 9) continue;
      if (worse(o.x, o.z, o.heading, o.halfW, o.halfL)) return false;
    }
    return true;
  }

  private registerHit(force: number, tag: ColliderTag | undefined) {
    if (tag === 'ground' || tag === 'kerb') return;
    const intensity = clamp((force - SCRATCH_FORCE) / 250000, 0, 1);
    if (this.crashSoundCd <= 0) {
      this.events.sound('crash', 0.25 + intensity * 0.75);
      this.crashSoundCd = 0.15;
    }
    if (this.state !== 'playing' || this.scratchCd > 0) return;
    this.scratchCd = 0.7;
    this.stats.scratches++;
    this.stats.damage = Math.min(100, this.stats.damage + 4 + intensity * 30);
    const what = tag === 'car' || tag === 'parked' ? 'Calar! You scratched a car' : tag === 'pillar' ? 'Hit a pillar!' : 'Bang!';
    this.events.popup(`${what}  −40`, 'bad');
    if (this.stats.damage >= 100) this.endRound('Car wrecked!', 'Too many bangs. The tow truck is on its way.');
  }

  /** Driving against the arrows on a one-way street: just a warning on the HUD (no fine). */
  private checkWrongWay() {
    const p = this.player;
    const v = p.body.linvel();
    const fwd = p.forwardSpeed();
    const road = ROADS.onRoad(p.x, p.z, true);
    this.wrongWay = !!road && road.seg.oneway && fwd > 1.5 && v.x * road.tx + v.z * road.tz < -1.5;
  }

  private checkParking(dt: number) {
    const p = this.player;
    const f = p.forward();
    const fl = Math.hypot(f.x, f.z) || 1;
    const fx = f.x / fl, fz = f.z / fl;
    const lx = fz, lz = -fx;
    const bay = this.bays.find((b) => inBay(b, p.x, p.z)) ?? null;
    this.park.bay = bay;
    if (!bay) {
      this.park.hold = 0;
      this.park.status = '';
      return;
    }
    if (bay.occupied) {
      this.park.hold = 0;
      this.park.status = 'This bay is taken';
      return;
    }
    if (bay.saver >= 0) {
      this.park.hold = 0;
      this.park.status = 'Someone is saving this bay: honk (H)!';
      return;
    }
    let inside = true;
    for (const sl of [-1, 1]) {
      for (const sw of [-1, 1]) {
        const x = p.x + fx * p.halfL * sl + lx * p.halfW * sw;
        const z = p.z + fz * p.halfL * sl + lz * p.halfW * sw;
        if (!inBay(bay, x, z, 0.15)) inside = false;
      }
    }
    // Nose-in bays: +1 nose into the bay, -1 reversed in. Parallel bays: lined up with the kerb, either way round.
    const along = bay.parallel ? fx * bay.tx + fz * bay.tz : fx * bay.ux + fz * bay.uz;
    const angleErr = (Math.acos(Math.min(1, Math.abs(along))) * 180) / Math.PI;
    const still = p.speed() < PARK_MAX_SPEED;
    this.park.angleErr = angleErr;
    if (!inside) this.park.status = 'Get fully inside the lines';
    else if (angleErr > PARK_MAX_ANGLE) this.park.status = `Straighten up (${angleErr.toFixed(0)}°)`;
    else if (!still) this.park.status = 'Stop the car';
    else this.park.status = 'Hold it…';

    if (inside && angleErr <= PARK_MAX_ANGLE && still) this.park.hold += dt;
    else this.park.hold = 0;

    if (this.park.hold >= PARK_HOLD) {
      const reversedIn = !bay.parallel && along < 0; // nose points back out to the lane
      // How far off the middle across the bay (parallel: in from the kerb, where there's only ~0.3 m to spare).
      const loc = bayLocal(bay, p.x, p.z);
      const off = bay.parallel ? Math.abs(loc.d - bay.bd / 2) * 1.5 : Math.abs(loc.a);
      this.win(bay, angleErr, off, reversedIn);
    }
  }

  /** Every so often, send a wrong-way driver down one of the one-way streets. */
  private updateLawanArus(dt: number) {
    if (this.level.wrongWayEvery <= 0) return;
    this.lawanArusT -= dt;
    if (this.lawanArusT > 0) return;
    if (this.traffic.wrongWayCount() >= this.level.wrongWayMax || !this.traffic.spawnWrongWay(this.player)) {
      this.lawanArusT = 2; // no room right now, try again shortly
      return;
    }
    this.lawanArusT = this.level.wrongWayEvery * rand(0.8, 1.2);
  }

  /** The player pressed the horn (H). */
  playerHonk() {
    if (this.state !== 'playing') return;
    const p = this.player;
    const shoo = this.savers.honk(p.x, p.z, p.heading);
    // You shout something now and then (not on every honk).
    const shout = (lines: string[]) => {
      if (this.simTime - this.lastShout < TALK.playerGap || !chance(TALK.player)) return;
      this.lastShout = this.simTime;
      this.playerSay(pick(lines));
    };
    // Everyone in range hears it; you shout at whoever matters most.
    const wrong = this.traffic.playerHonk(p.x, p.z, p.heading);
    const slow = this.traffic.hurrySlow(p.x, p.z, p.heading);
    const dps = this.honkDoubleParkers();
    if (wrong > 0) shout(PLAYER_WRONGWAY_LINES);
    else if (shoo > 0) shout(PLAYER_SAVER_LINES);
    else if (slow > 0) shout(PLAYER_SLOW_LINES);
    else if (dps > 0) shout(PLAYER_DP_LINES);
    this.peds.honk(p.x, p.z, p.heading, true);
    this.jams.honk(p.x, p.z, p.heading);
  }

  /** Every so often a new jam starts somewhere near you. */
  private updateJams(dt: number) {
    this.jamT -= dt;
    if (this.jamT > 0) return;
    const queue = Math.floor(rand(this.level.jamQueue / 2, this.level.jamQueue + 1));
    if (this.jams.active.length >= this.level.jamMax || !this.jams.start(this.player.x, this.player.z, { queue })) {
      this.jamT = 5; // no room right now, try again shortly
      return;
    }
    this.jamT = this.level.jamEvery * rand(0.7, 1.3);
  }

  private onJamStarted(j: Jam) {
    if (this.state === 'playing' && this.near(j.x, j.z, 260)) this.events.popup(`🚧 Jam on ${j.street}: ${JAM_LABEL[j.kind]}`, 'warn');
  }

  private onJamCleared(j: Jam) {
    if (this.state === 'playing' && this.near(j.x, j.z, 200)) this.events.popup(`🚗 ${j.street} is moving again`, 'info');
  }

  /**
   * The player flashed their headlights (F). Stopped (or crawling): "go
   * ahead", people at the kerb cross and cars waiting to pull out go.
   * Moving: "coming through", people make way, wrong-way drivers get the hint.
   */
  playerFlash() {
    if (this.state !== 'playing' && this.state !== 'countdown') return;
    this.player.flash();
    if (this.state !== 'playing' || this.flashCd > 0) return;
    this.flashCd = 0.6; // mashing F doesn't count as more flashes
    const p = this.player;
    const giveWay = p.speed() < 2.5;
    this.peds.flash(p.x, p.z, p.heading, giveWay);
    this.traffic.playerFlash(p.x, p.z, p.heading, giveWay);
  }

  /** You say something (speech bubble over your car). */
  private playerSay(text: string) {
    this.events.voice('angry', this.player.x, this.player.z, 1, { text, voice: 'p', rate: 1 });
    this.playerBubble = text;
    this.playerBubbleT = 2.2;
  }

  /** The player's car ran into a pedestrian. */
  private onPedBumped(_p: Ped, hard: boolean) {
    if (!hard || this.state !== 'playing') return;
    this.stats.bumped++;
    this.events.sound('crash', 0.15);
    this.events.popup('Aduh! You bumped into a pedestrian  −100', 'bad', true);
  }

  /**
   * Keep a few spots in play. When one gets taken (by a snatcher or anyone),
   * another parked car pulls out a few seconds later somewhere else. On top of
   * that, every so often a car near you leaves, so there's something to chop.
   */
  private updateLeavers(dt: number) {
    this.huntWarnCd -= dt;
    this.replenishT -= dt;
    // A bay being vacated counts as in play for a while, but not if that car is stuck.
    const available = this.bays.filter((b) => (!b.occupied && !b.blocked) || (b.leaving && this.traffic.now - b.leavingSince < 15)).length;
    if (available < this.level.freeBays && this.replenishT <= 0) {
      this.startLeaver(40, 220);
      this.replenishT = rand(3, 6);
    }
    if (this.level.leaverEvery <= 0) return;
    this.leaverT -= dt;
    if (this.leaverT > 0) return;
    this.leaverT = this.level.leaverEvery * rand(0.7, 1.3);
    // Keep it scarce: never more than 3 spots in play (2 on the 1-bay level).
    if (available < Math.min(3, this.level.freeBays + 1)) this.startLeaver(15, 90);
  }

  /** A parked car starts pulling out, preferably between `near` and `far` metres from the player. */
  private startLeaver(near: number, far: number) {
    const p = this.player;
    const cands = this.bays.filter((b) => b.parked && !b.aiAvoid && !b.leaving && b.reservedBy < 0);
    const inRange = cands.filter((b) => {
      const d = Math.hypot(b.x - p.x, b.z - p.z);
      return d > near && d < far;
    });
    const bay = inRange.length ? pick(inRange) : cands.length ? pick(cands) : null;
    if (!bay || !bay.parked) return;
    this.shoves.delete(bay);
    const pc = bay.parked;
    if (pc.mesh) disposeCarMesh(pc.mesh);
    this.parkedInst.remove(pc.instance);
    this.parkedInst.flush();
    this.physics.removeCollider(pc.colliderHandle);
    bay.parked = null; // still `occupied` until the car has pulled out
    bay.leaving = true;
    this.traffic.spawnLeaver(bay, pc.type, pc.color, pc.x, pc.z, pc.heading);
  }

  private updateNearestFree() {
    let best: Bay | null = null;
    let bestD = Infinity;
    let free = 0;
    const p = this.player;
    for (const b of this.bays) {
      if (b.occupied) continue;
      free++;
      if (b.blocked) continue;
      const d = Math.hypot(b.x - p.x, b.z - p.z);
      if (d < bestD) { bestD = d; best = b; }
    }
    this.nearestFree = best;
    this.freeCount = free;
  }

  // ---------------------------------------------------------------- scoring

  private win(bay: Bay, angleErr: number, lateral: number, reversedIn: boolean) {
    bay.occupied = true;
    const acc = clamp(1 - (angleErr / PARK_MAX_ANGLE) * 0.5 - (lateral / 0.45) * 0.5, 0, 1);
    const lines = [
      { label: 'Parked!', value: 500 },
      { label: `Time ${fmtTime(this.elapsed)} (faster = more)`, value: timeBonus(this.elapsed) },
      { label: `Alignment ${Math.round(acc * 100)}%`, value: Math.round(acc * 300) },
    ];
    if (reversedIn) lines.push({ label: 'Reverse-parking pro', value: 150 });
    if (bay.parallel) lines.push({ label: 'Parallel-parking pro', value: 150 });
    if (this.stats.scratches) lines.push({ label: `Scratches × ${this.stats.scratches}`, value: -40 * this.stats.scratches });
    if (this.stats.bumped) lines.push({ label: `Pedestrians bumped × ${this.stats.bumped}`, value: -100 * this.stats.bumped });
    if (this.stats.sentBack) lines.push({ label: `Wrong-way drivers sent back × ${this.stats.sentBack}`, value: 100 * this.stats.sentBack });
    if (this.stats.shooed) lines.push({ label: `Bay savers shooed × ${this.stats.shooed}`, value: 50 * this.stats.shooed });
    if (this.stats.dpMoved) lines.push({ label: `Double-parkers honked away × ${this.stats.dpMoved}`, value: 30 * this.stats.dpMoved });
    if (this.stats.stress >= 1) lines.push({ label: 'Honker stress', value: -Math.round(this.stats.stress * 2) });
    const total = Math.max(0, lines.reduce((a, l) => a + l.value, 0));
    const stars = total >= 1150 ? 3 : total >= 850 ? 2 : 1;
    const title = `${reversedIn || bay.parallel ? 'Parked like a pro' : 'Parked'} in ${fmtTime(this.elapsed)}!`;
    this.finish({ win: true, title, reason: `${bay.street}, bay ${bay.id + 1}`, total, stars, lines });
  }

  private endRound(title: string, reason: string) {
    this.finish({ win: false, title, reason, total: 0, stars: 0, lines: [] });
  }

  private finish(r: Omit<ResultInfo, 'best' | 'newBest' | 'time' | 'bestTime' | 'newBestTime'>) {
    const id = this.level.id;
    let best = bestScore(id);
    const newBest = r.win && r.total > best;
    if (newBest) {
      best = r.total;
      try {
        localStorage.setItem(saveKey('best', id), String(r.total));
        localStorage.setItem(saveKey('stars', id), String(Math.max(r.stars, bestStars(id))));
      } catch { /* storage unavailable */ }
    }
    const time = r.win ? this.elapsed : 0;
    let bt = bestTime(id);
    const newBestTime = r.win && !this.infiniteTime && (bt === 0 || time < bt);
    if (newBestTime) {
      bt = time;
      try { localStorage.setItem(saveKey('time', id), time.toFixed(2)); } catch { /* ignore */ }
    }
    this.result = { ...r, best, newBest, time, bestTime: bt, newBestTime };
    this.events.sound(r.win ? 'success' : 'fail');
    this.setState('result');
  }

  // ---------------------------------------------------------------- traffic hooks

  private near(x: number, z: number, d: number) {
    return Math.hypot(this.player.x - x, this.player.z - z) < d;
  }

  private onHorn(car: AICar, duration: number, pitch: number) {
    this.events.horn(car.x, car.z, duration, pitch);
    this.peds.honk(car.x, car.z, car.heading, false);
    if (this.state !== 'playing') return;
    // The driver says something too, in a bubble over their car.
    if (car.tailing) {
      if (car.sayCd <= 0 && chance(TALK.tailgater)) this.traffic.say(car, pick(HONKER_LINES), 'angry', 2.2);
      return;
    }
    if (car.sayCd > 0 || !this.near(car.x, car.z, 60) || !chance(TALK.driverHonk)) return;
    const b = car.blockedBy;
    const lines = car.role === 'wrongway' ? WRONGWAY_HONK_LINES
      : b === 0 ? BLOCKED_LINES
      : b <= PED_ID_BASE ? PED_HONK_LINES
      : b <= -100 ? (this.dpObstacles.some((o) => o.id === b) ? DP_LINES : BLOCKED_LINES) // (a double-parker, or a jam)
      : null;
    if (lines) this.traffic.say(car, pick(lines), 'angry');
  }

  private onStolen(bay: Bay, car: AICar) {
    if (this.state !== 'playing') return;
    if (car.type.bike && car.chopFor < 0) {
      if (this.near(bay.x, bay.z, 60) || bay === this.nearestFree) {
        this.events.popup('A motorbike took the bay! 😤', 'bad', true);
        this.events.sound('stolen');
        this.traffic.say(car, pick(BIKE_STOLEN_LINES), 'angry', 3);
      }
      return;
    }
    if (car.chopFor >= 0) {
      if (this.near(bay.x, bay.z, 60) || bay === this.nearestFree) {
        this.events.popup('Their friend got the bay! 😤', 'bad', true);
        this.events.sound('stolen');
        this.traffic.say(car, pick(FRIEND_PARKED_LINES), 'angry', 3);
      }
      return;
    }
    if (this.near(bay.x, bay.z, 45) || bay === this.nearestFree) {
      this.events.popup('Bay stolen! 😤', 'bad', true);
      this.events.sound('stolen');
      this.traffic.say(car, pick(STOLEN_LINES), 'angry', 3);
    }
  }

  private onHunting(bay: Bay, car: AICar) {
    if (car.chopFor >= 0) {
      // A bay saver's friend is turning in: they step aside and wave it in.
      this.savers.friendCommitted(bay, car);
      if (this.state === 'playing' && this.near(bay.x, bay.z, 60)) this.events.popup('🚗 Their friend is swinging into the bay! Quick!', 'warn');
      return;
    }
    if (this.state !== 'playing' || this.huntWarnCd > 0) return;
    if (bay === this.nearestFree || this.near(bay.x, bay.z, 40)) {
      this.events.popup(bay.leaving ? '⚠ A snatcher is waiting to chop that bay!' : '⚠ Snatcher going for that bay! Hurry!', 'warn');
      this.huntWarnCd = 4;
    }
  }

  private onAborted(bay: Bay, car: AICar) {
    if (car.chopFor >= 0) {
      if (this.state === 'playing' && this.near(bay.x, bay.z, 30)) {
        this.events.popup('Ha! You got there before their friend', 'good');
        this.traffic.say(car, pick(FOILED_LINES), 'angry');
      }
      return;
    }
    if (this.state === 'playing' && this.near(bay.x, bay.z, 20)) {
      this.events.popup('Ha! You blocked the thief', 'good');
      this.traffic.say(car, pick(FOILED_LINES), 'angry');
    }
  }

  /** A car pulled out of a bay: now and then someone steps into it to save it. */
  private onBayFreed(bay: Bay) {
    if ((this.state !== 'playing' && this.state !== 'countdown') || this.savers.list.length >= MAX_SAVERS) return;
    if (!chance(this.level.savers)) return;
    this.savers.add(bay, false);
  }

  private onSaverSpotted(sv: Saver) {
    if (this.state !== 'playing') return;
    this.events.popup(sv.mood === 'friend'
      ? '🙋 Someone is saving that bay for a friend\'s car. Honk (H)!'
      : '🙋 Someone is standing in that bay, saving it. Honk (H) to shoo them!', 'warn');
  }

  private onSaverFriendComing(sv: Saver) {
    if (this.state === 'playing' && this.near(sv.bay.x, sv.bay.z, 160)) this.events.popup('🚗 Their friend is on the way to take the bay! Beat them to it!', 'warn');
  }

  private onSaverLeft(sv: Saver, why: SaverExit) {
    if (why === 'shooed') this.stats.shooed++;
    if (this.state !== 'playing' || !this.near(sv.bay.x, sv.bay.z, 60)) return;
    if (why === 'shooed') this.events.popup('👋 Shooed them off: the bay is free!  +50', 'good');
    else if (why === 'gaveUp' || why === 'friendFailed') this.events.popup('The bay saver gave up and walked off', 'info');
  }

  private onWrongWayEntered(car: AICar, street: string) {
    if (this.state === 'playing' && this.near(car.x, car.z, 90)) {
      this.events.popup(car.type.bike ? `⚠ Motorbike riding against the traffic on ${street}! Block it + honk (H)` : `⚠ Wrong-way driver on ${street}! Block it + honk (H)`, 'warn', true);
    }
  }

  private onWrongWayRetreat(car: AICar, byPlayer: boolean) {
    if (this.state !== 'playing') return;
    // (A driver reverses out; a rider turns round.)
    const lines = car.type.bike ? BIKE_UTURN_LINES : RETREAT_LINES;
    if (byPlayer) {
      this.stats.sentBack++;
      this.events.popup(car.type.bike ? 'Lawan arus rider made a U-turn!  +100' : 'Lawan arus driver backed off!  +100', 'good', true);
      this.events.sound('freed');
      this.traffic.say(car, pick(lines), 'sorry', 3);
    } else if (this.near(car.x, car.z, 50)) {
      this.traffic.say(car, pick(lines), 'sorry', 3);
    }
  }

  private onLeaving(bay: Bay) {
    if (this.state === 'playing' && this.near(bay.x, bay.z, 70)) {
      this.events.popup('A car is leaving. Chop the bay!', 'info');
      this.events.sound('freed');
    }
  }

  // ---------------------------------------------------------------- visuals

  /** Everyone talking right now (pedestrians, drivers, you), for the speech bubbles. */
  speakers(alpha: number): Speaker[] {
    const out = this.speakerList;
    out.length = 0;
    for (const p of this.peds.peds) {
      if (!p.bubble) continue;
      out.push({
        key: `p${p.id}`, x: p.px + (p.x - p.px) * alpha, y: p.py + (p.y - p.py) * alpha + 1.95 * p.look.height, z: p.pz + (p.z - p.pz) * alpha,
        // (Someone saving a bay is talking to you: if they're off-screen, the bubble sits at the edge.)
        text: p.bubble, kind: p.bubbleKind === 'sorry' ? 'sorry' : 'angry', life: p.bubbleT, pin: p.state === 'save',
      });
    }
    for (const c of this.traffic.cars) {
      if (!c.bubble) continue;
      out.push({
        key: `c${c.id}`, x: c.px + (c.x - c.px) * alpha, y: carHeight(c.type) + 0.3, z: c.pz + (c.z - c.pz) * alpha,
        text: c.bubble, kind: c.bubbleKind, life: c.bubbleT, pin: true,
      });
    }
    this.jams.speakers(out);
    // (A double-parker's driver shouting back from the shop.)
    for (const dp of this.doubleParkers) {
      if (dp.bubble) out.push({ key: `dp${dp.obstacle.id}`, x: dp.obstacle.x, y: carHeight(dp.type) + 0.3, z: dp.obstacle.z, text: dp.bubble, kind: 'angry', life: dp.bubbleT, pin: true });
    }
    if (this.playerBubble) {
      const o = this.player.object.position;
      out.push({ key: 'me', x: o.x, y: o.y + 1.15, z: o.z, text: this.playerBubble, kind: 'player', life: this.playerBubbleT, pin: true });
    }
    return out;
  }

  /** After dark: every vehicle of the game with its lights on (for the glow, and the light they throw on the road). */
  lamps(n: NightLights) {
    const v = this.lampV;
    const put = (mesh: CarMesh, braking: boolean, head: boolean | number, pool: boolean) => {
      mesh.root.updateMatrix();
      v.m = mesh.root.matrix;
      v.spots = mesh.spots;
      v.length = mesh.type.length;
      v.bike = !!mesh.type.bike;
      v.braking = braking;
      v.head = head;
      v.pool = pool;
      n.vehicle(v);
    };
    // You: real headlights (so no pool), and your tail lamps.
    const p = this.player;
    p.object.updateMatrix();
    p.mesh.root.updateMatrix();
    v.m = this.lampM.multiplyMatrices(p.object.matrix, p.mesh.root.matrix);
    v.spots = p.mesh.spots;
    v.length = p.type.length;
    v.bike = false;
    v.braking = p.braking;
    v.head = p.mesh.mat.u.uLampA.value.x / HEAD_ON;
    v.pool = false;
    n.vehicle(v);
    // (The glow follows the lamps: a driver flashing at you flashes.)
    for (const c of this.traffic.cars) if (c.state !== 'parked') put(c.mesh, c.braking, c.mesh.mat.u.uLampA.value.x / HEAD_ON, true);
    // Stopped in the lane with the hazards and parking lights on.
    for (const dp of this.doubleParkers) if (!dp.type.bike) put(dp.mesh, false, false, false);
    for (const jam of this.jams.active) for (const b of jam.blockers) put(b.mesh, false, false, false);
  }
  private lampV: LampVehicle = { m: new THREE.Matrix4(), spots: { head: [], tail: [] }, length: 0 };
  private lampM = new THREE.Matrix4();

  syncVisuals(alpha: number, time: number) {
    this.player.syncVisual(alpha, time);
    const px = this.player.x, pz = this.player.z;
    this.traffic.syncVisuals(alpha, time, px, pz);
    this.pedInst.sync(this.peds.peds, alpha, time);
    this.jams.syncVisuals(time);
    const blink = Math.floor(time * 2.6) % 2 === 0;
    // (Double-parked cars have their hazards on, and after dark their parking lights; a parked motorbike just sits there.)
    for (const dp of this.doubleParkers) {
      setLights(dp.mesh, { head: 0, off: dp.type.bike, left: blink && !dp.type.bike, right: blink && !dp.type.bike });
      setCarDetail(dp.mesh, dp.obstacle.x - px, dp.obstacle.z - pz);
    }
    for (const jam of this.jams.active) for (const b of jam.blockers) setCarDetail(b.mesh, b.obstacle.x - px, b.obstacle.z - pz);
    for (const b of this.bays) if (b.parked?.mesh) setCarDetail(b.parked.mesh, b.parked.x - px, b.parked.z - pz);
    // The parked cars near you are drawn as models, the rest as boxes.
    this.parkedInst.update(px, pz);
  }
}

/** Saved records are per map and level (Sri Petaling keeps its keys from before there were maps: spp-best-1...). */
const saveKey = (what: 'best' | 'stars' | 'time', levelId: number, map: MapDef = MAP_DEF) => `spp-${what}-${map.saveKey}${levelId}`;
const loadNum = (key: string) => {
  try { return Number(localStorage.getItem(key) ?? 0) || 0; } catch { return 0; }
};

export function bestStars(levelId: number, map: MapDef = MAP_DEF): number {
  return loadNum(saveKey('stars', levelId, map));
}

/** Fastest park on a level in seconds (0 = never parked). */
export function bestTime(levelId: number, map: MapDef = MAP_DEF): number {
  return loadNum(saveKey('time', levelId, map));
}

export function bestScore(levelId: number, map: MapDef = MAP_DEF): number {
  return loadNum(saveKey('best', levelId, map));
}
