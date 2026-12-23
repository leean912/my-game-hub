import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import PACK from './vehicles.json' with { type: 'json' };
import { MOONLESS, STREET } from '../world/lit.ts';
import { CLEARANCE, type CarType } from './carTypes.ts';

// What every vehicle is drawn with (from Parking Rush): ONE geometry per vehicle type (body,
// lamps, wheels and mirrors together) and one material that paints it, lights its lamps, turns
// its wheels, dents its doors and takes its mirrors off, all in the shader. So a car is a
// single draw call, and all the cars on the other carriageway are one per type.
//
// The geometry is a Polyfork model (https://polyfork.dev, CC BY 4.0, see the README's credits)
// from the pack scripts/pack-vehicles.ts makes (public/models/vehicles.bin, loaded at the start),
// or, when it isn't loaded (yet, or at all, or in the Node smoke test), a box car.
//
// Attributes on top of position / normal / color:
//   paint  0 = keep the colour (matt trim), 1 = the vehicle's paint, 2 = its second colour (a moped's food box),
//          3 = glass, 4 = keep the colour, but shiny (a lorry's white box, a bus's livery)
//   lamp   0 = none, 1 head, 2 tail, 3 reversing, 4 left indicator, 5 right indicator, 6 left mirror, 7 right mirror
//   hub    a wheel's axle (xyz) and w: 0 not a wheel, + a wheel, - a front one (steers)

export interface LampSpots { head: THREE.Vector3[]; tail: THREE.Vector3[] }

export interface VehicleGeo {
  geo: THREE.BufferGeometry;
  /** Without the optional part (the moped's food box, the scooter's top box), if it has one. */
  bare: THREE.BufferGeometry | null;
  spots: LampSpots;
  /** A Polyfork model (false: the box stand-in). */
  model: boolean;
  /** The second colour's choices (paint 2), if it has one. */
  extraColors: number[] | null;
  /** How big it really is (m): width with mirrors, height, length. */
  size: THREE.Vector3;
  /** How high the wheels' axles are (m). */
  hubY: number;
}

interface PartMeta { name: string; at?: number[]; front?: boolean; v: number; nv: number; i: number; ni: number; c?: number }
interface ModelMeta {
  name: string; slug: string; size: number[]; bodyW: number; wheelR: number;
  spots: { head: number[][]; tail: number[][] };
  /** Where the mirrors are: left (+X), right. */
  mir?: number[][];
  palette: string[]; paint: number[]; glass: number[]; extra?: number[]; extraColors?: number[]; parts: PartMeta[];
  /** What it looks like from far off (not for bikes): boxes `b` = width, y from, to, z from, to; `s` = its front, back, sides and top: [colour ('' = its paint), and where its glass is]. */
  far?: { b: number[]; round?: boolean; s: (string | number)[][] }[];
}
const MODELS = PACK.models as unknown as Record<string, ModelMeta>;

let packBuf: ArrayBuffer | null = null;
const CACHE = new Map<string, VehicleGeo>();
const FAR_CACHE = new Map<string, VehicleGeo>();
const MIRROR_CACHE = new Map<string, THREE.BufferGeometry>();

/** Fetch the pack (`url`: public/models/vehicles.bin). If it fails, the box vehicles stand in. */
export async function loadVehicleModels(url: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    useVehiclePack(await res.arrayBuffer());
  } catch (err) {
    console.warn('vehicles.bin not loaded (the box vehicles stand in):', err);
  }
}

/** Use this pack's geometry from now on (the smoke test hands it the file; null: back to the boxes). */
export function useVehiclePack(buf: ArrayBuffer | null) {
  if (buf && buf.byteLength !== PACK.bytes) throw new Error(`vehicles.bin is ${buf.byteLength} bytes, vehicles.json expects ${PACK.bytes}: re-run scripts/pack-vehicles.ts`);
  packBuf = buf;
  CACHE.clear();
  FAR_CACHE.clear();
  MIRROR_CACHE.clear();
}

