import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Physics } from '../core/physics.ts';
import { clamp, forwardFromQuat, headingFromQuat, quatFromHeading, upFromQuat } from '../core/math.ts';
import { CAR_TYPES } from './carTypes.ts';
import { VEHICLE_NIGHT, buildCarMesh, setLights, type CarMesh } from './carMesh.ts';
import { vehicleGeo } from './vehicleGeo.ts';

/**
 * Live-tunable driving values (see the debug panel, key G).
 * Forces are in Newtons for a 1000 kg car; brakes are per-wheel impulse limits.
 */
export const carParams = {
  mass: 1000,
  engineForce: 2400,      // per front wheel (front-wheel drive)
  reverseForce: 1500,
  brakeForce: 30,
  handbrakeForce: 70,
  rollingResistance: 1.2,
  maxSteer: 0.62,          // radians at standstill (~35 degrees)
  steerFalloff: 14,        // higher = keeps more steering at speed
  steerSpeed: 3.2,         // rad/s turning the wheel
  steerReturn: 5,          // rad/s self-centering
  frictionSlip: 2.4,
  rearSlipHandbrake: 0.7,
  sideFrictionStiffness: 1.0,
  suspensionStiffness: 32,
  suspensionCompression: 2.4,
  suspensionRelaxation: 3.2,
  suspensionRest: 0.3,
  maxSpeedKmh: 62,
  maxReverseKmh: 18,
};
export type CarParams = typeof carParams;
export const defaultCarParams: CarParams = { ...carParams };

export interface CarControls {
  throttle: number; // 0..1
  brake: number;    // 0..1 (also reverse when nearly stopped)
  steer: number;    // -1 (right) .. +1 (left)
  handbrake: boolean;
}

export const NO_CONTROLS: CarControls = { throttle: 0, brake: 0, steer: 0, handbrake: false };

const CONN_Y = -0.2;
const WHEEL_R = 0.3;
const HALF_TRACK = 0.74;
const HALF_BASE = 1.25;
/** Distance from chassis centre down to the road at rest; used to place the mesh. */
const RIDE = 0.74;
const FLASH_TIME = 0.5;
/** The headlights' beam after dark (dipped), and flashed. */
const LOW_BEAM = 55;
const FLASH_BEAM = 200;

let glareTex: THREE.Texture | null = null;
/** Soft round glow for the headlight flash. */
function glareTexture() {
  if (glareTex) return glareTex;
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5) / (size / 2);
      const a = Math.max(0, 1 - d) ** 2.2;
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  }
  glareTex = new THREE.DataTexture(data, size, size);
  glareTex.needsUpdate = true;
  return glareTex;
}

/**
 * Player car: a Rapier dynamic rigid body driven by a DynamicRayCastVehicleController
 * (4 raycast wheels). Rendering is interpolated between fixed physics steps.
 */
export class PlayerCar {
  readonly type = CAR_TYPES.hatch;
  readonly halfW = CAR_TYPES.hatch.width / 2;
  readonly halfL = CAR_TYPES.hatch.length / 2;
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly vehicle: RAPIER.DynamicRayCastVehicleController;
  readonly mesh: CarMesh;
  readonly object = new THREE.Group();

  steer = 0;
  reversing = false;
  /** Turn indicator: Q toggles left, E toggles right. */
  signal: 'L' | 'R' | null = null;
  braking = false;
  handbrake = false;
  throttle = 0;
  /** Seconds spent upside down; auto-righted after a moment. */
  private flipT = 0;
  private wheelSpin = [0, 0, 0, 0];
  /** Headlight flash (F): seconds left of the double flash. */
  flashT = 0;
  private beam: THREE.SpotLight;
  private glare: THREE.Sprite[] = [];
  /** Where the model's axles are at rest (the wheels bounce from there). */
  private hubY: number;

  private prevPos = new THREE.Vector3();
  private currPos = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();
  private currQuat = new THREE.Quaternion();

