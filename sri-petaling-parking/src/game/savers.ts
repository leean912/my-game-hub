import { BAY_DEPTH, BAY_WIDTH, KERB_H, MAP, frameAt, projectOnPolyline } from '../world/mapData.ts';
import { RUNS, type Run } from '../world/sidewalks.ts';
import { EDGES } from '../ai/roadGraph.ts';
import { Ped, circleInBox, type PedKind, type Pedestrians, type VoiceKind } from '../ai/pedestrians.ts';
import type { AICar, PlayerInfo, Traffic } from '../ai/traffic.ts';
import type { Bay } from '../world/bays.ts';
import { chance, clamp, pick, rand, wrapAngle } from '../core/math.ts';
import { TALK, HOLD_LINES, HONKED_LINES, SHOOED_LINES, GAVE_UP_LINES, FRIEND_HERE_LINES, BEATEN_LINES, FRIEND_LOST_LINES } from './lines.ts';

// Bay savers ("chop parking"): now and then someone is standing in a free bay
// to keep it for a car that's "on the way". Nobody can park there while
// they're in it. Honk at them (H) and, depending on who they are:
//
//   soft     - moves after a honk or two ("Ok ok, ambik la!")
//   stubborn - argues back and holds out for ages (many honks, or a long wait)
//   friend   - really is waiting for a friend: after a while the friend's car
//              turns up (from behind you if it can), and when it gets close
//              they step aside and wave it in. Get into the bay first or it's gone.
//
// Ramming them doesn't work: it's -100 for bumping a pedestrian and they
// just stand back up and carry on saving the bay.

export type SaverMood = 'soft' | 'stubborn' | 'friend';
export type SaverPhase = 'walkIn' | 'hold' | 'aside' | 'leave';
/** Why a saver left the bay. */
export type SaverExit = 'shooed' | 'gaveUp' | 'friendFailed' | 'friendParked' | 'beaten';

export interface Saver {
  ped: Ped;
  bay: Bay;
  mood: SaverMood;
  phase: SaverPhase;
  /** Honks taken so far, and how many it takes to shoo them. */
  honks: number;
  need: number;
  /** Seconds (counted while you're nearby) before they give up on their own. */
  patience: number;
  nearT: number;
  honkCd: number;
  talkCd: number;
  /** Friend: seconds (while you're nearby) until their car turns up, the car, and failed spawn attempts. */
  carT: number;
  car: AICar | null;
  carTries: number;
  /** Where they stand in the bay. */
  spot: { x: number; z: number };
  /** You've been told about this one. */
  spotted: boolean;
  t: number;
}

export interface SaverHooks {
  said(p: Ped, kind: VoiceKind): void;
  /** First time you come near a saved bay. */
  spotted(s: Saver): void;
  /** Their friend's car is on its way. */
  friendComing(s: Saver, car: AICar): void;
  /** They've stopped saving the bay (it's free now unless their friend parked in it). */
  left(s: Saver, why: SaverExit): void;
}

/** At most this many bays saved at once. */
export const MAX_SAVERS = 2;


function weightedMood(aggression: number): SaverMood {
  const r = Math.random();
  const soft = 0.45 - 0.15 * aggression, stubborn = 0.27 + 0.08 * aggression;
  return r < soft ? 'soft' : r < soft + stubborn ? 'stubborn' : 'friend';
}

/** The walkway run behind a bay (same street, same side), and where along it the bay is. */
function runBehind(bay: Bay): { run: Run; s: number } | null {
  const seg = EDGES[bay.lane]?.seg;
  if (seg === undefined) return null;
  const P = MAP.segments[seg].pts;
  const s = projectOnPolyline(P, bay.x, bay.z).s;
  const f = frameAt(P, s);
  // Left of the street's direction is (tz, -tx), as in runPoint(); side +1 is the left.
  const side = (bay.x - f.x) * f.tz - (bay.z - f.z) * f.tx > 0 ? 1 : -1;
  let best: Run | null = null;
  let bestOff = 1.5;
  for (const r of RUNS) {
    if (r.seg !== seg || r.side !== side) continue;
    const off = Math.abs(s - clamp(s, r.s0, r.s1));
    if (off < bestOff) { best = r; bestOff = off; }
  }
  return best ? { run: best, s } : null;
}