/** Is there a model for this vehicle type? */
export const hasModel = (t: CarType) => !!packBuf && !!MODELS[t.key];

/** The geometry a vehicle type is drawn with (shared: don't dispose it). */
export function vehicleGeo(t: CarType): VehicleGeo {
  let g = CACHE.get(t.key);
  if (!g) {
    g = hasModel(t) ? modelGeo(MODELS[t.key], packBuf!) : boxGeo(t, false);
    CACHE.set(t.key, g);
  }
  return g;
}

/** The cheap version, for vehicles far away: a few boxes. */
export function farGeo(t: CarType): VehicleGeo {
  let g = FAR_CACHE.get(t.key);
  if (!g) {
    g = hasModel(t) && MODELS[t.key].far ? farModel(t, MODELS[t.key], vehicleGeo(t)) : boxGeo(t, true);
    FAR_CACHE.set(t.key, g);
  }
  return g;
}

/**
 * Where a vehicle's mirror is, relative to its centre on the ground: 0 left (+X), 1 right. From the models'
 * measurements whether or not they're loaded, so the game plays the same either way.
 */
export function mirrorAt(t: CarType, i: number): [number, number, number] {
  const m = MODELS[t.key]?.mir?.[i];
  if (m) return m as [number, number, number];
  const x = t.width / 2 + (t.heavy ? 0.12 : 0.08), y = CLEARANCE + t.bodyH + (t.heavy && t.cabinH ? 1.0 : 0.08);
  return [i === 0 ? x : -x, y, t.cabinZ + t.cabinLen / 2 - 0.12];
}

/** A mirror on its own, around its middle (to tumble down the road). */
export function mirrorGeo(t: CarType, i: number): THREE.BufferGeometry {
  const key = `${t.key}:${i}`;
  let g = MIRROR_CACHE.get(key);
  if (!g) {
    const at = mirrorAt(t, i), m = MODELS[t.key], part = packBuf && m?.parts.find((p) => p.name === (i ? 'mirR' : 'mirL'));
    g = (part ? partGeo(m, part, packBuf!, 0, 0) : mirrorBox(t, i, 0)).translate(-at[0], -at[1], -at[2]);
    MIRROR_CACHE.set(key, g);
  }
  return g;
}

// ---------------------------------------------------------------- the models

const LAMP_OF: Record<string, number> = { head: 1, tail: 2, rev: 3, indL: 4, indR: 5, mirL: 6, mirR: 7 };
/** Unlit lamp colours (the pack keeps no colours for lamps). */
const LAMP_RGB = ['#ffffff', '#ecebe4', '#8c1c16', '#d8d8d2', '#c4801e', '#c4801e'].map((h) => new THREE.Color(h));
/** Every window: near-black, the sky does the rest. */
export const GLASS = new THREE.Color('#29323b');

/** Light or colourful zones are painted metal (shiny); the dark greys are plastic, rubber and gaps (matt). */
export function isShiny(c: THREE.Color) {
  const hi = Math.max(c.r, c.g, c.b), lo = Math.min(c.r, c.g, c.b);
  return hi > 0.22 || (hi > 0.05 && (hi - lo) / hi > 0.55);
}

