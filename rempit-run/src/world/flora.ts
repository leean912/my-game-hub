import * as THREE from 'three';
import { streetLit } from './roadKit.ts';
import { sceneryGeo, type SceneryModel } from './sceneryModels.ts';

// Everything that grows beside the road: oil palms (our own), rain trees and other broadleaf trees,
// bamboo, bananas, coconut palms and bushes (Polyfork models), bougainvillea on the median, and grass
// along the verge. The highway plants them chunk by chunk; here they're drawn, all of a kind in one go:
// the full plant near you, a much simpler one further off, and little more than a blob in the distance.
// Which is which is sorted out again every few metres you ride. They sway in the wind.

export type Plant = 'oilPalm' | 'fig' | 'plane' | 'bamboo' | 'banana' | 'coconut' | 'bush' | 'flower' | 'grass';

type V3 = [number, number, number];

/** Triangles with their own colours and normals. */
class Leaves {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private c = new THREE.Color();
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private n = new THREE.Vector3();
  private seed = 7;

  rnd() { const x = Math.sin(this.seed++ * 91.7) * 43758.5453; return x - Math.floor(x); }

  /** `k`: brightness; `n`: a normal per corner (else flat). */
  tri(p: V3, q: V3, r: V3, color: number, k: number | V3 = 1, n?: V3[]) {
    this.a.set(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    this.b.set(r[0] - p[0], r[1] - p[1], r[2] - p[2]);
    this.n.crossVectors(this.a, this.b).normalize();
    [p, q, r].forEach((v, i) => {
      this.pos.push(...v);
      const m = n?.[i];
      if (m) { const l = Math.hypot(...m); this.nor.push(m[0] / l, m[1] / l, m[2] / l); } else this.nor.push(this.n.x, this.n.y, this.n.z);
      this.c.setHex(color).multiplyScalar(typeof k === 'number' ? k : k[i]);
      this.col.push(this.c.r, this.c.g, this.c.b);
    });
  }

  /** A tapered trunk or stem through these points: [x, y, z, radius]. */
  stem(pts: [number, number, number, number][], sides: number, colors: number[]) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [x0, y0, z0, r0] = pts[i], [x1, y1, z1, r1] = pts[i + 1];
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * 6.2832, b = ((k + 1) / sides) * 6.2832;
        const p: V3 = [x0 + Math.sin(a) * r0, y0, z0 + Math.cos(a) * r0], q: V3 = [x0 + Math.sin(b) * r0, y0, z0 + Math.cos(b) * r0];
        const u: V3 = [x1 + Math.sin(a) * r1, y1, z1 + Math.cos(a) * r1], v: V3 = [x1 + Math.sin(b) * r1, y1, z1 + Math.cos(b) * r1];
        const col = colors[i % colors.length], s = 0.85 + this.rnd() * 0.3;
        this.tri(p, q, v, col, s);
        this.tri(p, v, u, col, s);
      }
    }
  }

  /** A rough ball of leaves (detail 0: 20 triangles, 1: 80), darker underneath, in these colours. */
  blob(at: V3, r: V3, colors: number[], detail = 0, rough = 0.12) {
    const g = new THREE.IcosahedronGeometry(1, detail), p = g.attributes.position;
    const bump = new Map<string, number>();
    const corner = (i: number): V3 => {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), key = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
      if (!bump.has(key)) bump.set(key, 1 + (this.rnd() - 0.5) * 2 * rough);
      const k = bump.get(key)!;
      return [at[0] + x * r[0] * k, at[1] + y * r[1] * k, at[2] + z * r[2] * k];
    };
    for (let i = 0; i < p.count; i += 3) {
      const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      this.tri(corner(i), corner(i + 1), corner(i + 2), colors[Math.floor(this.rnd() * colors.length)], 0.78 + 0.26 * y + this.rnd() * 0.12);
    }
    g.dispose();
  }

  /**
   * A frond: leaflets either side of an arching spine that starts at `o` heading `az`, `pitch` up, and
   * droops by `droop` radians over its length.
   */
  frond(o: V3, az: number, pitch: number, len: number, droop: number, width: number, segs: number, base: number, tip: number) {
    const sa = Math.sin(az), ca = Math.cos(az), step = len / segs;
    const at: { p: V3; a: number }[] = [{ p: [...o], a: pitch }];
    let along = 0, y = 0;
    for (let i = 1; i <= segs; i++) {
      const a = pitch - (droop * (i - 0.5)) / segs;
      along += Math.cos(a) * step;
      y += Math.sin(a) * step;
      at.push({ p: [o[0] + sa * along, o[1] + y, o[2] + ca * along], a });
    }
    for (let i = 0; i < segs; i++) {
      const t = (i + 0.75) / segs, w = width * Math.sin(Math.PI * Math.min(0.96, 0.2 + 0.78 * t)) ** 0.8;
      const s = at[i], e = at[i + 1], up: V3 = [-sa * Math.sin(e.a), Math.cos(e.a), -ca * Math.sin(e.a)];
      for (const side of [1, -1]) {
        // (The leaflets sweep forward and hang down a little.)
        const q: V3 = [e.p[0] + ca * side * w + sa * step * 0.35, e.p[1] - w * 0.42, e.p[2] - sa * side * w + ca * step * 0.35];
        const out: V3 = [up[0] + ca * side * 0.45, up[1], up[2] - sa * side * 0.45];
        const cols = i < segs * 0.45 ? base : tip, k: V3 = [0.72, 1.06, 0.86];
        if (side > 0) this.tri(s.p, q, e.p, cols, k, [up, out, up]); else this.tri(s.p, e.p, q, cols, [0.72, 0.86, 1.06], [up, up, out]);
      }
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}

// ---------------------------------------------------------------- the plants

const GREENS = [0x3f6b2a, 0x4c7a32, 0x47742f], DEEP = [0x35602a, 0x44722c, 0x3b682a];

/** An oil palm: a stout trunk rough with old frond stubs, and a great round crown of arching fronds, the lowest dying off. */
function oilPalm(tier: number) {
  const b = new Leaves(), top = 4.1;
  if (tier === 0) {
    b.stem([[0, 0, 0, 0.42], [0, 0.6, 0, 0.36], [0, 0.95, 0, 0.44], [0, 1.4, 0, 0.35], [0, 1.8, 0, 0.44], [0, 2.3, 0, 0.36], [0, 2.7, 0, 0.47], [0, 3.2, 0, 0.4], [0, 3.6, 0, 0.55], [0, top + 0.2, 0, 0.3]], 7, [0x4b453a, 0x625a4a, 0x544d40, 0x6d6553]);
    const ring = (n: number, off: number, pitch: number, len: number, droop: number, base: number, tip: number, w = 0.62) => {
      for (let k = 0; k < n; k++) b.frond([0, top, 0], ((k + off) / n) * 6.2832 + (b.rnd() - 0.5) * 0.3, pitch + (b.rnd() - 0.5) * 0.2, len * (0.92 + b.rnd() * 0.16), droop, w, 8, base, tip);
    };
    ring(6, 0, 1.15, 4.6, 1.5, 0x4a7a2f, 0x6a9a3f);
    ring(9, 0.3, 0.74, 5.3, 1.75, 0x3b692a, 0x55872f);
    ring(9, 0.8, 0.28, 5.2, 1.6, 0x2f5a25, 0x44742c);
    ring(5, 0.5, -0.45, 3.7, 0.9, 0x5f4f30, 0x7a6638, 0.45);
  } else if (tier === 1) {
    b.stem([[0, 0, 0, 0.42], [0, top, 0, 0.42]], 5, [0x575043]);
    for (let k = 0; k < 5; k++) b.frond([0, top, 0], (k / 5) * 6.2832, 1.0, 4.8, 1.6, 0.95, 3, 0x4a7a2f, 0x65953c);
    for (let k = 0; k < 8; k++) b.frond([0, top, 0], ((k + 0.5) / 8) * 6.2832, 0.42, 5.2, 1.7, 0.95, 3, 0x33602a, 0x48792e);
  } else {
    b.stem([[0, 0, 0, 0.4], [0, top, 0, 0.4]], 3, [0x514a3e]);
    for (let k = 0; k < 7; k++) b.frond([0, top + 0.5, 0], (k / 7) * 6.2832, 0.35, 5, 1.1, 1.9, 1, 0x3b692a, 0x3f6f2b);
  }
  return b.build();
}

/** A tall coconut palm, leaning a little. */
function coconut(tier: number) {
  const b = new Leaves();
  b.stem([[0, 0, 0, 0.2], [0.12, 2.4, 0, 0.14], [0.1, 5.1, 0, 0.12]], tier > 1 ? 3 : 5, [0x7a6248, 0x6d563f]);
  const n = tier > 1 ? 6 : 9;
  for (let k = 0; k < n; k++) b.frond([0.1, 5.1, 0], (k / n) * 6.2832, k % 2 ? 0.7 : 0.25, 2.4, 1.6, tier > 1 ? 0.8 : 0.5, tier > 1 ? 1 : 3, 0x3b6b2c, 0x5f963d);
  return b.build();
}

function fig(tier: number) {
  const b = new Leaves();
  if (tier > 1) { b.blob([0, 4.4, 0], [4.1, 3.4, 4.1], DEEP); return b.build(); }
  b.stem([[0, 0, 0, 0.55], [0, 1.2, 0, 0.34], [0, 4.6, 0, 0.3]], 5, [0x75675a]);
  for (const [at, r] of [[[0, 5.7, 0], [3.7, 1.7, 3.7]], [[-2, 4.9, 0.9], [2.2, 1.2, 2.2]], [[1.9, 5.1, -1.3], [2.3, 1.3, 2.3]], [[0.4, 6.9, 0.3], [2.3, 1.2, 2.3]]] as [V3, V3][]) b.blob(at, r, GREENS);
  return b.build();
}

function plane(tier: number) {
  const b = new Leaves();
  if (tier > 1) { b.blob([0, 3.6, 0], [3.4, 3.1, 2.7], DEEP); return b.build(); }
  b.stem([[0, 0, 0, 0.28], [0, 3.2, 0, 0.2]], 5, [0x85786a]);
  for (const [at, r] of [[[0, 3.4, 0], [2.4, 1.6, 2]], [[1.7, 4.2, 0.3], [1.9, 1.5, 1.7]], [[-1.7, 4.1, -0.2], [1.9, 1.5, 1.7]], [[0.1, 5.4, 0], [2, 1.2, 1.7]]] as [V3, V3][]) b.blob(at, r, DEEP);
  return b.build();
}

function bamboo(tier: number) {
  const b = new Leaves(), C = [0x64a64f, 0x6cb555, 0x5a9445];
  if (tier > 1) { b.blob([0, 3.1, 0], [2.3, 3, 2.3], C); return b.build(); }
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * 6.2832, r = k % 2 ? 0.5 : 0.9, h = 4.4 + b.rnd() * 1.4, lean = 1.1 + b.rnd();
    b.stem([[Math.sin(a) * r * 0.4, 0, Math.cos(a) * r * 0.4, 0.07], [Math.sin(a) * r * lean, h * 0.7, Math.cos(a) * r * lean, 0.05]], 3, [0x6b8d4f]);
    b.blob([Math.sin(a) * r * lean * 1.4, h * 0.85, Math.cos(a) * r * lean * 1.4], [0.85, 1.5, 0.85], C);
  }
  return b.build();
}

