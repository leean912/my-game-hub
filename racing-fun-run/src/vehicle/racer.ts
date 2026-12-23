import * as THREE from 'three';
import { clamp, damp, lerp } from '../core/math.ts';
import { LOOP, frameAt, laneX, surfaceAt, trackAt, wallsAt, worldAt, type Frame, type Surface } from '../route/route.ts';
import { buildBikeRig, poseRider, type BikeRig } from './bikeMesh.ts';
import { disposeCarMesh, setCarDetail, setLights, type CarMesh } from './carMesh.ts';
import { SPORTS } from './carTypes.ts';
import { buildSportsCar } from './gt3.ts';
import type { RiderLook } from './people.ts';
import { VEHICLES, type VehicleSpec } from './vehicles.ts';

// A racer: you, or one of the seven rivals (the same physics for everyone; the
// rivals just have a computer holding the controls). Tracked in road
// coordinates (s along the road, x across it, + = left) but steered like the
// real thing (from Rempit Run): it has a heading, left/right turn it, and it
// only ever goes where it's pointing. Let go and it holds that heading, so
// nothing steers for you: where the road bends you turn into it yourself, or
// run straight on into the rail. The keys are on/off, so the steering eases in.
//
// Hills matter: climbing slows you, going down speeds you up (gravity along the
// slope), and the bends limit how fast you can go (your grip). So does what's
// under the wheels: round the circuit, run wide onto the grass or into the
// gravel and you lose grip and speed (surfaceAt).
//
// Hold Space to drift, on either: the back steps out (the bike's rear wheel
// locked and sliding, the car on the handbrake) and it turns much tighter, for
// the hairpins, at the cost of speed. The big bike leans into the turns and
// throws you off if you knock it about too much (balance); the sports car
// doesn't fall over and holds the road harder.

export interface RaceControls {
  throttle: number;
  brake: number;
  /** +1 = left, -1 = right. */
  steer: number;
  /** Drifting (held): the back steps out and it turns much tighter, scrubbing speed. */
  drift: boolean;
}
export const NO_CONTROLS: RaceControls = { throttle: 0, brake: 0, steer: 0, drift: false };

/** Live tuning (the debug panel's sliders). */
export const tuning = {
  /** How fast the steering builds up while you hold A/D (per second). */
  steerRamp: 5,
  /** Drift: how much sharper you can turn, and how hard it scrubs speed (m/s²). */
  driftTurn: 1.9,
  driftDrag: 4.5,
  /** Balance regained per second while riding clean. */
  balanceRecover: 16,
  /** Seconds lying on the road (bike) / spinning (car) before you're going again. */
  downTime: 2.6,
};

/** What each surface does: share of your turning and braking grip, and drag (m/s², plus more the faster you go). */
export const UNDERFOOT: Record<Surface, { turn: number; brake: number; drag: number; perSpeed: number }> = {
  road: { turn: 1, brake: 1, drag: 0, perSpeed: 0 },
  kerb: { turn: 0.94, brake: 0.95, drag: 0.15, perSpeed: 0 },
  paved: { turn: 0.9, brake: 0.95, drag: 0.35, perSpeed: 0 },
  grass: { turn: 0.55, brake: 0.45, drag: 2.5, perSpeed: 0.03 },
  gravel: { turn: 0.45, brake: 0.55, drag: 1.5, perSpeed: 0.55 },
};

/** A crashed bike slides on in a straight line, so bends carry it wide. */
const CRASH_DRIFT = 0.12;
const LEAN_LOOK = 0.75;
const LEAN_RATE = 6;
/** The furthest you can point away from the road's direction (rad). */
const HEADING_MAX = 0.75;
/** How quickly the turn from a knock is shown (1/s: most of it within a fifth of a second). */
const KNOCK_EASE = 10;

interface Crash {
  rs: number; rx: number; ry: number; vs: number; vxr: number; vy: number;
  rot: THREE.Euler; spin: THREE.Vector3;
  side: number;
  /** A car spinning: yaw rate (rad/s). */
  yawV: number;
}

const EDGES = { left: 0, right: 0 };