/** One part of a model as a geometry with the vehicle attributes. */
function partGeo(m: ModelMeta, p: PartMeta, buf: ArrayBuffer, lampId: number, wheel: number): THREE.BufferGeometry {
  const palette = m.palette.map((h) => new THREE.Color(h));
  const v = new Int16Array(buf, p.v, p.nv * 3), idx = new Uint16Array(buf, p.i, p.ni), n = p.ni;
  const cols = p.c !== undefined ? new Uint8Array(buf, p.c, n / 3) : null;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), paint = new Float32Array(n), lamp = new Float32Array(n).fill(lampId), hub = new Float32Array(n * 4);
  const at = p.name === 'wheel' ? p.at! : [0, 0, 0];
  const zone = palette.map((c, i) => (m.glass.includes(i) ? 3 : m.paint.includes(i) ? 1 : m.extra?.includes(i) ? 2 : isShiny(c) ? 4 : 0));
  for (let k = 0; k < n; k++) {
    const j = idx[k] * 3;
    pos[k * 3] = v[j] / 1000 + at[0];
    pos[k * 3 + 1] = v[j + 1] / 1000 + at[1];
    pos[k * 3 + 2] = v[j + 2] / 1000 + at[2];
    const ci = cols ? cols[Math.floor(k / 3)] : -1;
    const z = ci < 0 ? 4 : p.name === 'wheel' ? (isShiny(palette[ci]) ? 4 : 0) : zone[ci];
    const c = ci < 0 ? LAMP_RGB[LAMP_OF[p.name]] : z === 3 ? GLASS : palette[ci];
    col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
    paint[k] = z;
    if (wheel) { hub[k * 4] = at[0]; hub[k * 4 + 1] = at[1]; hub[k * 4 + 2] = at[2]; hub[k * 4 + 3] = wheel; }
  }
  return withAttributes(pos, col, paint, lamp, hub);
}

function withAttributes(pos: Float32Array, col: Float32Array, paint: Float32Array, lamp: Float32Array, hub: Float32Array) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals(); // (one normal per triangle: flat shaded, as the models are)
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('paint', new THREE.BufferAttribute(paint, 1));
  g.setAttribute('lamp', new THREE.BufferAttribute(lamp, 1));
  g.setAttribute('hub', new THREE.BufferAttribute(hub, 4));
  return g;
}

function modelGeo(m: ModelMeta, buf: ArrayBuffer): VehicleGeo {
  const frontZ = Math.max(...m.parts.filter((p) => p.name === 'wheel').map((p) => p.at![2]));
  const parts: THREE.BufferGeometry[] = [];
  let optional: THREE.BufferGeometry | null = null;
  for (const p of m.parts) {
    // (Only the front axle steers.)
    const wheel = p.name === 'wheel' ? (p.at![2] > frontZ - 0.3 ? -1 : 1) : 0;
    const g = partGeo(m, p, buf, LAMP_OF[p.name] ?? 0, wheel);
    if (p.name === 'optional') optional = g;
    else parts.push(g);
  }
  const bare = mergeGeometries(parts, false)!;
  const geo = optional ? mergeGeometries([...parts, optional], false)! : bare;
  for (const g of parts) g.dispose();
  optional?.dispose();
  for (const g of [geo, bare]) { g.computeBoundingBox(); g.computeBoundingSphere(); }
  const v3 = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);
  return {
    geo, bare: optional ? bare : null, model: true,
    spots: { head: m.spots.head.map(v3), tail: m.spots.tail.map(v3) },
    extraColors: m.extraColors ?? null,
    size: new THREE.Vector3(m.size[0], m.size[1], m.size[2]),
    hubY: m.wheelR,
  };
}

// ---------------------------------------------------------------- the box stand-ins

const TRIM = new THREE.Color('#222428'), TYRE = new THREE.Color('#161616'), CARGO = new THREE.Color('#f1f1ec'), TANK = new THREE.Color('#d9dde2');
const WHITE = new THREE.Color(1, 1, 1);