export class Savers {
  list: Saver[] = [];
  private peds: Pedestrians;
  private traffic: Traffic;
  private hooks: SaverHooks;
  /** 0..1 from the level: more stubborn ones and friends on harder levels. */
  aggression = 0;

  constructor(peds: Pedestrians, traffic: Traffic, hooks: SaverHooks) {
    this.peds = peds;
    this.traffic = traffic;
    this.hooks = hooks;
  }

  clear() {
    for (const s of this.list) {
      if (s.bay.saver === s.ped.id) s.bay.saver = -1;
      const i = this.peds.peds.indexOf(s.ped);
      if (i >= 0) this.peds.peds.splice(i, 1);
    }
    this.list = [];
  }

  /** The person saving `bay`, if anyone. */
  of(bay: Bay) {
    return this.list.find((s) => s.bay === bay && (s.phase === 'walkIn' || s.phase === 'hold'));
  }

  /**
   * Someone starts saving `bay`. `standing` = already there (round start),
   * otherwise they step off the walkway into it. Returns the saver, or null if
   * the bay can't be saved (taken, blocked, being driven into, or enough
   * people at it already).
   */
  add(bay: Bay, standing: boolean, mood: SaverMood = weightedMood(this.aggression)): Saver | null {
    if (this.list.length >= MAX_SAVERS || bay.occupied || bay.leaving || bay.blocked || bay.saver >= 0 || bay.reservedBy >= 0) return null;
    const behind = runBehind(bay);
    if (!behind) return null;
    // Their friend has to be able to swing in (not right at the start of the street, nothing in the way).
    if (mood === 'friend' && (bay.aiAvoid || bay.s < 14)) mood = 'stubborn';
    const kind: PedKind = mood === 'friend' ? 'phone' : mood === 'stubborn' ? (chance(0.5) ? 'slow' : 'normal') : 'normal';
    const p = new Ped(kind, behind.run);
    p.state = 'save';
    p.rude = mood !== 'soft';
    const spot = { x: bay.x - bay.ux * 0.5, z: bay.z - bay.uz * 0.5 };
    const kerb = this.kerbPoint(bay);
    if (standing) {
      p.x = spot.x;
      p.z = spot.z;
      p.y = 0;
      p.heading = Math.atan2(-bay.ux, -bay.uz);
    } else {
      p.x = kerb.x;
      p.z = kerb.z;
      p.y = KERB_H;
      p.heading = Math.atan2(-bay.ux, -bay.uz);
      p.setPath([
        { x: bay.x + bay.ux * (BAY_DEPTH / 2 - 0.25), z: bay.z + bay.uz * (BAY_DEPTH / 2 - 0.25), y: 0 },
        { x: spot.x, z: spot.z, y: 0 },
      ]);
    }
    p.px = p.x;
    p.pz = p.z;
    p.py = p.y;
    p.ph = p.heading;
    const s: Saver = {
      ped: p, bay, mood, phase: standing ? 'hold' : 'walkIn',
      honks: 0,
      need: mood === 'soft' ? 1 + Math.floor(rand(0, 3)) : mood === 'stubborn' ? 8 + Math.floor(rand(0, 5)) : 5 + Math.floor(rand(0, 4)),
      patience: mood === 'soft' ? rand(30, 45) : mood === 'stubborn' ? rand(75, 110) : Infinity,
      nearT: 0, honkCd: 0, talkCd: rand(0.5, 2),
      carT: rand(8, 20), car: null, carTries: 0,
      spot, spotted: false, t: 0,
    };
    bay.saver = p.id;
    this.peds.peds.push(p);
    this.list.push(s);
    return s;
  }

  /** On the walkway right behind the bay. */
  private kerbPoint(bay: Bay) {
    return { x: bay.x + bay.ux * (BAY_DEPTH / 2 + 0.7), z: bay.z + bay.uz * (BAY_DEPTH / 2 + 0.7) };
  }