  constructor(physics: Physics, color = 0xffc928) {
    const R = physics.R;
    const world = physics.world;
    this.body = world.createRigidBody(
      R.RigidBodyDesc.dynamic()
        .setTranslation(0, 1, 0)
        .setCanSleep(false)
        .setLinearDamping(0.05)
        .setAngularDamping(0.6)
        .setCcdEnabled(true),
    );
    const m = carParams.mass;
    this.collider = world.createCollider(
      R.ColliderDesc.cuboid(this.halfW, 0.5, this.halfL)
        .setTranslation(0, 0.05, 0)
        .setMassProperties(
          m,
          { x: 0, y: -0.25, z: 0 }, // low centre of mass so it doesn't roll over easily
          { x: (m / 12) * (1 + 15.2), y: (m / 12) * (3 + 15.2), z: (m / 12) * (3 + 1) },
          { x: 0, y: 0, z: 0, w: 1 },
        )
        .setFriction(0.4)
        .setRestitution(0.1)
        .setActiveEvents(R.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setContactForceEventThreshold(8000),
      this.body,
    );
    physics.tag(this.collider, 'player');

    this.vehicle = world.createVehicleController(this.body);
    this.vehicle.indexUpAxis = 1;
    this.vehicle.setIndexForwardAxis = 2; // local +Z is forward
    for (const [x, z] of [[HALF_TRACK, HALF_BASE], [-HALF_TRACK, HALF_BASE], [HALF_TRACK, -HALF_BASE], [-HALF_TRACK, -HALF_BASE]]) {
      // Axle along -X makes positive engine force push toward +Z.
      this.vehicle.addWheel({ x, y: CONN_Y, z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, carParams.suspensionRest, WHEEL_R);
    }
    this.applyParams();

    this.mesh = buildCarMesh(this.type, color);
    this.mesh.root.position.y = -RIDE;
    this.object.add(this.mesh.root);
    this.hubY = vehicleGeo(this.type).hubY;

    // Headlights: a real beam that lights up the road ahead (dipped after dark, full when
    // flashed), plus glare on the lamps for anyone looking at the car from the front. The
    // light is always in the scene (just at zero) so switching it never recompiles shaders.
    const lamps = this.mesh.spots.head;
    const ly = lamps.reduce((a, p) => a + p.y, 0) / lamps.length, fz = Math.max(...lamps.map((p) => p.z));
    this.beam = new THREE.SpotLight(0xfff2d6, 0, 60, 0.5, 0.5, 1.3);
    this.beam.position.set(0, ly, fz);
    this.beam.target.position.set(0, 0, fz + 18);
    this.mesh.root.add(this.beam, this.beam.target);
    const glareMat = new THREE.SpriteMaterial({ map: glareTexture(), color: 0xfff6e0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
    for (const p of lamps) {
      const g = new THREE.Sprite(glareMat);
      g.position.set(p.x, p.y, p.z + 0.08);
      g.scale.setScalar(0);
      this.glare.push(g);
      this.mesh.root.add(g);
    }
  }

  /** F: flash the headlights (a quick double flash). */
  flash() {
    this.flashT = FLASH_TIME;
  }

  /** Is the flash lit right now? Two pulses with a gap between. */
  get flashOn() {
    return this.flashT > 0 && (this.flashT > FLASH_TIME * 0.6 || this.flashT < FLASH_TIME * 0.35);
  }

  /** Push the values from `carParams` into Rapier (called after debug-panel edits). */
  applyParams() {
    const v = this.vehicle;
    for (let i = 0; i < 4; i++) {
      v.setWheelSuspensionStiffness(i, carParams.suspensionStiffness);
      v.setWheelSuspensionCompression(i, carParams.suspensionCompression);
      v.setWheelSuspensionRelaxation(i, carParams.suspensionRelaxation);
      v.setWheelSuspensionRestLength(i, carParams.suspensionRest);
      v.setWheelMaxSuspensionForce(i, 100000);
      v.setWheelMaxSuspensionTravel(i, 0.25);
      v.setWheelFrictionSlip(i, carParams.frictionSlip);
      v.setWheelSideFrictionStiffness(i, carParams.sideFrictionStiffness);
    }
  }

  reset(x: number, z: number, heading: number) {
    const q = quatFromHeading(heading);
    this.body.setTranslation({ x, y: 0.85, z }, true);
    this.body.setRotation(q, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steer = 0;
    this.flipT = 0;
    this.signal = null;
    for (let i = 0; i < 4; i++) {
      this.vehicle.setWheelEngineForce(i, 0);
      this.vehicle.setWheelBrake(i, 0);
      this.vehicle.setWheelSteering(i, 0);
    }
    this.captureState();
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
  }

  get x() { return this.currPos.x; }
  get z() { return this.currPos.z; }
  get heading() { return headingFromQuat(this.body.rotation()); }

  forward() {
    return forwardFromQuat(this.body.rotation());
  }

  /** Signed speed along the car's nose direction (m/s). */
  forwardSpeed() {
    const v = this.body.linvel();
    const f = this.forward();
    return v.x * f.x + v.y * f.y + v.z * f.z;
  }

  speed() {
    const v = this.body.linvel();
    return Math.hypot(v.x, v.z);
  }

  /** Sideways sliding speed, used for tyre squeal. */
  slipSpeed() {
    const v = this.body.linvel();
    const f = this.forward();
    return Math.abs(v.x * f.z - v.z * f.x);
  }

  fixedUpdate(dt: number, c: CarControls) {
    if (this.flashT > 0) this.flashT -= dt;
    const P = carParams;
    const v = this.vehicle;
    const fwd = this.forwardSpeed();
    let engine = 0;
    let brake = 0;

    if (c.throttle > 0 && c.brake === 0) {
      if (fwd < -0.6) brake = P.brakeForce; // rolling backwards: W brakes first
      else engine = P.engineForce * c.throttle;
    } else if (c.brake > 0 && c.throttle === 0) {
      if (fwd > 0.6) brake = P.brakeForce * c.brake; // moving forward: S brakes first
      else engine = -P.reverseForce * c.brake;          // then reverses
    } else if (c.brake > 0 && c.throttle > 0) {
      brake = P.brakeForce;
    } else {
      brake = Math.abs(fwd) < 0.4 ? 6 : P.rollingResistance;
    }
    if (engine > 0 && fwd > P.maxSpeedKmh / 3.6) engine = 0;
    if (engine < 0 && fwd < -P.maxReverseKmh / 3.6) engine = 0;

    this.throttle = Math.abs(engine) > 0 ? 1 : 0;
    this.braking = brake >= P.brakeForce * 0.5 || c.handbrake;
    this.reversing = engine < 0 || fwd < -0.5;
    this.handbrake = c.handbrake;

    const maxSteer = P.maxSteer / (1 + Math.abs(fwd) / P.steerFalloff);
    const target = c.steer * maxSteer;
    const rate = (c.steer === 0 ? P.steerReturn : P.steerSpeed) * dt;
    this.steer += clamp(target - this.steer, -rate, rate);

    v.setWheelSteering(0, this.steer);
    v.setWheelSteering(1, this.steer);
    v.setWheelEngineForce(0, engine);
    v.setWheelEngineForce(1, engine);
    v.setWheelEngineForce(2, 0);
    v.setWheelEngineForce(3, 0);
    for (let i = 0; i < 4; i++) v.setWheelBrake(i, brake);
    if (c.handbrake) {
      v.setWheelBrake(2, P.handbrakeForce);
      v.setWheelBrake(3, P.handbrakeForce);
      v.setWheelFrictionSlip(2, P.rearSlipHandbrake);
      v.setWheelFrictionSlip(3, P.rearSlipHandbrake);
    } else {
      v.setWheelFrictionSlip(2, P.frictionSlip);
      v.setWheelFrictionSlip(3, P.frictionSlip);
    }

    v.updateVehicle(dt, undefined, undefined, (col) => !col.isSensor());

    // Auto-right the car if it ends up on its roof or side.
    const up = upFromQuat(this.body.rotation());
    if (up.y < 0.35) {
      this.flipT += dt;
      if (this.flipT > 1.5) {
        const t = this.body.translation();
        this.reset(t.x, t.z, this.heading);
      }
    } else this.flipT = 0;

    for (let i = 0; i < 4; i++) this.wheelSpin[i] += (fwd * dt) / WHEEL_R;
  }

  /** Call after each physics step to record the state used for interpolation. */
  captureState() {
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
    const t = this.body.translation();
    const r = this.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currQuat.set(r.x, r.y, r.z, r.w);
  }

  /** Q / E: switch an indicator on, switch it off, or swap sides. */
  toggleSignal(side: 'L' | 'R') {
    this.signal = this.signal === side ? null : side;
  }

  /** Is the indicator lamp lit right now? (Same ~1.3 Hz blink as the AI cars.) */
  static blinkOn(time: number) {
    return Math.floor(time * 2.6) % 2 === 0;
  }

  /** Update the visual mesh, blending between the last two physics states. */
  syncVisual(alpha: number, time: number) {
    this.object.position.lerpVectors(this.prevPos, this.currPos, alpha);
    this.object.quaternion.slerpQuaternions(this.prevQuat, this.currQuat, alpha);
    // Each wheel up and down on its spring (from where the model has it), the front ones steering.
    const b = [0, 1, 2, 3].map((i) => CONN_Y - (this.vehicle.wheelSuspensionLength(i) ?? carParams.suspensionRest) + RIDE - this.hubY);
    this.mesh.mat.bounce(b[0], b[1], b[2], b[3]);
    this.mesh.mat.wheels(this.wheelSpin[0], this.steer);
    const lit = PlayerCar.blinkOn(time);
    const flash = this.flashOn;
    this.beam.intensity = flash ? FLASH_BEAM : VEHICLE_NIGHT.on ? LOW_BEAM : 0;
    for (const g of this.glare) g.scale.setScalar(flash ? 1.7 : VEHICLE_NIGHT.on ? 0.9 : 0);
    setLights(this.mesh, {
      head: flash ? 7 : 0.4,
      brake: this.braking,
      reverse: this.reversing,
      left: lit && this.signal === 'L',
      right: lit && this.signal === 'R',
    });
  }
}