/** A shape (any three.js geometry) with the vehicle attributes, all one colour / paint / lamp / wheel. */
function tagged(src: THREE.BufferGeometry, color: THREE.Color, paint: number, lamp = 0, hub: number[] | null = null) {
  const g = src.index ? src.toNonIndexed() : src;
  if (g !== src) src.dispose();
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3), pa = new Float32Array(n).fill(paint), la = new Float32Array(n).fill(lamp), hb = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) {
    col[k * 3] = color.r; col[k * 3 + 1] = color.g; col[k * 3 + 2] = color.b;
    if (hub) hb.set(hub, k * 4);
  }
  return withAttributes(g.attributes.position.array as Float32Array, col, pa, la, hb);
}
const cube = (sx: number, sy: number, sz: number, x: number, y: number, z: number, rx = 0) => {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  if (rx) g.rotateX(rx);
  return g.translate(x, y, z);
};
function mirrorBox(t: CarType, i: number, lamp: number) {
  const [x, y, z] = mirrorAt(t, i);
  return tagged(t.heavy ? cube(0.12, 0.5, 0.2, x, y, z) : cube(0.18, 0.13, 0.12, x, y, z), t.heavy ? TRIM : WHITE, t.heavy ? 0 : 1, lamp);
}

/** The box vehicle: body, cabin, lamps, wheels, mirrors. `far`: as few triangles as will do (no lamps or mirrors, six-sided wheels). */
function boxGeo(t: CarType, far: boolean): VehicleGeo {
  const parts: THREE.BufferGeometry[] = [];
  const W = t.width, L = t.length, topY = CLEARANCE + t.bodyH;
  let head: THREE.Vector3[], tail: THREE.Vector3[];
  const segs = far ? 6 : 14;
  if (t.bike) {
    const wz = L / 2 - 0.3;
    parts.push(
      tagged(cube(0.3, 0.3, 0.95, 0, 0.62, 0.05), WHITE, 1), // tank and frame
      tagged(cube(0.42, 0.36, 0.26, 0, 0.82, wz + 0.05), WHITE, 1), // front fairing
      tagged(cube(0.26, 0.1, 0.45, 0, 0.72, -wz), WHITE, 1), // rear fender
      tagged(cube(0.3, 0.1, 0.62, 0, 0.8, -0.3), TRIM, 0), // seat
      tagged(cube(0.7, 0.05, 0.05, 0, 1.02, wz - 0.12), TRIM, 0), // handlebar
      tagged(cube(0.06, 0.55, 0.06, 0, 0.72, wz - 0.05, -0.35), TRIM, 0), // fork
    );
    const fz = wz + 0.19, bz = -wz - 0.24;
    if (!far) {
      parts.push(tagged(cube(0.17, 0.12, 0.04, 0, 0.86, fz), WHITE, 4, 1), tagged(cube(0.17, 0.08, 0.04, 0, 0.76, bz), LAMP_RGB[2], 4, 2));
      for (const [s, lamp] of [[1, 4], [-1, 5]]) {
        parts.push(tagged(cube(0.07, 0.06, 0.05, 0.2 * s, 0.82, fz - 0.02), LAMP_RGB[4], 4, lamp), tagged(cube(0.07, 0.06, 0.05, 0.14 * s, 0.74, bz), LAMP_RGB[4], 4, lamp));
      }
    }
    for (const z of [wz, -wz]) {
      const c = new THREE.CylinderGeometry(t.wheelR, t.wheelR, 0.11, segs).rotateZ(Math.PI / 2).translate(0, t.wheelR, z);
      parts.push(tagged(c, TYRE, 0, 0, [0, t.wheelR, z, z > 0 ? -1 : 1]));
    }
    head = [new THREE.Vector3(0, 0.86, fz)];
    tail = [new THREE.Vector3(0, 0.76, bz)];
  } else {
    const bus = !t.cabinH;
    parts.push(tagged(cube(W, t.bodyH, L, 0, CLEARANCE + t.bodyH / 2, 0), WHITE, 1));
    if (bus) {
      // A band of windows down each side, and the big windscreen.
      parts.push(tagged(cube(W + 0.03, 0.95, L * 0.8, 0, topY - 0.85, -L * 0.06), GLASS, 3), tagged(cube(W * 0.9, 1.25, 0.05, 0, topY - 1.0, L / 2 + 0.01), GLASS, 3));
    } else {
      parts.push(tagged(cube(W * 0.88, 0.07, t.cabinLen * 0.92, 0, topY + t.cabinH + 0.02, t.cabinZ), WHITE, 1));
      parts.push(tagged(cube(W * 0.86, t.cabinH, t.cabinLen, 0, topY + t.cabinH / 2, t.cabinZ), GLASS, 3));
    }
    if (t.cargo) {
      const c = t.cargo;
      parts.push(t.tank
        ? tagged(new THREE.CylinderGeometry(1, 1, 1, far ? 8 : 16).rotateX(Math.PI / 2).scale(W / 2, c.h / 2, c.len).translate(0, topY + c.h / 2 - 0.1, c.z), TANK, 4)
        : tagged(cube(W + 0.06, c.h, c.len, 0, topY + c.h / 2, c.z), CARGO, 4));
    }
    const ly = CLEARANCE + t.bodyH * (bus ? 0.25 : 0.62), fz = L / 2 + 0.01, bz = -L / 2 - 0.01;
    const pair = (sx: number, sy: number, sz: number, x: number, z: number, lamp: number) => {
      for (const s of [1, -1]) parts.push(tagged(cube(sx, sy, sz, s * x, ly, z), LAMP_RGB[lamp], 4, lamp));
    };
    if (!far) {
      pair(0.34, 0.12, 0.04, W * 0.3, fz, 1);
      pair(0.3, 0.14, 0.04, W * 0.33, bz, 2);
      pair(0.12, 0.1, 0.04, W * 0.14, bz, 3);
      for (const z of [L / 2, -L / 2]) parts.push(tagged(cube(W * 1.01, 0.14, 0.1, 0, CLEARANCE + 0.1, z), TRIM, 0));
      for (const z of [fz, bz]) for (const [s, lamp] of [[1, 4], [-1, 5]]) parts.push(tagged(cube(0.12, 0.1, 0.05, W * 0.47 * s, ly, z), LAMP_RGB[4], 4, lamp));
      parts.push(mirrorBox(t, 0, 6), mirrorBox(t, 1, 7));
    }
    const wx = W / 2 - 0.12, wz = L / 2 - 0.72;
    for (const [x, z] of [[wx, wz], [-wx, wz], [wx, -wz], [-wx, -wz]]) {
      const c = new THREE.CylinderGeometry(t.wheelR, t.wheelR, 0.22, segs).rotateZ(Math.PI / 2).translate(x, t.wheelR, z);
      parts.push(tagged(c, TYRE, 0, 0, [x, t.wheelR, z, z > 0 ? -1 : 1]));
    }
    head = [new THREE.Vector3(W * 0.3, ly, fz), new THREE.Vector3(-W * 0.3, ly, fz)];
    tail = [new THREE.Vector3(W * 0.33, ly, bz), new THREE.Vector3(-W * 0.33, ly, bz)];
  }
  const geo = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return { geo, bare: null, model: false, spots: { head, tail }, extraColors: null, size: geo.boundingBox!.getSize(new THREE.Vector3()), hubY: t.wheelR };
}

