import * as THREE from 'three';
import { clamp, damp, lerp } from '../core/math.ts';
import { frameAt, laneX, worldAt, type Frame } from '../route/route.ts';
import { buildBikeRig, poseRider, type BikeRig } from './bikeMesh.ts';
import { BIKES, type BikeSpec } from './bikes.ts';
import type { RiderLook } from './people.ts';

// Your bike, tracked in road coordinates (s along the road, x across it, + =
// left) but steered like a real one: it has a heading, A/D turn it, and it only
// ever goes where it's pointing. Let go and it stops turning and holds that
// heading, so nothing steers for you: where the road bends you lean into it
// yourself, or ride straight on into the barrier. The lean you see is what that
// turn needs (speed × turn rate). The keys are on/off, so the steering eases in:
// a tap is a small turn, holding the key turns harder.
//
// Superman (Space, on any bike): lie flat on the bike with both legs stretched
// out behind. Less wind, so a higher top speed, but steering from up on the
// tank is heavy, and with your legs out back you can't kick anyone.
//
// Balance (0-100) is what keeps you on: every knock (a mirror, a kick that
// bounces back, a pothole, a tyre strip, a scrape) takes some and sets off a
// wobble. It comes back while you ride clean. At 0 you're off.

export interface BikeControls {
  throttle: number;
  brake: number;
  /** +1 = left, -1 = right. */
  steer: number;
}
export const NO_CONTROLS: BikeControls = { throttle: 0, brake: 0, steer: 0 };

/** Live tuning (the debug panel's sliders). */
export const bikeTuning = {
  /** How fast the steering builds up while you hold A/D (per second; full lock after 1/this s). */
  steerRamp: 5,
  /** Superman: extra top speed (km/h), and how much of your steering is left (0..1). */
  supermanKmh: 20,
  supermanSteer: 0.45,
  /** Balance regained per second while riding clean. */
  balanceRecover: 16,
  /** Seconds lying on the road after a crash. */
  downTime: 3,
};

const KICK_TIME = 0.45;
/** A crashed bike slides on in a straight line, so bends carry it wide. */
const CRASH_DRIFT = 0.12;
/** How much of the real lean for a turn you see (less is calmer), and how quickly it follows. */
const LEAN_LOOK = 0.75;
const LEAN_RATE = 6;
/** The furthest the bike can point away from the road's direction (rad). */
const HEADING_MAX = 0.6;
const RIDER_LOOK: RiderLook = { skin: 0xc68a5e, shirt: 0xf2c14e, pants: 0x1f2a44, helmet: 0xf2f2f2 };

export interface Kick { side: 1 | -1; t: number; resolved: boolean }

/** The rider and bike sliding down the road after a crash. */
interface Crash {
  /** Rider: along, across, height (m), and velocities; tumbling angles. */
  rs: number; rx: number; ry: number; vs: number; vxr: number; vy: number;
  rot: THREE.Euler; spin: THREE.Vector3;
  /** Which way the bike fell (+1 = onto its left). */
  side: number;
}

export class PlayerBike {
  spec: BikeSpec = BIKES[0];
  rig: BikeRig;
  s = 0;
  x = laneX(0);
  v = 0;
  /** Heading relative to the road (rad, + = pointing left of it). */
  psi = 0;
  /** How fast you're turning (rad/s, + = left). */
  omega = 0;
  lean = 0;
  yaw = 0;
  balance = 100;
  wobble = 0;
  private wobbleT = 0;
  /** Superman on (Space toggles it), and 0..1 how far into the pose. */
  superman = false;
  superAmt = 0;
  throttle = 0;
  kick: Kick | null = null;
  state: 'riding' | 'down' = 'riding';
  downT = 0;
  /** Seconds of "just got back on": traffic can't hurt you, the bike blinks. */
  invuln = 0;
  /** Road grip, 1 = dry; the game lowers it in the rain and on gravel. */
  grip = 1;
  /** Head turned toward whoever you're shouting at (rad), decays. */
  headYaw = 0;
  /** Seconds since the last knock (balance only comes back after a moment). */
  private sinceJolt = 9;
  /** The steering after easing in (-1..1). */
  private steerIn = 0;
  /** Sideways slide of the bike on its side after a crash (m/s). */
  private slideVx = 0;
  private prev = { s: 0, x: 0, lean: 0, yaw: 0 };
  crash: Crash | null = null;
  private scene: THREE.Object3D | null;
  private frame: Frame = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
  private p = { x: 0, y: 0, z: 0 };
  private riderBox = new THREE.Box3();

