import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CLEARANCE, type CarType } from './carTypes.ts';

// Low-poly box vehicles (from Parking Rush). Cars now carry two side mirrors
// that can be knocked off, and the highway's lorries, tankers and buses have
// their own shapes. simpleCarMesh() is a cheap version for the traffic on the
// other carriageway.

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
export const WHEEL_GEO = new THREE.CylinderGeometry(1, 1, 1, 14);
WHEEL_GEO.rotateZ(Math.PI / 2); // axle along X

export const GLASS_MAT = new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.15, metalness: 0.6 });
export const TYRE_MAT = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.9 });
export const TRIM_MAT = new THREE.MeshStandardMaterial({ color: 0x222428, roughness: 0.7 });
const CARGO_MAT = new THREE.MeshStandardMaterial({ color: 0xf1f1ec, roughness: 0.7 });
const TANK_MAT = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.3, metalness: 0.7 });
const DENT_MAT = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.9 });
/** A tank lying along Z (scale: x and y = radius, z = length). */
const TANK_GEO = new THREE.CylinderGeometry(1, 1, 1, 16);
TANK_GEO.rotateX(Math.PI / 2);

export interface CarLights {
  head: THREE.MeshStandardMaterial;
  tail: THREE.MeshStandardMaterial;
  indL: THREE.MeshStandardMaterial;
  indR: THREE.MeshStandardMaterial;
  rev: THREE.MeshStandardMaterial;
}

export interface CarMesh {
  root: THREE.Group;
  /** Side mirrors: [left (+X), right]. Knocked-off ones are removed from the car. */
  mirrors: THREE.Mesh[];
  /** A motorbike's rider (hidden when the bike is parked). */
  rider?: THREE.Group;
  /** Wheel pivots (steer around Y); each has one child tyre that spins around X. Order: FL, FR, RL, RR. */
  wheels: THREE.Group[];
  lights: CarLights;
  bodyMat: THREE.MeshStandardMaterial;
}

export function lightMat(color: number, emissive: number) {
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
  const bus = !!t.bus;
  const g: CarGeos = {
    body: bus
      ? boxes([[W, t.bodyH, L, 0, CLEARANCE + t.bodyH / 2, 0]])
      : t.sports
        // Long low nose, wide hips over the back wheels, a wing on the boot.
        ? boxes([[W * 0.94, t.bodyH, L, 0, CLEARANCE + t.bodyH / 2, 0], [W, t.bodyH * 0.8, 1.3, 0, CLEARANCE + t.bodyH * 0.45, -L / 2 + 0.85], [W, t.bodyH * 0.7, 1.1, 0, CLEARANCE + t.bodyH * 0.4, L / 2 - 0.75],
          [W * 0.82, 0.06, t.cabinLen * 0.8, 0, topY + t.cabinH + 0.01, t.cabinZ], [W * 0.95, 0.05, 0.32, 0, topY + 0.34, -L / 2 + 0.22], [0.06, 0.32, 0.14, W * 0.32, topY + 0.16, -L / 2 + 0.26], [0.06, 0.32, 0.14, -W * 0.32, topY + 0.16, -L / 2 + 0.26]])
        : boxes([[W, t.bodyH, L, 0, CLEARANCE + t.bodyH / 2, 0], [W * 0.88, 0.07, t.cabinLen * 0.92, 0, topY + t.cabinH + 0.02, t.cabinZ]]),
    glass: bus
      // A band of windows down each side, and the big windscreen.
      ? boxes([[W + 0.03, 0.95, L * 0.8, 0, CLEARANCE + t.bodyH - 0.75, -L * 0.06], [W * 0.9, 1.25, 0.05, 0, CLEARANCE + t.bodyH - 0.9, L / 2 + 0.01]])
      : boxes([[W * 0.86, t.cabinH, t.cabinLen, 0, topY + t.cabinH / 2, t.cabinZ]]),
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
    // A lorry's cargo box (always white, whatever colour the cab is), or a tanker's tank.
    const c = t.cargo;
    const box = t.tank
      ? part(TANK_GEO, TANK_MAT, t.width * 0.5, c.h * 0.5, c.len, 0, CLEARANCE + t.bodyH + c.h / 2 - 0.1, c.z)
      : part(UNIT_BOX, CARGO_MAT, t.width + 0.06, c.h, c.len, 0, CLEARANCE + t.bodyH + c.h / 2, c.z);
    box.castShadow = true;
    box.receiveShadow = true;
    root.add(box);
  }
  const mirrors = [1, -1].map((sx) => {
    const m = mirrorLocal(t);
    const big = !!t.heavy;
    const mesh = part(UNIT_BOX, big ? TRIM_MAT : bodyMat, big ? 0.1 : 0.09, big ? 0.42 : 0.13, big ? 0.22 : 0.17, m.x * sx, m.y, m.z);
    root.add(mesh);
    return mesh;
  });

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

  return { root, wheels, lights, bodyMat, mirrors };
}

