import * as THREE from 'three';
import type { CarType } from './carTypes.ts';
import { riderGeo, type RiderLook } from './people.ts';
import { VehicleMaterial, farGeo, mirrorAt, mirrorGeo, vehicleGeo, type LampSpots } from './vehicleGeo.ts';

// Vehicles as the game draws them (from Parking Rush): each one on your side of the road is a
// single mesh (its Polyfork model or a box car, see vehicleGeo.ts) with its own material for
// its paint, lamps, turning wheels, dents and missing mirrors, plus a rider on a motorbike.
// The other carriageway's are drawn together instead: VehicleInstances, below.

export interface CarMesh {
  root: THREE.Group;
  /** The vehicle: body, lamps, wheels and mirrors in one mesh. */
  body: THREE.Mesh;
  mat: VehicleMaterial;
  /** A motorbike's rider (none when it's parked). */
  rider?: THREE.Mesh<THREE.BufferGeometry, VehicleMaterial>;
  /** Where its lamps are, in its own frame (for the glow at night). */
  spots: LampSpots;
  type: CarType;
  /** How it's drawn (see setCarDetail): 0 its model with a shadow, 1 its model, 2 the box car (far off). */
  tier: number;
  /** Its model (with or without the optional part). */
  modelGeo: THREE.BufferGeometry;
  /** Side mirrors still on: [left (+X), right]. */
  mirrors: boolean[];
}

// ---------------------------------------------------------------- lights

/** After dark, and in a storm, everything on the road drives with its lights on (set by the level's time of day). */
export const VEHICLE_NIGHT = { on: false };
/** Head and tail lamp brightness with the lights on. */
export const HEAD_ON = 2.4;
export const TAIL_ON = 0.7;
/** Motorbikes ride with their headlamp on all day (it's the law here). */
const BIKE_HEAD = 1.3;

export interface LightState {
  head?: number;
  brake?: boolean;
  reverse?: boolean;
  left?: boolean;
  right?: boolean;
  /** `head` is flashing (on and off): after dark too, so it still reads as flashing. */
  flashing?: boolean;
}

/** Light a vehicle's lamps. After dark they all have their headlights and tail lamps on. */
export function setLights(m: CarMesh, s: LightState) {
  const night = VEHICLE_NIGHT.on;
  let head = s.head ?? 0.25;
  if (!s.flashing) head = Math.max(head, night ? HEAD_ON : m.type.bike ? BIKE_HEAD : 0);
  // (Not too bright: tone mapping turns a very bright red orange.)
  const tail = s.brake ? (night ? 1.5 : 1.15) : night ? TAIL_ON : 0.12;
  m.mat.lamps(head, tail, s.reverse ? 1.8 : 0, s.left ? 2.5 : 0, s.right ? 2.5 : 0);
}

// ---------------------------------------------------------------- single vehicles

const pickOf = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

/** A vehicle with its origin on the ground under its centre, nose toward +Z, left side +X. */
export function buildCarMesh(t: CarType, color: number): CarMesh {
  return buildBikeMesh(t, color, null);
}

/** The same, and for a motorbike its rider on it (`look` null: parked, nobody on it). */
export function buildBikeMesh(t: CarType, color: number, look: RiderLook | null): CarMesh {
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
  let rider: CarMesh['rider'];
  if (look && t.bike) {
    rider = new THREE.Mesh(riderGeo(look, t.key, vg.model), new VehicleMaterial());
    rider.castShadow = true;
    root.add(rider);
  }
  const m: CarMesh = { root, body, mat, rider, spots: vg.spots, type: t, tier: 0, modelGeo, mirrors: [!t.bike, !t.bike] };
  setLights(m, {});
  return m;
}

export function disposeCarMesh(m: CarMesh) {
  m.root.removeFromParent();
  m.mat.dispose();
  m.rider?.geometry.dispose();
  m.rider?.material.dispose();
}

/** The street light falling on it as it goes by underneath (linear rgb). */
export function setStreetLight(m: CarMesh, rgb: readonly number[]) {
  m.mat.lit(rgb);
  m.rider?.material.lit(rgb);
}

