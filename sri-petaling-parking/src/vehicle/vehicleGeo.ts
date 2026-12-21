import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import PACK from './vehicles.json' with { type: 'json' };
import { CLEARANCE, type CarType } from './carTypes.ts';

// What every vehicle is drawn with: ONE geometry per vehicle type (body, lamps and wheels
// together) and one material that paints it, lights its lamps and turns its wheels in the
// shader. So a car is a single draw call, and a whole car park of them is one per type.
//
// The geometry is a Polyfork model (https://polyfork.dev, CC BY 4.0, see the README's credits)
// from the pack scripts/pack-vehicles.ts makes (public/models/vehicles.bin, loaded at the start),
// or, when it isn't loaded (yet, or at all, or in the Node smoke test), the old box car.
//
// Attributes on top of position / normal / color:
//   paint  0 = keep the colour, 1 = the vehicle's paint, 2 = its second colour (a moped's food box)
//   lamp   0 = none, 1 head, 2 tail, 3 reversing, 4 left indicator, 5 right indicator
//   hub    a wheel's axle (xyz) and w = which wheel: 0 not a wheel, +k rear / -k front (steers),
//          k - 1 = 0..3 for front-left, front-right, rear-left, rear-right (the bounce index), more for extra axles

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
  palette: string[]; paint: number[]; extra?: number[]; extraColors?: number[]; parts: PartMeta[];
}
const MODELS = PACK.models as Record<string, ModelMeta>;

let packBuf: ArrayBuffer | null = null;
const CACHE = new Map<string, VehicleGeo>();
const FAR_CACHE = new Map<string, VehicleGeo>();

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