/** A model from far off: the few boxes the pack notes for it, each side in the colour (and with the glass) the model shows there. */
function farModel(t: CarType, m: ModelMeta, near: VehicleGeo): VehicleGeo {
  const pos: number[] = [], col: number[] = [], paint: number[] = [], parts: THREE.BufferGeometry[] = [], c = new THREE.Color();
  const look = (hex: string): [THREE.Color, number] => (hex ? [c.set(hex), isShiny(c) ? 4 : 0] : [WHITE, 1]);
  for (const { b: [w, y0, y1, z0, z1], round, s } of m.far!) {
    if (round) {
      const [color, kind] = look(s[2][0] as string), h = y1 - y0;
      parts.push(tagged(new THREE.CylinderGeometry(1, 1, 1, 8).rotateX(Math.PI / 2).scale(w * 0.48, h / 2, z1 - z0).translate(0, (y0 + y1) / 2 - 0.05, (z0 + z1) / 2), color, kind));
      continue;
    }
    const x = w / 2;
    // Each side: which of `s` it is, and its corner, way across, way up and way out.
    const sides: [number, number[], number[], number[], number[]][] = [
      [0, [-x, y0, z1], [w, 0, 0], [0, y1 - y0, 0], [0, 0, 1]], [1, [x, y0, z0], [-w, 0, 0], [0, y1 - y0, 0], [0, 0, -1]],
      [2, [x, y0, z1], [0, 0, z0 - z1], [0, y1 - y0, 0], [1, 0, 0]], [2, [-x, y0, z0], [0, 0, z1 - z0], [0, y1 - y0, 0], [-1, 0, 0]],
      [3, [-x, y1, z1], [w, 0, 0], [0, 0, z0 - z1], [0, 1, 0]],
    ];
    for (const [k, o, U, V, n] of sides) {
      const quad = (u0: number, v0: number, u1: number, v1: number, out: number, color: THREE.Color, kind: number) => {
        for (const [u, v] of [[u0, v0], [u1, v0], [u1, v1], [u0, v0], [u1, v1], [u0, v1]]) {
          for (let a = 0; a < 3; a++) pos.push(o[a] + U[a] * u + V[a] * v + n[a] * out);
          col.push(color.r, color.g, color.b);
          paint.push(kind);
        }
      };
      const [hex, ...pane] = s[k] as [string, ...number[]];
      quad(0, 0, 1, 1, 0, ...look(hex));
      // (The sides are noted from front to back: the other way round on its right.)
      if (pane.length) quad(n[0] < 0 ? 1 - pane[2] : pane[0], pane[1], n[0] < 0 ? 1 - pane[0] : pane[2], pane[3], 0.02, GLASS, 3);
    }
  }
  const n = paint.length;
  parts.push(withAttributes(new Float32Array(pos), new Float32Array(col), new Float32Array(paint), new Float32Array(n), new Float32Array(n * 4)));
  for (const [x, z] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const at = [x * (t.width / 2 - 0.12), t.wheelR, z * (t.length / 2 - 0.72)];
    parts.push(tagged(new THREE.CylinderGeometry(t.wheelR, t.wheelR, 0.22, 6).rotateZ(Math.PI / 2).translate(at[0], at[1], at[2]), TYRE, 0, 0, [...at, -z]));
  }
  const geo = mergeGeometries(parts, false)!;
  for (const g of parts) g.dispose();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return { ...near, geo, bare: null, model: false };
}