/** Models out to this far from you, box cars beyond (they're a few pixels high by then). */
export const NEAR = 230;
/** Shadows out to this far (the sun's shadow map covers about 75 m ahead of you). */
export const SHADOW = 78;

/**
 * Which detail a vehicle `d` metres from you gets: 0 its model casting a shadow, 1 its model, 2 the box
 * car. `now`: what it has now (a little slack either way, so one right on an edge doesn't keep flicking over).
 */
export function detailTier(d: number, now: number) {
  return d < (now === 0 ? SHADOW + 5 : SHADOW) ? 0 : d < (now <= 1 ? NEAR + 12 : NEAR) ? 1 : 2;
}

/** Draw it in as much detail as its distance from you calls for. */
export function setCarDetail(m: CarMesh, d: number) {
  const tier = detailTier(d, m.tier);
  if (tier === m.tier) return;
  m.tier = tier;
  m.body.geometry = tier < 2 ? m.modelGeo : farGeo(m.type).geo;
  m.body.castShadow = tier === 0;
  if (m.rider) m.rider.castShadow = tier === 0;
}

/** A dent where you kicked it (side +1 = its left), `z` along from its middle. */
export function addDent(m: CarMesh, side: 1 | -1, z: number) {
  m.mat.dent(side, 0.62 + Math.random() * 0.16, z, 0.3 + Math.random() * 0.14);
}

/** One plain material per colour, for the mirrors that come off (a handful of colours, never disposed). */
const LOOSE = new Map<number, VehicleMaterial>();

/** Knock a mirror off (0 left, 1 right): it's gone from the car, and handed back to tumble away on its own. */
export function detachMirror(m: CarMesh, i: number): THREE.Mesh | null {
  if (!m.mirrors[i]) return null;
  m.mirrors[i] = false;
  m.mat.dropMirror(i);
  const color = m.mat.paint;
  let mat = LOOSE.get(color);
  if (!mat) LOOSE.set(color, (mat = new VehicleMaterial(color)));
  const loose = new THREE.Mesh(mirrorGeo(m.type, i), mat);
  loose.castShadow = true;
  loose.position.set(...mirrorAt(m.type, i));
  loose.updateMatrix();
  m.root.updateWorldMatrix(true, false);
  loose.matrix.premultiply(m.root.matrixWorld).decompose(loose.position, loose.quaternion, loose.scale);
  return loose;
}

// ---------------------------------------------------------------- many vehicles at once

interface Layer { im: THREE.InstancedMesh; cap: number; n: number }
const DARK = [0, 0, 0];
const TMP_C = new THREE.Color();

/**
 * Vehicles drawn together, one InstancedMesh per type and level of detail (the other carriageway's, and
 * the ones parked at the rest area): begin(), put() every one of them, end(), each frame. They're all
 * driving (`lit`, wheels turning, lamps on after dark) or all parked.
 */
export class VehicleInstances {
  readonly group = new THREE.Group();
  readonly mat = new VehicleMaterial();
  private layers = new Map<string, Layer>();
  private lit: boolean;

  constructor(lit: boolean) {
    this.lit = lit;
  }

  begin() {
    for (const l of this.layers.values()) l.n = 0;
    const on = this.lit && VEHICLE_NIGHT.on;
    this.mat.lamps(on ? HEAD_ON : this.lit ? 0.25 : 0, on ? TAIL_ON : this.lit ? 0.12 : 0, 0, 0, 0);
  }

  /** A vehicle here (`m`: its world matrix), `d` metres from you, with this much street light on it. */
  put(t: CarType, color: number, m: THREE.Matrix4, d: number, lit: readonly number[] = DARK) {
    const tier = detailTier(d, 2);
    const key = `${t.key}:${tier}`;
    let l = this.layers.get(key);
    if (!l || l.n >= l.cap) l = this.grow(key, t, tier, l);
    l.im.setMatrixAt(l.n, m);
    l.im.setColorAt(l.n, TMP_C.setHex(color));
    (l.im.geometry.attributes.aLit as THREE.InstancedBufferAttribute).setXYZ(l.n, lit[0], lit[1], lit[2]);
    l.n++;
  }

