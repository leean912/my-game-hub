import * as THREE from 'three';
import { chance, clamp, pick, rand } from '../core/math.ts';
import {
  BOOTHS, BOOTH_W, FINISH_S, START_PLAZA_S, X_EMERGENCY_MID, X_IN, X_MEDIAN_RAIL, X_MOTO, X_OUT, edgeAt, frameAt, laneOf,
  laneX, plazaAt, realKm, sAtKm, worldAt, KM_FINISH,
} from '../route/route.ts';
import { PlayerBike, bikeTuning, NO_CONTROLS, type BikeControls } from '../vehicle/playerBike.ts';
import { BIKES, type BikeSpec } from '../vehicle/bikes.ts';
import { addDent, detachMirror } from '../vehicle/carMesh.ts';
import { mirrorAt } from '../vehicle/vehicleGeo.ts';
import { FAST_LANE, Traffic, type PlayerObstacle, type Veh } from '../ai/traffic.ts';
import { streetLight } from '../world/streetLights.ts';
import { Hazards, type Shelter } from './hazards.ts';
import { LEVELS, type LevelDef } from './levels.ts';
import {
  BIKER_LINES, CANCEL_LINES, CUT_IN_LINES, HOGGER_LINES, KICKED_LINES, LORRY_LINES, MIRROR_LINES, PLAYER_CRASH_LINES, PLAYER_ESCAPE_LINES,
  PLAYER_KICK_LINES, PLAYER_MIRROR_LINES, PLAYER_SHOUT_LINES, RAGE_LINES, SCRAPED_LINES, SHELTER_LINES, SHELTER_SHOUT_BACK,
  SHOUT_BACK_LINES, SHOUT_BACK_MEEK, TALK,
} from './lines.ts';

// The rules of Rempit Run. Everything the game rewards is something you
// should never do on a real road (that's the joke):
//
//  1. A car signals to move into your lane: flash (F) and honk (H) it and it
//     gives up. Flash +100, honk +100, both within 2 s: +200 more.
//  2. Lane splitting between two vehicles: points per metre you gain on them,
//     x2 for a gap under 1 m ("Ngam-ngam"), x3 under 0.5 m, x2 again past a lorry.
//  3. Knock a side mirror off (clip it with your handlebar, or kick it): +250.
//  4. Shout at someone (Space): +50 (less each time at the same car).
//  5. Speed: points per metre, x1.5 over 110 km/h, x2 over 130, x3 over 160.
//  6. Kick a car (Q / E): +150. Lorries just bounce you off.
//  7. Don't fall off: knocks cost balance; at 0, or hitting something hard,
//     you're off. 3 lives.
//
// Every stunt raises the combo multiplier (up to x8) for 4.5 s. Crashing, or
// crawling under 60 km/h for 5 s, ends it. Annoy a driver enough and they rage:
// get 150 m clear for +500. Finish at the Sungai Besi toll plaza.

export type GameState = 'menu' | 'countdown' | 'playing' | 'paused' | 'result';
export type PopupKind = 'good' | 'bad' | 'info' | 'warn';
export type SoundName = 'crash' | 'count' | 'go' | 'success' | 'fail' | 'kick' | 'mirror' | 'scrape' | 'thud' | 'cone' | 'bounce' | 'combo' | 'whoosh';
export type VoiceKind = 'angry' | 'sorry' | 'yelp';

/** A line said out loud in a recorded voice: f1/f2 women, m1/m2 men, p = you. */
export interface Talker {
  text: string;
  voice: 'f1' | 'f2' | 'm1' | 'm2' | 'p';
  rate: number;
  muffled?: boolean;
}

export interface GameEvents {
  popup(text: string, kind: PopupKind, big?: boolean): void;
  /** Points scored (shown floating up from the bike). */
  score(points: number, label: string): void;
  sound(name: SoundName, intensity?: number): void;
  horn(x: number, z: number, duration: number, pitch: number): void;
  voice(kind: VoiceKind, x: number, z: number, pitch: number, talk?: Talker): void;
  stateChanged(state: GameState): void;
}

/** Someone saying something right now, for the speech-bubble layer. */
export interface Speaker {
  key: string;
  x: number;
  y: number;
  z: number;
  text: string;
  kind: 'angry' | 'sorry' | 'player';
  life: number;
  pin: boolean;
}

export interface ResultInfo {
  win: boolean;
  title: string;
  reason: string;
  total: number;
  stars: number;
  /** Where the points came from. */
  lines: { label: string; value: number }[];
  /** The damage you did, for the sarcastic summary. */
  facts: { label: string; value: string }[];
  claim: number;
  best: number;
  newBest: boolean;
}

/** m:ss */
export function fmtTime(t: number) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t - m * 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

const COMBO_TIME = 4.5;
const COMBO_MAX = 8;
const COMBO_TIERS: [number, string][] = [[2, 'Kaw!'], [4, 'Kaw-kaw!'], [6, 'Gila!'], [8, 'REMPIT LEGEND!']];
/** Speed multiplier for the distance points (before the bike's cap). */
export function speedMult(kmh: number) {
  return kmh < 60 ? 0 : kmh < 90 ? 0.5 : kmh < 110 ? 1 : kmh < 130 ? 1.5 : kmh < 160 ? 2 : 3;
}
const SPEED_TIER_NAMES: Record<number, string> = { 1.5: 'Over limit! Points ×1.5', 2: 'Laju gila! Points ×2', 3: 'Terbang rendah! Points ×3' };
/** Stars by score: a 3-star run scores this much. */
const STAR_SCORES = [6000, 14000, 25000];
const SIGNAL_WINDOW = 2.2;

/** Points per category, for the result screen. */
interface Tally { speed: number; signal: number; split: number; mirror: number; kick: number; shout: number; nearMiss: number; escape: number; cones: number; clean: number; finish: number }
const emptyTally = (): Tally => ({ speed: 0, signal: 0, split: 0, mirror: 0, kick: 0, shout: 0, nearMiss: 0, escape: 0, cones: 0, clean: 0, finish: 0 });

export interface Stats {
  mirrors: number;
  kicks: number;
  flashHon: number;
  shouts: number;
  splitM: number;
  nearMisses: number;
  raged: number;
  escapes: number;
  cones: number;
  crashes: number;
  topKmh: number;
}
const emptyStats = (): Stats => ({ mirrors: 0, kicks: 0, flashHon: 0, shouts: 0, splitM: 0, nearMisses: 0, raged: 0, escapes: 0, cones: 0, crashes: 0, topKmh: 0 });

