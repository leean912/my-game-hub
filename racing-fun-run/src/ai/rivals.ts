import { chance, clamp, rand } from '../core/math.ts';
import { CIRCUIT, FINISH_S, LINE_K, frameAt, gapAlong, idealX, laneX, trackAt, type Frame } from '../route/route.ts';
import type { RaceControls, Racer } from '../vehicle/racer.ts';
import { curvatureAhead, paceAt, paceProfile } from './pace.ts';
import type { Veh } from './traffic.ts';

// The rivals' riding: the same bike or car as yours, with a computer on the
// controls (throttle, brake, steering; the same physics as you, so no cheating).
//
// Speed: each rival knows how fast each bend can be taken at the share of its
// grip it dares to use (its skill), and brakes in time for it. Now and then it
// gets one wrong and runs wide. Into a hairpin too hot, it throws it into a drift.
// Line: wide into a bend, clip the inside, out again (round the circuit, along
// its racing line); round traffic and each other through whichever gap is open,
// or sit behind if there's none.
// Rough stuff: if you're right behind and faster, it moves across to cover
// your line; alongside, the rough ones lean into you.
// Once it's finished it eases off and drives on, until it's out of everybody's
// way (see Game).

export interface RivalCtx {
  racers: Racer[];
  player: Racer;
  cars: Veh[];
  /** Traffic is only about near you; rivals far from you get a slowdown instead. */
  trafficNear: (s: number) => boolean;
  hiddenTraffic: number;
  time: number;
  /** The finish (s); past it they ease off. */
  finishS?: number;
}

/** Over the line it eases off, to this share of its race pace over this far (m), starting EASE_FROM m past it. */
const EASED_OFF = 0.6, EASE_FROM = 60, EASE_OVER = 300;

/** Two racers pressed together (m of overlap) are still side by side, not one in front of the other. */
const TOUCH = 0.1;

const F: Frame = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
const EDGES = { left: 0, right: 0 };

interface Obstacle { s: number; v: number; len: number; lo: number; hi: number; racer: Racer | null }

export class RivalAI {
  readonly r: Racer;
  /** Share of its grip it uses in the bends (0.8 = careful .. 0.98 = on the limit). */
  skill: number;
  /** How rough (0..1): blocking, leaning on you. */
  aggro: number;
  private pace: Float32Array;
  private lineX = 0;
  /** Round the circuit: how far off the racing line it's going (round someone, or leaning on you). */
  private off = 0;
  /** A bend it's getting wrong (too fast) until this s. */
  private mistakeUntil = -1;
  private nextMistakeCheck = 0;
  private bumpT = 0;
  private bumpCd = rand(3, 8);
  /** Drifting round a hairpin (seconds left). */
  private hb = 0;
  /** Stuck behind traffic right now (it flashes: a car in the right lane moves over). */
  stuck = false;
  /** Covering your line for a moment. */
  private coverT = 0;
  private obs: Obstacle[] = [];
  /** Out of sight, it rides through a slowdown for the traffic you can't see. */
  hidden = false;

  constructor(r: Racer, skill: number, aggro: number) {
    this.r = r;
    this.skill = skill;
    this.aggro = aggro;
    const sp = r.spec;
    // How fast it dares take the bends, and how hard it brakes for them.
    this.pace = paceProfile(sp.turnG * skill * 0.97, sp.brake * 0.72, sp.topKmh / 3.6, LINE_K);
  }

  /** Annoy it (you shouted at it, bumped it): rougher from now on. */
  provoke(amount: number) {
    this.aggro = Math.min(1, this.aggro + amount);
  }

