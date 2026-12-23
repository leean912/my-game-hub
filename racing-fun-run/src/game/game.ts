import * as THREE from 'three';
import { chance, clamp, pick, rand, shuffle } from '../core/math.ts';
import {
  FINISH_S, GRID, LAP, LOOP, START_S, UP, X_LEFT, X_LEFT_LINE, frameAt, gapAlong, idealX, laneOf, laneX, trackAt, wallsAt, worldAt,
} from '../route/route.ts';
import { Racer, tuning, NO_CONTROLS, type RaceControls } from '../vehicle/racer.ts';
import { VEHICLES, type VehicleSpec } from '../vehicle/vehicles.ts';
import { ContactShadows, VEHICLE_NIGHT } from '../vehicle/carMesh.ts';
import { SPORTS } from '../vehicle/carTypes.ts';
import type { RiderLook } from '../vehicle/people.ts';
import { AHEAD, BEHIND, LEAVE_S, Traffic, type RiderObstacle, type Veh } from '../ai/traffic.ts';
import { RivalAI } from '../ai/rivals.ts';
import { LEVELS, type LevelDef } from './levels.ts';
import {
  CANCEL_LINES, CUT_IN_LINES, GO_RIGHT_LINES, HOGGER_LINES, PLAYER_CRASH_LINES, PLAYER_ESCAPE_LINES, PLAYER_PASS_LINES, PLAYER_SHOUT_LINES,
  RAGE_LINES, RIVAL_BUMPED_LINES, RIVAL_BUMP_LINES, RIVAL_CRASH_LINES, RIVAL_PASSED_LINES, RIVAL_PASS_LINES, RIVAL_SHOUT_BACK,
  RIVAL_START_LINES, RIVAL_WIN_LINES, SCRAPED_LINES, SHOUT_BACK_LINES, SHOUT_BACK_MEEK, TALK,
  PLAYER_SEPANG_PASS_LINES, PLAYER_SEPANG_SHOUT_LINES, RIVAL_SEPANG_SHOUT_BACK, RIVAL_SEPANG_START_LINES, RIVAL_SEPANG_WIN_LINES,
} from './lines.ts';

// The race: eight of you (you and seven rivals on the same machine). Up
// Genting, from the Karak Highway ramp at Genting Sempah to the top at Resorts
// World, 18.7 km of the real road, through the traffic: first to the top wins.
// Round Sepang, a few laps with no traffic: first over the line after the last
// one wins. Crashing costs you time (a bike throws you off; a car spins), never
// the race.

export type GameState = 'menu' | 'countdown' | 'playing' | 'paused' | 'result';
export type PopupKind = 'good' | 'bad' | 'info' | 'warn';
export type SoundName = 'crash' | 'count' | 'go' | 'success' | 'fail' | 'scrape' | 'thud' | 'bump' | 'whoosh' | 'place';
export type VoiceKind = 'angry' | 'sorry' | 'yelp';

export interface Talker {
  text: string;
  voice: 'f1' | 'f2' | 'm1' | 'm2' | 'p';
  rate: number;
  muffled?: boolean;
}

export interface GameEvents {
  popup(text: string, kind: PopupKind, big?: boolean): void;
  sound(name: SoundName, intensity?: number): void;
  horn(x: number, z: number, duration: number, pitch: number): void;
  voice(kind: VoiceKind, x: number, z: number, pitch: number, talk?: Talker): void;
  stateChanged(state: GameState): void;
}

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

export interface Standing { name: string; you: boolean; time: number; finished: boolean; color: number }

export interface ResultInfo {
  win: boolean;
  place: number;
  title: string;
  reason: string;
  time: number;
  stars: number;
  standings: Standing[];
  facts: { label: string; value: string }[];
  best: number;
  newBest: boolean;
}

/** m:ss.t */
export function fmtTime(t: number, tenths = false) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  const ss = tenths ? s.toFixed(1).padStart(4, '0') : String(Math.floor(s)).padStart(2, '0');
  return `${m}:${ss}`;
}
export const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

/** Racers further from you than this aren't drawn (m; less in the mist). */
const SIGHT = 420;

/** How hard a knock shakes the camera, from how fast the two met (m/s): a touch or a rub is only heard. */
const felt = (speed: number) => clamp((speed - 2.5) / 8, 0, 0.7);

/** The rivals: nicknames, voices, colours (bike, car) and what they wear. */
const RIVALS: { name: string; voice: Talker['voice']; bike: number; car: number; look: RiderLook }[] = [
  { name: 'Mat Lajak', voice: 'm1', bike: 0x1f6fd1, car: 0xd81f26, look: { skin: 0x9c6a43, shirt: 0x202226, pants: 0x1f2a44, helmet: 0x1f6fd1 } },
  { name: 'Minah Pecut', voice: 'f1', bike: 0xff6aa8, car: 0xf2f2f2, look: { skin: 0xd9a27c, shirt: 0xff6aa8, pants: 0x2a2a2a, helmet: 0xf2f2f2 } },
  { name: 'Abang Sado', voice: 'm2', bike: 0x2b2e33, car: 0x1d1d1f, look: { skin: 0x7a5233, shirt: 0x111111, pants: 0x111111, helmet: 0x111111 } },
  { name: 'Jet Lag', voice: 'm1', bike: 0x30b050, car: 0x30b050, look: { skin: 0xc68a5e, shirt: 0x30b050, pants: 0x1f2a44, helmet: 0x30b050 } },
  { name: 'Kak Long', voice: 'f2', bike: 0x8a2be2, car: 0x2f7fd8, look: { skin: 0xb7835a, shirt: 0x8a2be2, pants: 0x222222, helmet: 0xeeeeee } },
  { name: 'Pak Cik Turbo', voice: 'm2', bike: 0xff6a00, car: 0xff6a00, look: { skin: 0x9c6a43, shirt: 0xff6a00, pants: 0x333333, helmet: 0xffffff } },
  { name: 'Budak Baru', voice: 'm1', bike: 0xf2f2f2, car: 0x6fae3a, look: { skin: 0xe0b18c, shirt: 0xf2f2f2, pants: 0x1f2a44, helmet: 0xd81f26 } },
];
const BIKE_SHADOW = { width: 0.5, length: 1.75 };
const PLAYER_LOOK: RiderLook = { skin: 0xc68a5e, shirt: 0x202226, pants: 0x1f2a44, helmet: 0xf2c400 };