export class Racer {
  spec: VehicleSpec;
  readonly id: number;
  name: string;
  color: number;
  /** The bike and rider (bike), or the car. */
  rig: BikeRig | null = null;
  car: CarMesh | null = null;
  root: THREE.Object3D;
  s = 0;
  x = laneX(0);
  v = 0;
  psi = 0;
  omega = 0;
  lean = 0;
  yaw = 0;
  /** The car's tail out (rad, visual): drifting. */
  slip = 0;
  /** The same as it's drawn this frame (between physics steps). */
  drawnSlip = 0;
  /** A turn a knock has given you that isn't drawn yet (rad): see `set vx`. */
  private knockTurn = 0;
  private riderBox = new THREE.Box3();
  balance = 100;
  wobble = 0;
  private wobbleT = 0;
  /** Drifting right now (Space held, and going fast enough to slide). */
  drifting = false;
  throttle = 0;
  braking = false;
  /** `gone`: finished, and off the road: not drawn, and in nobody's way. */
  state: 'riding' | 'down' | 'gone' = 'riding';
  downT = 0;
  invuln = 0;
  grip = 1;
  /** What's under the wheels. */
  surface: Surface = 'road';
  headYaw = 0;
  private sinceJolt = 9;
  private steerIn = 0;
  private slideVx = 0;
  private prev = { s: 0, x: 0, lean: 0, yaw: 0, slip: 0 };
  crash: Crash | null = null;
  /** Where it came off (it gets going again from here, not from wherever the bike slid to). */
  crashS = 0;
  crashX = 0;
  /** Race: finished at this race time (s), and the place. */
  finishT = -1;
  place = 0;
  private scene: THREE.Object3D | null;
  private frame: Frame = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
  private p = { x: 0, y: 0, z: 0 };
  private look: RiderLook;
  /** The car's nose dipping as it brakes (rad). */
  private dive = 0;

  constructor(scene: THREE.Object3D | null, spec: VehicleSpec, id: number, name: string, color: number, look: RiderLook) {
    this.scene = scene;
    this.spec = spec;
    this.id = id;
    this.name = name;
    this.color = color;
    this.look = look;
    this.root = this.build();
  }

  private build(): THREE.Object3D {
    if (this.spec.kind === 'bike') {
      this.rig = buildBikeRig('bigbike', this.color, this.look);
      this.car = null;
      this.scene?.add(this.rig.root);
      return this.rig.root;
    }
    const car = (this.car = buildSportsCar(this.color));
    this.rig = null;
    this.scene?.add(car.root);
    return car.root;
  }

  /** Swap to another vehicle (rebuilds the model). */
  setSpec(spec: VehicleSpec, color = this.color) {
    if (spec === this.spec && color === this.color) return;
    this.spec = spec;
    this.color = color;
    this.dispose();
    this.root = this.build();
  }

  dispose() {
    if (this.car) disposeCarMesh(this.car);
    else this.root.removeFromParent();
  }

  get isBike() { return this.spec.kind === 'bike'; }
  get kmh() { return this.v * 3.6; }

  /** Put it somewhere, upright, pointing up the road at speed v. */
  placeAt(s: number, x: number, v: number) {
    this.s = s;
    this.x = x;
    this.v = v;
    this.psi = this.omega = this.steerIn = this.slideVx = 0;
    this.lean = this.yaw = this.slip = this.knockTurn = 0;
    this.balance = 100;
    this.wobble = 0;
    this.state = 'riding';
    this.crash = null;
    this.drifting = false;
    this.surface = surfaceAt(s, x);
    if (this.rig) {
      if (this.rig.rider.parent !== this.rig.lean) this.rig.lean.add(this.rig.rider);
      this.rig.rider.position.set(0, 0, 0);
      this.rig.rider.rotation.set(0, 0, 0);
    }
    this.savePrev();
  }

  /** Sideways speed across the road (m/s, + = left). */
  get vx() { return this.state === 'down' ? this.slideVx : this.v * Math.sin(this.psi); }
  /**
   * Knocked sideways (a bump, a scrape along the rail): it ends up pointing that way. It goes that way at
   * once, but is seen to turn over a moment: otherwise the car, and the camera behind it, jump.
   */
  set vx(val: number) {
    if (this.state === 'down') { this.slideVx = val; return; }
    const was = this.psi;
    this.psi = Math.asin(clamp(val / Math.max(this.v, 2), -HEADING_MAX, HEADING_MAX));
    this.knockTurn += was - this.psi;
  }