  controls(dt: number, ctx: RivalCtx, out: RaceControls): RaceControls {
    const r = this.r;
    out.throttle = 0; out.brake = 0; out.steer = 0; out.drift = false;
    if (r.state !== 'riding') return out;
    // Over the line it drives on: standing there it would block the road for whoever is still racing.
    const past = r.s - (ctx.finishS ?? FINISH_S) - EASE_FROM, done = past > 0;
    const f = frameAt(r.s, F);
    const v = r.v;
    const w = r.spec.width;
    const edges = trackAt(r.s, EDGES);
    const halfL = edges.left - w / 2 - (r.isBike ? 0.2 : 0.3), halfR = edges.right + w / 2 + (r.isBike ? 0.2 : 0.3);

    // ---- how fast
    let vAllowed = paceAt(this.pace, r.s + v * 0.3) * Math.sqrt(r.grip);
    // Getting one wrong: carries too much speed into a bend.
    if (r.s > this.nextMistakeCheck) {
      this.nextMistakeCheck = r.s + 150;
      const bendSoon = paceAt(this.pace, r.s + 80) < v - 6;
      if (bendSoon && chance((1 - this.skill) * 0.9)) this.mistakeUntil = r.s + 160;
    }
    if (r.s < this.mistakeUntil) vAllowed *= 1.13;
    this.hidden = !ctx.trafficNear(r.s);
    if (this.hidden) vAllowed *= 1 - ctx.hiddenTraffic;
    if (done) vAllowed *= 1 - (1 - EASED_OFF) * Math.min(1, past / EASE_OVER);

    // ---- where across the road: the racing line
    const kNear = curvatureAhead(r.s, 4, 4 + Math.max(16, v * 1.1));
    const kFar = curvatureAhead(r.s, 25 + v * 1.2, 50 + v * 1.8);
    const half = (halfL - halfR) / 2, mid = (halfL + halfR) / 2;
    // How far ahead it looks to steer (shorter round the circuit, to stay on its line through the esses).
    const L = CIRCUIT ? clamp(v * 0.55, 6, 22) : clamp(v * 0.9, 6, 30);
    const line = CIRCUIT ? clamp(idealX(r.s + L), halfR, halfL) : 0;
    let target = CIRCUIT ? line : mid + clamp(kNear * 160 - kFar * 70, -1, 1) * half;

    // ---- traffic and the other racers: find the way through
    // Every few centimetres across the road (lanes, the line between them, the shoulder), how far ahead it's
    // clear for something your width; go for the best gap you can get to. A bike splits lanes and takes the
    // shoulder; a car needs a lane (stuck behind something in the right lane, it flashes it over: see Game).
    const look = clamp(v * 2.6, 25, 95);
    const len = r.spec.length;
    const margin = r.isBike ? 0.2 : 0.35;
    const obstacles = this.obs;
    obstacles.length = 0;
    for (const c of ctx.cars) {
      const d = gapAlong(c.s, r.s);
      if (d < -c.len - 3 || d > look + 10) continue;
      // A car changing lanes takes up both while it does.
      let lo = c.x - c.w / 2, hi = c.x + c.w / 2;
      if (c.pendingLane >= 0) { const tx = laneX(c.pendingLane); lo = Math.min(lo, tx - c.w / 2); hi = Math.max(hi, tx + c.w / 2); }
      obstacles.push({ s: r.s + d, v: c.v, len: c.len, lo, hi, racer: null });
    }
    for (const o of ctx.racers) {
      if (o === r || o.state === 'gone' || o.state === 'down' && o.v > 1) continue;
      const d = gapAlong(o.s, r.s);
      if (d < -o.spec.length - 3 || d > look + 10) continue;
      obstacles.push({ s: r.s + d, v: o.v, len: o.spec.length, lo: o.x - o.spec.width / 2, hi: o.x + o.spec.width / 2, racer: o });
    }
    /** Clear distance ahead at x, the speed of whatever ends it, and whether that's too close to a racer beside it. */
    const clearAt = (x: number) => {
      let dist = look, sp = 99, tight = false;
      const a = x - w / 2 - margin, b = x + w / 2 + margin;
      for (const o of obstacles) {
        if (b < o.lo || a > o.hi) continue;
        const gap = o.s - r.s - (o.len + len) / 2;
        if (o.s - r.s < -(o.len + len) / 2) continue; // behind
        if (gap > 3 && o.v > v - 0.3) continue; // pulling away (or keeping pace): not in the way
        // Level with another racer, it would rather have more room, but there's nothing to brake for: side by side
        // on the grid, both would wait for the other, for ever.
        if (gap < 0 && o.racer && (a + margin + TOUCH > o.hi || b - margin - TOUCH < o.lo)) { tight = true; continue; }
        const d = Math.max(0, gap);
        if (d < dist) { dist = d; sp = o.v; }
      }
      return { dist, sp, tight };
    };
    /** Can it get across from where it is to x without hitting something beside it? */
    const reachable = (x: number) => {
      const a = Math.min(r.x, x) - w / 2 - margin * 0.6, b = Math.max(r.x, x) + w / 2 + margin * 0.6;
      const t = Math.abs(x - r.x) / 2.6;
      for (const o of obstacles) {
        if (b < o.lo || a > o.hi) continue;
        // Overlapping lengthways now, or about to be before it's across.
        const gap = o.s - r.s - (o.len + len) / 2;
        if (o.s - r.s < -(o.len + len) / 2 - 0.5) continue;
        if (gap < Math.max(1.5, (v - o.v) * t)) {
          // Already level with it on this side: only a problem if it sits between here and x.
          if (r.x >= o.hi + w / 2 && x >= o.hi + w / 2) continue;
          if (r.x <= o.lo - w / 2 && x <= o.lo - w / 2) continue;
          return false;
        }
      }
      return true;
    };
    let best = target, bestScore = -1e9, bestClear = look, bestSp = 99;
    // On the circuit the racing line, if it's clear, wins outright.
    const onLine = CIRCUIT ? clearAt(line) : null;
    if (onLine && !onLine.tight && onLine.dist >= look && reachable(line)) { bestScore = 0; bestClear = onLine.dist; }
    else for (let x = halfR; x <= halfL + 1e-6; x += 0.25) {
      const c = clearAt(x);
      if (!reachable(x)) continue;
      const clear = c.tight ? 0 : c.dist;
      const score = clear - Math.abs(x - r.x) * 2.2 - Math.abs(x - target) * (clear >= look ? 1.2 : 0.4);
      if (score > bestScore) { bestScore = score; best = x; bestClear = c.dist; bestSp = c.sp; }
    }
    const blocked = bestClear < look;
    if (bestScore > -1e9) target = best;
    // Nowhere better than right behind something: follow it (brake in time).
    const follow = (dist: number, sp: number) => Math.sqrt(Math.max(0, sp * sp + 2 * 6 * Math.max(0, dist - 4)));
    if (blocked && bestSp < v) vAllowed = Math.min(vAllowed, follow(bestClear, bestSp));
    // And whatever is right in front now, until it's across into the gap: brake for it if it can't get there in time.
    const now = clearAt(r.x);
    if (now.dist < look && now.sp < v) {
      const across = Math.abs(target - r.x) / 2.6 + 0.4;
      if (Math.abs(target - r.x) < 0.3 || now.dist / Math.max(0.1, v - now.sp) < across) vAllowed = Math.min(vAllowed, follow(now.dist, now.sp));
    }
    /** Stuck behind traffic: it flashes (a car in the right lane moves over: see Game). */
    this.stuck = blocked && bestClear < 30 && bestSp < vAllowed - 2;
    const blocker = blocked && bestClear < 40;

    // ---- rough stuff with you (not once either of you has finished)
    const p = ctx.player;
    if (p.state === 'riding' && p.finishT < 0 && !blocker && !done) {
      const ds = gapAlong(r.s, p.s);
      // You're right behind and coming: cover your line.
      if (ds > 3 && ds < 22 && p.v > v - 0.5 && Math.abs(kNear) < 1 / 90 && this.coverT <= 0 && chance(this.aggro * dt * 2)) this.coverT = rand(1, 2.5);
      if (this.coverT > 0) {
        this.coverT -= dt;
        if (ds > 2) target = clamp(p.x, halfR, halfL);
      }
      // Alongside: lean on you.
      this.bumpCd -= dt;
      if (Math.abs(ds) < len && Math.abs(p.x - r.x) < (w + p.spec.width) / 2 + 1.4 && this.bumpCd <= 0 && Math.abs(kNear) < 1 / 60) {
        this.bumpCd = rand(4, 10) * (1.4 - this.aggro);
        if (chance(this.aggro * 0.7)) this.bumpT = 0.55;
      }
    }
    if (this.bumpT > 0) {
      this.bumpT -= dt;
      target = p.x;
    }
    // Ease across to the target (no sudden darts). Round the circuit it's the way off the racing line that
    // eases, so the line itself is followed as it sweeps from one side of the track to the other.
    let tx: number;
    if (CIRCUIT) {
      this.off += clamp(target - line - this.off, -3.2 * dt, 3.2 * dt);
      tx = clamp(line + this.off, halfR, halfL);
    } else {
      this.lineX += clamp(target - this.lineX, -3.2 * dt, 3.2 * dt);
      if (Math.abs(this.lineX - r.x) > 3) this.lineX = r.x + Math.sign(this.lineX - r.x) * 3;
      tx = clamp(this.lineX, halfR, halfL);
    }

    // ---- steer: follow the road's bend, and turn towards the target a little way ahead
    const psiWant = Math.atan2(tx - r.x, L);
    const omegaRoad = (f.k * v * Math.cos(r.psi)) / (1 - f.k * r.x);
    const omega = omegaRoad + 2.6 * (psiWant - r.psi);
    const tm = Math.max(0.05, r.turnMax());
    out.steer = clamp(omega / tm, -1, 1);
    // A drift round a hairpin it's arriving at too fast.
    if (Math.abs(f.k) > 1 / 22 && v > 9 && Math.abs(out.steer) > 0.95 && this.hb <= 0 && chance(0.3 * dt * 60)) this.hb = 0.5;
    if (this.hb > 0) { this.hb -= dt; out.drift = true; }

    // ---- throttle and brake
    if (v < vAllowed - 0.4) out.throttle = 1;
    else if (v > vAllowed + 0.8) out.brake = clamp((v - vAllowed) / 5, 0.25, 1);
    return out;
  }
}