function banana(tier: number) {
  const b = new Leaves(), n = tier > 1 ? 5 : 8;
  b.stem([[0, 0, 0, 0.16], [0, 2.4, 0, 0.1]], tier > 1 ? 3 : 5, [0x8a8a4a]);
  for (let k = 0; k < n; k++) b.frond([0, 2.4, 0], (k / n) * 6.2832, k % 2 ? 1.2 : 0.75, 2.5, 1.7, 0.75, tier > 1 ? 1 : 3, 0x5d8a2c, 0x7fa83a);
  return b.build();
}

function bush() {
  const b = new Leaves();
  b.blob([0, 0.3, 0], [0.6, 0.34, 0.45], [0x3d6b34, 0x4d8040]);
  return b.build();
}

/** Bougainvillea: an untidy bush, half of it flowers. */
function flower(tier: number) {
  const b = new Leaves(), C = [0xd23a86, 0xc22f78, 0xe0589a, 0x4b7d35, 0x3f6f2e, 0x568a3c];
  if (tier > 1) b.blob([0, 0.55, 0], [0.8, 0.6, 0.7], [0xb0447a, 0x4b7d35]);
  else if (tier === 1) b.blob([0, 0.55, 0], [0.75, 0.6, 0.65], C, 0, 0.2);
  else {
    b.blob([0, 0.5, 0], [0.7, 0.55, 0.6], C, 1, 0.2);
    b.blob([0.35, 0.85, 0.15], [0.42, 0.4, 0.42], C, 1, 0.24);
    b.blob([-0.4, 0.7, -0.15], [0.42, 0.36, 0.4], C, 1, 0.24);
  }
  return b.build();
}

