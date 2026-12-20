import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CLEARANCE, type CarType } from './carTypes.ts';

// Low-poly box cars. One builder for individual cars (player + AI) and an
// instanced version for the ~150 cars sitting in bays.

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const WHEEL_GEO = new THREE.CylinderGeometry(1, 1, 1, 14);
WHEEL_GEO.rotateZ(Math.PI / 2); // axle along X
/** Lower-poly wheel for the thousands of parked cars. */
const PARKED_WHEEL_GEO = new THREE.CylinderGeometry(1, 1, 1, 7);
PARKED_WHEEL_GEO.rotateZ(Math.PI / 2);

const GLASS_MAT = new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.15, metalness: 0.6 });
const TYRE_MAT = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.9 });
const TRIM_MAT = new THREE.MeshStandardMaterial({ color: 0x222428, roughness: 0.7 });
const CARGO_MAT = new THREE.MeshStandardMaterial({ color: 0xf1f1ec, roughness: 0.7 });

export interface CarLights {
  head: THREE.MeshStandardMaterial;
  tail: THREE.MeshStandardMaterial;
  indL: THREE.MeshStandardMaterial;
  indR: THREE.MeshStandardMaterial;
  rev: THREE.MeshStandardMaterial;
}

export interface CarMesh {
  root: THREE.Group;
  /** A motorbike's rider (hidden when the bike is parked). */
  rider?: THREE.Group;
  /** Wheel pivots (steer around Y); each has one child tyre that spins around X. Order: FL, FR, RL, RR. */
  wheels: THREE.Group[];
  lights: CarLights;
  bodyMat: THREE.MeshStandardMaterial;
}

function lightMat(color: number, emissive: number) {
  return new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: 0, roughness: 0.4 });
}

function part(geo: THREE.BufferGeometry, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number) {
  const m = new THREE.Mesh(geo, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  return m;
}

/** Several boxes [sx, sy, sz, x, y, z] merged into one geometry (one draw call). */
function boxes(list: number[][]) {
  const parts = list.map(([sx, sy, sz, x, y, z]) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z));
  const g = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return g;
}

interface CarGeos { body: THREE.BufferGeometry; glass: THREE.BufferGeometry; trim: THREE.BufferGeometry; head: THREE.BufferGeometry; tail: THREE.BufferGeometry; rev: THREE.BufferGeometry; indL: THREE.BufferGeometry; indR: THREE.BufferGeometry }
const GEO_CACHE = new Map<string, CarGeos>();

/** Shared, merged geometry for one car shape (built once per car type). */
function carGeos(t: CarType): CarGeos {
  const cached = GEO_CACHE.get(t.key);
  if (cached) return cached;
  const W = t.width, L = t.length;
  const topY = CLEARANCE + t.bodyH;
  const ly = CLEARANCE + t.bodyH * 0.62;
  const fz = L / 2 + 0.01, bz = -L / 2 - 0.01;
  const pair = (sx: number, sy: number, sz: number, x: number, z: number) => [[sx, sy, sz, x, ly, z], [sx, sy, sz, -x, ly, z]];
  const g: CarGeos = {
    body: boxes([[W, t.bodyH, L, 0, CLEARANCE + t.bodyH / 2, 0], [W * 0.88, 0.07, t.cabinLen * 0.92, 0, topY + t.cabinH + 0.02, t.cabinZ]]),
    glass: boxes([[W * 0.86, t.cabinH, t.cabinLen, 0, topY + t.cabinH / 2, t.cabinZ]]),
    trim: boxes([[W * 1.01, 0.14, 0.1, 0, CLEARANCE + 0.1, L / 2], [W * 1.01, 0.14, 0.1, 0, CLEARANCE + 0.1, -L / 2]]),
    head: boxes(pair(0.34, 0.12, 0.04, W * 0.3, fz)),
    tail: boxes(pair(0.3, 0.14, 0.04, W * 0.33, bz)),
    rev: boxes(pair(0.12, 0.1, 0.04, W * 0.14, bz)),
    // +X is the car's left
    indL: boxes([[0.12, 0.1, 0.05, W * 0.47, ly, fz], [0.12, 0.1, 0.05, W * 0.47, ly, bz]]),
    indR: boxes([[0.12, 0.1, 0.05, -W * 0.47, ly, fz], [0.12, 0.1, 0.05, -W * 0.47, ly, bz]]),
  };
  GEO_CACHE.set(t.key, g);
  return g;
}