// ---------------------------------------------------------------- the material

const VERT_PARS = /* glsl */ `
attribute float paint;
attribute float lamp;
attribute vec4 hub;
uniform vec3 uPaint;
uniform vec3 uExtra;
uniform vec4 uLampA;
uniform float uLampB;
uniform vec2 uWheel;
uniform vec2 uSway;
uniform vec2 uMirrors;
uniform float uStreet;
#ifdef USE_INSTANCING
  attribute vec3 aLit;
#else
  uniform vec3 uLit;
#endif
varying vec3 vGlow;
varying vec2 vGloss;
varying vec3 vSpot;
varying vec3 vStreet;
mat3 vehWheel(float w) {
  float c = cos(uWheel.x), s = sin(uWheel.x);
  mat3 spin = mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
  if (w > 0.0) return spin;
  float c2 = cos(uWheel.y), s2 = sin(uWheel.y);
  return mat3(c2, 0.0, -s2, 0.0, 1.0, 0.0, s2, 0.0, c2) * spin;
}
`;
const FRAG_PARS = /* glsl */ `
uniform mat3 normalMatrix;
uniform vec4 uDents[MAX_DENTS];
uniform int uDentN;
uniform float uWet;
uniform float uFade;
varying vec3 vGlow;
varying vec2 vGloss;
varying vec3 vSpot;
varying vec3 vStreet;
`;
/** A vehicle can take this many dents (more kicks replace the oldest). */
const MAX_DENTS = 4;