/** Where everyone lines up: two abreast, you near the back (on the circuit, staggered, as painted: route.ts GRID). */
const GRID_YOU = 6;
const GRID_X = LOOP ? [GRID.x, -GRID.x] : [laneX(0), laneX(1)];

/** What gets said on this map. */
const SAY = LOOP
  ? { shout: PLAYER_SEPANG_SHOUT_LINES, pass: PLAYER_SEPANG_PASS_LINES, start: RIVAL_SEPANG_START_LINES, shoutBack: RIVAL_SEPANG_SHOUT_BACK, win: RIVAL_SEPANG_WIN_LINES }
  : { shout: PLAYER_SHOUT_LINES, pass: PLAYER_PASS_LINES, start: RIVAL_START_LINES, shoutBack: RIVAL_SHOUT_BACK, win: RIVAL_WIN_LINES };

interface Shower { t0: number; t1: number; amt: number }

export class Game {
  readonly scene: THREE.Scene | null;
  /** The dark patch under every vehicle, where the light doesn't get. */
  private shadows = new ContactShadows();
  readonly events: GameEvents;
  readonly player: Racer;
  rivals: Racer[] = [];
  ais: RivalAI[] = [];
  /** Everyone, you first. */
  racers: Racer[] = [];
  readonly traffic: Traffic;
  state: GameState = 'menu';
  level: LevelDef = LEVELS[0];
  levelIndex = 0;
  spec: VehicleSpec = VEHICLES[0];
  countdown = 0;
  /** Race clock (s). */
  elapsed = 0;
  time = 0;
  /** Rain where you are (0..1), the mist (0..1), and whether everyone's lights are on. */
  rain = 0;
  fog = 0;
  lightsOn = false;
  /** Your place now (1..8). */
  place = 8;
  result: ResultInfo | null = null;
  /** The car you could flash and honk right now (for the HUD prompt). */
  signalTarget: Veh | null = null;
  godMode = false;
  /** Tests: you flash traffic out of your way automatically, like the rivals. */
  autoFlash = false;
  stats = { crashes: 0, topKmh: 0, overtakes: 0, bumps: 0 };
  /** Round the circuit: the lap you're on, when it started (race time), your last and best lap (s, 0 = none yet). */
  lap = 1;
  lastLap = 0;
  bestLap = 0;
  private lapStart = 0;
  /** The lap you're on, so far (s). */
  get lapTime() { return this.elapsed - this.lapStart; }
  private gravelAnnounced = false;
  private edge = { left: 0, right: 0 };
  private showers: Shower[] = [];
  private playerBubble: { text: string; life: number } | null = null;
  private rivalBubbles = new Map<number, { text: string; life: number; kind: 'angry' | 'sorry' }>();
  private rivalTalkAt = new Map<number, number>();
  /** When each pair of racers last touched (so a knock counts once). */
  private touching = new Map<number, number>();
  private lastPlayerTalk = -9;
  private lastShout = -9;
  private pending: { at: number; fn: () => void }[] = [];
  /** Which rivals were ahead of you last step (for overtakes). */
  private aheadOf = new Map<number, boolean>();
  private directorT = 8;
  private lastCutInPopup = -9;
  private flashT = 0;
  private rainAnnounced = false;
  private fogAnnounced = false;
  private finishedAt = -1;
  private ctrl: RaceControls = { throttle: 0, brake: 0, steer: 0, drift: false };
  private obstacles: RiderObstacle[] = [];
  private v3 = new THREE.Vector3();
  private p = { x: 0, y: 0, z: 0 };

  constructor(scene: THREE.Scene | null, events: GameEvents) {
    this.scene = scene;
    scene?.add(this.shadows.mesh);
    this.events = events;
    this.player = new Racer(scene, VEHICLES[0], 0, 'You', VEHICLES[0].color, PLAYER_LOOK);
    this.traffic = new Traffic(scene, {
      honk: (v, dur) => {
        const p = worldAt(v.s, v.x, this.p);
        this.events.horn(p.x, p.z, dur, v.heavy ? 0.7 : v.isBike ? 1.5 : 0.95 + (v.id % 5) * 0.05);
      },
      say: (v, text, kind) => this.voiceFor(v, text, kind),
      rageOver: (_v, escaped) => {
        if (!escaped || this.state !== 'playing') return;
        this.playerSay(pick(PLAYER_ESCAPE_LINES));
      },
      noSignalCutIn: () => {
        if (this.state !== 'playing' || this.time - this.lastCutInPopup < 4) return;
        this.lastCutInPopup = this.time;
        this.events.popup('Signal mana?! No signal, cutting in!', 'warn');
      },
    });
  }

  /** How many laps (1 on a road). */
  get laps() { return LOOP ? this.level.laps ?? 1 : 1; }
  /** Where the race ends (s): the road's finish line, or the circuit's after the last lap. */
  get finishS() { return LOOP ? START_S + this.laps * LAP : FINISH_S; }
  /** How far the race is (m). */
  get raceLen() { return this.finishS - START_S; }

  /** Rain at race time t (0..1). */
  rainAt(t: number) {
    let r = 0;
    for (const sh of this.showers) r = Math.max(r, sh.amt * clamp(Math.min((t - sh.t0) / 12, (sh.t1 - t) / 12), 0, 1));
    return r;
  }

  /** The mist on the Evil run: already hazy at the bottom, thick in the clouds higher up, drifting with time. */
  fogAt(s: number, t: number) {
    if (!this.level.fog) return 0;
    const y = frameAt(s).y;
    const high = clamp((y - 600) / 700, 0, 1);
    return this.level.fog * clamp((0.52 + 0.48 * high * high * (3 - 2 * high)) * (0.9 + 0.1 * Math.sin(t * 0.045 + s * 0.0021)), 0, 1);
  }