  /** The fastest you can turn right now (rad/s): sharp at walking pace, limited by grip at speed. */
  turnMax() {
    const sp = this.spec;
    const g = sp.turnG * (0.55 + 0.45 * this.grip) * UNDERFOOT[this.surface].turn;
    let rate = sp.turnRate;
    if (sp.minRadius > 0) rate = Math.min(rate, this.v / sp.minRadius);
    let t = Math.min(rate, g / Math.max(this.v, 0.5)) * clamp(this.v / 2, 0, 1);
    if (this.drifting) t = Math.min(rate * 1.5, (g * tuning.driftTurn) / Math.max(this.v, 0.5));
    return t;
  }
  get topSpeed() { return this.spec.topKmh / 3.6; }

  savePrev() {
    this.prev.s = this.s;
    this.prev.x = this.x;
    this.prev.lean = this.lean;
    this.prev.yaw = this.yaw;
    this.prev.slip = this.slip;
  }

  /** A knock: lose balance (a bike; scaled by how steady it is) and wobble. */
  jolt(amount: number) {
    if (this.state !== 'riding') return;
    const a = amount * this.spec.wobble;
    if (this.isBike) this.balance -= a;
    this.wobble = Math.min(this.isBike ? 1.2 : 0.5, this.wobble + a / 45);
    this.sinceJolt = 0;
  }

  /** Off: the rider is thrown and the bike slides, or the car spins. */
  startCrash() {
    if (this.state !== 'riding') return;
    this.crashS = this.s;
    this.crashX = this.x;
    const vx = this.vx;
    this.state = 'down';
    this.downT = 0;
    this.drifting = false;
    const side = this.lean !== 0 ? Math.sign(this.lean) : vx >= 0 ? 1 : -1;
    this.slideVx = vx;
    this.crash = {
      rs: this.s, rx: this.x, ry: this.rig ? this.rig.seat.y : 0,
      vs: this.v * 0.8, vxr: vx * 0.8 + side * 1.5, vy: 2.5 + Math.min(4, this.v * 0.08),
      rot: new THREE.Euler(0, 0, 0, 'YXZ'),
      spin: new THREE.Vector3(4 + Math.random() * 6, (Math.random() - 0.5) * 6, side * (3 + Math.random() * 4)),
      side,
      yawV: (Math.random() < 0.5 ? -1 : 1) * (4 + Math.min(6, this.v * 0.15)),
    };
    if (this.rig) this.rig.root.add(this.rig.rider);
  }

  /** Off the road for the rest of the race. `s`: where the maps show it from now on. */
  leave(s: number) {
    this.state = 'gone';
    this.s = s;
    this.v = 0;
    this.throttle = 0;
    this.braking = this.drifting = false;
  }