/** How wet everything is (0..1, shared by every vehicle): shinier in the rain. */
const WET = { value: 0 };
export const setVehicleWet = (w: number) => { WET.value = w; };

/**
 * A vehicle's material: its paint colour (`paint`), lamps (`lamps`: head, tail, reversing, left,
 * right brightness), wheels (`wheels`: spin and steer, radians), how it leans on its springs
 * (`sway`: nose down +, over to its right +, radians), which mirrors are gone (`dropMirror`) and
 * the dents in its doors (`dent`). On an InstancedMesh the paint is each instance's colour instead.
 */
export class VehicleMaterial extends THREE.MeshStandardMaterial {
  readonly u = {
    uPaint: { value: new THREE.Color(1, 1, 1) },
    uExtra: { value: new THREE.Color(1, 1, 1) },
    uLampA: { value: new THREE.Vector4(0, 0, 0, 0) }, // (a Vector4's w starts at 1)
    uLampB: { value: 0 },
    uWheel: { value: new THREE.Vector2() },
    uSway: { value: new THREE.Vector2() },
    uMirrors: { value: new THREE.Vector2(1, 1) },
    /** Per dent: which side (+1 left, -1 right), height, how far along, radius. */
    uDents: { value: Array.from({ length: MAX_DENTS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uDentN: { value: 0 },
    uWet: WET,
    /** The street light falling on it from above (linear rgb). */
    uLit: { value: new THREE.Vector3() },
    uFade: { value: 0 },
    uStreet: STREET.uStreet,
  };
  private nextDent = 0;

  constructor(paint = 0xffffff) {
    super({ vertexColors: true, roughness: 0.5, metalness: 0.15 });
    this.u.uPaint.value.setHex(paint);
    this.defines = { ...this.defines, MAX_DENTS };
    this.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = s.vertexShader
        .replace('#include <color_pars_vertex>', '#include <color_pars_vertex>\n' + VERT_PARS)
        .replace('#include <color_vertex>', /* glsl */ `#include <color_vertex>
          float vehP = paint < 2.5 ? min(paint, 1.0) : 0.0;
          #ifdef USE_INSTANCING_COLOR
            vColor.rgb = mix(color.rgb, instanceColor.rgb, vehP);
          #else
            vColor.rgb = mix(color.rgb, paint > 1.5 ? uExtra : uPaint, vehP);
          #endif
          // Darker down by the road, where the sky doesn't reach.
          vColor.rgb *= 0.5 + 0.5 * smoothstep(0.05, 0.8, position.y);
          // Roughness, metalness: matt trim, paint, glass.
          vGloss = paint < 0.5 ? vec2(0.78, 0.05) : paint > 2.5 && paint < 3.5 ? vec2(0.07, 0.55) : vec2(0.3, 0.12);
          vGlow = lamp < 0.5 || lamp > 5.5 ? vec3(0.0)
            : lamp < 1.5 ? vec3(1.0, 0.92, 0.78) * uLampA.x
            : lamp < 2.5 ? vec3(1.0, 0.0, 0.0) * uLampA.y
            : lamp < 3.5 ? vec3(1.0) * uLampA.z
            : lamp < 4.5 ? vec3(1.0, 0.5, 0.04) * uLampA.w
            : vec3(1.0, 0.5, 0.04) * uLampB;
          #ifdef USE_INSTANCING
            vStreet = aLit * uStreet;
          #else
            vStreet = uLit * uStreet;
          #endif
          vSpot = hub.w != 0.0 ? vec3(0.0) : position;`)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nif (hub.w != 0.0) objectNormal = vehWheel(hub.w) * objectNormal;')
        .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
          if (hub.w != 0.0) transformed = hub.xyz + vehWheel(hub.w) * (transformed - hub.xyz);
          else {
            // The body leans on its springs (small angles), about axle height; the wheels stay on the road.
            float h = position.y - 0.4;
            transformed += vec3(-uSway.y * h, uSway.y * position.x - uSway.x * position.z, uSway.x * h);
            // A mirror that's been knocked off isn't there.
            if (lamp > 5.5 && (lamp < 6.5 ? uMirrors.x : uMirrors.y) < 0.5) transformed = vec3(0.0, 0.5, 0.0);
          }`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <color_pars_fragment>', '#include <color_pars_fragment>\n' + FRAG_PARS)
        .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
          // See-through: this share of its pixels left out, evenly spread.
          if (uFade > 0.0 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) < uFade) discard;
          // Dents where you kicked it: a crumpled hollow, its walls catching the light, scuffed in the middle.
          vec3 vehTilt = vec3(0.0);
          float vehScuff = 0.0;
          for (int i = 0; i < uDentN; i++) {
            vec4 d = uDents[i];
            if (vSpot.x * d.x <= 0.0) continue;
            vec2 q = (vSpot.zy - d.zy) / vec2(d.w, d.w * 0.7);
            float r = length(q), a = atan(q.y, q.x);
            r *= 1.0 + 0.16 * sin(a * 3.0 + d.z * 7.0) + 0.09 * sin(a * 7.0 + d.y * 40.0);
            if (r >= 1.0) continue;
            vehTilt += vec3(0.0, q.y, q.x) / max(length(q), 0.05) * sin(r * 3.14159) * 1.1;
            vehTilt += vec3(0.0, sin(q.x * 9.0 + d.z * 5.0), cos(q.y * 8.0)) * 0.22 * (1.0 - r);
            vehScuff = max(vehScuff, smoothstep(1.0, 0.35, r));
          }
          diffuseColor.rgb *= 1.0 - 0.45 * vehScuff;`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(vGloss.x, min(vGloss.x, 0.3), uWet * 0.8) + 0.25 * vehScuff;')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vGloss.y;')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (vehScuff > 0.0) normal = normalize(normal - normalMatrix * vehTilt);')
        .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${MOONLESS('vStreet')}`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow + diffuseColor.rgb * vStreet * (0.28 + 0.72 * max(0.0, dot(normal, viewMatrix[1].xyz)));');
    };
  }

  set paint(hex: number) { this.u.uPaint.value.setHex(hex); }
  get paint() { return this.u.uPaint.value.getHex(); }
  set extra(hex: number) { this.u.uExtra.value.setHex(hex); }

  lamps(head: number, tail: number, rev: number, left: number, right: number) {
    this.u.uLampA.value.set(head, tail, rev, left);
    this.u.uLampB.value = right;
  }

  /** The street light on it right now (streetLight() at its place on the road). */
  lit(rgb: readonly number[]) { this.u.uLit.value.set(rgb[0], rgb[1], rgb[2]); }

  /** How see-through it is (0 solid .. 1 gone). */
  set fade(k: number) { this.u.uFade.value = k; }
  get fade() { return this.u.uFade.value; }

  wheels(spin: number, steer = 0) { this.u.uWheel.value.set(spin, steer); }

  sway(pitch: number, roll: number) { this.u.uSway.value.set(pitch, roll); }

  dropMirror(i: number) { this.u.uMirrors.value.setComponent(i, 0); }

  /** Dent the side (+1 left, -1 right) at this height and this far along (m from the middle), `r` across. */
  dent(side: number, y: number, z: number, r: number) {
    this.u.uDents.value[this.nextDent].set(side, y, z, r);
    this.nextDent = (this.nextDent + 1) % MAX_DENTS;
    this.u.uDentN.value = Math.min(MAX_DENTS, this.u.uDentN.value + 1);
  }
}