/** A tuft of long grass. */
function grass() {
  const b = new Leaves(), up: V3 = [0, 1, 0];
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * 6.2832 + b.rnd(), r = 0.1 + b.rnd() * 0.16, h = 0.3 + b.rnd() * 0.32, w = 0.05;
    const x = Math.sin(a) * r, z = Math.cos(a) * r, ox = Math.cos(a) * w, oz = -Math.sin(a) * w;
    b.tri([x - ox, 0, z - oz], [x + ox, 0, z + oz], [x + Math.sin(a) * h * 0.55, h, z + Math.cos(a) * h * 0.55], [0x6f9a3c, 0x84a848, 0x5f8a34][k % 3], [0.6, 0.6, 1.1], [up, up, up]);
  }
  return b.build();
}

interface Kind {
  /** The Polyfork model near you, if it's loaded. */
  model?: SceneryModel;
  /** The full plant out to `near` m, the simple one to `mid`, the simplest to `far`. */
  near: number;
  mid: number;
  far: number;
  make: (tier: number) => THREE.BufferGeometry | null;
}

const KINDS: Record<Plant, Kind> = {
  oilPalm: { near: 72, mid: 170, far: 1e4, make: oilPalm },
  fig: { model: 'fig', near: 78, mid: 190, far: 1e4, make: fig },
  plane: { model: 'plane', near: 78, mid: 190, far: 1e4, make: plane },
  bamboo: { model: 'bamboo', near: 78, mid: 190, far: 1e4, make: bamboo },
  banana: { model: 'banana', near: 65, mid: 170, far: 600, make: banana },
  coconut: { model: 'coconut', near: 85, mid: 220, far: 1e4, make: coconut },
  bush: { model: 'bush', near: 36, mid: 300, far: 0, make: bush },
  flower: { near: 55, mid: 170, far: 700, make: flower },
  grass: { near: 60, mid: 0, far: 0, make: (t) => (t ? null : grass()) },
};
const ORDER = Object.keys(KINDS) as Plant[];
/** Plants this close to you throw a shadow (the simple shape's). */
const SHADOW = 74;