  update(dt: number, c: RaceControls) {
    if (this.state === 'gone') return;
    this.savePrev();
    const f = frameAt(this.s, this.frame);
    if (this.state === 'down') {
      this.updateCrash(dt, f.k);
      return;
    }
    const spec = this.spec;
    this.invuln = Math.max(0, this.invuln - dt);
    this.sinceJolt += dt;
    this.drifting = c.drift && this.v > (this.drifting ? 2.5 : 4);
    this.surface = surfaceAt(this.s, this.x);
    const under = UNDERFOOT[this.surface];

    // Along the road: engine, brakes, drag, and the hill.
    const vtop = this.topSpeed * 1.02;
    let a = 0;
    this.throttle = c.throttle;
    this.braking = c.brake > 0;
    // (In a drift the throttle only half drives: it keeps the slide going rather than the speed.)
    if (c.throttle > 0 && this.v < vtop) a += spec.accel * c.throttle * (1 - (this.v / vtop) ** 2) * (this.drifting ? 0.4 : 1);
    if (c.brake > 0) a -= spec.brake * c.brake * (0.75 + 0.25 * this.grip) * under.brake;
    if (!c.throttle && !c.brake) a -= 0.5 + this.v * 0.012; // engine braking
    if (this.drifting) a -= tuning.driftDrag * (0.6 + 0.4 * Math.min(1, Math.abs(this.steerIn) * 1.5));
    a -= 0.12 + this.v * this.v * 0.00012; // drag
    a -= Math.min(9, under.drag + under.perSpeed * this.v); // grass, gravel
    a -= 9.81 * f.grade;
    this.v = Math.max(0, this.v + a * dt);

    // Steering: ease it in (and let go, or swap sides, quicker), then turn.
    const ramp = c.steer === 0 || c.steer * this.steerIn < 0 ? tuning.steerRamp * 2 : tuning.steerRamp;
    this.steerIn += clamp(c.steer - this.steerIn, -ramp * dt, ramp * dt);
    this.omega = this.steerIn * this.turnMax();
    // Round the circuit, cutting across the grass inside a bend gets you no further than the kerb would.
    let xs = this.x;
    if (LOOP && f.k * xs > 0 && (this.surface === 'grass' || this.surface === 'gravel')) {
      const t = trackAt(this.s, EDGES);
      xs = clamp(xs, t.right - 1, t.left + 1);
    }
    const sDot = (this.v * Math.cos(this.psi)) / Math.max(0.2, 1 - f.k * xs);
    this.psi = clamp(this.psi + (this.omega - f.k * sDot) * dt, -HEADING_MAX, HEADING_MAX);
    this.wobbleT += dt;
    this.x += (this.v * Math.sin(this.psi) + Math.sin(this.wobbleT * 9.5) * this.wobble * 0.35) * dt;
    this.s += sDot * dt;

    // What you see: the bike leans, the car rolls a touch, and in a drift the tail swings out.
    if (this.isBike) {
      const leanTarget = Math.atan((this.v * this.omega) / 9.81) * LEAN_LOOK;
      this.lean = clamp(damp(this.lean, leanTarget, LEAN_RATE, dt), -0.85, 0.85) + Math.sin(this.wobbleT * 11) * this.wobble * 0.05;
    } else {
      this.lean = damp(this.lean, -clamp(this.v * this.omega * 0.006, -0.06, 0.06), 6, dt);
      this.dive = damp(this.dive, this.braking && this.v > 3 ? 0.022 : -0.012 * c.throttle * (1 - this.v / vtop), 6, dt);
    }
    const slipMax = this.isBike ? 0.45 : 0.6;
    const slipTarget = this.drifting ? clamp(this.omega * (this.isBike ? 0.4 : 0.55), -slipMax, slipMax) : clamp(this.omega * 0.04, -0.05, 0.05);
    this.slip = damp(this.slip, slipTarget, this.drifting ? 5 : 3, dt);
    this.knockTurn = damp(this.knockTurn, 0, KNOCK_EASE, dt);
    this.yaw = this.psi + this.knockTurn;

    // A rumble over the kerbs; a bike in the gravel at speed gets thrown about.
    if (this.v > 6 && this.surface === 'kerb') this.wobble = Math.max(this.wobble, 0.1);
    if (this.v > 6 && this.surface === 'grass') this.wobble = Math.max(this.wobble, 0.18);
    if (this.v > 20 && this.surface === 'gravel') this.jolt(30 * dt);

    if (this.sinceJolt > 0.4) this.balance = Math.min(100, this.balance + tuning.balanceRecover * (0.6 + 0.4 * this.grip) * dt);
    this.wobble *= Math.exp(-(this.balance < 30 ? 0.8 : 1.8) * dt);
    if (this.isBike && this.balance < 25) this.wobble = Math.max(this.wobble, (25 - this.balance) / 60);
    this.headYaw = damp(this.headYaw, 0, 2.5, dt);
  }