  constructor(scene: THREE.Object3D | null, spec: BikeSpec = BIKES[0]) {
    this.scene = scene;
    this.spec = spec;
    this.rig = buildBikeRig(spec.id, spec.color, RIDER_LOOK);
    scene?.add(this.rig.root);
  }

  /** Swap to another bike (rebuilds the model). */
  setSpec(spec: BikeSpec) {
    if (spec === this.spec) return;
    this.spec = spec;
    this.rig.root.removeFromParent();
    this.rig = buildBikeRig(spec.id, spec.color, RIDER_LOOK);
    this.scene?.add(this.rig.root);
  }

  /** Put the bike somewhere, upright, at speed v. */
  place(s: number, x: number, v: number) {
    this.s = s;
    this.x = x;
    this.v = v;
    this.psi = this.omega = this.steerIn = this.slideVx = 0;
    this.lean = this.yaw = 0;
    this.balance = 100;
    this.wobble = 0;
    this.kick = null;
    this.state = 'riding';
    this.crash = null;
    this.superman = false;
    this.superAmt = 0;
    if (this.rig.rider.parent !== this.rig.lean) this.rig.lean.add(this.rig.rider);
    this.rig.rider.position.set(0, 0, 0);
    this.rig.rider.rotation.set(0, 0, 0);
    this.savePrev();
  }

  get kmh() { return this.v * 3.6; }

  /** Sideways speed across the road (m/s, + = left). */
  get vx() { return this.state === 'down' ? this.slideVx : this.v * Math.sin(this.psi); }
  /** Knocked sideways (a scrape, a bounce off a lorry or the rail): the bike ends up pointing that way. */
  set vx(val: number) {
    if (this.state === 'down') this.slideVx = val;
    else this.psi = Math.asin(clamp(val / Math.max(this.v, 2), -HEADING_MAX, HEADING_MAX));
  }

  /** The fastest you can turn right now (rad/s): sharp at walking pace, limited by grip at speed. */
  turnMax() {
    const g = this.spec.turnG * (0.55 + 0.45 * this.grip);
    const heavy = lerp(1, bikeTuning.supermanSteer, this.superAmt);
    return Math.min(this.spec.turnRate, g / Math.max(this.v, 0.5)) * clamp(this.v / 2, 0, 1) * heavy;
  }
  get topSpeed() { return (this.spec.topKmh + bikeTuning.supermanKmh * this.superAmt) / 3.6; }

  /** Space: into the superman, or back up. Returns whether you're in it now. */
  toggleSuperman(): boolean {
    if (this.state !== 'riding' || this.kick) return this.superman;
    this.superman = !this.superman;
    return this.superman;
  }

  savePrev() {
    this.prev.s = this.s;
    this.prev.x = this.x;
    this.prev.lean = this.lean;
    this.prev.yaw = this.yaw;
  }

  /** A knock: lose balance (scaled by how steady the bike is) and wobble. */
  jolt(amount: number) {
    if (this.state !== 'riding') return;
    const a = amount * this.spec.wobble;
    this.balance -= a;
    this.wobble = Math.min(1.2, this.wobble + a / 45);
    this.sinceJolt = 0;
  }

  /** Swing a leg out to the left (+1) or right (-1). Returns false if you can't right now. */
  startKick(side: 1 | -1): boolean {
    if (this.state !== 'riding' || this.kick || this.superAmt > 0.2) return false; // legs out back: no kicking
    this.kick = { side, t: 0, resolved: false };
    return true;
  }

  get kickOut() {
    return this.kick ? Math.sin(Math.PI * Math.min(1, this.kick.t / KICK_TIME)) : 0;
  }

  /** Off the bike: the rider is thrown, the bike slides. */
  startCrash() {
    if (this.state !== 'riding') return;
    const vx = this.vx;
    this.state = 'down';
    this.downT = 0;
    this.kick = null;
    const side = this.lean !== 0 ? Math.sign(this.lean) : vx >= 0 ? 1 : -1;
    this.slideVx = vx;
    this.crash = {
      rs: this.s, rx: this.x, ry: this.rig.seat.y,
      vs: this.v * 0.8, vxr: vx * 0.8 + side * 1.5, vy: 2.5 + Math.min(4, this.v * 0.08),
      rot: new THREE.Euler(0, 0, 0, 'YXZ'),
      spin: new THREE.Vector3(4 + Math.random() * 6, (Math.random() - 0.5) * 6, side * (3 + Math.random() * 4)),
      side,
    };
    this.rig.root.add(this.rig.rider);
  }