  update(dt: number, player: PlayerInfo) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const s = this.list[i];
      const p = s.ped;
      if (p.gone || !this.peds.peds.includes(p)) {
        if (s.bay.saver === p.id) s.bay.saver = -1;
        this.list.splice(i, 1);
        continue;
      }
      s.t += dt;
      s.honkCd -= dt;
      s.talkCd -= dt;
      const d = Math.hypot(player.x - s.bay.x, player.z - s.bay.z);
      const blocked = (nx: number, nz: number) => circleInBox(nx, nz, 0.26, player) > 0;
      if (p.gestureT > 0 && p.gesture === 'stumble') continue; // knocked over: the walking code handles the stumble
      switch (s.phase) {
        case 'walkIn':
          if (p.advance(dt, blocked)) s.phase = 'hold';
          break;
        case 'hold':
          this.hold(s, dt, d, player, blocked);
          break;
        case 'aside': {
          if (p.wi < p.wps.length) p.advance(dt, blocked);
          else if (p.gestureT <= 0) {
            // Waving their friend in.
            const c = s.car;
            p.gesture = 'wave';
            p.gestureT = 0.9;
            p.faceH = c ? Math.atan2(c.x - p.x, c.z - p.z) : Math.atan2(-s.bay.ux, -s.bay.uz);
          }
          const c = s.car;
          const carHere = !!c && this.traffic.cars.includes(c);
          if (s.bay.occupied) {
            // Their friend parked (and has settled in), or somebody else got in first.
            if (!carHere || c!.state === 'parked') this.leave(s, carHere && c!.bay !== s.bay ? 'beaten' : 'friendParked');
          } else if (!carHere || c!.chopFor !== s.bay.id) {
            this.leave(s, 'beaten', pick(BEATEN_LINES), player); // it gave up on the bay: you were in the way
          } else if (s.t > 60) {
            this.leave(s, 'friendFailed', pick(FRIEND_LOST_LINES)); // stuck somewhere for ages
          }
          break;
        }
        case 'leave':
          if (p.advance(dt, blocked)) this.release(s, i);
          else if (p.blockedT > 4) this.release(s, i);
          break;
      }
    }
  }

  private hold(s: Saver, dt: number, d: number, player: PlayerInfo, blocked: (x: number, z: number) => boolean) {
    const p = s.ped;
    // Pushed off their spot (by your car)? Walk back to it once there's room.
    if (Math.hypot(p.x - s.spot.x, p.z - s.spot.z) > 0.5 && p.gestureT <= 0) {
      if (p.wi >= p.wps.length) p.setPath([{ x: s.spot.x, z: s.spot.z, y: 0 }]);
      p.advance(dt, blocked);
    } else if (p.gestureT <= 0) {
      p.heading = wrapAngle(p.heading + clamp(wrapAngle(Math.atan2(-s.bay.ux, -s.bay.uz) - p.heading), -4 * dt, 4 * dt));
    }
    if (d < 60) s.nearT += dt;
    if (!s.spotted && d < 45) {
      s.spotted = true;
      this.hooks.spotted(s);
    }
    // Telling you (and everyone) the bay is taken.
    if (d < 35 && s.talkCd <= 0 && !p.bubble) {
      this.say(s, pick(HOLD_LINES[s.mood]), s.mood === 'soft' ? 'sorry' : 'angry');
      if (p.gestureT <= 0) {
        p.gesture = 'wave';
        p.gestureT = 1.1;
        p.faceH = Math.atan2(player.x - p.x, player.z - p.z);
      }
      s.talkCd = TALK.saverAnnounce * rand(0.75, 1.3);
    }
    if (s.nearT > s.patience) return this.leave(s, 'gaveUp', pick(GAVE_UP_LINES));
    if (s.mood !== 'friend') return;
    // Their friend's car: it turns up after a while (counted while you're around).
    if (!s.car) {
      if (d < 160) s.carT -= dt;
      if (s.carT > 0) return;
      const car = this.traffic.spawnFriend(s.bay, player);
      if (car) {
        s.car = car;
        this.hooks.friendComing(s, car);
      } else if (++s.carTries > 4) {
        // Nobody's coming after all: they just dig in.
        s.mood = 'stubborn';
        s.need = Math.max(s.need, s.honks + 4);
        s.patience = s.nearT + rand(40, 60);
      } else s.carT = 2;
    } else if (!this.traffic.cars.includes(s.car) || s.car.chopFor !== s.bay.id) {
      this.leave(s, 'friendFailed', pick(FRIEND_LOST_LINES));
    }
  }

  /** Their friend is turning into the bay: step out of it onto the walkway and wave them in. */
  friendCommitted(bay: Bay, car: AICar) {
    const s = this.list.find((q) => q.bay === bay && q.car === car && q.phase === 'hold');
    if (!s) return;
    const p = s.ped;
    s.phase = 'aside';
    s.t = 0;
    bay.saver = -1;
    const side = chance(0.5) ? 1 : -1;
    const k = this.kerbPoint(bay);
    const off = BAY_WIDTH / 2 + 0.7;
    p.setPath([
      { x: bay.x + bay.ux * (BAY_DEPTH / 2 - 0.3) + bay.tx * side * 0.6, z: bay.z + bay.uz * (BAY_DEPTH / 2 - 0.3) + bay.tz * side * 0.6, y: 0 },
      { x: k.x + bay.tx * side * off, z: k.z + bay.tz * side * off, y: KERB_H },
    ]);
    p.mul = 1.5;
    this.say(s, pick(FRIEND_HERE_LINES), 'sorry');
  }

  /**
   * You honked at (x, z), facing `heading`. Savers in front of you (or right
   * beside you) take it: each honk counts once (not for horn-mashing), and
   * once they've had enough they leave. Returns how many reacted.
   */
  honk(x: number, z: number, heading: number) {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    let n = 0;
    for (const s of this.list) {
      if (s.phase !== 'hold' && s.phase !== 'walkIn') continue;
      const p = s.ped;
      const rx = p.x - x, rz = p.z - z, d = Math.hypot(rx, rz);
      if (d > 25 || (d > 8 && rx * fx + rz * fz < d * 0.3)) continue;
      const talk = Math.random() < TALK.honked;
      if (s.honkCd > 0) { n++; continue; }
      s.honkCd = 0.8;
      s.honks++;
      n++;
      p.alert = s.mood !== 'friend'; // (the one waiting for a friend stays on the phone)
      if (s.honks >= s.need) {
        this.leave(s, 'shooed', pick(SHOOED_LINES[s.mood]), { x, z });
        continue;
      }
      // They always react; only sometimes out loud.
      if (s.mood === 'soft') {
        if (talk) this.say(s, pick(HONKED_LINES.soft), 'sorry');
        p.gesture = 'sorry';
        p.gestureT = 0.6;
      } else {
        if (talk) this.say(s, pick(HONKED_LINES[s.mood]), 'angry');
        p.gesture = 'scold';
        p.gestureT = rand(1.1, 1.6);
      }
      p.faceH = Math.atan2(x - p.x, z - p.z);
      s.talkCd = Math.max(s.talkCd, 3);
    }
    return n;
  }

  /** Stop saving the bay and walk off onto the walkway. */
  private leave(s: Saver, why: SaverExit, line?: string, at?: { x: number; z: number }) {
    const p = s.ped;
    const bay = s.bay;
    if (bay.saver === p.id) bay.saver = -1;
    const wasAside = s.phase === 'aside';
    s.phase = 'leave';
    if (line) {
      const angry = why !== 'friendParked' && !(why === 'shooed' && s.mood === 'soft');
      this.say(s, line, angry ? 'angry' : 'sorry');
      if (angry && at) {
        p.gesture = 'scold';
        p.gestureT = 1.2;
        p.faceH = Math.atan2(at.x - p.x, at.z - p.z);
      }
    }
    if (wasAside) p.setPath([]);
    else {
      const k = this.kerbPoint(bay);
      p.setPath([
        { x: bay.x + bay.ux * (BAY_DEPTH / 2 - 0.25), z: bay.z + bay.uz * (BAY_DEPTH / 2 - 0.25), y: 0 },
        { x: k.x, z: k.z, y: KERB_H },
      ]);
    }
    p.mul = why === 'shooed' && s.mood === 'soft' ? 1.4 : 1;
    this.hooks.left(s, why);
  }

  /** Back to being an ordinary pedestrian on the walkway. */
  private release(s: Saver, i: number) {
    const p = s.ped;
    const behind = runBehind(s.bay);
    if (behind) this.peds.adopt(p, behind.run, behind.s);
    else p.gone = true;
    this.list.splice(i, 1);
  }

  private say(s: Saver, text: string, kind: VoiceKind) {
    s.ped.say(text, kind, 2.6);
    this.hooks.said(s.ped, kind);
  }
}