  /** Line everyone up for a new race (play = false: the scene behind the menu). */
  loadRun(levelIndex: number, spec: VehicleSpec, play: boolean) {
    this.levelIndex = levelIndex;
    this.level = LEVELS[levelIndex];
    this.spec = spec;
    this.player.setSpec(spec, spec.color);
    for (const r of this.rivals) r.dispose();
    this.rivals = [];
    this.ais = [];
    // Faster rivals start further up the grid.
    const L = this.level;
    const skills = Array.from({ length: 7 }, () => rand(L.rivalSkill[0], L.rivalSkill[1])).sort((a, b) => b - a);
    const order = shuffle(RIVALS.map((_, i) => i));
    const gap = spec.kind === 'bike' ? 7 : 10;
    let k = 0;
    for (let slot = 0; slot < 8; slot++) {
      const row = Math.floor(slot / 2), col = slot % 2;
      const s = LOOP ? START_S - GRID.first - slot * GRID.step : START_S - 3 - row * gap, x = GRID_X[col];
      if (slot === GRID_YOU) {
        this.player.placeAt(s, x, 0);
        continue;
      }
      const def = RIVALS[order[k]];
      const r = new Racer(this.scene, spec, k + 1, def.name, spec.kind === 'bike' ? def.bike : def.car, def.look);
      r.placeAt(s, x, 0);
      this.rivals.push(r);
      this.ais.push(new RivalAI(r, skills[k], rand(L.rivalAggro[0], L.rivalAggro[1])));
      k++;
    }
    this.racers = [this.player, ...this.rivals];
    for (const r of this.racers) { r.finishT = -1; r.place = 0; r.invuln = 0; }
    this.player.invuln = 0;
    this.result = null;
    this.elapsed = 0;
    this.stats = { crashes: 0, topKmh: 0, overtakes: 0, bumps: 0 };
    this.playerBubble = null;
    this.rivalBubbles.clear();
    this.rivalTalkAt.clear();
    this.touching.clear();
    this.pending = [];
    this.aheadOf.clear();
    for (const r of this.rivals) this.aheadOf.set(r.id, r.s > this.player.s);
    this.directorT = 10;
    this.finishedAt = -1;
    this.rainAnnounced = this.fogAnnounced = false;
    // Showers: maybe one some time in the race, rarely two.
    this.showers = [];
    if (L.storm) this.showers.push({ t0: -60, t1: 1e9, amt: 1 });
    else if (chance(L.rainChance)) {
      const t0 = rand(40, 380);
      this.showers.push({ t0, t1: t0 + rand(55, 120), amt: rand(0.6, 1) });
      if (chance(L.rainChance * 0.35)) { const t2 = t0 + rand(260, 420); this.showers.push({ t0: t2, t1: t2 + rand(40, 90), amt: rand(0.5, 0.9) }); }
    }
    this.rain = L.storm ? 1 : 0;
    this.fog = this.fogAt(this.player.s, 0);
    this.lightsOn = this.fog > 0.5 || !!L.storm;
    this.lap = 1;
    this.lapStart = this.lastLap = this.bestLap = 0;
    this.gravelAnnounced = false;
    this.traffic.densityScale = spec.kind === 'car' ? 0.75 : 1;
    this.traffic.reset(this.level, this.riderObstacles());
    this.place = this.computePlaces();
    this.setState(play ? 'countdown' : 'menu');
    this.countdown = 3.2;
    if (play) this.later(1.2, () => { const r = pick(this.rivals); this.rivalSay(r, pick(SAY.start), 'angry', true); });
  }

  /** Move everyone along (debug, tests): the rivals keep their gaps to you; traffic is laid out afresh. */
  jumpTo(s: number, x: number, v: number) {
    const ds = s - this.player.s;
    this.player.placeAt(s, x, v);
    for (const r of this.rivals) r.placeAt(Math.min(this.finishS - 5, r.s + ds), r.x, v);
    // (Jumping round the circuit: the lap you're on, without counting it as done.)
    if (LOOP) this.lap = clamp(Math.floor((s - START_S) / LAP) + 1, 1, this.laps);
    this.traffic.reset(this.level, this.riderObstacles());
  }

  private setState(s: GameState) {
    this.state = s;
    this.events.stateChanged(s);
  }

  pause() { if (this.state === 'playing' || this.state === 'countdown') this.setState('paused'); }
  resume() { if (this.state === 'paused') this.setState(this.countdown > 0 ? 'countdown' : 'playing'); }

  private riderObstacles(): RiderObstacle[] {
    const list = this.obstacles;
    list.length = this.racers.length;
    this.racers.forEach((r, i) => {
      const o = list[i] ?? (list[i] = { s: 0, x: 0, v: 0, w: 0, len: 0, riding: true });
      o.s = r.s; o.x = r.x; o.v = r.v; o.w = r.spec.width; o.len = r.spec.length;
      o.riding = (r.state === 'riding' || r.v > 1) && this.state !== 'menu';
    });
    return list;
  }

  /** Traffic exists only around you: is there any at s? */
  private trafficNear = (s: number) => s > this.player.s - BEHIND + 30 && s < this.player.s + AHEAD - 60;

  // ---------------------------------------------------------------- the step

  fixedUpdate(dt: number, controls: RaceControls) {
    if (this.state === 'paused') return;
    this.time += dt;
    const p = this.player;
    if (this.state === 'countdown') {
      const before = Math.ceil(this.countdown);
      this.countdown -= dt;
      if (Math.ceil(this.countdown) !== before && this.countdown > 0 && this.countdown < 3) this.events.sound('count');
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.events.sound('go');
        this.setState('playing');
      }
    }
    const racing = this.state === 'playing';
    if (racing) this.elapsed += dt;

    // Weather.
    this.rain += (this.rainAt(this.elapsed) - this.rain) * Math.min(1, dt * 0.8);
    this.fog += (this.fogAt(p.s, this.elapsed) - this.fog) * Math.min(1, dt * 0.5);
    this.lightsOn = this.fog > 0.6 || !!this.level.storm;
    this.traffic.weather = (1 - this.rain * 0.12) * (1 - this.fog * 0.15);
    if (racing && this.rain > 0.3 && !this.rainAnnounced) { this.rainAnnounced = true; this.events.popup('Hujan! Rain: the road\'s slippery', 'warn', true); }
    if (this.rain < 0.05) this.rainAnnounced = false;
    if (racing && this.fog > 0.75 && !this.fogAnnounced) { this.fogAnnounced = true; this.events.popup('Kabus tebal! Thick mist: lights on', 'warn', true); }
    const grip = 1 - this.rain * 0.35;