/** Car with origin on the ground under its centre, nose toward +Z. Left side is +X. */
export function buildCarMesh(t: CarType, color: number): CarMesh {
  if (t.bike) return buildBikeMesh(t, color, null);
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.25 });
  const g = carGeos(t);
  const body = new THREE.Mesh(g.body, bodyMat);
  const glass = new THREE.Mesh(g.glass, GLASS_MAT);
  for (const m of [body, glass]) { m.castShadow = true; m.receiveShadow = true; }
  root.add(body, glass, new THREE.Mesh(g.trim, TRIM_MAT));
  if (t.cargo) {
    // A lorry's cargo box (always white, whatever colour the cab is).
    const c = t.cargo;
    const box = part(UNIT_BOX, CARGO_MAT, t.width + 0.06, c.h, c.len, 0, CLEARANCE + t.bodyH + c.h / 2, c.z);
    box.castShadow = true;
    box.receiveShadow = true;
    root.add(box);
  }

  const lights: CarLights = {
    head: lightMat(0xdddddd, 0xfff4d0),
    tail: lightMat(0x7a0d0d, 0xff1a1a),
    indL: lightMat(0x8a5a00, 0xffa000),
    indR: lightMat(0x8a5a00, 0xffa000),
    rev: lightMat(0xbbbbbb, 0xffffff),
  };
  root.add(new THREE.Mesh(g.head, lights.head), new THREE.Mesh(g.tail, lights.tail), new THREE.Mesh(g.rev, lights.rev));
  root.add(new THREE.Mesh(g.indL, lights.indL), new THREE.Mesh(g.indR, lights.indR));

  const wheels: THREE.Group[] = [];
  const wx = t.width / 2 - 0.12;
  const wz = t.length / 2 - 0.72;
  for (const [x, z] of [[wx, wz], [-wx, wz], [wx, -wz], [-wx, -wz]]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, t.wheelR, z);
    const tyre = part(WHEEL_GEO, TYRE_MAT, 0.22, t.wheelR, t.wheelR, 0, 0, 0);
    tyre.castShadow = true;
    pivot.add(tyre);
    root.add(pivot);
    wheels.push(pivot);
  }

  return { root, wheels, lights, bodyMat };
}

// ---- motorbikes

/** What a rider looks like (the same mix of people as on the five-foot ways). */
export interface RiderLook { skin: number; shirt: number; pants: number; helmet: number }

const RIDER_SKIN = [0xf1c9a5, 0xe8b98f, 0xd9a273, 0xc68a5e, 0xa8714a, 0x8a5a3a, 0x6b4428];
const RIDER_SHIRT = [0xd94848, 0x3a7bd5, 0xf2c14e, 0x2e8b57, 0xf5f5f5, 0x262626, 0xe07b39, 0x8e44ad, 0x16a085, 0x95a5a6, 0x1e3a5f, 0x7fb3d5];
const RIDER_PANTS = [0x1f2a44, 0x2b2b2b, 0x5a4a3a, 0x3d5a80, 0x7f7f7f, 0x0f3057];
const HELMETS = [0xf2f2f2, 0x161616, 0xb3202a, 0x1f4e9c, 0xf2c14e, 0x9aa0a6, 0x2e6b46];
const pickOf = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

export function randomRider(): RiderLook {
  return { skin: pickOf(RIDER_SKIN), shirt: pickOf(RIDER_SHIRT), pants: pickOf(RIDER_PANTS), helmet: pickOf(HELMETS) };
}

/** Rider materials are shared by colour (a handful of colours, never disposed). */
const RIDER_MATS = new Map<number, THREE.MeshStandardMaterial>();
function riderMat(color: number) {
  let m = RIDER_MATS.get(color);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: 0.75 }); RIDER_MATS.set(color, m); }
  return m;
}

/** A box part, optionally tilted forward/back (rx) around its own centre. */
function boxPart(mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, rx = 0) {
  const m = part(UNIT_BOX, mat, sx, sy, sz, x, y, z);
  m.rotation.x = rx;
  m.castShadow = true;
  return m;
}