  update(dt: number, c: BikeControls) {
    this.savePrev();
    const f = frameAt(this.s, this.frame);
    if (this.state === 'down') {
      this.updateCrash(dt, f.k);
      return;
    }
    const spec = this.spec;
    this.invuln = Math.max(0, this.invuln - dt);
    this.sinceJolt += dt;

    // Into the superman (or back up), over a third of a second or so.
    this.superAmt = clamp(this.superAmt + (this.superman ? 2.8 : -3.5) * dt, 0, 1);

    // Along the road.
    const vtop = this.topSpeed * 1.02;
    let a = 0;
    this.throttle = c.throttle;
    if (c.throttle > 0 && this.v < vtop) a += spec.accel * c.throttle * (1 - (this.v / vtop) ** 2);
    if (c.brake > 0) a -= spec.brake * c.brake * (0.75 + 0.25 * this.grip);
    if (!c.throttle && !c.brake) a -= 0.5 + this.v * 0.012; // engine braking
    a -= 0.12 + this.v * this.v * 0.00012; // drag
    a -= 9.81 * f.grade * 0.6;
    if (this.v > this.topSpeed * 1.05) a -= 2; // came out of the superman: settle back
    this.v = Math.max(0, this.v + a * dt);

    // Steering: ease it in (and let go, or swap sides, quicker), then turn.
    const ramp = (c.steer === 0 || c.steer * this.steerIn < 0 ? bikeTuning.steerRamp * 2 : bikeTuning.steerRamp) * lerp(1, 0.6, this.superAmt);
    this.steerIn += clamp(c.steer - this.steerIn, -ramp * dt, ramp * dt);
    this.omega = this.steerIn * this.turnMax();
    // Move where the bike points. The road turning under you changes your heading
    // relative to it (ride straight on and a bend takes the road away from you).
    const sDot = (this.v * Math.cos(this.psi)) / (1 - f.k * this.x);
    this.psi = clamp(this.psi + (this.omega - f.k * sDot) * dt, -HEADING_MAX, HEADING_MAX);
    // Wobble shakes you sideways.
    this.wobbleT += dt;
    this.x += (this.v * Math.sin(this.psi) + Math.sin(this.wobbleT * 9.5) * this.wobble * 0.35) * dt;
    this.s += sDot * dt;

    // What you see: the lean that turn needs (toned down), and the bike pointing where it's going.
    const leanTarget = Math.atan((this.v * this.omega) / 9.81) * LEAN_LOOK;
    this.lean = clamp(damp(this.lean, leanTarget, LEAN_RATE, dt), -0.75, 0.75) + Math.sin(this.wobbleT * 11) * this.wobble * 0.05;
    this.yaw = this.psi;

    // Balance comes back while you ride clean (slower in the rain).
    if (this.sinceJolt > 0.4) this.balance = Math.min(100, this.balance + bikeTuning.balanceRecover * (0.6 + 0.4 * this.grip) * dt);
    this.wobble *= Math.exp(-(this.balance < 30 ? 0.8 : 1.8) * dt);
    if (this.balance < 25) this.wobble = Math.max(this.wobble, (25 - this.balance) / 60);

    if (this.kick) {
      this.kick.t += dt;
      if (this.kick.t > KICK_TIME) this.kick = null;
    }
    this.headYaw = damp(this.headYaw, 0, 2.5, dt);
  }

