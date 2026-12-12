import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  BOOTHS, BOOTH_W, EXITS, FINISH_S, FLYOVERS, FLYOVER_DEPTH, KM_FINISH, LANDMARKS, LANE_W, ROUTE_LEN, START_PLAZA_S,
  X_IN, X_MEDIAN_RAIL, X_MOTO, X_OUT, X_PLAZA_EDGE, boothX, concreteMedian, edgeAt, frameAt, hash01, plazaAt, realKm,
  sAtKm, sceneryAt, worldAt, type Scenery,
} from '../route/route.ts';

// The highway itself, built in 100 m chunks around you as you ride and thrown
// away behind you: the road and its markings, guardrails, the planted median
// (or a concrete wall near KL), verges with delineator posts, the land on both
// sides (oil palm estates, red laterite cuttings through the hills, terrace
// houses, Nilai's factories, condos), green gantry signs, km posts, flyovers,
// exit ramps, street lights at the interchanges, the R&R, the toll plazas and
// the KL skyline at the end.

const CH = 100;
const BEHIND = 160;
const AHEAD = 1150;

// ---- shared materials

const mat = (color: number, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...o });
const GROUND = mat(0xffffff, { vertexColors: true, roughness: 1 });
const MARK = mat(0xf2f2f2, { roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
const RAIL = mat(0xc3c7cc, { roughness: 0.4, metalness: 0.6, side: THREE.DoubleSide });
const POST = mat(0x8a8f96, { roughness: 0.6, metalness: 0.4 });
const CONCRETE = mat(0xbdb9b0);
const CONCRETE_DARK = mat(0x9c988f);
const CONCRETE_WALL = mat(0xc9c5bb, { side: THREE.DoubleSide });
const SIGN_POST = mat(0x9aa0a6, { metalness: 0.5, roughness: 0.5 });
const DELINEATOR = mat(0xf4f4f4);
const REFLECTOR = mat(0x553300, { emissive: 0xffa000, emissiveIntensity: 0.6 });
const LAMP_HEAD = mat(0x666666, { emissive: 0xffd9a0, emissiveIntensity: 0.1 });
const PALM = mat(0xffffff, { vertexColors: true, side: THREE.DoubleSide });
const TREE = mat(0xffffff, { vertexColors: true });
const WALL = mat(0xffffff, { roughness: 0.85 });
const ROOF = mat(0xffffff, { roughness: 0.8 });
const SHRUB = mat(0xffffff, { roughness: 0.9 });
const KERB = mat(0xf2c400, { roughness: 0.6 });
const BOOTH = mat(0xe9e6df, { roughness: 0.6 });
const GLASS = mat(0x26405a, { roughness: 0.2, metalness: 0.6 });
const CANOPY = mat(0x2f5fa8, { roughness: 0.6 });
const SKYLINE = new THREE.MeshStandardMaterial({ color: 0x8c97a8, roughness: 0.8, fog: false });
const SKYLINE_DARK = new THREE.MeshStandardMaterial({ color: 0x6a7584, roughness: 0.6, metalness: 0.3, fog: false });

/** The asphalt: a noisy grey texture, darker and shinier when wet. */
export const ASPHALT = mat(0xffffff, { roughness: 0.92 });
let asphaltTex: THREE.CanvasTexture | null = null;
function asphaltTexture() {
  if (asphaltTex || typeof document === 'undefined') return asphaltTex;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#55585d';
  g.fillRect(0, 0, 256, 256);
  const img = g.getImageData(0, 0, 256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 34;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
  // Patches and tyre-darkened bands.
  for (let i = 0; i < 6; i++) {
    g.fillStyle = `rgba(${30 + Math.random() * 20},${30 + Math.random() * 20},${32 + Math.random() * 20},0.25)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 20 + Math.random() * 60, 10 + Math.random() * 40);
  }
  asphaltTex = new THREE.CanvasTexture(cv);
  asphaltTex.wrapS = asphaltTex.wrapT = THREE.RepeatWrapping;
  asphaltTex.anisotropy = 8;
  asphaltTex.colorSpace = THREE.SRGBColorSpace;
  return asphaltTex;
}

/** Wet road: darker and glossier. */
export function setWet(w: number) {
  ASPHALT.color.setScalar(1 - w * 0.45);
  ASPHALT.roughness = 0.92 - w * 0.6;
  ASPHALT.metalness = w * 0.15;
  MARK.roughness = 0.6 - w * 0.4;
}

/** Night: lamps and reflectors glow. */
export function setNight(night: boolean) {
  LAMP_HEAD.emissiveIntensity = night ? 3 : 0.1;
  REFLECTOR.emissiveIntensity = night ? 2.4 : 0.6;
}

// ---- noise and terrain

function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const h = (i: number, j: number) => hash01(i * 57.31 + j * 131.7 + 0.5) * 2 - 1;
  const a = h(xi, yi) + (h(xi + 1, yi) - h(xi, yi)) * u;
  const b = h(xi, yi + 1) + (h(xi + 1, yi + 1) - h(xi, yi + 1)) * u;
  return a + (b - a) * v;
}
const fbm = (x: number, y: number) => vnoise(x, y) * 0.65 + vnoise(x * 2.3 + 7, y * 2.3 + 3) * 0.35;

const AMP: Record<Scenery, number> = { hills: 26, palm: 9, town: 3, industry: 2.5, city: 2.5 };
/** Hill amplitude, smoothed across zone changes. */
function ampAt(s: number) {
  let a = 0;
  for (let k = -2; k <= 2; k++) a += AMP[sceneryAt(s + k * 70)];
  return a / 5;
}

const F = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
/** Height of the land at s, x (beside the road it's level with the verge, then it rolls into hills or cuttings). */
export function terrainY(s: number, x: number) {
  const road = frameAt(s, F).y;
  const d = Math.abs(x) - edgeAt(s);
  if (d < 3) return road - 0.14;
  const amp = ampAt(s);
  const ramp = amp > 15 ? 24 : 45;
  const t = Math.min(1, (d - 3) / ramp);
  const st = t * t * (3 - 2 * t);
  const side = x > 0 ? 0 : 53.1;
  const n = fbm(s * 0.006 + side, Math.abs(x) * 0.012 + side);
  return road - 0.14 + st * amp * (n + 0.4) + Math.max(0, d - 120) * 0.08 * amp / 10;
}

// ---- small geometry helpers

type Buf = { pos: number[]; idx: number[]; uv?: number[]; col?: number[] };
const newBuf = (uv = false, col = false): Buf => ({ pos: [], idx: [], uv: uv ? [] : undefined, col: col ? [] : undefined });
const P = { x: 0, y: 0, z: 0 };

/** A ribbon along the road between x = xa(s) and xb(s), at heights ya(s)/yb(s) above the road. */
function ribbon(b: Buf, s0: number, s1: number, ds: number, xa: (s: number) => number, xb: (s: number) => number, ya: (s: number) => number, yb: (s: number) => number, uvScale = 0) {
  const n = Math.max(1, Math.ceil((s1 - s0) / ds));
  const base = b.pos.length / 3;
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n;
    const road = frameAt(s, F).y;
    for (const [x, y] of [[xa(s), ya(s)], [xb(s), yb(s)]]) {
      worldAt(s, x, P);
      b.pos.push(P.x, road + y, P.z);
      if (b.uv) b.uv.push(x * uvScale, s * uvScale);
    }
  }
  for (let i = 0; i < n; i++) {
    const a = base + i * 2;
    b.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
}

function toGeo(b: Buf) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  if (b.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  if (b.col) g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
  g.setIndex(b.idx);
  g.computeVertexNormals();
  return g;
}

const C = new THREE.Color();
function colored(g: THREE.BufferGeometry, hex: number) {
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  C.setHex(hex);
  for (let i = 0; i < n; i++) { arr[i * 3] = C.r; arr[i * 3 + 1] = C.g; arr[i * 3 + 2] = C.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.deleteAttribute('uv'); // (not every part has them, and merging needs the same set)
  return g;
}

/** A frond: a long, shallow V (two quads), double-sided. */
function frondGeo() {
  const g = new THREE.BufferGeometry();
  const L = 4.6, W = 0.5, dip = 0.18;
  const v = [0, 0, 0, -W, -dip, L * 0.45, 0, 0.05, L * 0.5, W, -dip, L * 0.45, 0, -0.9, L];
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 1, 4, 2, 2, 4, 3]);
  g.computeVertexNormals();
  return g;
}

/** An oil palm: short thick trunk, a crown of long arching fronds. */
const PALM_GEO = (() => {
  const parts = [colored(new THREE.CylinderGeometry(0.32, 0.42, 4.2, 5, 1, true).translate(0, 2.1, 0), 0x5c4a32)];
  for (let i = 0; i < 10; i++) {
    const frond = frondGeo();
    frond.rotateX(-0.25 - (i % 2) * 0.3);
    frond.rotateY((i / 10) * Math.PI * 2 + (i % 3) * 0.2);
    frond.translate(0, 4.3, 0);
    parts.push(colored(frond, i % 3 ? 0x2f6a2a : 0x46812f));
  }
  parts.push(colored(new THREE.IcosahedronGeometry(0.7, 0).translate(0, 4.3, 0), 0x3d5c25));
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false)!;
})();

/** A rounded forest tree. */
const TREE_GEO = (() => {
  const parts = [
    colored(new THREE.CylinderGeometry(0.25, 0.4, 5, 5, 1, true).translate(0, 2.5, 0), 0x5a4630),
    colored(new THREE.IcosahedronGeometry(3.2, 0).scale(1, 0.8, 1).translate(0, 6.6, 0), 0x2f5f2a),
    colored(new THREE.IcosahedronGeometry(2.3, 0).translate(1.4, 7.8, 0.6), 0x3b7031),
  ];
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false)!;
})();

const UNIT = new THREE.BoxGeometry(1, 1, 1);
const SHRUB_GEO = new THREE.IcosahedronGeometry(0.75, 0).scale(1, 0.7, 1);
/** A gable roof sitting on a unit box (0..1 high), ridge along z. */
const ROOF_GEO = (() => {
  const g = new THREE.BufferGeometry();
  const v = [-0.55, 0, -0.52, 0.55, 0, -0.52, 0, 0.5, -0.52, -0.55, 0, 0.52, 0.55, 0, 0.52, 0, 0.5, 0.52];
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setIndex([0, 2, 1, 3, 4, 5, 0, 3, 5, 0, 5, 2, 1, 2, 5, 1, 5, 4]);
  g.computeVertexNormals();
  return g;
})();

// ---- signs (canvas textures)

const signCache = new Map<string, THREE.CanvasTexture>();
interface SignLine { text: string; size: number; color?: string; box?: boolean }

/** A Malaysian expressway sign: white text on green (or as given). */
function signTexture(lines: SignLine[], w: number, h: number, bg = '#0b6b3a', key?: string) {
  const k = key ?? JSON.stringify([lines, w, h, bg]);
  const hit = signCache.get(k);
  if (hit) return hit;
  const scale = 64;
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * scale);
  cv.height = Math.round(h * scale);
  const g = cv.getContext('2d')!;
  g.fillStyle = bg;
  g.fillRect(0, 0, cv.width, cv.height);
  g.strokeStyle = '#f2f2f2';
  g.lineWidth = 6;
  g.strokeRect(8, 8, cv.width - 16, cv.height - 16);
  const total = lines.reduce((a, l) => a + l.size, 0);
  let y = (cv.height - total * scale) / 2;
  for (const l of lines) {
    const px = l.size * scale;
    g.font = `700 ${Math.round(px * 0.78)}px "Arial Narrow", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (l.box) {
      const tw = g.measureText(l.text).width + 28;
      g.fillStyle = '#f2c400';
      g.fillRect(cv.width / 2 - tw / 2, y + px * 0.08, tw, px * 0.84);
      g.fillStyle = '#111';
    } else g.fillStyle = l.color ?? '#f6f6f6';
    g.fillText(l.text, cv.width / 2, y + px / 2);
    y += px;
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  signCache.set(k, t);
  return t;
}

/** Signs facing traffic coming up the road (they face -z in road terms, toward you). */
function signBoard(tex: THREE.Texture, w: number, h: number) {
  const g = new THREE.Group();
  const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 }));
  face.rotation.y = Math.PI;
  face.position.z = -0.06;
  const back = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.1), SIGN_POST);
  g.add(back, face);
  return g;
}