/** Use this pack's geometry from now on (the smoke test hands it the file). */
export function useVehiclePack(buf: ArrayBuffer) {
  if (buf.byteLength !== PACK.bytes) throw new Error(`vehicles.bin is ${buf.byteLength} bytes, vehicles.json expects ${PACK.bytes}: re-run scripts/pack-vehicles.ts`);
  packBuf = buf;
  CACHE.clear();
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

/** The cheap box version, for vehicles far away. */
export function farGeo(t: CarType): VehicleGeo {
  let g = FAR_CACHE.get(t.key);
  if (!g) {
    g = boxGeo(t, true);
    FAR_CACHE.set(t.key, g);
  }
  return g;
}

// ---------------------------------------------------------------- the models

const LAMP_OF: Record<string, number> = { head: 1, tail: 2, rev: 3, indL: 4, indR: 5 };
/** Unlit lamp colours (the pack keeps no colours for lamps). */
const LAMP_RGB = ['#ffffff', '#ecebe4', '#8c1c16', '#d8d8d2', '#c4801e', '#c4801e'].map((h) => new THREE.Color(h));

function modelGeo(m: ModelMeta, buf: ArrayBuffer): VehicleGeo {
  const palette = m.palette.map((h) => new THREE.Color(h));
  const paintSet = new Set(m.paint), extraSet = new Set(m.extra ?? []);
  // Wheels in order: front-left, front-right, rear-left, rear-right, then the rest; the front axle steers.
  const wheels = m.parts.filter((p) => p.name === 'wheel');
  const frontZ = Math.max(...wheels.map((p) => p.at![2])), rearZ = Math.min(...wheels.map((p) => p.at![2]));
  const steers = (p: PartMeta) => p.at![2] > frontZ - 0.3;
  const rank = (p: PartMeta) => {
    const left = p.at![0] > 0 ? 0 : 1;
    if (steers(p)) return left;
    if (p.at![2] < rearZ + 0.3) return 2 + left;
    return 4 + left;
  };
  const order = [...wheels].sort((a, b) => rank(a) - rank(b));
  const parts: THREE.BufferGeometry[] = [];
  let optional: THREE.BufferGeometry | null = null;
  for (const p of m.parts) {
    const v = new Int16Array(buf, p.v, p.nv * 3);
    const idx = new Uint16Array(buf, p.i, p.ni);
    const n = p.ni;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), paint = new Float32Array(n), lamp = new Float32Array(n), hub = new Float32Array(n * 4);
    const at = p.at ?? [0, 0, 0];
    const w = p.name === 'wheel' ? (order.indexOf(p) + 1) * (steers(p) ? -1 : 1) : 0;
    const cols = p.c !== undefined ? new Uint8Array(buf, p.c, n / 3) : null;
    const lampId = LAMP_OF[p.name] ?? 0;
    for (let k = 0; k < n; k++) {
      const j = idx[k] * 3;
      pos[k * 3] = v[j] / 1000 + at[0];
      pos[k * 3 + 1] = v[j + 1] / 1000 + at[1];
      pos[k * 3 + 2] = v[j + 2] / 1000 + at[2];
      const ci = cols ? cols[Math.floor(k / 3)] : -1;
      const c = ci >= 0 ? palette[ci] : LAMP_RGB[lampId];
      col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
      paint[k] = ci >= 0 && p.name !== 'wheel' ? (paintSet.has(ci) ? 1 : extraSet.has(ci) ? 2 : 0) : 0;
      lamp[k] = lampId;
      if (w) { hub[k * 4] = at[0]; hub[k * 4 + 1] = at[1]; hub[k * 4 + 2] = at[2]; hub[k * 4 + 3] = w; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.computeVertexNormals(); // (one normal per triangle: flat shaded, as the models are)
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('paint', new THREE.BufferAttribute(paint, 1));
    g.setAttribute('lamp', new THREE.BufferAttribute(lamp, 1));
    g.setAttribute('hub', new THREE.BufferAttribute(hub, 4));
    if (p.name === 'optional') optional = g;
    else parts.push(g);
  }
  const bare = mergeGeometries(parts, false)!;
  const geo = optional ? mergeGeometries([...parts, optional], false)! : bare;
  for (const g of parts) g.dispose();
  if (optional) (optional as THREE.BufferGeometry).dispose();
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

const GLASS = new THREE.Color('#1b2430'), TRIM = new THREE.Color('#222428'), TYRE = new THREE.Color('#161616'), CARGO = new THREE.Color('#f1f1ec');
const WHITE = new THREE.Color(1, 1, 1);

/** A shape (any three.js geometry) with the vehicle attributes, all one colour / paint / lamp / wheel. */
function tagged(src: THREE.BufferGeometry, color: THREE.Color, paint: number, lamp: number, hub: number[] | null = null) {
  const g = src.index ? src.toNonIndexed() : src;
  if (g !== src) src.dispose();
  g.deleteAttribute('uv');
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3), pa = new Float32Array(n).fill(paint), la = new Float32Array(n).fill(lamp), hb = new Float32Array(n * 4);
  for (let k = 0; k < n; k++) {
    col[k * 3] = color.r; col[k * 3 + 1] = color.g; col[k * 3 + 2] = color.b;
    if (hub) hb.set(hub, k * 4);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('paint', new THREE.BufferAttribute(pa, 1));
  g.setAttribute('lamp', new THREE.BufferAttribute(la, 1));
  g.setAttribute('hub', new THREE.BufferAttribute(hb, 4));
  return g;
}
const cube = (sx: number, sy: number, sz: number, x: number, y: number, z: number, rx = 0) => {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  if (rx) g.rotateX(rx);
  return g.translate(x, y, z);
};

/** The box vehicle (as before the models): body, cabin, lamps, wheels. `far`: as few triangles as will do (no lamps, six-sided wheels). */
function boxGeo(t: CarType, far: boolean): VehicleGeo {
  const parts: THREE.BufferGeometry[] = [];
  const W = t.width, L = t.length, topY = CLEARANCE + t.bodyH;
  let head: THREE.Vector3[], tail: THREE.Vector3[];
  const segs = far ? 6 : 14;
  if (t.bike) {
    const wz = L / 2 - 0.3;
    parts.push(
      tagged(cube(0.3, 0.3, 0.95, 0, 0.62, 0.05), WHITE, 1, 0), // tank and frame
      tagged(cube(0.42, 0.36, 0.26, 0, 0.82, wz + 0.05), WHITE, 1, 0), // front fairing
      tagged(cube(0.26, 0.1, 0.45, 0, 0.72, -wz), WHITE, 1, 0), // rear fender
      tagged(cube(0.3, 0.1, 0.62, 0, 0.8, -0.3), TRIM, 0, 0), // seat
      tagged(cube(0.7, 0.05, 0.05, 0, 1.02, wz - 0.12), TRIM, 0, 0), // handlebar
      tagged(cube(0.06, 0.55, 0.06, 0, 0.72, wz - 0.05, -0.35), TRIM, 0, 0), // fork
    );
    const fz = wz + 0.19, bz = -wz - 0.24;
    if (!far) {
      parts.push(tagged(cube(0.17, 0.12, 0.04, 0, 0.86, fz), WHITE, 0, 1), tagged(cube(0.17, 0.08, 0.04, 0, 0.76, bz), WHITE, 0, 2));
      parts.push(tagged(cube(0.07, 0.06, 0.05, 0.2, 0.82, fz - 0.02), WHITE, 0, 4), tagged(cube(0.07, 0.06, 0.05, 0.14, 0.74, bz), WHITE, 0, 4));
      parts.push(tagged(cube(0.07, 0.06, 0.05, -0.2, 0.82, fz - 0.02), WHITE, 0, 5), tagged(cube(0.07, 0.06, 0.05, -0.14, 0.74, bz), WHITE, 0, 5));
    }
    [wz, -wz].forEach((z, k) => {
      const c = new THREE.CylinderGeometry(t.wheelR, t.wheelR, 0.11, segs).rotateZ(Math.PI / 2).translate(0, t.wheelR, z);
      parts.push(tagged(c, TYRE, 0, 0, [0, t.wheelR, z, k === 0 ? -1 : 2]));
    });
    head = [new THREE.Vector3(0, 0.86, fz)];
    tail = [new THREE.Vector3(0, 0.76, bz)];
  } else {
    parts.push(tagged(cube(W, t.bodyH, L, 0, CLEARANCE + t.bodyH / 2, 0), WHITE, 1, 0));
    parts.push(tagged(cube(W * 0.88, 0.07, t.cabinLen * 0.92, 0, topY + t.cabinH + 0.02, t.cabinZ), WHITE, 1, 0));
    parts.push(tagged(cube(W * 0.86, t.cabinH, t.cabinLen, 0, topY + t.cabinH / 2, t.cabinZ), GLASS, 0, 0));
    if (t.cargo) parts.push(tagged(cube(W + 0.06, t.cargo.h, t.cargo.len, 0, topY + t.cargo.h / 2, t.cargo.z), CARGO, 0, 0));
    const ly = CLEARANCE + t.bodyH * 0.62, fz = L / 2 + 0.01, bz = -L / 2 - 0.01;
    const pair = (sx: number, sy: number, sz: number, x: number, z: number, lamp: number) => {
      for (const s of [1, -1]) parts.push(tagged(cube(sx, sy, sz, s * x, ly, z), WHITE, 0, lamp));
    };
    if (!far) {
      pair(0.34, 0.12, 0.04, W * 0.3, fz, 1);
      pair(0.3, 0.14, 0.04, W * 0.33, bz, 2);
      parts.push(tagged(cube(W * 1.01, 0.14, 0.1, 0, CLEARANCE + 0.1, L / 2), TRIM, 0, 0), tagged(cube(W * 1.01, 0.14, 0.1, 0, CLEARANCE + 0.1, -L / 2), TRIM, 0, 0));
      pair(0.12, 0.1, 0.04, W * 0.14, bz, 3);
      for (const z of [fz, bz]) {
        parts.push(tagged(cube(0.12, 0.1, 0.05, W * 0.47, ly, z), WHITE, 0, 4), tagged(cube(0.12, 0.1, 0.05, -W * 0.47, ly, z), WHITE, 0, 5));
      }
    }
    const wx = W / 2 - 0.12, wz = L / 2 - 0.72;
    [[wx, wz], [-wx, wz], [wx, -wz], [-wx, -wz]].forEach(([x, z], k) => {
      const c = new THREE.CylinderGeometry(t.wheelR, t.wheelR, 0.22, segs).rotateZ(Math.PI / 2).translate(x, t.wheelR, z);
      parts.push(tagged(c, TYRE, 0, 0, [x, t.wheelR, z, (k + 1) * (k < 2 ? -1 : 1)]));
    });
    head = [new THREE.Vector3(W * 0.3, ly, fz), new THREE.Vector3(-W * 0.3, ly, fz)];
    tail = [new THREE.Vector3(W * 0.33, ly, bz), new THREE.Vector3(-W * 0.33, ly, bz)];
  }
  const geo = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  const s = geo.boundingBox!.getSize(new THREE.Vector3());
  return { geo, bare: null, model: false, spots: { head, tail }, extraColors: null, size: s, hubY: t.wheelR };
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
uniform vec4 uBounce;
varying vec3 vGlow;
mat3 vehWheel(float w) {
  float c = cos(uWheel.x), s = sin(uWheel.x);
  mat3 spin = mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
  if (w > 0.0) return spin;
  float c2 = cos(uWheel.y), s2 = sin(uWheel.y);
  return mat3(c2, 0.0, -s2, 0.0, 1.0, 0.0, s2, 0.0, c2) * spin;
}
`;

/**
 * A vehicle's material: its paint colour (`paint`), lamps (`lamps`: head, tail, reversing,
 * left, right brightness), wheels (`wheel`: spin and steer, radians; `bounce`: front-left,
 * front-right, rear-left, rear-right suspension travel, m). On an InstancedMesh the paint is
 * each instance's colour instead.
 */
export class VehicleMaterial extends THREE.MeshStandardMaterial {
  readonly u = {
    uPaint: { value: new THREE.Color(1, 1, 1) },
    uExtra: { value: new THREE.Color(1, 1, 1) },
    uLampA: { value: new THREE.Vector4(0, 0, 0, 0) }, // (a Vector4's w starts at 1)
    uLampB: { value: 0 },
    uWheel: { value: new THREE.Vector2() },
    uBounce: { value: new THREE.Vector4(0, 0, 0, 0) },
  };

  constructor(paint = 0xffffff) {
    super({ vertexColors: true, roughness: 0.5, metalness: 0.15 });
    this.u.uPaint.value.setHex(paint);
    this.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = s.vertexShader
        .replace('#include <color_pars_vertex>', '#include <color_pars_vertex>\n' + VERT_PARS)
        .replace('#include <color_vertex>', /* glsl */ `#include <color_vertex>
          float vehP = min(paint, 1.0);
          #ifdef USE_INSTANCING_COLOR
            vColor.rgb = mix(color.rgb, instanceColor.rgb, vehP);
          #else
            vColor.rgb = mix(color.rgb, paint > 1.5 ? uExtra : uPaint, vehP);
          #endif
          vGlow = lamp < 0.5 ? vec3(0.0)
            : lamp < 1.5 ? vec3(1.0, 0.92, 0.78) * uLampA.x
            : lamp < 2.5 ? vec3(1.0, 0.0, 0.0) * uLampA.y
            : lamp < 3.5 ? vec3(1.0) * uLampA.z
            : lamp < 4.5 ? vec3(1.0, 0.5, 0.04) * uLampA.w
            : vec3(1.0, 0.5, 0.04) * uLampB;`)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nif (hub.w != 0.0) objectNormal = vehWheel(hub.w) * objectNormal;')
        .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
          if (hub.w != 0.0) {
            transformed = hub.xyz + vehWheel(hub.w) * (transformed - hub.xyz);
            float k = abs(hub.w);
            transformed.y += k < 1.5 ? uBounce.x : k < 2.5 ? uBounce.y : k < 3.5 ? uBounce.z : k < 4.5 ? uBounce.w : 0.0;
          }`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <color_pars_fragment>', '#include <color_pars_fragment>\nvarying vec3 vGlow;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow;');
    };
  }

  set paint(hex: number) { this.u.uPaint.value.setHex(hex); }
  set extra(hex: number) { this.u.uExtra.value.setHex(hex); }

  lamps(head: number, tail: number, rev: number, left: number, right: number) {
    this.u.uLampA.value.set(head, tail, rev, left);
    this.u.uLampB.value = right;
  }

  wheels(spin: number, steer = 0) { this.u.uWheel.value.set(spin, steer); }

  bounce(fl: number, fr: number, rl: number, rr: number) { this.u.uBounce.value.set(fl, fr, rl, rr); }
}
