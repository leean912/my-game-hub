import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { CarType } from './carTypes.ts';
import { VehicleMaterial, farGeo, hasModel, vehicleGeo, type LampSpots } from './vehicleGeo.ts';

// Vehicles as the game draws them: each one a single mesh (its Polyfork model or a box car,
// see vehicleGeo.ts) with its own material for its paint, lamps and turning wheels, plus a
// rider on a motorbike. The cars sitting in bays (and in the car parks, and on the motorway)
// are instanced instead: ParkedInstances, below.

export interface CarMesh {
  root: THREE.Group;
  /** The vehicle: body, lamps and wheels in one mesh. */
  body: THREE.Mesh;
  mat: VehicleMaterial;
  /** A motorbike's rider (hidden when the bike is parked). */
  rider?: THREE.Group;
  /** Where its lamps are, in its own frame (for the glow at night). */
  spots: LampSpots;
  type: CarType;
  /** How it's drawn (see setCarDetail): 0 its model with a shadow, 1 its model, 2 the box car (far off). */
  tier: number;
  /** Drawn as its model (tier 0 or 1). */
  near: boolean;
  /** Its model (with or without the optional part). */
  modelGeo: THREE.BufferGeometry;
}

// ---------------------------------------------------------------- day and night

/** Dusk and night: everything on the road drives with its lights on (set by the world's time of day). */
export const VEHICLE_NIGHT = { on: false };
/** Head and tail lamp brightness with the lights on. */
export const HEAD_ON = 2.4;
export const TAIL_ON = 0.7;

// ---------------------------------------------------------------- motorbike riders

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

const RIDER_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
const TRIM = 0x222428, VISOR = 0x1b2430;
/** Where the rider sits on each model, from where they sat on the old box kapcai. */
const RIDER_AT: Record<string, [number, number, number]> = { bike: [0, -0.08, -0.15], scooter: [0, -0.06, -0.12] };

/** A rider sitting on a bike, leaning forward, hands on the bars: one mesh, coloured per part. */
function buildRider(look: RiderLook): THREE.Group {
  const parts: THREE.BufferGeometry[] = [];
  const c = new THREE.Color();
  const part = (color: number, sx: number, sy: number, sz: number, x: number, y: number, z: number, rx = 0) => {
    const g = new THREE.BoxGeometry(sx, sy, sz).toNonIndexed();
    g.deleteAttribute('uv');
    if (rx) g.rotateX(rx);
    g.translate(x, y, z);
    c.setHex(color);
    const n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) { col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(g);
  };
  for (const sx of [1, -1]) {
    part(look.pants, 0.15, 0.15, 0.48, 0.13 * sx, 0.9, -0.05); // thigh
    part(look.pants, 0.13, 0.42, 0.13, 0.17 * sx, 0.62, 0.2); // shin
    part(TRIM, 0.13, 0.08, 0.24, 0.17 * sx, 0.4, 0.25); // shoe on the footrest
    part(look.shirt, 0.11, 0.11, 0.42, 0.24 * sx, 1.24, 0.12, 0.6); // upper arm, reaching forward
    part(look.skin, 0.09, 0.09, 0.3, 0.3 * sx, 1.08, 0.42, 0.25); // forearm
  }
  part(look.shirt, 0.4, 0.56, 0.24, 0, 1.24, -0.2, 0.28); // torso, leaning forward
  part(look.skin, 0.11, 0.1, 0.11, 0, 1.55, -0.1); // neck
  part(look.helmet, 0.29, 0.29, 0.31, 0, 1.73, -0.05); // helmet
  part(VISOR, 0.24, 0.1, 0.02, 0, 1.72, 0.11); // visor
  const geo = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  const mesh = new THREE.Mesh(geo, RIDER_MAT);
  mesh.castShadow = true;
  const g = new THREE.Group();
  g.add(mesh);
  return g;
}

// ---------------------------------------------------------------- single vehicles

/** A vehicle with its origin on the ground under its centre, nose toward +Z, left side +X. */
export function buildCarMesh(t: CarType, color: number): CarMesh {
  return buildBikeMesh(t, color, null);
}