  end() {
    for (const l of this.layers.values()) {
      l.im.count = l.n;
      l.im.visible = l.n > 0;
      if (!l.n) continue;
      l.im.instanceMatrix.needsUpdate = true;
      l.im.instanceColor!.needsUpdate = true;
      l.im.geometry.attributes.aLit.needsUpdate = true;
    }
  }

  private grow(key: string, t: CarType, tier: number, old?: Layer): Layer {
    const cap = old ? old.cap * 2 : 6;
    // (Its own geometry, sharing the model's attributes, with room for each one's street light. Never disposed: they're shared.)
    const src = tier < 2 ? vehicleGeo(t).geo : farGeo(t).geo, geo = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(src.attributes)) geo.setAttribute(name, a);
    geo.setIndex(src.index);
    geo.boundingSphere = src.boundingSphere;
    geo.setAttribute('aLit', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const im = new THREE.InstancedMesh(geo, this.mat, cap);
    im.setColorAt(0, TMP_C.setRGB(1, 1, 1)); // (so it has instance colours from the start)
    im.castShadow = tier === 0;
    im.receiveShadow = true;
    im.frustumCulled = false; // (they move about: the bounds would go stale)
    if (old) {
      (im.instanceMatrix.array as Float32Array).set(old.im.instanceMatrix.array as Float32Array);
      (im.instanceColor!.array as Float32Array).set(old.im.instanceColor!.array as Float32Array);
      (geo.attributes.aLit.array as Float32Array).set(old.im.geometry.attributes.aLit.array as Float32Array);
      old.im.removeFromParent();
      old.im.dispose();
    }
    this.group.add(im);
    const l: Layer = { im, cap, n: old?.n ?? 0 };
    this.layers.set(key, l);
    return l;
  }

  /** Forget everything (its meshes too: the models may have changed). */
  clear() {
    for (const l of this.layers.values()) { l.im.removeFromParent(); l.im.dispose(); }
    this.layers.clear();
  }
}

// ---------------------------------------------------------------- the soft shadow under every vehicle

/** A rounded-off rectangle, dark in the middle and soft at the edges (RGBA, only the alpha counts). */
function blobTexture() {
  const N = 64, data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = Math.abs((x + 0.5) / N - 0.5) * 2, v = Math.abs((y + 0.5) / N - 0.5) * 2;
      // How far outside a rounded box half this size (0 at its edge, 1 at the quad's).
      const dx = Math.max(0, u - 0.45), dy = Math.max(0, v - 0.7);
      const d = Math.min(1, Math.hypot(dx / 0.55, dy / 0.3));
      const a = 1 - d;
      data[(y * N + x) * 4 + 3] = Math.round(255 * a * a * (3 - 2 * a));
    }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/**
 * The dark patch between a vehicle and the road, where the light doesn't get: under every vehicle, however
 * far off (the sun's shadow map only covers what's near you) and whatever the weather. begin(), put(), end() each frame.
 */
let blobMat: THREE.MeshBasicMaterial | null = null;

export class ContactShadows {
  readonly mesh: THREE.InstancedMesh;
  private n = 0;
  private m = new THREE.Matrix4();
  private readonly cap = 200;

  constructor() {
    blobMat ??= new THREE.MeshBasicMaterial({ color: 0x000000, map: blobTexture(), transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), blobMat, this.cap);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1; // before the lights on the road
    this.mesh.count = 0;
  }

  begin() { this.n = 0; }

  put(m: THREE.Matrix4, t: { width: number; length: number }) {
    if (this.n >= this.cap) return;
    const w = t.width * 1.35 + 0.15, l = t.length * 1.12 + 0.1;
    this.m.makeScale(w, 1, l).setPosition(0, 0.025, 0).premultiply(m);
    this.mesh.setMatrixAt(this.n++, this.m);
  }

  end() {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}