interface Flyer { obj: THREE.Object3D; vel: THREE.Vector3; spin: THREE.Vector3; ground: number; life: number }

function voiceOf(id: number): Talker['voice'] {
  return id % 3 === 0 ? (id % 2 ? 'f1' : 'f2') : id % 2 ? 'm1' : 'm2';
}

export class Game {
  readonly scene: THREE.Scene | null;
  readonly events: GameEvents;
  readonly player: PlayerBike;
  readonly traffic: Traffic;
  readonly hazards: Hazards;
  state: GameState = 'menu';
  level: LevelDef = LEVELS[0];
  levelIndex = 0;
  bike: BikeSpec = BIKES[0];
  countdown = 0;
  /** Seconds riding this run. */
  elapsed = 0;
  /** Game clock (never stops except when paused). */
  time = 0;
  score = 0;
  lives = 3;
  combo = { mult: 1, timer: 0, best: 1 };
  tally = emptyTally();
  stats = emptyStats();
  result: ResultInfo | null = null;
  /** Rain where you are, 0..1. */
  rain = 0;
  /** Lane splitting right now: the multiplier and its name ("" = not splitting). */
  split = { active: false, mult: 1, label: '', run: 0, metres: 0, quiet: 0 };
  /** The car you could flash and honk right now (for the HUD prompt). */
  signalTarget: Veh | null = null;
  /** Invincible (debug panel). */
  godMode = false;
  /** Shown over your head. */
  private playerBubble: { text: string; life: number } | null = null;
  private lastPlayerTalk = -9;
  private lastShout = -9;
  private flyers: Flyer[] = [];
  private pending: { at: number; fn: () => void }[] = [];
  private speedTier = 0;
  private slowT = 0;
  private cleanKm = 0;
  private nextKmS = 0;
  private directorT = 6;
  private lastCutInPopup = -9;
  private onGravel = false;
  private flashT = 0;
  private speedAcc = 0;
  private obstacle: PlayerObstacle = { s: 0, x: 0, v: 0, w: 0.6, len: 1.9, riding: true };
  private v3 = new THREE.Vector3();
  private p = { x: 0, y: 0, z: 0 };
  private f = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };

  constructor(scene: THREE.Scene | null, events: GameEvents) {
    this.scene = scene;
    this.events = events;
    this.player = new PlayerBike(scene);
    this.hazards = new Hazards(scene);
    this.traffic = new Traffic(scene, {
      honk: (v, dur) => {
        const p = worldAt(v.s, v.x, this.p);
        this.events.horn(p.x, p.z, dur, v.heavy ? 0.7 : v.isBike ? 1.5 : 0.95 + (v.id % 5) * 0.05);
      },
      say: (v, text, kind) => this.voiceFor(v, text, kind),
      rageOver: (v, escaped) => {
        if (!escaped || this.state !== 'playing') return;
        this.stats.escapes++;
        this.addPoints(500, 'Lepas! Escaped', 'escape');
        this.playerSay(pick(PLAYER_ESCAPE_LINES));
        void v;
      },
      noSignalCutIn: () => {
        if (this.state !== 'playing' || this.time - this.lastCutInPopup < 4) return;
        this.lastCutInPopup = this.time;
        this.events.popup('Signal mana?! No signal, cutting in!', 'warn');
      },
    });
    this.traffic.closedLane = (s) => this.hazards.closedLane(s);
  }

  /** Where it rains along the road for this level (0..1). */
  rainAt(s: number) {
    const L = this.level;
    if (L.rain === 'all') return 1;
    if (L.rain === 'none') return 0;
    const a = sAtKm(L.rainKm[0]), b = sAtKm(L.rainKm[1]);
    const ramp = 150;
    return clamp(Math.min((s - a) / ramp + 1, (b - s) / ramp + 1), 0, 1);
  }

  /** Start a new run (play = false: the street scene behind the menu). */
  loadRun(levelIndex: number, bike: BikeSpec, play: boolean) {
    this.levelIndex = levelIndex;
    this.level = LEVELS[levelIndex];
    this.bike = bike;
    this.player.setSpec(bike);
    this.player.place(START_PLAZA_S + 4, X_MOTO, 0);
    this.player.invuln = 0;
    this.score = 0;
    this.lives = 3;
    this.combo = { mult: 1, timer: 0, best: 1 };
    this.tally = emptyTally();
    this.stats = emptyStats();
    this.result = null;
    this.elapsed = 0;
    this.split = { active: false, mult: 1, label: '', run: 0, metres: 0, quiet: 0 };
    this.signalTarget = null;
    this.playerBubble = null;
    this.speedTier = 0;
    this.slowT = 0;
    this.cleanKm = 0;
    this.nextKmS = this.player.s + 200;
    this.directorT = 5;
    this.speedAcc = 0;
    this.pending = [];
    for (const f of this.flyers) f.obj.removeFromParent();
    this.flyers = [];
    this.rain = this.rainAt(this.player.s);
    this.hazards.generate(this.level, (s) => this.rainAt(s));
    this.traffic.reset(this.level, this.playerObstacle(), this.level.timeOfDay === 'night');
    this.hazards.update(this.player.s, 0);
    this.setState(play ? 'countdown' : 'menu');
    this.countdown = 3;
  }

  /** Move the bike down the road (debug, tests): traffic is laid out afresh around it. */
  jumpTo(s: number, x: number, v: number) {
    this.player.place(s, x, v);
    this.nextKmS = s + 200;
    this.traffic.reset(this.level, this.playerObstacle(), this.level.timeOfDay === 'night');
    this.hazards.update(s, this.time);
  }

  private setState(s: GameState) {
    this.state = s;
    this.events.stateChanged(s);
  }

  pause() { if (this.state === 'playing' || this.state === 'countdown') this.setState('paused'); }
  resume() { if (this.state === 'paused') this.setState(this.countdown > 0 ? 'countdown' : 'playing'); }

  private playerObstacle(): PlayerObstacle {
    const o = this.obstacle, p = this.player;
    o.s = p.s; o.x = p.x; o.v = p.v; o.w = p.spec.width; o.len = p.spec.length;
    o.riding = p.state === 'riding' && this.state !== 'menu';
    return o;
  }

  // ---------------------------------------------------------------- the step

  fixedUpdate(dt: number, controls: BikeControls) {
    if (this.state === 'paused') return;
    this.time += dt;
    const p = this.player;
    if (this.state === 'countdown') {
      const before = Math.ceil(this.countdown);
      this.countdown -= dt;
      if (Math.ceil(this.countdown) !== before && this.countdown > 0) this.events.sound('count');
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.events.sound('go');
        this.setState('playing');
      }
    }
    const playing = this.state === 'playing';
    // In the rain and on gravel the tyres grip less.
    this.rain += (this.rainAt(p.s) - this.rain) * Math.min(1, dt * 0.8);
    p.grip = (1 - this.rain * 0.38) * (this.onGravel ? 0.35 : 1);
    p.update(dt, playing ? controls : NO_CONTROLS);
    this.flashT = Math.max(0, this.flashT - dt);

    if (playing) {
      this.elapsed += dt;
      if (p.state === 'riding') {
        this.edges();
        if (!this.godMode) this.traffic.cars.forEach((c) => this.contact(c));
        this.roadThings(dt);
        this.mirrorsAndPasses();
        this.resolveKick();
        this.scoreSpeed(dt);
        this.scoreSplit(dt);
        this.signalWindows();
        this.director(dt);
        this.combos(dt);
        this.stats.topKmh = Math.max(this.stats.topKmh, p.kmh);
        if (p.balance <= 0) this.crash('Hilang imbangan! Lost your balance');
      } else if (p.state === 'down' && p.downT > bikeTuning.downTime) this.getUp();
      if (p.state === 'riding' && p.s >= FINISH_S) this.finish();
    }
    this.traffic.update(dt, this.playerObstacle());
    this.hazards.update(p.s, this.time);
    this.updateFlyers(dt);
    this.updateShelters(dt);
    if (this.playerBubble && (this.playerBubble.life -= dt) <= 0) this.playerBubble = null;
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.pending[i].at <= this.time) {
        const job = this.pending[i];
        this.pending.splice(i, 1);
        job.fn();
      }
    }
  }

  private later(delay: number, fn: () => void) {
    this.pending.push({ at: this.time + delay, fn });
  }

  // ------------------------------------------------------------ collisions

  /** The guardrails: scrape along them, or hit one hard and you're off. */
  private edges() {
    const p = this.player;
    const hw = p.spec.width / 2;
    const inner = X_MEDIAN_RAIL + 0.15 + hw;
    const outer = edgeAt(p.s) + 0.55 - hw;
    let side = 0;
    if (p.x < inner) { side = -1; p.x = inner; }
    else if (p.x > outer) { side = 1; p.x = outer; }
    if (side) {
      // How hard you hit it. Leaving a plaza the rail sweeps in as the road narrows,
      // so riding straight on runs you into it.
      const edgeV = side > 0 ? (edgeAt(p.s + 1) - edgeAt(p.s)) * p.v : 0;
      const impact = Math.max(0, side * (p.vx - edgeV));
      if (impact > 3.4) { this.crash('Cium penghadang! Into the guardrail'); return; }
      // Deflected: you end up running along it, bounced off a little if you hit it hard.
      p.vx = edgeV - side * (impact > 1 ? Math.min(1.2, impact * 0.3) : 0);
      if (impact > 0.6) {
        p.jolt(impact * 9);
        p.v *= 0.985;
        this.events.sound('scrape', 0.5 + impact * 0.15);
      }
    }
    // Toll booth islands at the plazas.
    if (plazaAt(p.s) > 0.95) {
      for (const booth of [START_PLAZA_S, FINISH_S]) {
        if (Math.abs(p.s - booth) > 4.5) continue;
        for (let j = 0; j <= BOOTHS; j++) {
          const ix = X_IN + 1 + BOOTH_W * j;
          if (Math.abs(p.x - ix) < 0.75 + hw) {
            if (p.v > 7) { this.crash('Langgar pondok tol! Hit the toll booth'); return; }
            p.v = 0;
            p.x = ix + Math.sign(p.x - ix || 1) * (0.76 + hw);
            p.jolt(15);
          }
        }
      }
    }
  }

  /** Bumping into traffic: a scrape along the side, or into the back of something. */
  private contact(c: Veh) {
    const p = this.player;
    if (p.invuln > 0 || p.state !== 'riding') return;
    const ds = p.s - c.s, dx = p.x - c.x;
    const hl = (p.spec.length + c.len) / 2, hw = (p.spec.width + c.w) / 2;
    if (Math.abs(ds) >= hl || Math.abs(dx) >= hw) return;
    const penS = hl - Math.abs(ds), penX = hw - Math.abs(dx);
    const side = Math.sign(dx) || 1;
    if (penX < penS * 0.8 || Math.abs(ds) < c.len / 2 - 0.4) {
      // Alongside: scrape.
      const rel = Math.abs(p.vx - c.vx);
      if (rel > (c.raging ? 3 : 4.2) || c.heavy && rel > 3.4) {
        this.crash(c.raging ? 'Kena himpit! Boxed in by a raging driver' : 'Bergesel! Sideswiped');
        return;
      }
      p.x += side * (penX + 0.04);
      p.vx = side * Math.max(1.1, rel * 0.5);
      c.swerveV -= side * 1.2;
      p.jolt(24 + rel * 6);
      this.events.sound('scrape', 0.8);
      if (!c.isBike && c.talkCd <= 0 && chance(0.6)) this.carSay(c, pick(SCRAPED_LINES), 'angry');
      this.anger(c, 0.3);
    } else if (ds < 0) {
      // Into the back of it.
      const closing = p.v - c.v;
      if (closing > 4.5) {
        this.crash(c.heavy ? 'Cium bontot lori! Into the back of a lorry' : 'Cium bontot! Into the back of a car');
        return;
      }
      p.s = c.s - hl - 0.02;
      p.v = Math.max(0, c.v - 1);
      p.jolt(16 + closing * 5);
      this.events.sound('thud', 0.6);
    } else {
      // It ran into you.
      const closing = c.v - p.v;
      if (closing > 5) { this.crash('Kena sondol! Rammed from behind'); return; }
      p.v = c.v + 0.5;
      c.v = Math.max(0, p.v - 1.5);
      p.jolt(18);
      this.events.sound('thud', 0.5);
    }
  }

  /** Tyre strips, potholes, gravel, cones, the works, and the bikes parked under the flyovers. */
  private roadThings(dt: number) {
    const p = this.player;
    const k = clamp(p.v / 30, 0.3, 1.8);
    this.onGravel = false;
    for (const h of this.hazards.list) {
      if (Math.abs(h.s - p.s) > h.hl + 1 || Math.abs(h.x - p.x) > h.hw + p.spec.width / 2) continue;
      if (h.kind === 'gravel') {
        this.onGravel = true;
        p.jolt(16 * k * dt * 3);
        if (!h.hit) { h.hit = true; this.events.popup('Batu kerikil! Gravel: no grip', 'warn'); }
        continue;
      }
      if (h.hit) continue;
      h.hit = true;
      if (h.kind === 'debris') {
        p.jolt(30 * k);
        this.events.popup('Tayar celup! Lorry tyre strip', 'warn');
        this.events.sound('thud', 0.9);
      } else {
        p.jolt(20 * k);
        this.events.popup('Lubang! Pothole', 'warn');
        this.events.sound('thud', 0.6);
      }
    }
    for (const w of this.hazards.works) {
      if (p.s < w.s0 - 2 || p.s > w.s1 + 2) continue;
      for (const c of w.cones) {
        if (c.down || Math.abs(c.s - p.s) > 0.8 || Math.abs(c.x - p.x) > p.spec.width / 2 + 0.2) continue;
        const mesh = this.hazards.knockCone(c);
        if (mesh) this.fling(mesh, p.v * 0.7, (c.x > p.x ? 1 : -1) * rand(1, 3), rand(2, 4), worldAt(c.s, c.x, this.p).y, 4);
        this.stats.cones++;
        p.jolt(6);
        this.events.sound('cone');
        this.addPoints(10, 'Kon terbang!', 'cones');
      }
      for (const b of w.blocks) {
        if (Math.abs(b.s - p.s) < b.hl + p.spec.length / 2 && Math.abs(b.x - p.x) < b.hw + p.spec.width / 2) {
          if (p.v > 6) { this.crash('Masuk kawasan kerja! Into the road works'); return; }
          p.v = 0;
          p.s = b.s - b.hl - p.spec.length / 2 - 0.05;
        }
      }
    }
    for (const sh of this.hazards.shelters) {
      if (Math.abs(sh.s - p.s) > 9) continue;
      for (const b of sh.bikes) {
        const d = Math.hypot((b.s - p.s) * 0.8, b.x - p.x);
        if (d < 0.7 + p.spec.width / 2) {
          if (p.v > 9) { this.crash('Langgar motor orang berteduh! Hit a parked bike'); return; }
          p.v *= 0.5;
          p.x += Math.sign(p.x - b.x || -1) * 0.2;
          p.jolt(25);
        }
      }
    }
  }

  /** Mirrors your handlebar clips as you pass, and near misses. */
  private mirrorsAndPasses() {
    const p = this.player;
    const bar = p.s + 0.55;
    for (const c of this.traffic.cars) {
      const ds = p.s - c.s;
      if (Math.abs(ds) > c.len / 2 + 3) { if (ds < 0) c.nearMissed = false; continue; }
      const gap = Math.abs(p.x - c.x) - (c.w + p.spec.width) / 2;
      // Near miss: you came past it fast and close.
      if (!c.nearMissed && ds > c.len / 2 && gap >= 0 && gap < 0.7 && p.v - c.v > 6) {
        c.nearMissed = true;
        this.stats.nearMisses++;
        this.addPoints(50, 'Nyaris! Near miss', 'nearMiss');
        this.events.sound('whoosh', clamp((p.v - c.v) / 25, 0.3, 1));
      }
      if (c.isBike) continue;
      const i = p.x > c.x ? 0 : 1;
      if (c.mirrorsGone[i]) continue;
      const mz = mirrorAt(c.type, i)[2];
      const side = Math.abs(p.x - c.x) - c.w / 2;
      if (Math.abs(bar - (c.s + mz)) < 0.35 + Math.abs(p.v - c.v) / 60 && side < p.spec.handlebar + 0.18 && side > p.spec.width / 2 - 0.08) {
        this.breakMirror(c, i, false);
      }
    }
  }

  private breakMirror(c: Veh, i: number, kicked: boolean) {
    const p = this.player;
    c.mirrorsGone[i] = true;
    const mesh = detachMirror(c.mesh, i);
    if (mesh) {
      this.scene?.add(mesh);
      this.fling(mesh, c.v - rand(2, 6), (i === 0 ? 1 : -1) * rand(1.5, 3.5), rand(2, 4), mesh.position.y - 1, 5);
    }
    this.stats.mirrors++;
    this.addPoints(250, kicked ? 'Sepak cermin! Mirror kicked off' : 'Cermin terbang! Mirror smashed', 'mirror');
    if (!kicked) p.jolt(14);
    this.events.sound('mirror');
    this.carSay(c, pick(MIRROR_LINES), 'angry', 0.25);
    if (chance(0.4)) this.playerSay(pick(PLAYER_MIRROR_LINES));
    this.anger(c, 0.7);
  }

  // ------------------------------------------------------------ your actions

  /** H: honk (called again every ~0.9 s while you hold it). */
  playerHonk() {
    if (this.state !== 'playing' || this.player.state !== 'riding') return;
    this.nudgeAhead('honk');
  }

  /** F: flash your headlights. */
  playerFlash() {
    if (this.state !== 'playing' || this.player.state !== 'riding') return;
    this.flashT = 0.45;
    this.nudgeAhead('flash');
  }

  get flashing() { return this.flashT > 0; }
  /** Your brake light: off the throttle and still rolling. */
  get playerBraking() { return this.player.throttle === 0 && this.player.v > 1; }

  /** Mark the cars ahead as flashed/honked at, and hurry a slow one in your lane out of the way. */
  private nudgeAhead(what: 'honk' | 'flash') {
    const p = this.player;
    for (const c of this.traffic.cars) {
      const d = c.s - p.s;
      if (d < -6 || d > 60) continue;
      if (what === 'honk') c.honkedAt = this.time;
      else c.flashedAt = this.time;
      if (!c.isBike && !c.raging) c.anger += 0.04;
      // A slow car right ahead of you in your lane might move over (it's polite, or scared).
      // A lane hogger won't: it taps its brakes at you, or answers back.
      const inPath = Math.abs(c.x - p.x) < (c.w + p.spec.width) / 2 + 0.2;
      if (inPath && d > 0 && d < 30 && c.style === 'hogger' && !c.raging) {
        if (chance(0.3)) c.brakeTapT = 0.7;
        if (c.talkCd <= 0 && chance(TALK.hogger)) this.carSay(c, pick(HOGGER_LINES), 'sorry', 0.4);
        continue;
      }
      if (inPath && d > 0 && d < 30 && !c.isBike && !c.raging && c.pendingLane < 0 && c.v < p.v + 2 && chance(0.45 - c.temper * 0.3)) {
        const to = c.lane > 0 ? c.lane - 1 : c.lane + 1;
        if (this.traffic.startLaneChange(c, to, true, this.playerObstacle())) {
          c.punished = true; // not a lane change you can punish, it's making way for you
          this.addPoints(50, 'Tepi! Tepi! Made way', 'signal');
        }
      }
    }
  }

  /** Space: into the superman, or back up. */
  playerSuperman() {
    if (this.state !== 'playing' || this.player.state !== 'riding') return;
    const before = this.player.superman;
    if (this.player.toggleSuperman() !== before) this.events.sound('whoosh', this.player.superman ? 0.6 : 0.3);
  }

  /** Q / E: kick left (+1) or right (-1). */
  playerKick(side: 1 | -1) {
    if (this.state !== 'playing') return;
    this.player.startKick(side);
  }

  /** The kick lands a moment after it starts. */
  private resolveKick() {
    const p = this.player;
    const k = p.kick;
    if (!k || k.resolved || k.t < 0.13) return;
    k.resolved = true;
    const side = k.side;
    const foot = p.s + 0.2;
    let best: Veh | null = null, bestGap = 9;
    for (const c of this.traffic.cars) {
      if ((c.x - p.x) * side <= 0) continue;
      const gap = Math.abs(c.x - p.x) - (c.w + p.spec.width) / 2;
      if (gap < -0.25 || gap > 1.05) continue;
      if (foot < c.s - c.len / 2 - 0.25 || foot > c.s + c.len / 2 + 0.25) continue;
      if (gap < bestGap) { bestGap = gap; best = c; }
    }
    if (!best) {
      // A shelter bike?
      for (const sh of this.hazards.shelters) {
        if (Math.abs(sh.s - p.s) > 6) continue;
        if (sh.bikes.some((b) => (b.x - p.x) * side > 0 && Math.abs(b.x - p.x) < 1.6 && Math.abs(b.s - foot) < 1.2)) {
          this.events.popup('Sesama rempit, jangan! Not a fellow rider', 'info');
          this.shelterSay(sh, pick(BIKER_LINES));
          return;
        }
      }
      p.jolt(4);
      return;
    }
    const c = best;
    if (c.isBike) {
      this.events.popup('Sesama rempit, jangan! Not a fellow rider', 'info');
      this.carSay(c, pick(BIKER_LINES), 'angry');
      return;
    }
    if (c.heavy) {
      p.vx = -side * 2.4;
      p.jolt(30);
      this.events.sound('bounce');
      this.events.popup('Tendang lori? Berani! Bounced off', 'warn');
      this.carSay(c, pick(LORRY_LINES), 'angry', 0.3);
      this.anger(c, 0.3);
      return;
    }
    const i = p.x > c.x ? 0 : 1;
    if (!c.mirrorsGone[i] && Math.abs(foot - (c.s + mirrorAt(c.type, i)[2])) < 0.8) {
      this.stats.kicks++;
      this.breakMirror(c, i, true);
      return;
    }
    // A dent in the door, and the car lurches away from you (some lurch back at you).
    addDent(c.mesh, i === 0 ? 1 : -1, clamp(foot - c.s, -c.len / 2 + 0.4, c.len / 2 - 0.4));
    c.swerveV += side * 2.6;
    if (chance(0.2 + c.temper * 0.4)) this.later(0.65, () => { if (!c.raging) c.swerveV -= side * 3.6; });
    this.stats.kicks++;
    this.addPoints(150, 'Tendang! Door kicked', 'kick');
    this.events.sound('kick');
    this.carSay(c, pick(KICKED_LINES), 'angry', 0.25);
    if (chance(0.35)) this.playerSay(pick(PLAYER_KICK_LINES));
    this.anger(c, 0.6);
  }

  /** Space: shout at whoever's nearest. */
  playerShout() {
    if (this.state !== 'playing' || this.player.state !== 'riding' || this.time - this.lastShout < 0.9) return;
    this.lastShout = this.time;
    const p = this.player;
    this.playerSay(pick(PLAYER_SHOUT_LINES), true);
    let best: Veh | null = null, bd = 13;
    for (const c of this.traffic.cars) {
      const d = Math.hypot(c.s - p.s, (c.x - p.x) * 1.5);
      if (d < bd) { bd = d; best = c; }
    }
    let shelter: Shelter | null = null;
    for (const sh of this.hazards.shelters) {
      const d = Math.hypot(sh.s - p.s, (X_EMERGENCY_MID - p.x) * 1.2);
      if (d < Math.min(bd, 16)) { bd = d; shelter = sh; best = null; }
    }
    if (shelter) {
      const sh = shelter;
      this.stats.shouts++;
      this.addPoints(Math.round(75 / (1 + sh.shouts++)), 'Jerit! Shouted at the shelterers', 'shout');
      this.later(0.8, () => this.shelterSay(sh, pick(SHELTER_SHOUT_BACK)));
      return;
    }
    if (!best) {
      this.events.popup('Jerit kat siapa? Nobody to shout at', 'info');
      return;
    }
    const c = best;
    p.headYaw = clamp(Math.atan2(c.x - p.x, Math.max(1, c.s - p.s)), -1.2, 1.2);
    this.stats.shouts++;
    const base = c.raging ? 150 : [50, 30, 15, 5][Math.min(3, c.shouts)];
    c.shouts++;
    this.addPoints(Math.round(base), c.raging ? 'Jerit balik! Shouted at a raging driver' : 'Jerit! Shouted', 'shout');
    if (!c.isBike) this.anger(c, 0.25);
    this.later(0.8, () => {
      if (!this.traffic.cars.includes(c) || !chance(TALK.shoutBack)) return;
      const meek = !c.raging && c.temper < 0.25 && chance(0.6);
      this.carSay(c, pick(meek ? SHOUT_BACK_MEEK : SHOUT_BACK_LINES), meek ? 'sorry' : 'angry');
    });
  }

  // --------------------------------------------------------------- scoring

  private addPoints(base: number, label: string, cat: keyof Tally, comboable = true) {
    const mult = comboable ? this.combo.mult : 1;
    const pts = Math.round(base * mult);
    this.score += pts;
    this.tally[cat] += pts;
    this.events.score(pts, mult > 1 ? `${label} ×${mult % 1 ? mult.toFixed(1) : mult}` : label);
    if (comboable) this.bumpCombo();
  }

  private bumpCombo() {
    const before = this.combo.mult;
    this.combo.mult = Math.min(COMBO_MAX, before + 0.5);
    this.combo.timer = COMBO_TIME;
    this.combo.best = Math.max(this.combo.best, this.combo.mult);
    for (const [at, name] of COMBO_TIERS) {
      if (before < at && this.combo.mult >= at) {
        this.events.popup(`${name} Combo ×${at}`, 'good', true);
        this.events.sound('combo', at / COMBO_MAX);
      }
    }
  }

  private endCombo(why: string) {
    if (this.combo.mult >= 2) this.events.popup(`Combo habis: ${why}`, 'info');
    this.combo.mult = 1;
    this.combo.timer = 0;
  }

  private combos(dt: number) {
    const p = this.player;
    if (this.combo.timer > 0 && (this.combo.timer -= dt) <= 0) this.endCombo('too slow on the stunts');
    if (p.kmh < 60) {
      if ((this.slowT += dt) > 5 && this.combo.mult > 1) this.endCombo('slow macam kura-kura');
    } else this.slowT = 0;
    // A clean kilometre (real km = 200 m here) without falling off.
    while (p.s >= this.nextKmS) {
      this.nextKmS += 200;
      this.cleanKm++;
      const pts = 3 * Math.min(this.cleanKm, 10);
      this.score += pts;
      this.tally.clean += pts;
      if (this.cleanKm % 5 === 0) this.events.popup(`Masih hidup! ${this.cleanKm} km without falling off +${pts}`, 'info');
    }
  }

  private scoreSpeed(dt: number) {
    const p = this.player;
    const mult = Math.min(speedMult(p.kmh), this.bike.speedCap);
    this.speedAcc += p.v * dt * 0.12 * mult;
    if (this.speedAcc >= 1) {
      const n = Math.floor(this.speedAcc);
      this.speedAcc -= n;
      this.score += n;
      this.tally.speed += n;
    }
    if (mult > this.speedTier && mult >= 1.5) this.events.popup(SPEED_TIER_NAMES[mult] ?? '', 'good');
    this.speedTier = mult >= 1.5 ? Math.max(this.speedTier, mult) : this.speedTier;
    if (mult < 1) this.speedTier = 0;
  }

  /** Lane splitting: between two vehicles, passing them. */
  private scoreSplit(dt: number) {
    const p = this.player;
    let left: Veh | null = null, right: Veh | null = null, gl = 9, gr = 9;
    for (const c of this.traffic.cars) {
      if (Math.abs(c.s - p.s) > c.len / 2 + 0.6) continue;
      const gap = Math.abs(c.x - p.x) - (c.w + p.spec.width) / 2;
      if (gap < -0.05 || gap > 1.6) continue;
      if (c.x > p.x) { if (gap < gl) { gl = gap; left = c; } }
      else if (gap < gr) { gr = gap; right = c; }
    }
    const sp = this.split;
    if (left && right && p.v - (left.v + right.v) / 2 > 1) {
      const rel = p.v - (left.v + right.v) / 2;
      const tight = Math.min(gl, gr);
      const mult = (tight < 0.5 ? 3 : tight < 1 ? 2 : 1) * (left.heavy || right.heavy ? 2 : 1);
      sp.active = true;
      sp.quiet = 0;
      sp.mult = Math.max(sp.mult, mult);
      sp.label = tight < 0.5 ? 'CUKUR CERMIN!' : tight < 1 ? 'NGAM-NGAM!' : 'LANE SPLIT';
      sp.run += rel * dt * 2 * mult;
      sp.metres += rel * dt * 5; // real metres
      this.stats.splitM += rel * dt * 5;
    } else if (sp.active && (sp.quiet += dt) > 0.5) {
      if (sp.run >= 6) this.addPoints(Math.round(sp.run), `Lane split ${Math.round(sp.metres)} m${sp.mult > 1 ? ` (×${sp.mult} tight)` : ''}`, 'split');
      this.split = { active: false, mult: 1, label: '', run: 0, metres: 0, quiet: 0 };
    }
  }

  /** Cars signalling into your lane ahead of you: flash and honk them out of it. */
  private signalWindows() {
    const p = this.player;
    let target: Veh | null = null, td = 99;
    for (const c of this.traffic.cars) {
      if (c.pendingLane < 0 || c.signal === 0 || c.punished || c.isBike) continue;
      const d = c.s - p.s;
      if (d < -4 || d > 45 || Math.abs(p.x - laneX(c.pendingLane)) > 2.3) continue;
      if (d < td) { td = d; target = c; }
      const now = this.time;
      if (c.flashedAt > now - SIGNAL_WINDOW && !(c.punishBits & 1)) { c.punishBits |= 1; this.addPoints(100, 'Flash!', 'signal'); }
      if (c.honkedAt > now - SIGNAL_WINDOW && !(c.punishBits & 2)) { c.punishBits |= 2; this.addPoints(100, 'Hon!', 'signal'); }
      if (c.punishBits === 3) {
        c.punished = true;
        this.stats.flashHon++;
        const stubborn = chance(this.level.aggression * 0.35 * (0.5 + c.temper));
        if (stubborn) {
          // Barges in anyway.
          c.lane = c.pendingLane;
          c.pendingLane = -1;
          this.events.popup('Tak peduli! Coming in anyway!', 'warn');
          this.carSay(c, pick(CUT_IN_LINES), 'angry');
          this.anger(c, 0.2);
        } else {
          this.traffic.cancelLaneChange(c);
          this.addPoints(200, 'FLASH + HON! Lane change cancelled', 'signal');
          this.carSay(c, pick(CANCEL_LINES), c.temper < 0.3 ? 'sorry' : 'angry', 0.3);
          this.anger(c, 0.35);
          if (chance(c.temper)) this.later(0.5, () => { if (this.traffic.cars.includes(c)) this.traffic.honkFrom(c, 0.8); });
        }
      }
    }
    this.signalTarget = target;
  }

  /** Now and then, a car just ahead of you decides it wants your lane. */
  private director(dt: number) {
    if (!this.level.signalEvery || (this.directorT -= dt) > 0) return;
    this.directorT = this.level.signalEvery * rand(0.7, 1.3);
    const p = this.player;
    if (p.x > X_OUT + 0.3 || plazaAt(p.s) > 0.2) return;
    const mine = laneOf(p.x);
    // Into the fast lane, only drivers who keep up with it (no dawdlers pulling out in front of you there).
    const cands = this.traffic.cars.filter((c) =>
      !c.isBike && !c.raging && c.style !== 'hogger' && c.pendingLane < 0 && Math.abs(c.lane - mine) === 1 && c.s - p.s > 10 && c.s - p.s < 42 && Math.abs(c.x - laneX(c.lane)) < 0.4 &&
      (mine !== FAST_LANE || this.traffic.fitForFastLane(c)));
    if (!cands.length) { this.directorT = 1.5; return; }
    const c = pick(cands);
    const signalled = !chance(this.level.noSignal * 0.5);
    this.traffic.startLaneChange(c, mine, signalled, this.playerObstacle());
  }

  /** Make a driver angrier; at 1 they rage. */
  private anger(c: Veh, amount: number) {
    if (c.isBike || c.raging) return;
    c.anger += amount * (0.6 + c.temper * 0.8);
    if (c.anger >= 1 && this.traffic.enrage(c)) {
      this.stats.raged++;
      this.events.popup('😡 Dia mengamuk! A driver is after you. Get 150 m clear!', 'bad', true);
      this.later(0.4, () => this.carSay(c, pick(RAGE_LINES), 'angry'));
    }
  }

  // --------------------------------------------------------------- crashes

  crash(reason: string) {
    const p = this.player;
    if (this.godMode || p.state !== 'riding' || this.state !== 'playing') return;
    p.startCrash();
    this.lives--;
    this.stats.crashes++;
    this.cleanKm = 0;
    this.split = { active: false, mult: 1, label: '', run: 0, metres: 0, quiet: 0 };
    this.endCombo('you fell off');
    this.events.sound('crash', 1);
    this.events.popup(`JATUH! ${reason}`, 'bad', true);
    this.playerSay(pick(PLAYER_CRASH_LINES));
    const w = worldAt(p.s, p.x, this.p);
    this.events.voice('yelp', w.x, w.z, 1);
  }

  /** Back on the bike in the emergency lane (or the game's over). */
  private getUp() {
    const p = this.player;
    if (this.lives <= 0) {
      this.end(false);
      return;
    }
    // Pick a clear spot near where the bike stopped: emergency lane first.
    let x = X_EMERGENCY_MID;
    const clearAt = (xx: number) =>
      this.traffic.cars.every((c) => Math.abs(c.s - p.s) > c.len / 2 + 6 || Math.abs(c.x - xx) > c.w / 2 + 1) &&
      this.hazards.shelters.every((sh) => Math.abs(sh.s - p.s) > 9);
    if (!clearAt(x)) x = [laneX(0), laneX(1), laneX(2)].find(clearAt) ?? x;
    if (plazaAt(p.s) > 0.5) x = X_MOTO;
    p.place(p.s, x, 11);
    p.invuln = 2.5;
    this.events.popup(`Bangun! ${this.lives} ${this.lives === 1 ? 'life' : 'lives'} left`, 'info', true);
  }

  private finish() {
    const p = this.player;
    const moto = Math.abs(p.x - X_MOTO) < 2.2;
    this.addPoints(moto ? 100 : 300, moto ? 'Lorong motosikal: free!' : 'Kad tol? Tak ada! Through a car booth', 'finish');
    const timeBonus = Math.max(0, Math.round(4000 - this.elapsed * 6));
    const lifeBonus = this.lives * 500;
    this.score += timeBonus + lifeBonus;
    this.tally.finish += timeBonus + lifeBonus;
    this.end(true, timeBonus, lifeBonus);
  }

  private end(win: boolean, timeBonus = 0, lifeBonus = 0) {
    const t = this.tally, st = this.stats;
    const km = Math.min(KM_FINISH, realKm(this.player.s));
    const claim = st.mirrors * 380 + st.kicks * 1200 + st.cones * 45 + st.crashes * 2600 + Math.round(st.splitM / 1000) * 150;
    const key = `rr-best-${this.bike.id}-${this.level.id}`;
    let best = 0;
    try { best = Number(localStorage.getItem(key)) || 0; } catch { /* no storage */ }
    const newBest = this.score > best;
    if (newBest) {
      best = this.score;
      try { localStorage.setItem(key, String(best)); } catch { /* ignore */ }
    }
    const stars = STAR_SCORES.filter((s) => this.score >= s).length;
    try { if (stars > Number(localStorage.getItem(key + '-stars') || 0)) localStorage.setItem(key + '-stars', String(stars)); } catch { /* ignore */ }
    const lines = [
      { label: 'Speed', value: t.speed },
      { label: 'Flash + honk', value: t.signal },
      { label: 'Lane splitting', value: t.split },
      { label: 'Mirrors', value: t.mirror },
      { label: 'Kicks', value: t.kick },
      { label: 'Shouting', value: t.shout },
      { label: 'Near misses', value: t.nearMiss },
      { label: 'Escaped raging drivers', value: t.escape },
      { label: 'Cones', value: t.cones },
      { label: 'Clean kilometres', value: t.clean },
    ];
    if (win) lines.push({ label: `Finish (time bonus ${timeBonus}, lives ${lifeBonus})`, value: t.finish });
    this.result = {
      win,
      title: win ? 'Sampai KL!' : 'Masuk wad kecemasan',
      reason: win
        ? `Seremban to Sungai Besi in ${fmtTime(this.elapsed)}, with ${this.lives} ${this.lives === 1 ? 'life' : 'lives'} left. Your mother has been informed.`
        : `Fell off ${st.crashes} times. Got as far as KM ${km.toFixed(1)}, ${(KM_FINISH - km).toFixed(1)} km short of KL.`,
      total: this.score,
      stars,
      lines: lines.filter((l) => l.value !== 0),
      facts: [
        { label: 'Mirrors knocked off', value: String(st.mirrors) },
        { label: 'Doors kicked', value: String(st.kicks) },
        { label: 'Lane changes cancelled', value: String(st.flashHon) },
        { label: 'Lane split', value: `${(st.splitM / 1000).toFixed(1)} km` },
        { label: 'Drivers enraged / escaped', value: `${st.raged} / ${st.escapes}` },
        { label: 'Top speed', value: `${Math.round(st.topKmh)} km/h` },
        { label: 'Best combo', value: `×${this.combo.best}` },
      ],
      claim,
      best,
      newBest,
    };
    this.events.sound(win ? 'success' : 'fail');
    this.setState('result');
  }

  // ------------------------------------------------------------ talking

  private carSay(c: Veh, text: string, kind: 'angry' | 'sorry', delay = 0) {
    const go = () => {
      if (!this.traffic.cars.includes(c)) return;
      c.say(text, kind);
      this.voiceFor(c, text, kind);
    };
    if (delay) this.later(delay, go);
    else go();
  }

  private voiceFor(c: Veh, text: string, kind: 'angry' | 'sorry') {
    const p = worldAt(c.s, c.x, this.p);
    this.events.voice(kind, p.x, p.z, 1, { text, voice: voiceOf(c.id), rate: 0.95 + (c.id % 7) * 0.016, muffled: !c.isBike });
  }

  private playerSay(text: string, force = false) {
    if (!force && this.time - this.lastPlayerTalk < 2.5) return;
    this.lastPlayerTalk = this.time;
    this.playerBubble = { text, life: 2.2 };
    const w = worldAt(this.player.s, this.player.x, this.p);
    this.events.voice('angry', w.x, w.z, 1, { text, voice: 'p', rate: 1 });
  }

  private shelterSay(sh: Shelter, text: string) {
    sh.bubble = { text, life: 2.6 };
    const h = this.hazards.shelterHead(sh, this.p);
    this.events.voice('angry', h.x, h.z, 1, { text, voice: voiceOf(Math.round(sh.s)), rate: 1 });
  }

  /** Riders under the flyovers yell at you as you go past in the rain. */
  private updateShelters(dt: number) {
    const p = this.player;
    for (const sh of this.hazards.shelters) {
      if (sh.bubble && (sh.bubble.life -= dt) <= 0) sh.bubble = null;
      const d = sh.s - p.s;
      if (!sh.talked && this.state === 'playing' && d > 0 && d < 30 && p.v > 15) {
        sh.talked = true;
        if (chance(TALK.shelter * 1.4)) this.shelterSay(sh, pick(SHELTER_LINES));
      }
    }
  }

  /** Everyone talking right now, for the speech bubbles. */
  speakers(): Speaker[] {
    const out: Speaker[] = [];
    for (const c of this.traffic.cars) {
      if (!c.bubble) continue;
      const r = this.traffic.roofOf(c, this.p);
      out.push({ key: `c${c.id}`, x: r.x, y: r.y, z: r.z, text: c.bubble.text, kind: c.bubble.kind, life: c.bubble.life, pin: true });
    }
    for (const sh of this.hazards.shelters) {
      if (!sh.bubble) continue;
      const h = this.hazards.shelterHead(sh, this.p);
      out.push({ key: `sh${Math.round(sh.s)}`, x: h.x, y: h.y, z: h.z, text: sh.bubble.text, kind: 'angry', life: sh.bubble.life, pin: false });
    }
    if (this.playerBubble) {
      const h = this.player.riderWorld(this.v3);
      out.push({ key: 'me', x: h.x, y: h.y + 0.3, z: h.z, text: this.playerBubble.text, kind: 'player', life: this.playerBubble.life, pin: true });
    }
    return out;
  }

  // ------------------------------------------------------------- visuals

  /** Send something flying: speed along the road, sideways, up (m/s, in road terms). */
  private fling(obj: THREE.Object3D, along: number, across: number, up: number, ground: number, life: number) {
    if (!this.scene) return;
    if (!obj.parent) this.scene.add(obj);
    const f = frameAt(this.player.s, this.f);
    const fx = Math.sin(f.h), fz = Math.cos(f.h), lx = Math.cos(f.h), lz = -Math.sin(f.h);
    this.flyers.push({
      obj,
      vel: new THREE.Vector3(fx * along + lx * across, up, fz * along + lz * across),
      spin: new THREE.Vector3(rand(-12, 12), rand(-12, 12), rand(-12, 12)),
      ground,
      life,
    });
  }

  private updateFlyers(dt: number) {
    for (let i = this.flyers.length - 1; i >= 0; i--) {
      const f = this.flyers[i];
      f.vel.y -= 9.81 * dt;
      f.obj.position.addScaledVector(f.vel, dt);
      f.obj.rotation.x += f.spin.x * dt;
      f.obj.rotation.y += f.spin.y * dt;
      f.obj.rotation.z += f.spin.z * dt;
      if (f.obj.position.y < f.ground) {
        f.obj.position.y = f.ground;
        f.vel.multiplyScalar(0.45);
        f.vel.y = Math.abs(f.vel.y) * 0.5;
        f.spin.multiplyScalar(0.5);
      }
      if ((f.life -= dt) <= 0) {
        f.obj.removeFromParent();
        this.flyers.splice(i, 1);
      }
    }
  }

  syncVisuals(alpha: number, time: number) {
    const p = this.player;
    p.sync(alpha, time);
    const lightsOn = this.level.timeOfDay === 'night' || this.level.timeOfDay === 'storm';
    p.rig.mat.lamps(this.flashing ? 6 : lightsOn ? 2.4 : 1.3, this.playerBraking ? (lightsOn ? 1.5 : 1.15) : lightsOn ? 0.7 : 0.2, 0, 0, 0);
    p.rig.mat.lit(streetLight(p.s, p.x, 1.2));
    this.traffic.sync(alpha, time, p.s, p.state === 'riding' && p.rig.root.visible ? p.rig.root : null);
  }
}