// ---------------------------------------------------------------- drawing them

const WIND = { uTime: { value: 0 }, uWind: { value: 0.4 } };
const FOLIAGE = streetLit(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide }), (sh) => {
  Object.assign(sh.uniforms, WIND);
  sh.vertexShader = 'uniform float uTime, uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
    #ifdef USE_INSTANCING
    {
      float ph = instanceMatrix[3].x * 0.11 + instanceMatrix[3].z * 0.13;
      float k = uWind * max(0.0, position.y - 0.3);
      transformed.x += k * (0.02 * sin(uTime * 1.6 + ph) + 0.012 * sin(uTime * 4.7 + ph * 2.0 + position.z * 1.3));
      transformed.z += k * (0.016 * cos(uTime * 1.3 + ph * 1.4) + 0.012 * sin(uTime * 5.3 + ph + position.x * 1.3));
    }
    #endif`);
  // The far side of a leaf: the light comes through it, a bit dimmer (rather than none reaching it).
  sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nif (!gl_FrontFacing) { normal = -normal; diffuseColor.rgb *= 0.66; }');
});
/** Draws nothing but its shadow. */
const SHADOW_ONLY = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

/** How the plants are moving: `wind` 0.4 on a calm day, 2-3 in a storm. */
export function setWind(time: number, wind: number) {
  WIND.uTime.value = time;
  WIND.uWind.value = wind;
}

interface Patch { kind: number[]; xz: number[]; mats: number[]; tint: number[]; lit: number[] }

const UP = new THREE.Vector3(0, 1, 0);
const DARK = [0, 0, 0];

/** The same geometry with room for `n` plants' street light on it. */
function withLight(g: THREE.BufferGeometry, n: number) {
  const out = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) if (name !== 'lit') out.setAttribute(name, a);
  return out.setAttribute('lit', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3));
}

export class Flora {
  readonly group = new THREE.Group();
  private patches = new Map<number, Patch>();
  /** One per kind and tier, and one per kind for the shadows. */
  private meshes: (THREE.InstancedMesh | null)[] = [];
  private shadows: THREE.InstancedMesh[] = [];
  private at = [Infinity, Infinity];
  private dirty = true;
  private m = new THREE.Matrix4();
  private p = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();

  constructor() {
    for (const k of ORDER) {
      const def = KINDS[k];
      const simple = [def.make(0), def.make(1), def.make(2)];
      const near = (def.model && sceneryGeo(def.model)) ?? (def.model ? simple[1] : simple[0]);
      for (const g of [near, simple[1], simple[2]]) this.meshes.push(g ? this.mesh(g, FOLIAGE) : null);
      const sh = this.mesh(simple[1] ?? simple[0]!, SHADOW_ONLY);
      sh.castShadow = true;
      this.shadows.push(sh);
    }
  }