  private updateCrash(dt: number, k: number) {
    const cr = this.crash!;
    this.downT += dt;
    // The bike slides on its side and stops.
    this.v = Math.max(0, this.v - 7 * dt);
    this.slideVx *= Math.exp(-2 * dt);
    this.s += this.v * dt;
    this.x += (this.slideVx - k * this.v * this.v * CRASH_DRIFT) * dt;
    this.lean = damp(this.lean, cr.side * 1.42, 8, dt);
    this.yaw = damp(this.yaw, cr.side * 0.6, 2, dt);
    // The rider: thrown up and forward, tumbles, lands, slides.
    cr.vy -= 9.81 * dt;
    cr.ry += cr.vy * dt;
    if (cr.ry <= 0.15) {
      cr.ry = 0.15;
      cr.vy = Math.abs(cr.vy) > 2 ? -cr.vy * 0.3 : 0;
      cr.vs = Math.max(0, cr.vs - 9 * dt);
      cr.vxr *= Math.exp(-3 * dt);
      cr.spin.multiplyScalar(Math.exp(-3 * dt));
    }
    cr.rs += cr.vs * dt;
    cr.rx += cr.vxr * dt;
    cr.rot.x += cr.spin.x * dt;
    cr.rot.y += cr.spin.y * dt;
    cr.rot.z += cr.spin.z * dt;
    if (cr.ry <= 0.16 && cr.vs < 2) {
      // Settle lying on the road.
      cr.rot.x = damp(cr.rot.x, Math.round(cr.rot.x / Math.PI) * Math.PI + Math.PI / 2, 4, dt);
      cr.rot.z = damp(cr.rot.z, Math.round(cr.rot.z / Math.PI) * Math.PI, 4, dt);
    }
  }

  /** Where the bike is in the world (interpolated between physics steps). */
  sync(alpha: number, time: number) {
    const s = lerp(this.prev.s, this.s, alpha);
    const x = lerp(this.prev.x, this.x, alpha);
    const f = frameAt(s, this.frame);
    const p = worldAt(s, x, this.p);
    const r = this.rig;
    r.root.position.set(p.x, p.y, p.z);
    r.root.rotation.set(-Math.atan(f.grade), f.h + lerp(this.prev.yaw, this.yaw, alpha), 0, 'YXZ');
    r.lean.rotation.z = -lerp(this.prev.lean, this.lean, alpha);
    // Wheels spin; the front wheel turns with the steering (most at low speed).
    const spin = (s / r.wheelR) % (Math.PI * 2);
    for (const w of r.wheels) w.rotation.x = spin;
    r.fork.rotation.y = this.state === 'riding' ? clamp((1.3 * this.omega) / Math.max(this.v, 2), -0.4, 0.4) : 0;
    if (this.state === 'riding') {
      // Sat up on the kapcai, down over the tank on the big bike, and tucking in out of the wind as you go faster.
      const tuck = clamp((this.v - 16) / 26, 0, 1);
      const pitch = this.spec.id === 'bigbike' ? 0.84 + 0.16 * tuck : 0.2 + 0.26 * tuck;
      poseRider(r, pitch, this.kick?.side ?? 0, this.kickOut, this.headYaw, this.superAmt);
      // Blink while you can't be hurt (just back on the bike).
      r.root.visible = this.invuln <= 0 || Math.floor(time * 10) % 2 === 0;
    } else if (this.crash) {
      r.root.visible = true;
      const cr = this.crash;
      // The rider is in the bike's frame (root), so convert road offsets to it.
      const ds = cr.rs - this.s, dx = cr.rx - this.x;
      const yaw = this.yaw;
      poseRider(r, 0.6, 0, 0, 0, 0, false);
      // Tumble about the hips: the rider's own origin is down on the road, and turning about that swings the
      // body under it.
      r.rider.rotation.copy(cr.rot);
      r.rider.position.copy(r.seat).applyEuler(r.rider.rotation).negate().add(r.seat);
      r.rider.position.x += dx * Math.cos(yaw) - ds * Math.sin(yaw);
      r.rider.position.y += cr.ry - r.seat.y;
      r.rider.position.z += ds * Math.cos(yaw) + dx * Math.sin(yaw);
      // However they land, no part of them goes under the road.
      r.rider.updateWorldMatrix(true, false);
      const road = worldAt(cr.rs, cr.rx, this.p).y;
      r.rider.position.y += Math.max(0, road - this.riderBox.setFromObject(r.rider, true).min.y);
    }
  }

  /** World position of the rider's head (for speech bubbles and the camera after a crash). */
  riderWorld(out: THREE.Vector3) {
    if (this.crash && this.state === 'down') {
      const p = worldAt(this.crash.rs, this.crash.rx, this.p);
      return out.set(p.x, p.y + this.crash.ry + 0.4, p.z);
    }
    const p = worldAt(this.s, this.x, this.p);
    return out.set(p.x, p.y + 2.1, p.z);
  }
}