  private updateCrash(dt: number, k: number) {
    const cr = this.crash!;
    this.downT += dt;
    // Round the circuit, a slide stops at the barrier.
    if (LOOP) {
      const w = wallsAt(this.s, EDGES), hw = this.spec.width / 2;
      this.x = clamp(this.x, w.right + hw, w.left - hw);
      cr.rx = clamp(cr.rx, w.right + 0.3, w.left - 0.3);
    }
    if (!this.isBike) {
      // The car spins and slides to a stop.
      this.v = Math.max(0, this.v - 9 * dt);
      this.slideVx *= Math.exp(-2.5 * dt);
      this.s += this.v * dt;
      this.x += (this.slideVx - k * this.v * this.v * CRASH_DRIFT) * dt;
      cr.yawV *= Math.exp(-1.6 * dt);
      this.slip += cr.yawV * dt;
      return;
    }
    this.v = Math.max(0, this.v - 7 * dt);
    this.slideVx *= Math.exp(-2 * dt);
    this.s += this.v * dt;
    this.x += (this.slideVx - k * this.v * this.v * CRASH_DRIFT) * dt;
    this.lean = damp(this.lean, cr.side * 1.42, 8, dt);
    this.yaw = damp(this.yaw, cr.side * 0.6, 2, dt);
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
      cr.rot.x = damp(cr.rot.x, Math.round(cr.rot.x / Math.PI) * Math.PI + Math.PI / 2, 4, dt);
      cr.rot.z = damp(cr.rot.z, Math.round(cr.rot.z / Math.PI) * Math.PI, 4, dt);
    }
  }

  /** Where it is in the world (interpolated between physics steps). `flash`: its headlights are being flashed; `far`: how far from you it is (m). */
  sync(alpha: number, time: number, lightsOn: boolean, flash = false, far = 0) {
    if (this.state === 'gone') { this.root.visible = false; return; }
    const s = lerp(this.prev.s, this.s, alpha);
    const x = lerp(this.prev.x, this.x, alpha);
    const f = frameAt(s, this.frame);
    const p = worldAt(s, x, this.p);
    const yaw = lerp(this.prev.yaw, this.yaw, alpha);
    this.drawnSlip = lerp(this.prev.slip, this.slip, alpha);
    this.root.position.set(p.x, p.y, p.z);
    const spin = (this.s / (this.rig?.wheelR ?? SPORTS.wheelR)) % (Math.PI * 2);
    if (this.rig) {
      const r = this.rig;
      r.root.rotation.set(-Math.atan(f.grade), f.h + yaw + (this.state === 'riding' ? this.drawnSlip : 0), 0, 'YXZ');
      r.lean.rotation.z = -lerp(this.prev.lean, this.lean, alpha);
      for (const w of r.wheels) w.rotation.x = spin;
      r.fork.rotation.y = this.state === 'riding' ? clamp((1.3 * this.omega) / Math.max(this.v, 2), -0.4, 0.4) : 0;
      // Headlight on by day too, the tail lamp brighter when braking.
      r.mat.lamps(flash ? 6 : lightsOn ? 2.4 : 1.3, this.braking ? (lightsOn ? 1.5 : 1.15) : lightsOn ? 0.7 : 0.2, 0, 0, 0);
      if (this.state === 'riding') {
        // Down over the tank, tucking in further out of the wind as you go faster.
        poseRider(r, 0.84 + 0.16 * clamp((this.v - 16) / 26, 0, 1), 0, 0, this.headYaw);
        r.root.visible = this.invuln <= 0 || Math.floor(time * 10) % 2 === 0;
      } else if (this.crash) {
        r.root.visible = true;
        const cr = this.crash;
        const ds = cr.rs - this.s, dx = cr.rx - this.x;
        poseRider(r, 0.6, 0, 0, 0, 0, false);
        // Tumble about the hips: the rider's own origin is down on the road, and turning about that swings the
        // body under it.
        r.rider.rotation.copy(cr.rot);
        r.rider.position.copy(r.seat).applyEuler(r.rider.rotation).negate().add(r.seat);
        r.rider.position.x += dx * Math.cos(this.yaw) - ds * Math.sin(this.yaw);
        r.rider.position.y += cr.ry - r.seat.y;
        r.rider.position.z += ds * Math.cos(this.yaw) + dx * Math.sin(this.yaw);
        // However they land, no part of them goes under the road.
        r.rider.updateWorldMatrix(true, false);
        r.rider.position.y += Math.max(0, worldAt(cr.rs, cr.rx).y - this.riderBox.setFromObject(r.rider, true).min.y);
      }
    } else if (this.car) {
      const car = this.car;
      car.root.rotation.set(-Math.atan(f.grade), f.h + yaw + this.drawnSlip, 0, 'YXZ');
      const steer = this.state === 'riding' ? clamp((this.spec.minRadius * this.omega) / Math.max(this.v, 2) * 2, -0.5, 0.5) : 0;
      car.mat.wheels(spin, steer);
      car.mat.sway(this.dive, lerp(this.prev.lean, this.lean, alpha));
      setCarDetail(car, far);
      setLights(car, { head: flash ? 5 : 0.3, flashing: flash, brake: this.braking });
      car.root.visible = this.invuln <= 0 || Math.floor(time * 10) % 2 === 0;
    }
  }

  /** Where the rider's head / the car's roof is (speech bubbles, and the camera after a crash). */
  headWorld(out: THREE.Vector3) {
    if (this.crash && this.state === 'down' && this.isBike) {
      const p = worldAt(this.crash.rs, this.crash.rx, this.p);
      return out.set(p.x, p.y + this.crash.ry + 0.4, p.z);
    }
    const p = worldAt(this.s, this.x, this.p);
    return out.set(p.x, p.y + (this.isBike ? 2.1 : 1.7), p.z);
  }
}

export const DEFAULT_SPEC = VEHICLES[0];