/** The same, and for a motorbike its rider on it (`rider` null: parked, nobody on it). */
export function buildBikeMesh(t: CarType, color: number, rider: RiderLook | null): CarMesh {
  const vg = vehicleGeo(t);
  const mat = new VehicleMaterial(color);
  if (vg.extraColors) mat.extra = pickOf(vg.extraColors);
  // Some mopeds without the food box, some scooters without the top box.
  const modelGeo = vg.bare && Math.random() < 0.4 ? vg.bare : vg.geo;
  const body = new THREE.Mesh(modelGeo, mat);
  body.castShadow = true;
  body.receiveShadow = true;
  const root = new THREE.Group();
  root.add(body);
  let riderGroup: THREE.Group | undefined;
  if (rider && t.bike) {
    riderGroup = buildRider(rider);
    if (vg.model) riderGroup.position.set(...(RIDER_AT[t.key] ?? [0, 0, 0]));
    root.add(riderGroup);
  }
  const m: CarMesh = { root, body, mat, rider: riderGroup, spots: vg.spots, type: t, tier: 0, near: true, modelGeo };
  setLights(m, {});
  return m;
}

/** Models out to this far from the player, box cars beyond (the fog starts at 160 m). */
export const NEAR = 110;
/** Shadows out to this far (the sun's shadow map only covers about 55 m around the player anyway). */
export const SHADOW = 50;

/**
 * Which detail a vehicle `d2` (distance squared) from the player gets: 0 its model casting a shadow,
 * 1 its model, 2 the box car. `now`: what it has now (a little slack either way, so one right on an
 * edge doesn't keep flicking over).
 */
export function detailTier(d2: number, now: number) {
  const s = now === 0 ? SHADOW + 5 : SHADOW, n = now <= 1 ? NEAR + 8 : NEAR;
  return d2 < s * s ? 0 : d2 < n * n ? 1 : 2;
}

/** Draw it in as much detail as its distance from the player (`dx`, `dz`) calls for. */
export function setCarDetail(m: CarMesh, dx: number, dz: number) {
  const tier = detailTier(dx * dx + dz * dz, m.tier);
  if (tier === m.tier) return;
  m.tier = tier;
  m.near = tier < 2;
  m.body.geometry = tier < 2 ? m.modelGeo : farGeo(m.type).geo;
  m.body.castShadow = tier === 0;
  if (m.rider) m.rider.children[0].castShadow = tier === 0;
}

export interface LightState {
  head?: number;
  brake?: boolean;
  reverse?: boolean;
  left?: boolean;
  right?: boolean;
  /** Engine off (parked): no head or tail lamps, at night either. */
  off?: boolean;
  /** `head` is flashing (on and off): after dark too, so it still reads as flashing. */
  flashing?: boolean;
}

/** Light a vehicle's lamps. After dark anything with its engine on has its headlights and tail lamps on. */
export function setLights(m: CarMesh, s: LightState) {
  const night = VEHICLE_NIGHT.on;
  let head = s.off ? 0 : s.head ?? 0.25;
  if (night && head > 0 && !s.flashing) head = Math.max(head, HEAD_ON);
  // (Not too bright: tone mapping turns a very bright red orange.)
  const tail = s.brake ? (night ? 1.5 : 2.0) : s.off ? 0 : night ? TAIL_ON : 0.35;
  m.mat.lamps(head, tail, s.reverse ? 1.8 : 0, s.left ? 2.5 : 0, s.right ? 2.5 : 0);
}

/** Turn the wheels (radians rolled) and the front ones (steer, radians left). */
export function setWheels(m: CarMesh, spin: number, steer = 0) {
  m.mat.wheels(spin, steer);
}

export function disposeCarMesh(m: CarMesh) {
  m.root.removeFromParent();
  m.mat.dispose();
  if (m.rider) (m.rider.children[0] as THREE.Mesh).geometry.dispose();
}

// ---------------------------------------------------------------- parked vehicles, instanced

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const TMP_M = new THREE.Matrix4();
const TMP_C = new THREE.Color();

/** One InstancedMesh of one vehicle type, packed: slots 0..n-1 are in use. */
class Layer {
  im: THREE.InstancedMesh;
  recs: number[] = [];
  readonly tier: number;
  private cap = 8;
  private dirty = true;
  private geo: THREE.BufferGeometry;
  private mat: THREE.Material;
  private group: THREE.Group;