    // You.
    p.grip = grip;
    p.update(dt, racing && p.finishT < 0 ? controls : this.coastControls(p));
    if (racing) this.underfoot(dt);
    this.flashT = Math.max(0, this.flashT - dt);
    // The rivals (they drive on to the line, and off, while you're looking at the results).
    const driving = racing || this.state === 'result';
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      r.grip = grip;
      const c = driving ? this.ais[i].controls(dt, { racers: this.racers, player: p, cars: this.traffic.cars, trafficNear: this.trafficNear, hiddenTraffic: this.level.hiddenTraffic[this.spec.kind === 'bike' ? 0 : 1], time: this.time, finishS: this.finishS }, this.ctrl) : NO_CONTROLS;
      r.update(dt, c);
      if (this.outOfTheWay(r)) r.leave(this.finishS);
    }

    if (racing) {
      for (const r of this.racers) {
        if (r.state === 'riding') {
          this.edges(r);
          if (r.state === 'riding' && !(r === p && this.godMode)) for (const c of this.traffic.cars) { this.contact(r, c); if (r.state !== 'riding') break; }
          if (r.isBike && r.balance <= 0) this.crash(r, 'Hilang imbangan! Lost your balance');
        } else if (r.state === 'down' && r.downT > tuning.downTime) this.getUp(r);
        if (r.finishT < 0 && r.s >= this.finishS && r.state === 'riding') this.crossLine(r);
      }
      if (LOOP && p.finishT < 0) this.countLaps();
      this.racerContacts();
      this.overtakes();
      // The rivals flash whatever is dawdling in front of them (in the right lane it moves over; in the left lane they go round).
      if (Math.floor(this.time * 2) !== Math.floor((this.time - dt) * 2)) {
        this.rivals.forEach((r, i) => { if (r.state === 'riding' && this.ais[i].stuck) this.flashAheadOf(r); });
        if (this.autoFlash && p.state === 'riding' && this.carInPath(p)) this.flashAheadOf(p);
      }
      if (p.state === 'riding') {
        this.signalWindows();
        this.director(dt);
        this.stats.topKmh = Math.max(this.stats.topKmh, p.kmh);
      }
      const place = this.computePlaces();
      if (place !== this.place && p.finishT < 0) {
        if (place < this.place) this.events.sound('place', 1);
        this.place = place;
      }
      if (this.finishedAt >= 0 && this.elapsed - this.finishedAt > 2.2 && !this.result) this.end();
    }
    this.traffic.update(dt, this.riderObstacles());
    if (this.playerBubble && (this.playerBubble.life -= dt) <= 0) this.playerBubble = null;
    for (const [id, b] of this.rivalBubbles) if ((b.life -= dt) <= 0) this.rivalBubbles.delete(id);
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.pending[i].at <= this.time) {
        const job = this.pending[i];
        this.pending.splice(i, 1);
        job.fn();
      }
    }
  }

  /** Round the circuit: a new lap, and its time. */
  private countLaps() {
    const lap = Math.min(this.laps, Math.floor((this.player.s - START_S) / LAP) + 1);
    if (lap <= this.lap) return;
    const t = this.lapDone();
    this.lap = lap;
    this.events.popup(lap === this.laps ? `Lap terakhir! ${fmtTime(t, true)}` : `Lap ${lap}/${this.laps} · ${fmtTime(t, true)}`, 'info', true);
    this.events.sound('place', 1);
  }

  /** The lap just ended: its time (kept as your last, and best if it is). */
  private lapDone() {
    const t = this.elapsed - this.lapStart;
    this.lapStart = this.elapsed;
    this.lastLap = t;
    if (!this.bestLap || t < this.bestLap) this.bestLap = t;
    return t;
  }

  /** Round the circuit: grass and gravel crunch under you (and the first time, say what gravel does). */
  private underfoot(dt: number) {
    const p = this.player;
    if (p.state !== 'riding' || p.v < 8 || (p.surface !== 'gravel' && p.surface !== 'grass')) return;
    if (Math.floor(this.time * 3) !== Math.floor((this.time - dt) * 3)) this.events.sound('scrape', p.surface === 'gravel' ? 0.35 : 0.25);
    if (p.surface === 'gravel' && !this.gravelAnnounced) {
      this.gravelAnnounced = true;
      this.events.popup('Kerikil! The gravel drags you to a crawl', 'warn');
    }
  }

  /** A racer catching a car in its path flashes it (in the right lane it moves over to the left, when it can). */
  private flashAheadOf(r: Racer) {
    for (const c of this.traffic.cars) {
      const d = c.s - r.s;
      if (d < 0 || d > 28 || c.isBike || c.v > r.v + 0.5) continue;
      if (Math.abs(c.x - r.x) > (c.w + r.spec.width) / 2 + 0.4) continue;
      this.traffic.moveOver(c);
      return;
    }
  }

  /** A car right ahead in a racer's path that it's catching. */
  private carInPath(r: Racer) {
    return this.traffic.cars.some((c) => c.s - r.s > 0 && c.s - r.s < 28 && !c.isBike && c.v < r.v + 0.5 && Math.abs(c.x - r.x) < (c.w + r.spec.width) / 2 + 0.4);
  }

  /**
   * A rival that has finished and driven on, and can leave the road: at the top, where the traffic leaves it too, or once
   * it's out of your sight round the circuit. (Parked past the line, seven of them blocked the way for a late finisher.)
   */
  private outOfTheWay(r: Racer) {
    if (r.state !== 'riding') return false;
    if (!LOOP) return r.s > LEAVE_S;
    if (r.s < this.finishS) return false;
    const you = worldAt(this.player.s, this.player.x, this.p), x = you.x, z = you.z, it = worldAt(r.s, r.x, this.p);
    return Math.hypot(it.x - x, it.z - z) > SIGHT;
  }

  /** Past the line: ease off and roll to a stop. */
  private coastControls(r: Racer): RaceControls {
    if (r.finishT < 0) return NO_CONTROLS;
    const c = this.ctrl;
    c.throttle = 0; c.drift = false;
    c.brake = r.v > 3 ? 0.5 : 0;
    // Keep it straight (round the circuit: keep to the racing line, round the bends after the flag).
    if (!LOOP) c.steer = clamp(-r.psi * 3 + (laneX(0) - r.x) * 0.15, -1, 1);
    else {
      const omega = frameAt(r.s).k * r.v + 2.6 * (Math.atan2(idealX(r.s + 15) - r.x, 15) - r.psi);
      c.steer = clamp(omega / Math.max(0.05, r.turnMax()), -1, 1);
    }
    return c;
  }

  private later(delay: number, fn: () => void) {
    this.pending.push({ at: this.time + delay, fn });
  }

  /** Places: those over the line by their time, then everyone else by how far up they are. */
  private computePlaces() {
    const sorted = [...this.racers].sort((a, b) => {
      if (a.finishT >= 0 || b.finishT >= 0) return (a.finishT < 0 ? 1e9 : a.finishT) - (b.finishT < 0 ? 1e9 : b.finishT);
      return (b.state === 'down' ? b.crashS : b.s) - (a.state === 'down' ? a.crashS : a.s);
    });
    sorted.forEach((r, i) => { r.place = i + 1; });
    return this.player.place;
  }

  /** Everyone in order (for the HUD). */
  standings(): Racer[] {
    return [...this.racers].sort((a, b) => a.place - b.place);
  }

  private crossLine(r: Racer) {
    r.finishT = this.elapsed;
    this.computePlaces();
    if (r === this.player) {
      if (LOOP) this.lapDone();
      this.finishedAt = this.elapsed;
      this.events.sound(r.place <= 3 ? 'success' : 'fail');
      this.events.popup(r.place === 1 ? 'MENANG! You won!' : `Sampai! ${ordinal(r.place)}`, r.place === 1 ? 'good' : 'info', true);
    } else if (r.place === 1 && this.player.finishT < 0) {
      this.rivalSay(r, pick(SAY.win), 'angry', true);
    }
  }

  // ------------------------------------------------------------ collisions

  /**
   * The guardrail on the valley side, the kerb and drain along the hillside (round the circuit, the barriers beyond
   * the run-off): scrape along, or hit hard and you're off.
   */
  private edges(r: Racer) {
    const hw = r.spec.width / 2;
    const walls = wallsAt(r.s, this.edge);
    const lo = walls.right + hw, hi = walls.left - hw;
    let side = 0;
    if (r.x < lo) { side = -1; r.x = lo; }
    else if (r.x > hi) { side = 1; r.x = hi; }
    if (!side) return;
    const impact = Math.max(0, side * r.vx);
    if (r.isBike ? impact > 3.4 : impact > 8.5) { this.crash(r, r.isBike ? `Cium penghadang! Into the ${LOOP ? 'barrier' : 'guardrail'}` : 'Berpusing! Spun off the barrier'); return; }
    r.vx = -side * (impact > 1 ? Math.min(1.2, impact * 0.3) : 0);
    if (impact > 0.6) {
      r.jolt(impact * 9);
      r.v *= r.isBike ? 0.985 : 0.97;
      if (r === this.player) this.events.sound('scrape', felt(impact));
    }
  }

  /** A racer and a vehicle in the traffic. */
  private contact(r: Racer, c: Veh) {
    if (r.invuln > 0 || r.state !== 'riding') return;
    const ds = r.s - c.s, dx = r.x - c.x;
    const hl = (r.spec.length + c.len) / 2, hw = (r.spec.width + c.w) / 2;
    if (Math.abs(ds) >= hl || Math.abs(dx) >= hw) return;
    const you = r === this.player;
    const penS = hl - Math.abs(ds), penX = hw - Math.abs(dx);
    const sideOn = Math.sign(dx) || 1;
    if (penX < penS * 0.8 || Math.abs(ds) < c.len / 2 - 0.4) {
      const rel = Math.abs(r.vx - c.vx);
      const limit = r.isBike ? (c.raging ? 3 : 4.2) : 9;
      if (rel > limit || r.isBike && c.heavy && rel > 3.4) { this.crash(r, c.raging ? 'Kena himpit! Boxed in by a raging driver' : 'Bergesel! Sideswiped'); return; }
      r.x += sideOn * (penX + 0.04);
      r.vx = sideOn * Math.max(1.1, rel * 0.5);
      c.swerveV -= sideOn * (r.isBike ? 1.2 : 2.4);
      r.jolt(24 + rel * 6);
      if (you) {
        this.events.sound('scrape', felt(rel));
        if (!c.isBike && c.talkCd <= 0 && chance(0.6)) this.carSay(c, pick(SCRAPED_LINES), 'angry');
        this.anger(c, 0.3);
      }
    } else if (ds < 0) {
      const closing = r.v - c.v;
      if (closing > (r.isBike ? 4.5 : 11)) { this.crash(r, c.heavy ? 'Cium bontot lori! Into the back of a lorry' : 'Cium bontot! Into the back of a car'); return; }
      r.s = c.s - hl - 0.02;
      r.v = Math.max(0, c.v - 1);
      r.jolt(16 + closing * 5);
      if (you) this.events.sound('thud', felt(closing));
    } else {
      const closing = c.v - r.v;
      if (closing > (r.isBike ? 5 : 12)) { this.crash(r, 'Kena sondol! Rammed from behind'); return; }
      r.v = c.v + 0.5;
      c.v = Math.max(0, r.v - 1.5);
      r.jolt(18);
      if (you) this.events.sound('thud', felt(closing));
    }
  }

  /** Racers bumping each other: shoulder to shoulder, or into the back. */
  private racerContacts() {
    const list = this.racers;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.state !== 'riding' || a.invuln > 0) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.state !== 'riding' || b.invuln > 0) continue;
        // (Round the circuit, someone a lap ahead or behind is where they look to be: the short way.)
        const ds = gapAlong(a.s, b.s), dx = a.x - b.x;
        const hl = (a.spec.length + b.spec.length) / 2, hw = (a.spec.width + b.spec.width) / 2;
        if (Math.abs(ds) >= hl || Math.abs(dx) >= hw) continue;
        const penS = hl - Math.abs(ds), penX = hw - Math.abs(dx);
        const side = Math.sign(dx) || 1;
        const youIn = a === this.player || b === this.player;
        // A knock counts once (not every step you're touching).
        const key = a.id * 16 + b.id;
        const fresh = this.time - (this.touching.get(key) ?? -9) > 0.6;
        this.touching.set(key, this.time);
        if (penX < penS * 0.85) {
          // Side by side: pushed apart. Whoever came across harder gives the other the bigger shove.
          const rel = Math.abs(a.vx - b.vx);
          const intoB = -side * a.vx > side * b.vx; // a moving into b more than b into a
          a.x += side * penX / 2;
          b.x -= side * penX / 2;
          a.vx = side * Math.max(0.9, rel * 0.45);
          b.vx = -side * Math.max(0.9, rel * 0.45);
          if (!fresh) continue;
          a.jolt(14 + rel * 7);
          b.jolt(14 + rel * 7);
          if (a.isBike && rel > 4.6) this.crash(intoB ? b : a, 'Bergeser! Knocked off');
          if (youIn) {
            this.stats.bumps++;
            this.events.sound('bump', felt(rel));
            const other = a === this.player ? b : a;
            const youPushed = a === this.player ? intoB : !intoB;
            const ai = this.ais[this.rivals.indexOf(other)];
            if (youPushed) { ai?.provoke(0.15); if (chance(TALK.bump)) this.rivalSay(other, pick(RIVAL_BUMPED_LINES), 'angry'); }
            else if (chance(TALK.bump)) this.rivalSay(other, pick(RIVAL_BUMP_LINES), 'angry');
          }
        } else {
          // One into the back of the other.
          const [back, front] = ds < 0 ? [a, b] : [b, a];
          const closing = back.v - front.v;
          back.s -= penS + 0.02;
          back.v = Math.max(0, front.v - 0.5);
          front.v += Math.max(0, closing * 0.3);
          if (!fresh) continue;
          back.jolt(12 + closing * 5);
          front.jolt(8 + closing * 4);
          if (back.isBike && closing > 6) this.crash(back, 'Cium bontot! Into the back of a rival');
          if (youIn) this.events.sound('thud', felt(closing));
        }
      }
    }
  }

  /** Overtakes on you (and by you): the rivals have something to say about it. */
  private overtakes() {
    const p = this.player;
    if (p.finishT >= 0) return;
    for (const r of this.rivals) {
      const ahead = r.s > p.s;
      const was = this.aheadOf.get(r.id);
      this.aheadOf.set(r.id, ahead);
      if (was === undefined || was === ahead || Math.abs(r.s - p.s) > 25 || r.state !== 'riding' || p.state !== 'riding') continue;
      if (ahead) {
        if (chance(TALK.pass)) this.rivalSay(r, pick(RIVAL_PASS_LINES), 'angry');
      } else {
        this.stats.overtakes++;
        if (chance(TALK.pass)) this.rivalSay(r, pick(RIVAL_PASSED_LINES), 'angry');
        else if (chance(0.3)) this.playerSay(pick(SAY.pass));
      }
    }
  }

  // ------------------------------------------------------------ your actions

  /** H: honk (again every ~0.9 s while you hold it). */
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

  /**
   * Honk or flash at the car right in front of you. In the right lane it signals and moves over to the left when
   * there's room (a lane hogger takes its time); in the left lane it stays where it is and the driver tells you to go
   * round on the right. Nothing squeezes over to its edge of the road: everyone keeps to their lane.
   */
  private nudgeAhead(what: 'honk' | 'flash') {
    const p = this.player;
    let ahead: Veh | null = null, nearest = 45;
    for (const c of this.traffic.cars) {
      const d = c.s - p.s;
      if (d < -6 || d > 60) continue;
      // (Everyone near hears and sees it: a car signalling into your lane gets flashed and honked out of it, see signalWindows.)
      if (what === 'honk') c.honkedAt = this.time;
      else c.flashedAt = this.time;
      if (!c.isBike && !c.raging) c.anger += 0.03;
      const inPath = Math.abs(c.x - p.x) < (c.w + p.spec.width) / 2 + 0.2;
      if (inPath && !c.isBike && d > 0 && d < nearest) { nearest = d; ahead = c; }
    }
    if (!ahead) return;
    const c = ahead;
    switch (this.traffic.moveOver(c)) {
      case 'stay':
        if (c.talkCd <= 0) this.carSay(c, pick(GO_RIGHT_LINES), c.temper < 0.3 ? 'sorry' : 'angry', 0.3);
        break;
      case 'later':
        if (chance(0.3)) c.brakeTapT = 0.7;
        if (c.talkCd <= 0 && chance(TALK.hogger)) this.carSay(c, pick(HOGGER_LINES), 'sorry', 0.4);
        break;
    }
  }

  /** T: shout at whoever's nearest (a rival or a driver). */
  playerShout() {
    if (this.state !== 'playing' || this.player.state !== 'riding' || this.time - this.lastShout < 0.9) return;
    this.lastShout = this.time;
    const p = this.player;
    this.playerSay(pick(SAY.shout), true);
    let rival: Racer | null = null, car: Veh | null = null, bd = 16;
    for (const r of this.rivals) {
      const d = Math.hypot(gapAlong(r.s, p.s), (r.x - p.x) * 1.5);
      if (r.state === 'riding' && d < bd) { bd = d; rival = r; }
    }
    for (const c of this.traffic.cars) {
      const d = Math.hypot(c.s - p.s, (c.x - p.x) * 1.5);
      if (d < bd) { bd = d; car = c; rival = null; }
    }
    if (rival) {
      const r = rival;
      p.headYaw = clamp(Math.atan2(r.x - p.x, Math.max(1, gapAlong(r.s, p.s))), -1.2, 1.2);
      this.ais[this.rivals.indexOf(r)]?.provoke(0.1);
      this.later(0.8, () => { if (chance(TALK.shoutBack)) this.rivalSay(r, pick(SAY.shoutBack), 'angry'); });
      return;
    }
    if (!car) return;
    const c = car;
    p.headYaw = clamp(Math.atan2(c.x - p.x, Math.max(1, c.s - p.s)), -1.2, 1.2);
    c.shouts++;
    if (!c.isBike) this.anger(c, 0.25);
    this.later(0.8, () => {
      if (!this.traffic.cars.includes(c) || !chance(TALK.shoutBack)) return;
      const meek = !c.raging && c.temper < 0.25 && chance(0.6);
      this.carSay(c, pick(meek ? SHOUT_BACK_MEEK : SHOUT_BACK_LINES), meek ? 'sorry' : 'angry');
    });
  }

  /** Cars signalling into your lane ahead: flash and honk them back out of it. */
  private signalWindows() {
    const p = this.player;
    let target: Veh | null = null, td = 99;
    for (const c of this.traffic.cars) {
      if (c.pendingLane < 0 || c.signal === 0 || c.punished || c.isBike) continue;
      const d = c.s - p.s;
      if (d < -4 || d > 45 || Math.abs(p.x - laneX(c.pendingLane)) > 2.3) continue;
      if (d < td) { td = d; target = c; }
      const now = this.time;
      if (c.flashedAt > now - 2.2) c.punishBits |= 1;
      if (c.honkedAt > now - 2.2) c.punishBits |= 2;
      if (c.punishBits === 3) {
        c.punished = true;
        if (chance(this.level.aggression * 0.35 * (0.5 + c.temper))) {
          c.lane = c.pendingLane;
          c.pendingLane = -1;
          this.events.popup('Tak peduli! Coming in anyway!', 'warn');
          this.carSay(c, pick(CUT_IN_LINES), 'angry');
        } else {
          this.traffic.cancelLaneChange(c);
          this.events.popup('Flash + hon! Lane change cancelled', 'good');
          this.carSay(c, pick(CANCEL_LINES), c.temper < 0.3 ? 'sorry' : 'angry', 0.3);
          this.anger(c, 0.3);
        }
      }
    }
    this.signalTarget = target;
  }

  /** Now and then a car just ahead of you decides it wants your lane. */
  private director(dt: number) {
    if ((this.directorT -= dt) > 0) return;
    this.directorT = this.level.signalEvery * rand(0.7, 1.3);
    const p = this.player;
    if (p.x > X_LEFT_LINE + 0.3) return;
    const mine = laneOf(p.x);
    const cands = this.traffic.cars.filter((c) =>
      !c.isBike && !c.raging && c.style === 'normal' && c.kind !== 'sports' && c.pendingLane < 0 && c.lane !== mine && c.s - p.s > 12 && c.s - p.s < 45 && Math.abs(c.x - laneX(c.lane)) < 0.4 &&
      (mine === 0 || this.traffic.fitForFastLane(c)));
    if (!cands.length) { this.directorT = 2; return; }
    this.traffic.startLaneChange(pick(cands), mine, !chance(this.level.noSignal * 0.5), this.riderObstacles());
  }

  private anger(c: Veh, amount: number) {
    if (c.isBike || c.raging) return;
    c.anger += amount * (0.6 + c.temper * 0.8);
    if (c.anger >= 1 && this.traffic.enrage(c)) {
      this.events.popup('😡 Dia mengamuk! A driver is after you. Get 150 m clear!', 'bad', true);
      this.later(0.4, () => this.carSay(c, pick(RAGE_LINES), 'angry'));
    }
  }

  // --------------------------------------------------------------- crashes

  crash(r: Racer, reason: string) {
    if (r.state !== 'riding' || this.state !== 'playing') return;
    if (r === this.player && this.godMode) return;
    r.startCrash();
    const w = worldAt(r.s, r.x, this.p);
    if (r === this.player) {
      this.stats.crashes++;
      this.events.sound('crash', 1);
      this.events.popup(`${r.isBike ? 'JATUH!' : 'ACCIDENT!'} ${reason}`, 'bad', true);
      this.playerSay(pick(PLAYER_CRASH_LINES));
      this.events.voice('yelp', w.x, w.z, 1);
    } else {
      const d = Math.abs(r.s - this.player.s);
      if (d < 120) this.events.sound('crash', Math.max(0.15, 1 - d / 120) * 0.6);
      if (d < 60) this.later(0.6, () => this.rivalSay(r, pick(RIVAL_CRASH_LINES), 'angry'));
      if (d < 150) this.events.popup(`${r.name} ${r.isBike ? 'jatuh' : 'accident'}!`, 'info');
    }
  }

  /** Back up and going: at the edge of the road, out of the traffic. */
  private getUp(r: Racer) {
    // Back where it happened (not where the bike slid to).
    const s = r.crashS;
    if (LOOP) {
      // On the track again (not the gravel), on the side you left it, clear of the others.
      const t = trackAt(s, this.edge), hw = r.spec.width / 2 + 0.4;
      const home = clamp(r.crashX, t.right + hw, t.left - hw);
      const clear = (xx: number) => this.racers.every((o) => o === r || o.state !== 'riding' || Math.abs(gapAlong(o.s, s)) > 6 || Math.abs(o.x - xx) > 1.6);
      const x = [home, home + 2.5, home - 2.5, 0].map((v) => clamp(v, t.right + hw, t.left - hw)).find(clear) ?? home;
      r.placeAt(s, x, 4);
      r.invuln = 2;
      if (r === this.player) this.events.popup('Bangun! Go go go!', 'info');
      return;
    }
    const clearAt = (xx: number) =>
      this.traffic.cars.every((c) => Math.abs(c.s - s) > c.len / 2 + 7 || Math.abs(c.x - xx) > (c.w + r.spec.width) / 2 + 0.6) &&
      this.racers.every((o) => o === r || o.state !== 'riding' || Math.abs(o.s - s) > 5 || Math.abs(o.x - xx) > 1.4);
    const edge = X_LEFT - r.spec.width / 2 - 0.2;
    const tries = r.isBike ? [X_LEFT_LINE + 0.3, laneX(0), laneX(1)] : [laneX(0) + 0.6, laneX(0), laneX(1)];
    let x = tries.find(clearAt);
    if (x === undefined) { if (this.traffic.cars.some((c) => Math.abs(c.s - s) < 9)) return; x = Math.min(edge, tries[0]); }
    r.placeAt(s, x, 4);
    r.invuln = 2;
    if (r === this.player) this.events.popup('Bangun! Go go go!', 'info');
  }

  // ------------------------------------------------------------- the end

  private end() {
    const p = this.player;
    // Everyone not up yet: when they'd get there at the pace they've kept.
    const standings: Standing[] = this.racers.map((r) => {
      let time = r.finishT;
      if (time < 0) {
        const done = Math.max(1, r.s - START_S);
        time = this.elapsed * (this.raceLen / done) + rand(0, 4);
      }
      return { name: r.name, you: r === p, time, finished: r.finishT >= 0, color: r.color };
    }).sort((a, b) => a.time - b.time);
    const place = standings.findIndex((s) => s.you) + 1;
    const key = `gfr-best-${this.spec.id}-${this.level.id}`;
    let best = 0;
    try { best = Number(localStorage.getItem(key)) || 0; } catch { /* no storage */ }
    const newBest = !best || p.finishT < best;
    if (newBest) {
      best = p.finishT;
      try { localStorage.setItem(key, String(best)); } catch { /* ignore */ }
    }
    const stars = place === 1 ? 3 : place <= 3 ? 2 : 1;
    try { if (stars > Number(localStorage.getItem(key + '-stars') || 0)) localStorage.setItem(key + '-stars', String(stars)); } catch { /* ignore */ }
    const winner = standings[0];
    this.result = {
      win: place === 1,
      place,
      title: place === 1 ? (LOOP ? 'Raja Sepang!' : 'Raja Genting!') : place <= 3 ? `Podium: ${ordinal(place)}` : `${ordinal(place)} of 8`,
      reason: place === 1
        ? `${LOOP ? `${this.laps} laps of Sepang` : 'Genting Sempah to the top'} in ${fmtTime(p.finishT, true)}. Teh tarik's on them.`
        : `${winner.name} took it in ${fmtTime(winner.time, true)}; you were ${(p.finishT - winner.time).toFixed(1)} s behind.`,
      time: p.finishT,
      stars,
      standings,
      facts: [
        { label: 'Time', value: fmtTime(p.finishT, true) },
        ...(LOOP ? [{ label: 'Best lap', value: fmtTime(this.bestLap, true) }] : []),
        { label: 'Top speed', value: `${Math.round(this.stats.topKmh)} km/h` },
        { label: p.isBike ? 'Times you fell off' : 'Spins', value: String(this.stats.crashes) },
        { label: 'Rivals overtaken', value: String(this.stats.overtakes) },
        { label: 'Bumps', value: String(this.stats.bumps) },
      ],
      best,
      newBest,
    };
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
    const voice: Talker['voice'] = c.id % 3 === 0 ? (c.id % 2 ? 'f1' : 'f2') : c.id % 2 ? 'm1' : 'm2';
    this.events.voice(kind, p.x, p.z, 1, { text, voice, rate: 0.95 + (c.id % 7) * 0.016, muffled: !c.isBike });
  }

  /** A rival says something (not too often, unless it matters). */
  private rivalSay(r: Racer, text: string, kind: 'angry' | 'sorry', force = false) {
    const last = this.rivalTalkAt.get(r.id) ?? -9;
    if (!force && this.time - last < 4) return;
    this.rivalTalkAt.set(r.id, this.time);
    this.rivalBubbles.set(r.id, { text, life: 2.6, kind });
    const def = RIVALS.find((d) => d.name === r.name);
    const w = worldAt(r.s, r.x, this.p);
    this.events.voice(kind, w.x, w.z, 1, { text, voice: def?.voice ?? 'm1', rate: 0.97 + (r.id % 5) * 0.02, muffled: !r.isBike });
  }

  private playerSay(text: string, force = false) {
    if (!force && this.time - this.lastPlayerTalk < 2.5) return;
    this.lastPlayerTalk = this.time;
    this.playerBubble = { text, life: 2.2 };
    const w = worldAt(this.player.s, this.player.x, this.p);
    this.events.voice('angry', w.x, w.z, 1, { text, voice: 'p', rate: 1 });
  }

  speakers(): Speaker[] {
    const out: Speaker[] = [];
    for (const c of this.traffic.cars) {
      if (!c.bubble) continue;
      const r = this.traffic.roofOf(c, this.p);
      out.push({ key: `c${c.id}`, x: r.x, y: r.y, z: r.z, text: c.bubble.text, kind: c.bubble.kind, life: c.bubble.life, pin: true });
    }
    for (const r of this.rivals) {
      const b = this.rivalBubbles.get(r.id);
      if (!b) continue;
      const h = r.headWorld(this.v3);
      out.push({ key: `r${r.id}`, x: h.x, y: h.y + 0.3, z: h.z, text: `${r.name}: ${b.text}`, kind: b.kind, life: b.life, pin: true });
    }
    if (this.playerBubble) {
      const h = this.player.headWorld(this.v3);
      out.push({ key: 'me', x: h.x, y: h.y + 0.3, z: h.z, text: this.playerBubble.text, kind: 'player', life: this.playerBubble.life, pin: true });
    }
    return out;
  }

  syncVisuals(alpha: number, time: number) {
    // Far off (or lost in the mist), nobody's drawn.
    const near = SIGHT * Math.max(0.3, Math.exp(-this.fog * 2.6)), you = this.player;
    VEHICLE_NIGHT.on = this.lightsOn;
    this.shadows.begin();
    for (const r of this.racers) {
      const far = r === you ? 0 : r.root.position.distanceTo(you.root.position);
      r.sync(alpha, time, this.lightsOn, r === you && this.flashing, far);
      if (far > near) r.root.visible = false;
      if (!r.root.visible) continue;
      r.root.updateMatrix();
      this.shadows.put(r.root.matrix, r.isBike ? BIKE_SHADOW : SPORTS);
    }
    this.traffic.sync(alpha, time, you.s, near, this.shadows);
    this.shadows.end();
  }

  /** The race road's total length, for the HUD. */
  get routeLen() { return UP.len; }
}