// ---- chunks

interface Chunk { i: number; group: THREE.Group; geos: THREE.BufferGeometry[]; mats: THREE.Material[] }

/** Put an object at road position s, x (height above the road), facing along the road (+ yaw). */
function placeAt(o: THREE.Object3D, s: number, x: number, y = 0, yaw = 0) {
  const f = frameAt(s, F);
  worldAt(s, x, P);
  o.position.set(P.x, f.y + y, P.z);
  o.rotation.set(0, f.h + yaw, 0);
  return o;
}

export class Highway {
  readonly group = new THREE.Group();
  private chunks = new Map<number, Chunk>();
  private skyline: THREE.Group;

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    ASPHALT.map = asphaltTexture();
    this.skyline = this.buildSkyline();
    scene.add(this.skyline);
  }

  /** Build what's ahead, drop what's behind. */
  update(s: number) {
    const lo = Math.max(0, Math.floor((s - BEHIND) / CH));
    const hi = Math.min(Math.ceil(ROUTE_LEN / CH) - 1, Math.floor((s + AHEAD) / CH));
    for (const [i, c] of this.chunks) {
      if (i < lo || i > hi) {
        c.group.removeFromParent();
        for (const g of c.geos) g.dispose();
        for (const m of c.mats) m.dispose();
        for (const ch of c.group.children) if ((ch as THREE.InstancedMesh).isInstancedMesh) (ch as THREE.InstancedMesh).dispose();
        this.chunks.delete(i);
      }
    }
    // At most two new chunks a frame (nearest first) so a big jump doesn't stall.
    let built = 0;
    for (let i = lo; i <= hi && built < 2; i++) {
      if (this.chunks.has(i)) continue;
      this.chunks.set(i, this.buildChunk(i));
      built++;
    }
  }

  /** Build everything in range now (a new run). */
  prime(s: number) {
    for (let k = 0; k < 40; k++) this.update(s);
  }

  private buildChunk(i: number): Chunk {
    const s0 = i * CH, s1 = Math.min(ROUTE_LEN, s0 + CH);
    const group = new THREE.Group();
    const c: Chunk = { i, group, geos: [], mats: [] };
    const add = (g: THREE.BufferGeometry, m: THREE.Material, shadow = false) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.receiveShadow = true;
      mesh.castShadow = shadow;
      group.add(mesh);
      c.geos.push(g);
      return mesh;
    };
    this.ground(c, s0, s1, add);
    this.road(s0, s1, add);
    this.rails(s0, s1, add);
    this.plants(c, s0, s1);
    this.buildings(c, s0, s1);
    this.furniture(c, s0, s1);
    for (const fs of FLYOVERS) if (fs >= s0 && fs < s1) this.flyover(c, fs);
    for (const l of LANDMARKS) {
      if (l.kind === 'exit') {
        for (const at of [l.s - 300, l.s - 70]) if (at >= s0 && at < s1) this.gantry(c, at, l, at === l.s - 70);
        this.ramps(s0, s1, l.s, add);
      }
      if (l.kind === 'rnr' && l.s >= s0 - 100 && l.s < s1 - 100) this.rnr(c, l.s + 100);
    }
    for (const ps of [START_PLAZA_S, FINISH_S]) if (ps >= s0 && ps < s1) this.plaza(c, ps, ps === FINISH_S);
    // KL distance signs every 5 real km.
    for (let km = 265; km < KM_FINISH - 2; km += 5) {
      const at = sAtKm(km);
      if (at >= s0 && at < s1) this.distanceSign(c, at);
    }
    this.group.add(group);
    return c;
  }

  // -------------------------------------------------------------- the land

  private ground(_c: Chunk, s0: number, s1: number, add: (g: THREE.BufferGeometry, m: THREE.Material) => THREE.Mesh) {
    const offs = [300, 200, 130, 85, 55, 34, 20, 10, 3, 0.5];
    const cols: number[] = [];
    for (const o of offs) cols.push(-o);
    cols.push(0);
    for (let k = offs.length - 1; k >= 0; k--) cols.push(offs[k]);
    const rows = Math.ceil((s1 - s0) / 5);
    const b = newBuf(false, true);
    for (let r = 0; r <= rows; r++) {
      const s = s0 + ((s1 - s0) * r) / rows;
      const edge = edgeAt(s);
      const road = frameAt(s, F).y;
      const scen = sceneryAt(s);
      for (const co of cols) {
        const x = co === 0 ? 0 : Math.sign(co) * (edge + Math.abs(co));
        const y = co === 0 ? road - 0.08 : terrainY(s, x);
        worldAt(s, x, P);
        b.pos.push(P.x, y, P.z);
        // Colour: verge grass, estates, red laterite on fresh cuttings, dusty town ground.
        const d = Math.abs(x) - edge;
        const n = hash01(Math.round(s / 5) * 13 + Math.round(x / 7) * 7);
        let col = d < 3 ? 0x6f9b40 : scen === 'palm' ? 0x55702e : scen === 'town' || scen === 'city' ? 0x7f8f58 : scen === 'industry' ? 0x8a8c6a : 0x4f7a30;
        if (co === 0) col = concreteMedian(s) ? 0x5f5d58 : 0x6a9a3c;
        C.setHex(col);
        if (y - road > 2.5 && d < 40) C.lerp(new THREE.Color(0xb35f37), Math.min(1, (y - road - 2.5) / 6) * (0.6 + n * 0.4));
        C.multiplyScalar(0.88 + n * 0.22);
        b.col!.push(C.r, C.g, C.b);
      }
    }
    const nc = cols.length;
    for (let r = 0; r < rows; r++) {
      for (let j = 0; j < nc - 1; j++) {
        const a = r * nc + j, bb = a + 1, cc = a + nc, d = cc + 1;
        b.idx.push(a, cc, bb, bb, cc, d);
      }
    }
    add(toGeo(b), GROUND);
  }

  // -------------------------------------------------------------- the road

  private road(s0: number, s1: number, add: (g: THREE.BufferGeometry, m: THREE.Material, shadow?: boolean) => THREE.Mesh) {
    const z = () => 0;
    // Both carriageways.
    const a = newBuf(true);
    ribbon(a, s0, s1, 5, () => X_MEDIAN_RAIL + 0.05, (s) => edgeAt(s), z, z, 1 / 7);
    ribbon(a, s0, s1, 5, (s) => -edgeAt(s), () => -X_MEDIAN_RAIL - 0.05, z, z, 1 / 7);
    add(toGeo(a), ASPHALT);
    // Markings.
    const m = newBuf();
    const y = () => 0.012;
    const line = (x: number, w: number, from: number, to: number) => {
      if (to - from < 0.5) return;
      ribbon(m, from, to, 5, () => x - w / 2, () => x + w / 2, y, y);
    };
    const open = (s: number) => plazaAt(s) < 0.02;
    for (const side of [1, -1]) {
      // Edge lines, unbroken (they stop where the road fans out into a plaza).
      for (let s = s0; s < s1; s += 10) {
        const e = Math.min(s1, s + 10);
        if (!open(s) || !open(e)) continue;
        line(side * X_IN, 0.15, s, e);
        line(side * X_OUT, 0.2, s, e);
      }
      // Lane dashes: 4.5 m every 12 m.
      for (let s = Math.ceil(s0 / 12) * 12; s < s1; s += 12) {
        if (!open(s)) continue;
        for (let k = 1; k < 3; k++) line(side * (X_IN + LANE_W * k), 0.14, s, Math.min(s + 4.5, s1));
      }
    }
    // Booth lane lines near the plazas.
    for (const ps of [START_PLAZA_S, FINISH_S]) {
      const a0 = Math.max(s0, ps - 45), a1 = Math.min(s1, ps + 25);
      if (a1 <= a0) continue;
      for (const side of [1, -1]) for (let j = 0; j <= BOOTHS + 1; j++) line(side * (X_IN + 1 + BOOTH_W * j), 0.15, a0, a1);
    }
    add(toGeo(m), MARK);
  }

  private rails(s0: number, s1: number, add: (g: THREE.BufferGeometry, m: THREE.Material, shadow?: boolean) => THREE.Mesh) {
    const r = newBuf();
    const posts: THREE.BufferGeometry[] = [];
    const lo = () => 0.5, hi = () => 0.84;
    const runs: [number, number][] = [];
    // The outer rails run the whole way, following the edge in and out of the plazas
    // (where it narrows, riding straight on runs you into it).
    for (const side of [1, -1]) ribbon(r, s0, s1, 5, (s) => side * (edgeAt(s) + 0.6), (s) => side * (edgeAt(s) + 0.6), lo, hi);
    for (let s = Math.ceil(s0 / 4) * 4; s < s1; s += 4) {
      if (plazaAt(s) < 0.01) continue;
      const f = frameAt(s, F);
      for (const x of [edgeAt(s) + 0.68, -edgeAt(s) - 0.68]) {
        worldAt(s, x, P);
        posts.push(new THREE.BoxGeometry(0.12, 0.85, 0.12).translate(P.x, f.y + 0.42, P.z));
      }
    }
    // The median rails: split the chunk into plain runs (none at the plazas).
    let start = -1;
    for (let s = s0; s <= s1; s += 5) {
      const ok = plazaAt(s) < 0.01;
      if (ok && start < 0) start = s;
      if ((!ok || s >= s1) && start >= 0) { if (s > start) runs.push([start, Math.min(s, s1)]); start = -1; }
    }
    for (const [a, b] of runs) {
      const concrete = concreteMedian((a + b) / 2);
      if (!concrete) for (const side of [1, -1]) ribbon(r, a, b, 5, () => side * X_MEDIAN_RAIL, () => side * X_MEDIAN_RAIL, lo, hi);
      for (let s = Math.ceil(a / 4) * 4; s < b; s += 4) {
        const f = frameAt(s, F);
        for (const x of concrete ? [edgeAt(s) + 0.68, -edgeAt(s) - 0.68] : [edgeAt(s) + 0.68, -edgeAt(s) - 0.68, X_MEDIAN_RAIL - 0.08, -X_MEDIAN_RAIL + 0.08]) {
          worldAt(s, x, P);
          posts.push(new THREE.BoxGeometry(0.12, 0.85, 0.12).translate(P.x, f.y + 0.42, P.z));
        }
      }
      if (concrete) {
        // Near KL the median is a pair of concrete barriers (their faces where the guardrails would be).
        const w = newBuf();
        for (const side of [1, -1]) {
          const at = (d: number) => () => side * (X_MEDIAN_RAIL - d);
          ribbon(w, a, b, 5, at(0.2), at(0), () => 0.82, () => 0);
          ribbon(w, a, b, 5, at(0.45), at(0.2), () => 0.82, () => 0.82);
          ribbon(w, a, b, 5, at(0.65), at(0.45), () => 0, () => 0.82);
        }
        add(toGeo(w), CONCRETE_WALL, true);
      }
    }
    if (r.pos.length) add(toGeo(r), RAIL);
    if (posts.length) add(mergeGeometries(posts, false)!, POST);
    for (const p of posts) p.dispose();
  }

  // -------------------------------------------------------------- plants

  private instanced(c: Chunk, geo: THREE.BufferGeometry, m: THREE.Material, mats: THREE.Matrix4[], colors?: number[], shadow = false) {
    if (!mats.length) return;
    const im = new THREE.InstancedMesh(geo, m, mats.length);
    mats.forEach((mm, k) => im.setMatrixAt(k, mm));
    if (colors) colors.forEach((col, k) => im.setColorAt(k, C.setHex(col)));
    im.castShadow = shadow;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    c.group.add(im);
  }

  private plants(c: Chunk, s0: number, s1: number) {
    const palms: THREE.Matrix4[] = [], trees: THREE.Matrix4[] = [], shrubs: THREE.Matrix4[] = [], shrubCol: number[] = [];
    const q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const put = (list: THREE.Matrix4[], s: number, x: number, size: number, rot: number) => {
      worldAt(s, x, P);
      pos.set(P.x, terrainY(s, x) - 0.2, P.z);
      q.setFromAxisAngle(up, rot);
      sc.setScalar(size);
      list.push(new THREE.Matrix4().compose(pos, q, sc));
    };
    const scen = sceneryAt((s0 + s1) / 2);
    for (const side of [1, -1]) {
      if (scen === 'palm') {
        // Estate rows, planted in a triangular grid.
        for (let row = 0; row < 12; row++) {
          const off = 14 + row * 9.5;
          for (let s = Math.ceil(s0 / 9) * 9 + (row % 2) * 4.5; s < s1; s += 9) {
            const x = side * (edgeAt(s) + off + (hash01(s * 3.1 + row) - 0.5) * 1.5);
            if (hash01(s * 1.7 + row * 9 + side) < 0.08) continue;
            put(palms, s, x, 0.85 + hash01(s + row) * 0.4, hash01(s * 2 + row) * 6.28);
          }
        }
      }
      // Trees: thick on the hills, scattered elsewhere.
      const nTrees = scen === 'hills' ? 70 : scen === 'palm' ? 6 : scen === 'city' ? 8 : 18;
      for (let k = 0; k < nTrees; k++) {
        const s = s0 + hash01(s0 * 0.37 + k * 13.1 + side * 5) * (s1 - s0);
        const d = 9 + hash01(s0 + k * 7.7 + side) ** 1.4 * 190;
        if (scen === 'palm' && d > 12) continue;
        put(trees, s, side * (edgeAt(s) + d), 0.7 + hash01(k + s0) * 0.7, hash01(k * 3 + s0) * 6.28);
      }
    }
    // Bougainvillea along a planted median.
    if (!concreteMedian((s0 + s1) / 2)) {
      for (let s = Math.ceil(s0 / 4) * 4; s < s1; s += 4) {
        if (plazaAt(s) > 0.01) continue;
        worldAt(s, 0, P);
        pos.set(P.x, frameAt(s, F).y + 0.25, P.z);
        sc.setScalar(0.6 + hash01(s) * 0.4);
        q.setFromAxisAngle(up, hash01(s * 3) * 6);
        shrubs.push(new THREE.Matrix4().compose(pos, q, sc));
        shrubCol.push([0xc8407f, 0x3f8a3a, 0x4a7f34, 0xd8679c, 0x3f8a3a, 0x568f3c][Math.floor(hash01(s * 7) * 6)]);
      }
    }
    this.instanced(c, PALM_GEO, PALM, palms);
    this.instanced(c, TREE_GEO, TREE, trees);
    this.instanced(c, SHRUB_GEO, SHRUB, shrubs, shrubCol);
  }

  private buildings(c: Chunk, s0: number, s1: number) {
    const scen = sceneryAt((s0 + s1) / 2);
    if (scen === 'palm' || scen === 'hills') return;
    const walls: THREE.Matrix4[] = [], wallCol: number[] = [], roofs: THREE.Matrix4[] = [], roofCol: number[] = [];
    const q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const box = (s: number, x: number, w: number, h: number, l: number, col: number, roof: number | null) => {
      const f = frameAt(s, F);
      worldAt(s, x, P);
      const y = terrainY(s, x) - 1.5;
      q.setFromAxisAngle(up, f.h);
      pos.set(P.x, y + (h + 1.5) / 2, P.z);
      sc.set(w, h + 1.5, l);
      walls.push(new THREE.Matrix4().compose(pos, q, sc));
      wallCol.push(col);
      if (roof !== null) {
        pos.set(P.x, y + h + 1.5, P.z);
        sc.set(w, Math.min(3, w * 0.3), l);
        roofs.push(new THREE.Matrix4().compose(pos, q, sc));
        roofCol.push(roof);
      }
    };
    const pastel = [0xf1e9d8, 0xe8d9b8, 0xd9e6e1, 0xf2d0c0, 0xe0e0e0, 0xdfe7c7];
    for (const side of [1, -1]) {
      const seed = s0 * 0.13 + side * 7;
      if (scen === 'town') {
        // Rows of double-storey terrace houses parallel to the road.
        for (let k = 0; k < 4; k++) {
          const d = 28 + k * 22 + hash01(seed + k) * 6;
          for (let s = s0 + 4; s < s1 - 4; s += 26) {
            if (hash01(seed + s * 0.7 + k) < 0.3) continue;
            box(s + 11, side * (edgeAt(s) + d), 8.5, 6.5, 22, pastel[Math.floor(hash01(s + k) * pastel.length)], [0xb3532f, 0x9c4a2a, 0x7a3d2a][k % 3]);
          }
        }
        if (hash01(seed) < 0.35) box((s0 + s1) / 2, side * (edgeAt(s0) + 140), 18, 38 + hash01(seed + 1) * 20, 30, 0xdedad2, null); // a block of flats
      } else if (scen === 'industry') {
        for (let k = 0; k < 2; k++) {
          if (hash01(seed + k * 3) < 0.35) continue;
          const d = 40 + k * 70 + hash01(seed + k) * 20;
          box(s0 + 30 + hash01(seed + k * 5) * 40, side * (edgeAt(s0) + d), 40 + hash01(seed + k) * 20, 9 + hash01(seed + k * 2) * 6, 50, [0xc9ccd0, 0xb8c4cc, 0xd8d4c8][k % 3], [0x4a6fa5, 0x8a9096, 0x6c7d4a][k % 3]);
        }
      } else {
        // City: condos and office towers further back.
        for (let k = 0; k < 3; k++) {
          if (hash01(seed + k * 11) < 0.3) continue;
          const d = 50 + k * 75 + hash01(seed + k) * 30;
          box(s0 + 20 + hash01(seed + k * 3) * 60, side * (edgeAt(s0) + d), 22, 30 + hash01(seed + k * 7) * 70, 22, pastel[k % pastel.length], null);
        }
        for (let s = s0 + 6; s < s1; s += 30) {
          if (hash01(seed + s) < 0.5) continue;
          box(s, side * (edgeAt(s) + 26), 9, 12, 24, pastel[Math.floor(hash01(s * 3) * pastel.length)], 0x9c4a2a); // shophouses
        }
      }
    }
    this.instanced(c, UNIT, WALL, walls, wallCol, true);
    this.instanced(c, ROOF_GEO, ROOF, roofs, roofCol);
  }

  // -------------------------------------------------------------- roadside furniture

  private furniture(c: Chunk, s0: number, s1: number) {
    // Delineator posts with reflectors along both verges, every 20 m.
    const posts: THREE.Matrix4[] = [], refl: THREE.Matrix4[] = [];
    const q = new THREE.Quaternion(), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (let s = Math.ceil(s0 / 20) * 20; s < s1; s += 20) {
      if (plazaAt(s) > 0.01) continue;
      const f = frameAt(s, F);
      q.setFromAxisAngle(up, f.h);
      for (const side of [1, -1]) {
        worldAt(s, side * (edgeAt(s) + 1.3), P);
        pos.set(P.x, f.y + 0.45, P.z);
        posts.push(new THREE.Matrix4().compose(pos, q, new THREE.Vector3(0.1, 0.9, 0.1)));
        pos.y = f.y + 0.78;
        refl.push(new THREE.Matrix4().compose(pos, q, new THREE.Vector3(0.12, 0.12, 0.13)));
      }
    }
    this.instanced(c, UNIT, DELINEATOR, posts);
    this.instanced(c, UNIT, REFLECTOR, refl);
    // Street lights on the median around interchanges and plazas.
    const lit = (s: number) => EXITS.some((e) => Math.abs(e.s - s) < 220) || Math.abs(s - FINISH_S) < 300 || s < START_PLAZA_S + 260 || realKm(s) > 304;
    const poles: THREE.Matrix4[] = [], heads: THREE.Matrix4[] = [];
    for (let s = Math.ceil(s0 / 36) * 36; s < s1; s += 36) {
      if (!lit(s)) continue;
      const f = frameAt(s, F);
      q.setFromAxisAngle(up, f.h);
      worldAt(s, 0, P);
      pos.set(P.x, f.y + 5, P.z);
      poles.push(new THREE.Matrix4().compose(pos, q, new THREE.Vector3(0.22, 10, 0.22)));
      for (const side of [1, -1]) {
        worldAt(s, side * 1.6, P);
        pos.set(P.x, f.y + 9.9, P.z);
        heads.push(new THREE.Matrix4().compose(pos, q, new THREE.Vector3(3.2, 0.18, 0.5)));
      }
    }
    this.instanced(c, UNIT, POST, poles);
    this.instanced(c, UNIT, LAMP_HEAD, heads);
    // Km posts every real km.
    if (typeof document === 'undefined') return;
    for (let km = Math.ceil(realKm(s0)); realKm(s1) > km; km++) {
      const s = sAtKm(km);
      if (plazaAt(s) > 0.01) continue;
      const post = new THREE.Group();
      const pole = new THREE.Mesh(UNIT, DELINEATOR);
      pole.scale.set(0.14, 1.1, 0.14);
      pole.position.y = 0.55;
      const board = signBoard(signTexture([{ text: `${km}`, size: 0.3, color: '#111' }], 0.55, 0.42, '#f4f4f4', `km${km}`), 0.55, 0.42);
      board.position.y = 1.25;
      post.add(pole, board);
      placeAt(post, s, edgeAt(s) + 1.7);
      c.group.add(post);
    }
  }

  // -------------------------------------------------------------- structures

  private flyover(c: Chunk, s: number) {
    const g = new THREE.Group();
    const half = edgeAt(s) + 60;
    const H = 6.4;
    const deck = new THREE.Mesh(UNIT, CONCRETE);
    deck.scale.set(half * 2, 1.3, FLYOVER_DEPTH);
    deck.position.y = H;
    const fascia = new THREE.Mesh(UNIT, CONCRETE_DARK);
    fascia.scale.set(half * 2, 0.9, FLYOVER_DEPTH + 0.3);
    fascia.position.y = H + 1.05;
    g.add(deck, fascia);
    // Piers: one on the median, walls beyond each emergency lane.
    for (const x of [0, edgeAt(s) + 3.5, -edgeAt(s) - 3.5]) {
      const pier = new THREE.Mesh(UNIT, CONCRETE_DARK);
      pier.scale.set(x === 0 ? 1.4 : 2.4, H, FLYOVER_DEPTH - 2);
      pier.position.set(x, H / 2, 0);
      g.add(pier);
    }
    // Ramps down to the ground at both ends.
    for (const side of [1, -1]) {
      const ramp = new THREE.Mesh(UNIT, CONCRETE);
      ramp.scale.set(70, 1.2, FLYOVER_DEPTH);
      ramp.position.set(side * (half + 33), H / 2 - 0.3, 0);
      ramp.rotation.z = side * -Math.atan(H / 70);
      g.add(ramp);
    }
    g.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
    placeAt(g, s, 0);
    c.group.add(g);
  }

  /** Overhead gantry: advance sign (1.5 km before an exit) or the exit itself. */
  private gantry(c: Chunk, s: number, l: (typeof LANDMARKS)[number], atExit: boolean) {
    if (typeof document === 'undefined') return;
    const g = new THREE.Group();
    const span = X_OUT + 3.5;
    for (const x of [X_MEDIAN_RAIL - 0.5, X_OUT + 3.2]) {
      const post = new THREE.Mesh(UNIT, SIGN_POST);
      post.scale.set(0.4, 7.6, 0.4);
      post.position.set(x, 3.8, 0);
      g.add(post);
    }
    const beam = new THREE.Mesh(UNIT, SIGN_POST);
    beam.scale.set(span - X_MEDIAN_RAIL + 1, 0.5, 0.5);
    beam.position.set((span + X_MEDIAN_RAIL) / 2 - 0.3, 7.4, 0.2);
    g.add(beam);
    const exitBox = l.exit ? `EXIT ${l.exit}` : 'EXIT';
    const names = l.name.split(' · ');
    const board = signBoard(
      signTexture(atExit
        ? [{ text: exitBox, size: 0.55, box: true }, ...names.map((n) => ({ text: n, size: 0.75 })), { text: '↖', size: 0.7 }]
        : [{ text: exitBox, size: 0.55, box: true }, ...names.map((n) => ({ text: n, size: 0.75 })), { text: '1.5 km', size: 0.6 }],
      6, 3.6), 6, 3.6);
    board.position.set(X_OUT - 1.5, 7.2, -0.2);
    g.add(board);
    // KL straight on, over the fast lanes.
    const kmLeft = Math.max(1, Math.round(KM_FINISH + 8 - l.km));
    const kl = signBoard(signTexture([{ text: '↑', size: 0.7 }, { text: 'Kuala Lumpur', size: 0.75 }, { text: `${kmLeft} km`, size: 0.6 }], 6, 3.0), 6, 3.0);
    kl.position.set(X_IN + 3.6, 7.2, -0.2);
    g.add(kl);
    placeAt(g, s, 0);
    c.group.add(g);
  }

  private distanceSign(c: Chunk, s: number) {
    if (typeof document === 'undefined') return;
    const km = realKm(s);
    const next = EXITS.find((e) => e.s > s + 50);
    const lines: SignLine[] = [];
    if (next) lines.push({ text: `${next.name.split(' · ')[0]}  ${Math.round(next.km - km)}`, size: 0.55 });
    lines.push({ text: `Kuala Lumpur  ${Math.round(KM_FINISH + 8 - km)}`, size: 0.55 });
    const g = new THREE.Group();
    for (const x of [-1.6, 1.6]) {
      const post = new THREE.Mesh(UNIT, SIGN_POST);
      post.scale.set(0.15, 3.4, 0.15);
      post.position.set(x, 1.7, 0);
      g.add(post);
    }
    const board = signBoard(signTexture(lines, 4.6, lines.length * 0.7 + 0.5), 4.6, lines.length * 0.7 + 0.5);
    board.position.y = 3.6;
    g.add(board);
    placeAt(g, s, edgeAt(s) + 3.5);
    c.group.add(g);
  }

  /** Exit ramp peeling off to the left before the interchange, slip road joining after it (both carriageways). */
  private ramps(s0: number, s1: number, at: number, add: (g: THREE.BufferGeometry, m: THREE.Material) => THREE.Mesh) {
    const b = newBuf(true);
    const seg = (from: number, to: number, out: (t: number) => number) => {
      const a = Math.max(s0, from), e = Math.min(s1, to);
      if (e <= a) return;
      const t = (s: number) => (s - from) / (to - from);
      for (const side of [1, -1]) {
        const inner = (s: number) => side * (edgeAt(s) - 0.5 + out(t(s)));
        const outer = (s: number) => side * (edgeAt(s) - 0.5 + out(t(s)) + 4.5);
        if (side > 0) ribbon(b, a, e, 5, inner, outer, () => 0.005, () => 0.005, 1 / 7);
        else ribbon(b, a, e, 5, outer, inner, () => 0.005, () => 0.005, 1 / 7);
      }
    };
    seg(at - 170, at + 10, (t) => t * t * 34);
    seg(at + 90, at + 250, (t) => (1 - t) * (1 - t) * 34);
    if (b.pos.length) add(toGeo(b), ASPHALT);
  }

  /** The R&R across the median (it serves the southbound side). */
  private rnr(c: Chunk, s: number) {
    if (typeof document === 'undefined') return;
    const g = new THREE.Group();
    const base = -(edgeAt(s) + 30);
    const lot = new THREE.Mesh(UNIT, CONCRETE_DARK);
    lot.scale.set(60, 0.2, 180);
    lot.position.set(base - 30, 0, 0);
    g.add(lot);
    for (let k = 0; k < 3; k++) {
      const hall = new THREE.Mesh(UNIT, WALL);
      hall.scale.set(18, 5, 30);
      hall.position.set(base - 42, 2.5, -50 + k * 42);
      const roof = new THREE.Mesh(ROOF_GEO, mat(0xa8452a));
      roof.scale.set(20, 5, 32);
      roof.position.set(base - 42, 5, -50 + k * 42);
      g.add(hall, roof);
    }
    // Petrol station canopy.
    const canopy = new THREE.Mesh(UNIT, mat(0xd8d8d8));
    canopy.scale.set(16, 1, 24);
    canopy.position.set(base - 14, 5.5, 60);
    g.add(canopy);
    const sign = signBoard(signTexture([{ text: 'R&R', size: 1.1, box: true }, { text: 'SEREMBAN', size: 0.9 }], 7, 3.4, '#0b4f8a'), 7, 3.4);
    sign.position.set(-edgeAt(s) - 6, 6, -40);
    sign.rotation.y = 0.6;
    const pole = new THREE.Mesh(UNIT, SIGN_POST);
    pole.scale.set(0.4, 6, 0.4);
    pole.position.set(-edgeAt(s) - 6, 3, -40);
    g.add(sign, pole);
    g.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
    placeAt(g, s, 0);
    c.group.add(g);
  }

  private plaza(c: Chunk, s: number, finish: boolean) {
    const g = new THREE.Group();
    const half = X_PLAZA_EDGE + 1;
    // The canopy over both carriageways.
    const roof = new THREE.Mesh(UNIT, CANOPY);
    roof.scale.set(half * 2, 1.3, 24);
    roof.position.y = 7.2;
    g.add(roof);
    const under = new THREE.Mesh(UNIT, mat(0xe4e4e4));
    under.scale.set(half * 2 - 0.4, 0.1, 23.6);
    under.position.y = 6.5;
    g.add(under);
    // Islands with booths, both directions.
    for (const side of [1, -1]) {
      for (let j = 0; j <= BOOTHS; j++) {
        const x = side * (X_IN + 1 + BOOTH_W * j);
        const island = new THREE.Mesh(UNIT, KERB);
        island.scale.set(1.5, 0.25, 9);
        island.position.set(x, 0.12, 0);
        const booth = new THREE.Mesh(UNIT, BOOTH);
        booth.scale.set(1.2, 2.6, 2.6);
        booth.position.set(x, 1.55, 0);
        const win = new THREE.Mesh(UNIT, GLASS);
        win.scale.set(1.25, 0.9, 1.8);
        win.position.set(x, 1.9, 0);
        const col = new THREE.Mesh(UNIT, BOOTH);
        col.scale.set(0.5, 6.4, 0.5);
        col.position.set(x, 3.6, 3.5);
        g.add(island, booth, win, col);
      }
    }
    g.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
    if (typeof document !== 'undefined') {
      const name = finish ? 'PLAZA TOL SUNGAI BESI' : 'PLAZA TOL SEREMBAN';
      const fascia = signBoard(signTexture([{ text: name, size: 0.9 }], 22, 1.3, '#123c78'), 22, 1.3);
      fascia.position.set(X_PLAZA_EDGE / 2, 7.2, -12.2);
      g.add(fascia);
      // Lane signs over each booth, and the free motorcycle lane.
      for (let j = 0; j < BOOTHS; j++) {
        const t = j < 3 ? 'RFID · TAG' : 'KAD';
        const b = signBoard(signTexture([{ text: t, size: 0.42 }], 3, 0.7, j < 3 ? '#a8211b' : '#1d4fa3'), 3, 0.7);
        b.position.set(boothX(j), 5.9, -11.9);
        g.add(b);
      }
      const m = signBoard(signTexture([{ text: 'M', size: 0.8, box: true }, { text: 'MOTOSIKAL', size: 0.4 }], 2.4, 1.4, '#0b6b3a'), 2.4, 1.4);
      m.position.set(X_MOTO, 5.4, -11.9);
      g.add(m);
    }
    placeAt(g, s, 0);
    c.group.add(g);
  }

  /** Kuala Lumpur on the horizon past the finish: generic towers, a twin pair and a needle. */
  private buildSkyline(): THREE.Group {
    const g = new THREE.Group();
    const at = FINISH_S + 2600;
    const f = frameAt(Math.min(at, ROUTE_LEN), F);
    // Beyond the end of the built road, carry on straight.
    const extra = Math.max(0, at - ROUTE_LEN);
    const cx = f.x + Math.sin(f.h) * extra, cz = f.z + Math.cos(f.h) * extra;
    const fx = Math.sin(f.h), fz = Math.cos(f.h), lx = Math.cos(f.h), lz = -Math.sin(f.h);
    const put = (m: THREE.Mesh, along: number, across: number) => {
      m.position.x += cx + fx * along + lx * across;
      m.position.z += cz + fz * along + lz * across;
      m.position.y += f.y;
      g.add(m);
    };
    for (let k = 0; k < 60; k++) {
      const h = 40 + hash01(k * 3.3) ** 2 * 190;
      const w = 18 + hash01(k * 5.1) * 30;
      const m = new THREE.Mesh(UNIT, k % 3 ? SKYLINE : SKYLINE_DARK);
      m.scale.set(w, h, w);
      m.position.y = h / 2;
      put(m, (hash01(k * 7.7) - 0.5) * 1400, (hash01(k * 9.1) - 0.5) * 2600);
    }
    // Twin towers with a skybridge.
    for (const side of [-1, 1]) {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(14, 22, 420, 8), SKYLINE_DARK);
      tower.position.y = 210;
      put(tower, 200, -260 + side * 40);
      const spire = new THREE.Mesh(new THREE.ConeGeometry(4, 70, 6), SKYLINE_DARK);
      spire.position.y = 455;
      put(spire, 200, -260 + side * 40);
    }
    const bridge = new THREE.Mesh(UNIT, SKYLINE_DARK);
    bridge.scale.set(60, 6, 8);
    bridge.position.y = 175;
    put(bridge, 200, -260);
    // The needle on a hill, and the newest supertall.
    const needle = new THREE.Mesh(new THREE.CylinderGeometry(3, 7, 300, 8), SKYLINE);
    needle.position.y = 190;
    put(needle, 420, 160);
    const pod = new THREE.Mesh(new THREE.SphereGeometry(18, 12, 8), SKYLINE);
    pod.position.y = 300;
    put(pod, 420, 160);
    const tall = new THREE.Mesh(new THREE.CylinderGeometry(10, 40, 640, 6), SKYLINE_DARK);
    tall.position.y = 320;
    put(tall, 900, -60);
    return g;
  }
}