/** One material for every traffic car's paintwork, glass, trim and tyres (the colours are in the vertices). */
const FAST_MAT = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.5, metalness: 0.2 });
const FAST_CACHE = new Map<string, THREE.BufferGeometry>();
const C3 = new THREE.Color();
function tinted(g: THREE.BufferGeometry, hex: number) {
  const out = g.index ? g.toNonIndexed() : g.clone();
  const n = out.attributes.position.count;
  const col = new Float32Array(n * 3);
  C3.setHex(hex);
  for (let i = 0; i < n; i++) { col[i * 3] = C3.r; col[i * 3 + 1] = C3.g; col[i * 3 + 2] = C3.b; }
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.deleteAttribute('uv');
  return out;
}

/**
 * A traffic car in as few draw calls as possible: the body, glass, trim, load, mirrors and wheels are one mesh
 * (colours in the vertices; plain round wheels look the same spinning or not), and the lamps are four more
 * (they light up on their own). Same shape as buildCarMesh.
 */
export function buildCarMeshFast(t: CarType, color: number): CarMesh {
  if (t.bike) return buildBikeMesh(t, color, null);
  const key = `${t.key}:${color}`;
  let geo = FAST_CACHE.get(key);
  if (!geo) {
    const g = carGeos(t);
    const parts = [tinted(g.body, color), tinted(g.glass, 0x1b2430), tinted(g.trim, 0x222428)];
    if (t.cargo) {
      const c = t.cargo;
      parts.push(tinted(t.tank
        ? TANK_GEO.clone().scale(t.width * 0.5, c.h * 0.5, c.len).translate(0, CLEARANCE + t.bodyH + c.h / 2 - 0.1, c.z)
        : UNIT_BOX.clone().scale(t.width + 0.06, c.h, c.len).translate(0, CLEARANCE + t.bodyH + c.h / 2, c.z), t.tank ? 0xd9dde2 : 0xf1f1ec));
    }
    const m = mirrorLocal(t);
    for (const sx of [1, -1]) parts.push(tinted(UNIT_BOX.clone().scale(t.heavy ? 0.1 : 0.09, t.heavy ? 0.42 : 0.13, t.heavy ? 0.22 : 0.17).translate(m.x * sx, m.y, m.z), t.heavy ? 0x222428 : color));
    const wx = t.width / 2 - 0.12, wz = t.length / 2 - 0.72;
    for (const [x, z] of [[wx, wz], [-wx, wz], [wx, -wz], [-wx, -wz]]) parts.push(tinted(WHEEL_GEO.clone().scale(0.22, t.wheelR, t.wheelR).translate(x, t.wheelR, z), 0x161616));
    geo = mergeGeometries(parts, false)!;
    for (const p of parts) p.dispose();
    FAST_CACHE.set(key, geo);
  }
  const root = new THREE.Group();
  const body = new THREE.Mesh(geo, FAST_MAT);
  body.castShadow = true;
  body.receiveShadow = true;
  const lights: CarLights = {
    head: lightMat(0xdddddd, 0xfff4d0),
    tail: lightMat(0x7a0d0d, 0xff1a1a),
    indL: lightMat(0x8a5a00, 0xffa000),
    indR: lightMat(0x8a5a00, 0xffa000),
    rev: lightMat(0xbbbbbb, 0xffffff),
  };
  const g = carGeos(t);
  root.add(body, new THREE.Mesh(g.head, lights.head), new THREE.Mesh(g.tail, lights.tail), new THREE.Mesh(g.indL, lights.indL), new THREE.Mesh(g.indR, lights.indR));
  return { root, wheels: [], lights, bodyMat: lights.rev, mirrors: [] };
}