  /** `tier`: 0 the model casting shadows, 1 the model, 2 the box car (see detailTier). */
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, group: THREE.Group, tier: number) {
    this.geo = geo;
    this.mat = mat;
    this.group = group;
    this.tier = tier;
    this.im = this.make();
  }

  private make() {
    const im = new THREE.InstancedMesh(this.geo, this.mat, this.cap);
    im.setColorAt(0, TMP_C.setRGB(1, 1, 1)); // (so it has instance colours from the start)
    im.count = 0;
    im.castShadow = this.tier === 0;
    im.receiveShadow = true;
    im.frustumCulled = false; // (instances come and go: the bounds would go stale)
    this.group.add(im);
    return im;
  }

  add(rec: number, m: THREE.Matrix4, c: THREE.Color) {
    if (this.recs.length >= this.cap) {
      const old = this.im;
      this.cap *= 2;
      this.im = this.make();
      for (let k = 0; k < this.recs.length; k++) {
        old.getMatrixAt(k, TMP_M);
        this.im.setMatrixAt(k, TMP_M);
        old.getColorAt(k, TMP_C);
        this.im.setColorAt(k, TMP_C);
      }
      old.removeFromParent();
      old.dispose();
    }
    const slot = this.recs.length;
    this.recs.push(rec);
    this.im.setMatrixAt(slot, m);
    this.im.setColorAt(slot, c);
    this.im.count = this.recs.length;
    this.dirty = true;
    return slot;
  }

  /** Free a slot (the last one moves into it): which record moved, or -1. */
  remove(slot: number) {
    const last = this.recs.length - 1;
    let moved = -1;
    if (slot !== last) {
      this.im.getMatrixAt(last, TMP_M);
      this.im.setMatrixAt(slot, TMP_M);
      this.im.getColorAt(last, TMP_C);
      this.im.setColorAt(slot, TMP_C);
      moved = this.recs[last];
      this.recs[slot] = moved;
    }
    this.recs.pop();
    this.im.setMatrixAt(last, ZERO);
    this.im.count = this.recs.length;
    this.dirty = true;
    return moved;
  }

  set(slot: number, m: THREE.Matrix4) {
    this.im.setMatrixAt(slot, m);
    this.dirty = true;
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    this.im.instanceMatrix.needsUpdate = true;
    if (this.im.instanceColor) this.im.instanceColor.needsUpdate = true;
  }
}

interface Rec { type: CarType | null; color: THREE.Color; m: THREE.Matrix4; x: number; z: number; layer: Layer | null; slot: number }

/**
 * Many vehicles that only move now and then (or, `lit`, the motorway's, which move along by
 * themselves): one InstancedMesh per vehicle type, its Polyfork model within NEAR of the
 * player and a box car further off. Which is which is worked out again whenever the player
 * has moved 8 m (call update every frame), and for a vehicle whenever it's moved (pose).
 */
