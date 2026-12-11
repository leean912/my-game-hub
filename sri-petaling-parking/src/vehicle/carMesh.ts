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
   */
  pose(i: number, t: CarType, x: number, z: number, heading: number, pitch = 0, roll = 0) {
    if (i < 0) return;
    this.e.set(pitch, heading, roll, 'YXZ');
    this.q.setFromEuler(this.e);
    const pivotY = t.wheelR;
    const set = (im: THREE.InstancedMesh, idx: number, lx: number, ly: number, lz: number, sx: number, sy: number, sz: number) => {
      this.p.set(lx, ly - pivotY, lz).applyQuaternion(this.q);
      this.p.x += x;
      this.p.y += pivotY;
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