/** Where a vehicle's left mirror is, relative to its centre on the ground (the right one is at -x). */
export function mirrorLocal(t: CarType) {
  if (t.bus) return { x: t.width / 2 + 0.22, y: CLEARANCE + t.bodyH - 0.5, z: t.length / 2 - 0.35 };
  if (t.heavy) return { x: t.width / 2 + 0.2, y: CLEARANCE + t.bodyH + 1.0, z: t.cabinZ + t.cabinLen / 2 - 0.3 };
  return { x: t.width / 2 + 0.08, y: CLEARANCE + t.bodyH + 0.08, z: t.cabinZ + t.cabinLen / 2 - 0.12 };
}

/** A dent where you kicked it: a darker, crumpled patch on the door (side +1 = left). */
export function addDent(m: CarMesh, t: CarType, side: 1 | -1, z: number) {
  const dent = part(UNIT_BOX, DENT_MAT, 0.04, 0.28 + Math.random() * 0.12, 0.45 + Math.random() * 0.2, side * (t.width / 2 + 0.005), CLEARANCE + t.bodyH * 0.45, z);
  dent.rotation.x = (Math.random() - 0.5) * 0.4;
  m.root.add(dent);
}

/** Knock a mirror off: it's taken off the car and handed back, to tumble away on its own. */
export function detachMirror(m: CarMesh, i: number): THREE.Mesh | null {
  const mir = m.mirrors[i];
  if (!mir || !mir.parent) return null;
  mir.updateWorldMatrix(true, false);
  const world = mir.matrixWorld.clone();
  mir.removeFromParent();
  world.decompose(mir.position, mir.quaternion, mir.scale);
  return mir;
}

export const SIMPLE_HEAD = new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xfff4d0, emissiveIntensity: 0.4 });
export const SIMPLE_TAIL = new THREE.MeshStandardMaterial({ color: 0x7a0d0d, emissive: 0xff1a1a, emissiveIntensity: 0.5 });
const SIMPLE_PAINT = new Map<number, THREE.MeshStandardMaterial>();
/** A cheap car (4 draw calls, shared materials) for the other carriageway: no wheels, mirrors or indicators. */
export function simpleCarMesh(t: CarType, color: number): THREE.Group {
  const root = new THREE.Group();
  let paint = SIMPLE_PAINT.get(color);
  if (!paint) { paint = new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.25 }); SIMPLE_PAINT.set(color, paint); }
  const g = carGeos(t);
  root.add(new THREE.Mesh(g.body, paint), new THREE.Mesh(g.glass, GLASS_MAT), new THREE.Mesh(g.head, SIMPLE_HEAD), new THREE.Mesh(g.tail, SIMPLE_TAIL));
  if (t.cargo) {
    const c = t.cargo;
    root.add(t.tank
      ? part(TANK_GEO, TANK_MAT, t.width * 0.5, c.h * 0.5, c.len, 0, CLEARANCE + t.bodyH + c.h / 2 - 0.1, c.z)
      : part(UNIT_BOX, CARGO_MAT, t.width + 0.06, c.h, c.len, 0, CLEARANCE + t.bodyH + c.h / 2, c.z));
  }
  return root;
}

/** Shared night/day switch for the simple cars' lamps. */
export function setSimpleLights(night: boolean) {
  SIMPLE_HEAD.emissiveIntensity = night ? 2.2 : 0.3;
  SIMPLE_TAIL.emissiveIntensity = night ? 1.4 : 0.35;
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
export function riderMat(color: number) {
  let m = RIDER_MATS.get(color);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: 0.75 }); RIDER_MATS.set(color, m); }
  return m;
}

/** A box part, optionally tilted forward/back (rx) around its own centre. */
export function boxPart(mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, rx = 0) {
  const m = part(UNIT_BOX, mat, sx, sy, sz, x, y, z);
  m.rotation.x = rx;
  m.castShadow = true;
  return m;
}