export class ParkedInstances {
  readonly group = new THREE.Group();
  readonly capacity: number;
  private recs: Rec[] = [];
  private free: number[] = [];
  private layers = new Map<string, Layer>();
  private nearMat = new VehicleMaterial();
  private farMat = new VehicleMaterial();
  private px = NaN;
  private pz = NaN;
  private sortX = Infinity;
  private sortZ = Infinity;
  private e = new THREE.Euler();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);

  private lit: boolean;

  /** `lit`: driving, so lamps on after dark (the motorway's traffic). */
  constructor(capacity: number, lit = false) {
    this.capacity = capacity;
    this.lit = lit;
    for (let i = 0; i < capacity; i++) this.recs.push({ type: null, color: new THREE.Color(), m: new THREE.Matrix4(), x: 0, z: 0, layer: null, slot: -1 });
    this.clear();
    this.setLamps();
  }

  clear() {
    for (let i = 0; i < this.capacity; i++) this.unplace(i);
    for (const r of this.recs) r.type = null;
    this.free = [];
    for (let i = this.capacity - 1; i >= 0; i--) this.free.push(i);
    this.flush();
  }

  /** Returns the instance index, or -1 if full. */
  add(t: CarType, color: number, x: number, z: number, heading: number): number {
    const i = this.free.pop();
    if (i === undefined) return -1;
    const r = this.recs[i];
    r.type = t;
    r.color.setHex(color);
    this.compose(r, t, x, z, heading, 0, 0, 0);
    this.place(i);
    return i;
  }

  /**
   * Move one (after it's been knocked, or along the motorway), optionally rocking on its
   * springs: pitch (nose down +) and roll, about a pivot at axle height. `y` lifts it off
   * the ground (cars up on a flyover).
   */
  pose(i: number, t: CarType, x: number, z: number, heading: number, pitch = 0, roll = 0, y = 0) {
    if (i < 0) return;
    const r = this.recs[i];
    r.type = t;
    this.compose(r, t, x, z, heading, pitch, roll, y);
    if (r.layer && r.layer.tier === this.wantTier(r)) r.layer.set(r.slot, r.m);
    else {
      this.unplace(i);
      this.place(i);
    }
  }

  remove(i: number) {
    if (i < 0 || !this.recs[i].type) return;
    this.unplace(i);
    this.recs[i].type = null;
    this.free.push(i);
  }

  /** Upload changed matrices / colours to the GPU. Call after a batch of add / remove / pose. */
  flush() {
    for (const l of this.layers.values()) l.flush();
  }

  /** Where the player is: models near them, boxes further off (re-sorted after they've moved 8 m). */
  update(px: number, pz: number) {
    this.px = px;
    this.pz = pz;
    this.setLamps();
    if ((px - this.sortX) ** 2 + (pz - this.sortZ) ** 2 < 64) return;
    this.sortX = px;
    this.sortZ = pz;
    for (let i = 0; i < this.capacity; i++) {
      const r = this.recs[i];
      if (!r.type || !r.layer || r.layer.tier === this.wantTier(r)) continue;
      this.unplace(i);
      this.place(i);
    }
    this.flush();
  }

  /** Every vehicle in it (the motorway's lamps glow at night). */
  forEach(cb: (m: THREE.Matrix4, t: CarType) => void) {
    for (const r of this.recs) if (r.type) cb(r.m, r.type);
  }

  get lights() { return this.lit; }

  private setLamps() {
    const on = this.lit && VEHICLE_NIGHT.on;
    for (const m of [this.nearMat, this.farMat]) m.lamps(on ? HEAD_ON : this.lit ? 0.25 : 0, on ? TAIL_ON : this.lit ? 0.35 : 0, 0, 0, 0);
  }

  private wantTier(r: Rec) {
    if (!hasModel(r.type!) || Number.isNaN(this.px)) return 2;
    return detailTier((r.x - this.px) ** 2 + (r.z - this.pz) ** 2, r.layer?.tier ?? 2);
  }

  private layer(t: CarType, tier: number) {
    const key = `${t.key}:${tier}`;
    let l = this.layers.get(key);
    if (!l) {
      l = new Layer(tier < 2 ? vehicleGeo(t).geo : farGeo(t).geo, tier < 2 ? this.nearMat : this.farMat, this.group, tier);
      this.layers.set(key, l);
    }
    return l;
  }

  private place(i: number) {
    const r = this.recs[i];
    const l = this.layer(r.type!, this.wantTier(r));
    r.layer = l;
    r.slot = l.add(i, r.m, r.color);
  }

  private unplace(i: number) {
    const r = this.recs[i];
    if (!r.layer) return;
    const moved = r.layer.remove(r.slot);
    if (moved >= 0) this.recs[moved].slot = r.slot;
    r.layer = null;
    r.slot = -1;
  }

  private compose(r: Rec, t: CarType, x: number, z: number, heading: number, pitch: number, roll: number, y: number) {
    this.e.set(pitch, heading, roll, 'YXZ');
    this.q.setFromEuler(this.e);
    const pivotY = t.wheelR;
    this.p.set(0, -pivotY, 0).applyQuaternion(this.q);
    this.p.x += x;
    this.p.y += pivotY + y;
    this.p.z += z;
    r.m.compose(this.p, this.q, this.one);
    r.x = x;
    r.z = z;
  }
}