/** A motorbike (nose toward +Z), with its rider unless `rider` is null (parked). */
export function buildBikeMesh(t: CarType, color: number, rider: RiderLook | null): CarMesh {
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color, roughness: 0.4, metalness: 0.3 });
  const wz = t.length / 2 - 0.3;
  root.add(
    boxPart(bodyMat, 0.3, 0.3, 0.95, 0, 0.62, 0.05),          // tank and frame
    boxPart(bodyMat, 0.42, 0.36, 0.26, 0, 0.82, wz + 0.05),   // front fairing
    boxPart(bodyMat, 0.26, 0.1, 0.45, 0, 0.72, -wz),          // rear fender
    boxPart(TRIM_MAT, 0.3, 0.1, 0.62, 0, 0.8, -0.3),          // seat
    boxPart(TRIM_MAT, 0.7, 0.05, 0.05, 0, 1.02, wz - 0.12),   // handlebar
    boxPart(TRIM_MAT, 0.06, 0.55, 0.06, 0, 0.72, wz - 0.05, -0.35), // fork
    boxPart(TRIM_MAT, 0.08, 0.08, 0.6, -0.18, 0.36, -0.35),   // exhaust
  );
  const lights: CarLights = {
    head: lightMat(0xdddddd, 0xfff4d0),
    tail: lightMat(0x7a0d0d, 0xff1a1a),
    indL: lightMat(0x8a5a00, 0xffa000),
    indR: lightMat(0x8a5a00, 0xffa000),
    rev: lightMat(0xbbbbbb, 0xffffff),
  };
  const fz = wz + 0.19, bz = -wz - 0.24;
  root.add(
    part(UNIT_BOX, lights.head, 0.17, 0.12, 0.04, 0, 0.86, fz),
    part(UNIT_BOX, lights.tail, 0.17, 0.08, 0.04, 0, 0.76, bz),
    part(UNIT_BOX, lights.indL, 0.07, 0.06, 0.05, 0.2, 0.82, fz - 0.02), part(UNIT_BOX, lights.indL, 0.07, 0.06, 0.05, 0.14, 0.74, bz),
    part(UNIT_BOX, lights.indR, 0.07, 0.06, 0.05, -0.2, 0.82, fz - 0.02), part(UNIT_BOX, lights.indR, 0.07, 0.06, 0.05, -0.14, 0.74, bz),
    part(UNIT_BOX, lights.rev, 0.001, 0.001, 0.001, 0, 0.5, bz),
  );
  const wheels: THREE.Group[] = [];
  for (const z of [wz, -wz]) {
    const pivot = new THREE.Group();
    pivot.position.set(0, t.wheelR, z);
    const tyre = part(WHEEL_GEO, TYRE_MAT, 0.11, t.wheelR, t.wheelR, 0, 0, 0);
    tyre.castShadow = true;
    pivot.add(tyre);
    root.add(pivot);
    wheels.push(pivot);
  }
  let riderGroup: THREE.Group | undefined;
  if (rider) {
    riderGroup = new THREE.Group();
    const skin = riderMat(rider.skin), shirt = riderMat(rider.shirt), pants = riderMat(rider.pants), helmet = riderMat(rider.helmet);
    for (const sx of [1, -1]) {
      riderGroup.add(
        boxPart(pants, 0.15, 0.15, 0.48, 0.13 * sx, 0.9, -0.05),        // thigh
        boxPart(pants, 0.13, 0.42, 0.13, 0.17 * sx, 0.62, 0.2),         // shin
        boxPart(TRIM_MAT, 0.13, 0.08, 0.24, 0.17 * sx, 0.4, 0.25),      // shoe on the footrest
        boxPart(shirt, 0.11, 0.11, 0.42, 0.24 * sx, 1.24, 0.12, 0.6),   // upper arm, reaching forward
        boxPart(skin, 0.09, 0.09, 0.3, 0.3 * sx, 1.08, 0.42, 0.25),     // forearm
      );
    }
    riderGroup.add(
      boxPart(shirt, 0.4, 0.56, 0.24, 0, 1.24, -0.2, 0.28),              // torso, leaning forward
      boxPart(skin, 0.11, 0.1, 0.11, 0, 1.55, -0.1),                     // neck
      boxPart(helmet, 0.29, 0.29, 0.31, 0, 1.73, -0.05),                 // helmet
      boxPart(GLASS_MAT, 0.24, 0.1, 0.02, 0, 1.72, 0.11),                // visor
    );
    root.add(riderGroup);
  }
  return { root, wheels, lights, bodyMat, rider: riderGroup };
}

export interface LightState {
  head?: number;
  brake?: boolean;
  reverse?: boolean;
  left?: boolean;
  right?: boolean;
}

export function setLights(m: CarMesh, s: LightState) {
  m.lights.head.emissiveIntensity = s.head ?? 0.25;
  m.lights.tail.emissiveIntensity = s.brake ? 2.2 : 0.35;
  m.lights.rev.emissiveIntensity = s.reverse ? 1.8 : 0;
  m.lights.indL.emissiveIntensity = s.left ? 2.5 : 0;
  m.lights.indR.emissiveIntensity = s.right ? 2.5 : 0;
}