/** A rider sitting on a kapcai (seat about 0.83 m up, feet on the pegs, hands on the bars), facing +Z. */
export function buildRider(look: RiderLook): THREE.Group {
  const g = new THREE.Group();
  const skin = riderMat(look.skin), shirt = riderMat(look.shirt), pants = riderMat(look.pants), helmet = riderMat(look.helmet);
  for (const sx of [1, -1]) {
    g.add(
      boxPart(pants, 0.15, 0.15, 0.48, 0.13 * sx, 0.9, -0.05),        // thigh
      boxPart(pants, 0.13, 0.42, 0.13, 0.17 * sx, 0.62, 0.2),         // shin
      boxPart(TRIM_MAT, 0.13, 0.08, 0.24, 0.17 * sx, 0.4, 0.25),      // shoe on the footrest
      boxPart(shirt, 0.11, 0.11, 0.42, 0.24 * sx, 1.24, 0.12, 0.6),   // upper arm, reaching forward
      boxPart(skin, 0.09, 0.09, 0.3, 0.3 * sx, 1.08, 0.42, 0.25),     // forearm
    );
  }
  g.add(
    boxPart(shirt, 0.4, 0.56, 0.24, 0, 1.24, -0.2, 0.28),              // torso, leaning forward
    boxPart(skin, 0.11, 0.1, 0.11, 0, 1.55, -0.1),                     // neck
    boxPart(helmet, 0.29, 0.29, 0.31, 0, 1.73, -0.05),                 // helmet
    boxPart(GLASS_MAT, 0.24, 0.1, 0.02, 0, 1.72, 0.11),                // visor
  );
  return g;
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
  const riderGroup = rider ? buildRider(rider) : undefined;
  if (riderGroup) root.add(riderGroup);
  return { root, wheels, lights, bodyMat, rider: riderGroup, mirrors: [] };
}

export interface LightState {
  head?: number;
  brake?: boolean;
  reverse?: boolean;
  left?: boolean;
  right?: boolean;
  /** Lights on (at night): the tail lights glow all the time, and brighter when braking. */
  night?: boolean;
}

/** Where a vehicle's headlamps and tail lamps are (its own coordinates, nose toward +Z), for the night glow. */
export interface LampSpots { head: THREE.Vector3[]; tail: THREE.Vector3[] }
const LAMP_SPOTS = new Map<string, LampSpots>();
export function lampSpots(t: CarType): LampSpots {
  let s = LAMP_SPOTS.get(t.key);
  if (s) return s;
  if (t.bike) {
    const wz = t.length / 2 - 0.3;
    s = { head: [new THREE.Vector3(0, 0.86, wz + 0.19)], tail: [new THREE.Vector3(0, 0.76, -wz - 0.24)] };
  } else {
    // As in carGeos.
    const ly = CLEARANCE + t.bodyH * 0.62, W = t.width, L = t.length;
    s = {
      head: [new THREE.Vector3(W * 0.3, ly, L / 2 + 0.01), new THREE.Vector3(-W * 0.3, ly, L / 2 + 0.01)],
      tail: [new THREE.Vector3(W * 0.33, ly, -L / 2 - 0.01), new THREE.Vector3(-W * 0.33, ly, -L / 2 - 0.01)],
    };
  }
  LAMP_SPOTS.set(t.key, s);
  return s;
}

export function setLights(m: CarMesh, s: LightState) {
  m.lights.head.emissiveIntensity = s.head ?? 0.25;
  m.lights.tail.emissiveIntensity = s.brake ? 2.2 : s.night ? 0.9 : 0.35;
  m.lights.rev.emissiveIntensity = s.reverse ? 1.8 : 0;
  m.lights.indL.emissiveIntensity = s.left ? 2.5 : 0;
  m.lights.indR.emissiveIntensity = s.right ? 2.5 : 0;
}

export function disposeCarMesh(m: CarMesh) {
  m.root.removeFromParent();
  for (const mir of m.mirrors) mir.removeFromParent();
  m.bodyMat.dispose();
  for (const mat of Object.values(m.lights)) mat.dispose();
}
