import * as THREE from 'three';
import { frameAt, worldAt } from '../route/route.ts';

// What the highway is built with: ribbons that follow the road, kits of parts welded into one mesh,
// and materials that street lights shine on.
//
// The street lights are worked out when a chunk is built (streetLights.ts) and stored in the
// geometry: attribute `lit` is the light falling on each corner, `em` how much a part glows by
// itself (a lamp's lens, a booth's window). Both only show after dark (STREET.uStreet).

export const STREET = { uStreet: { value: 0 } };

type Shader = THREE.WebGLProgramParametersWithUniforms;

/** Under a street light (this much of it) you hardly notice the moon, or the shadows it throws. */
export const MOONLESS = (lit: string) => `{ vec3 l = ${lit}; reflectedLight.directDiffuse *= 1.0 - 0.8 * min(1.0, (l.r + l.g) * 0.8); }`;

/** Let the street lights fall on a material (geometry attributes `lit`, `em`). `more`: further changes to its shader. */
export function streetLit<T extends THREE.MeshStandardMaterial>(m: T, more?: (sh: Shader) => void): T {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, STREET);
    sh.vertexShader = 'attribute vec3 lit;\nattribute float em;\nvarying vec4 vLit;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvLit = vec4(lit, em);');
    sh.fragmentShader = 'uniform float uStreet;\nvarying vec4 vLit;\n' + sh.fragmentShader
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * (vLit.rgb + vLit.a) * uStreet;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${MOONLESS('vLit.rgb * uStreet')}`);
    more?.(sh);
  };
  m.customProgramCacheKey = () => (more ? `street+${more}` : 'street');
  return m;
}

/** A material of the highway's. */
export const mat = (color: number, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => streetLit(new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...o }));

const F = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
const P = { x: 0, y: 0, z: 0 };

/** Corners of a mesh under construction. `at`: road coordinates (s, x, height above the road) per corner, for the street lights. */
export interface Buf { pos: number[]; idx: number[]; at: number[]; uv?: number[]; col?: number[] }
export const newBuf = (uv = false, col = false): Buf => ({ pos: [], idx: [], at: [], uv: uv ? [] : undefined, col: col ? [] : undefined });

/** Where along the ribbon, and how far across the road and above it. */
type Across = (s: number) => number;

/**
 * A ribbon along the road between x = xa(s) and xb(s), at heights ya(s) and yb(s) above it. `uv(s, x)`
 * and `col(s, x)` (linear rgb) fill in those, if the mesh has them.
 */
export function ribbon(
  b: Buf, s0: number, s1: number, ds: number, xa: Across, xb: Across, ya: Across, yb: Across,
  uv?: (s: number, x: number, edge: 0 | 1) => [number, number], col?: (s: number, x: number) => readonly number[],
) {
  const n = Math.max(1, Math.ceil((s1 - s0) / ds - 1e-6)), base = b.pos.length / 3;
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n, road = frameAt(s, F).y;
    for (const edge of [0, 1] as const) {
      const x = edge ? xb(s) : xa(s), y = edge ? yb(s) : ya(s);
      worldAt(s, x, P);
      b.pos.push(P.x, road + y, P.z);
      b.at.push(s, x, y);
      if (b.uv) b.uv.push(...(uv?.(s, x, edge) ?? [0, 0]));
      if (b.col) b.col.push(...(col?.(s, x) ?? [1, 1, 1]));
    }
  }
  for (let i = 0; i < n; i++) {
    const a = base + i * 2;
    b.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
}

/** Finish it. `light(s, x, y, nx, ny)`: the street light there (nx across the road, ny up), added as `lit`. */
export function toGeo(b: Buf, light?: (s: number, x: number, y: number, nx: number, ny: number) => readonly number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  if (b.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  if (b.col) g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  g.setIndex(b.idx);
  g.computeVertexNormals();
  if (light) {
    const n = g.attributes.normal, lit = new Float32Array(b.pos.length);
    for (let i = 0; i < n.count; i++) {
      const s = b.at[i * 3], h = frameAt(s, F).h;
      lit.set(light(s, b.at[i * 3 + 1], b.at[i * 3 + 2], n.getX(i) * Math.cos(h) - n.getZ(i) * Math.sin(h), n.getY(i)), i * 3);
    }
    g.setAttribute('lit', new THREE.BufferAttribute(lit, 3));
  }
  return g;
}

/** Put an object at road position s, x (height above the road), facing along the road (+ yaw). */
export function placeAt<T extends THREE.Object3D>(o: T, s: number, x: number, y = 0, yaw = 0) {
  const f = frameAt(s, F);
  worldAt(s, x, P);
  o.position.set(P.x, f.y + y, P.z);
  o.rotation.set(0, f.h + yaw, 0);
  return o;
}

const C = new THREE.Color();
const BOX = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();

export interface PartOpts {
  /** Turned about x, y, z (radians, in that order about its middle). */
  rot?: [number, number, number];
  /** Glows by itself after dark, this much. */
  em?: number;
}

/**
 * Parts welded into one mesh (one draw call): boxes and any other solid, each in its own colour, placed
 * around a point of the road (+x to our side of it, +z up the road, y above it).
 */
export class Kit {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private em: number[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private n = new THREE.Matrix3();

  /** A box: size, middle, colour. */
  box(w: number, h: number, l: number, x: number, y: number, z: number, color: number, o: PartOpts = {}) {
    return this.solid(BOX, [w, h, l], [x, y, z], color, o);
  }

  /** A bar from a to b, `t` thick. */
  bar(a: [number, number, number], b: [number, number, number], t: number, color: number, o: PartOpts = {}) {
    const d = this.v.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]), len = d.length();
    this.q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(len));
    this.m.compose(new THREE.Vector3((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), this.q, new THREE.Vector3(t, len, t));
    return this.put(BOX, color, o.em ?? 0);
  }

  solid(g: THREE.BufferGeometry, size: [number, number, number], at: [number, number, number], color: number, o: PartOpts = {}) {
    this.q.setFromEuler(this.e.set(...(o.rot ?? [0, 0, 0])));
    this.m.compose(new THREE.Vector3(...at), this.q, new THREE.Vector3(...size));
    return this.put(g, color, o.em ?? 0);
  }

  private put(g: THREE.BufferGeometry, color: number, em: number) {
    const p = g.attributes.position, n = g.attributes.normal, idx = g.index, count = idx ? idx.count : p.count;
    this.n.getNormalMatrix(this.m);
    C.setHex(color);
    for (let k = 0; k < count; k++) {
      const i = idx ? idx.getX(k) : k;
      this.v.fromBufferAttribute(p, i).applyMatrix4(this.m);
      this.pos.push(this.v.x, this.v.y, this.v.z);
      this.v.fromBufferAttribute(n, i).applyMatrix3(this.n).normalize();
      this.nor.push(this.v.x, this.v.y, this.v.z);
      this.col.push(C.r, C.g, C.b);
      this.em.push(em);
    }
    return this;
  }

  get empty() { return !this.pos.length; }

  /** Finish it, to stand at `s` on the road; `light`: the street light there (its normal: across, up, along the road). */
  build(s = 0, light?: (s: number, x: number, y: number, nx: number, ny: number, nz: number) => readonly number[]) {
    const g = new THREE.BufferGeometry(), n = this.pos.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('em', new THREE.Float32BufferAttribute(this.em, 1));
    if (light) {
      const lit = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) lit.set(light(s + this.pos[i * 3 + 2], this.pos[i * 3], this.pos[i * 3 + 1], this.nor[i * 3], this.nor[i * 3 + 1], this.nor[i * 3 + 2]), i * 3);
      g.setAttribute('lit', new THREE.BufferAttribute(lit, 3));
    }
    return g;
  }
}

/** What kits are made of: painted steel and concrete. */
export const KIT = mat(0xffffff, { vertexColors: true, roughness: 0.75 });
/** Shinier: glass and bare metal. */
export const KIT_SHINY = mat(0xffffff, { vertexColors: true, roughness: 0.25, metalness: 0.35 });

/** A soft-edged random pattern that tiles: `cells` across, -1..1. */
export function tileNoise(cx: number, cy: number, seed: number) {
  const h = (i: number, j: number) => {
    const v = Math.sin((((i % cx) + cx) % cx) * 127.1 + (((j % cy) + cy) % cy) * 311.7 + seed * 74.7) * 43758.5453;
    return (v - Math.floor(v)) * 2 - 1;
  };
  const s = (t: number) => t * t * (3 - 2 * t);
  /** u, v: 0..1 over the tile. */
  return (u: number, v: number) => {
    const x = u * cx, y = v * cy, i = Math.floor(x), j = Math.floor(y), fx = s(x - i), fy = s(y - j);
    const a = h(i, j) + (h(i + 1, j) - h(i, j)) * fx, b = h(i, j + 1) + (h(i + 1, j + 1) - h(i, j + 1)) * fx;
    return a + (b - a) * fy;
  };
}

/** Paint a texture pixel by pixel (`f(u, v)`: sRGB 0..255), tiling. Null outside a browser. */
export function pixelTexture(w: number, h: number, f: (u: number, v: number) => [number, number, number], srgb = true): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!, img = g.createImageData(w, h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const c = f((x + 0.5) / w, 1 - (y + 0.5) / h);
      img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