  private mesh(g: THREE.BufferGeometry, m: THREE.Material) {
    const im = new THREE.InstancedMesh(withLight(g, 64), m, 64);
    if (m === FOLIAGE) {
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(64 * 3), 3);
      im.receiveShadow = true;
    }
    im.count = 0;
    im.visible = false;
    im.frustumCulled = false; // (instances come and go)
    this.group.add(im);
    return im;
  }

  /** Plant one, for as long as this chunk of highway stands. `lit`: the street light that falls on it; `tall`: stretched upwards by this much. */
  put(chunk: number, kind: Plant, x: number, y: number, z: number, size: number, rot: number, lit: readonly number[] = DARK, tall = 1) {
    let p = this.patches.get(chunk);
    if (!p) this.patches.set(chunk, (p = { kind: [], xz: [], mats: [], tint: [], lit: [] }));
    this.m.compose(this.p.set(x, y, z), this.q.setFromAxisAngle(UP, rot), this.s.set(size, size * tall, size));
    p.kind.push(ORDER.indexOf(kind));
    p.xz.push(x, z);
    p.mats.push(...this.m.elements);
    // A touch of variety: brighter or duller, yellower or bluer.
    const w = Math.sin(x * 12.9 + z * 78.2) * 0.5;
    p.tint.push(1 + w * 0.16, 1 + w * 0.06, 1 - w * 0.14);
    p.lit.push(lit[0], lit[1], lit[2]);
    this.dirty = true;
  }

  drop(chunk: number) {
    if (this.patches.delete(chunk)) this.dirty = true;
  }

  /** How many are drawn in full, simply, and as blobs (tests, stats). */
  get counts() { return [0, 1, 2].map((t) => this.meshes.reduce((a, m, i) => a + (i % 3 === t && m ? m.count : 0), 0)); }

  /** Sort them out around you (once you've moved a few metres, or there are new ones). */
  update(x: number, z: number) {
    if (!this.dirty && (x - this.at[0]) ** 2 + (z - this.at[1]) ** 2 < 36) return;
    this.dirty = false;
    this.at = [x, z];
    for (const im of [...this.meshes, ...this.shadows]) if (im) im.count = 0;
    const reach = ORDER.map((k) => [KINDS[k].near ** 2, KINDS[k].mid ** 2, KINDS[k].far ** 2]);
    for (const p of this.patches.values()) {
      for (let i = 0; i < p.kind.length; i++) {
        const k = p.kind[i], d2 = (p.xz[i * 2] - x) ** 2 + (p.xz[i * 2 + 1] - z) ** 2, r = reach[k];
        const tier = d2 < r[0] ? 0 : d2 < r[1] ? 1 : d2 < r[2] ? 2 : -1;
        if (tier < 0) continue;
        const slot = k * 3 + tier, im = this.meshes[slot];
        if (im) this.meshes[slot] = this.add(im, p, i);
        if (d2 < SHADOW * SHADOW && ORDER[k] !== 'grass') this.shadows[k] = this.add(this.shadows[k], p, i);
      }
    }
    for (const im of [...this.meshes, ...this.shadows]) {
      if (!im) continue;
      im.visible = im.count > 0;
      for (const [a, n] of [[im.instanceMatrix, 16], [im.instanceColor, 3], [im.geometry.attributes.lit as THREE.InstancedBufferAttribute, 3]] as const) {
        if (!a) continue;
        a.clearUpdateRanges();
        a.addUpdateRange(0, im.count * n);
        a.needsUpdate = im.visible;
      }
    }
  }

  /** One more in this mesh (moved to a bigger one when it's full). */
  private add(im: THREE.InstancedMesh, p: Patch, i: number): THREE.InstancedMesh {
    let to = im;
    if (im.count >= im.instanceMatrix.count) {
      const n = im.instanceMatrix.count * 2;
      to = new THREE.InstancedMesh(withLight(im.geometry, n), im.material, n);
      (to.instanceMatrix.array as Float32Array).set(im.instanceMatrix.array as Float32Array);
      (to.geometry.attributes.lit.array as Float32Array).set(im.geometry.attributes.lit.array as Float32Array);
      if (im.instanceColor) {
        to.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
        (to.instanceColor.array as Float32Array).set(im.instanceColor.array as Float32Array);
      }
      to.count = im.count;
      to.castShadow = im.castShadow;
      to.receiveShadow = im.receiveShadow;
      to.frustumCulled = false;
      this.group.add(to);
      im.removeFromParent();
      im.dispose();
    }
    const k = to.count++, a = to.instanceMatrix.array as Float32Array;
    for (let e = 0; e < 16; e++) a[k * 16 + e] = p.mats[i * 16 + e];
    const c = to.instanceColor?.array as Float32Array | undefined, l = to.geometry.attributes.lit.array as Float32Array;
    for (let e = 0; e < 3; e++) {
      if (c) c[k * 3 + e] = p.tint[i * 3 + e];
      l[k * 3 + e] = p.lit[i * 3 + e];
    }
    return to;
  }
}