export function disposeCarMesh(m: CarMesh) {
  m.root.removeFromParent();
  m.bodyMat.dispose();
  for (const mat of Object.values(m.lights)) mat.dispose();
}

/** All parked cars drawn with a handful of InstancedMeshes. */
export class ParkedInstances {
  readonly group = new THREE.Group();
  private body: THREE.InstancedMesh;
  private glass: THREE.InstancedMesh;
  private roof: THREE.InstancedMesh;
  private tyres: THREE.InstancedMesh;
  private free: number[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private c = new THREE.Color();
  private static readonly ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  readonly capacity: number;

  constructor(capacity: number) {
    this.capacity = capacity;
    const paint = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.25 });
    this.body = new THREE.InstancedMesh(UNIT_BOX, paint, capacity);
    this.roof = new THREE.InstancedMesh(UNIT_BOX, paint, capacity);
    this.glass = new THREE.InstancedMesh(UNIT_BOX, GLASS_MAT, capacity);
    this.tyres = new THREE.InstancedMesh(PARKED_WHEEL_GEO, TYRE_MAT, capacity * 4);
    for (const im of [this.body, this.roof, this.glass, this.tyres]) {
      im.castShadow = im !== this.tyres; // ~2000 parked cars: wheels don't need shadows
      im.receiveShadow = true;
      im.frustumCulled = false;
      this.group.add(im);
    }
    this.clear();
  }

  clear() {
    this.free = [];
    for (let i = this.capacity - 1; i >= 0; i--) {
      this.free.push(i);
      this.hideIndex(i);
    }
    this.flush();
  }

  /** Returns the instance index, or -1 if full. */
  add(t: CarType, color: number, x: number, z: number, heading: number): number {
    const i = this.free.pop();
    if (i === undefined) return -1;
    this.pose(i, t, x, z, heading);
    this.c.setHex(color);
    this.body.setColorAt(i, this.c);
    this.roof.setColorAt(i, this.c);
    return i;
  }

  /**
   * Move one parked car (after it's been knocked), optionally rocking on its
   * springs: pitch (nose down +) and roll, about a pivot at axle height.
   * `y` lifts it off the ground (cars up on a flyover).
   */
  pose(i: number, t: CarType, x: number, z: number, heading: number, pitch = 0, roll = 0, y = 0) {
    if (i < 0) return;
    this.e.set(pitch, heading, roll, 'YXZ');
    this.q.setFromEuler(this.e);
    const pivotY = t.wheelR;
    const set = (im: THREE.InstancedMesh, idx: number, lx: number, ly: number, lz: number, sx: number, sy: number, sz: number) => {
      this.p.set(lx, ly - pivotY, lz).applyQuaternion(this.q);
      this.p.x += x;
      this.p.y += pivotY + y;
      this.p.z += z;
      this.s.set(sx, sy, sz);
      this.m.compose(this.p, this.q, this.s);
      im.setMatrixAt(idx, this.m);
    };
    const topY = CLEARANCE + t.bodyH;
    set(this.body, i, 0, CLEARANCE + t.bodyH / 2, 0, t.width, t.bodyH, t.length);
    set(this.glass, i, 0, topY + t.cabinH / 2, t.cabinZ, t.width * 0.86, t.cabinH, t.cabinLen);
    set(this.roof, i, 0, topY + t.cabinH + 0.02, t.cabinZ, t.width * 0.88, 0.07, t.cabinLen * 0.92);
    const wx = t.width / 2 - 0.12, wz = t.length / 2 - 0.72;
    [[wx, wz], [-wx, wz], [wx, -wz], [-wx, -wz]].forEach(([lx, lz], k) =>
      set(this.tyres, i * 4 + k, lx, t.wheelR, lz, 0.22, t.wheelR, t.wheelR));
  }

  remove(i: number) {
    if (i < 0) return;
    this.hideIndex(i);
    this.free.push(i);
  }

  private hideIndex(i: number) {
    const Z = ParkedInstances.ZERO;
    this.body.setMatrixAt(i, Z);
    this.glass.setMatrixAt(i, Z);
    this.roof.setMatrixAt(i, Z);
    for (let k = 0; k < 4; k++) this.tyres.setMatrixAt(i * 4 + k, Z);
    this.c.setHex(0xffffff);
    this.body.setColorAt(i, this.c);
    this.roof.setColorAt(i, this.c);
  }

  /** Upload changed matrices/colours to the GPU. Call after a batch of add/remove. */
  flush() {
    for (const im of [this.body, this.roof, this.glass, this.tyres]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }
}
