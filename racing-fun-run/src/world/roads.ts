import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  DIVIDER_MAX, DOWN, DOWN_HW, FINISH_S, HALF_W, LANDMARKS, LANE_W, LINE_GAP, ROUNDABOUT, RoadLine, SIDE_ROADS, START_S, UP, X_LEFT, X_LEFT_LINE,
  X_RIGHT, X_RIGHT_LINE, downMedianAt, hash01, medianAt, type Frame, type MedianAt,
} from '../route/route.ts';
import { ASPHALT, CRACK, MARK, MARK_Y, OIL, PATCH, SIDE_ASPHALT, SKID, TILE, WEAR, initAsphalt } from './asphalt.ts';
import { demAt, groundAt } from './terrain.ts';
import type { Culler } from './cull.ts';
import { AMBER_RGB, Glows, Reflectors, STREET_RGB } from './glow.ts';
import { mat } from './lit.ts';
import { SODIUM, WorldLamps, type WorldLamp } from './worldLamps.ts';

// The roads: the race road (asphalt, lines, a guardrail on the valley side and
// a drain along the hillside, chevrons round the hairpins, signs), the way
// down and what divides it from the race road where they run side by side
// (a double guardrail, a concrete wall, a hedge, or just a double line), the
// side roads, the Gohtong Jaya roundabout, and the start and finish lines.
// All built once, in 400 m pieces so what's out of view isn't drawn.

const CH = 400;

const RAIL = mat(0xb4b9be, { roughness: 0.38, metalness: 0.7, side: THREE.DoubleSide });
const POST = mat(0x8e9499, { roughness: 0.5, metalness: 0.5 });
const CONCRETE = mat(0x9d9a92, { side: THREE.DoubleSide });
const SIGN_POST = mat(0x9aa0a6, { metalness: 0.5, roughness: 0.5 });
const KERB_A = mat(0xf2f2f2), KERB_B = mat(0x222222);
const MEDIAN_FLOOR = mat(0x6e685d, { roughness: 1 });
const STONE = mat(0x85806f, { roughness: 1, side: THREE.DoubleSide });
const HEDGE = mat(0xc8d6bc, { roughness: 1, side: THREE.DoubleSide });
/** The dividing wall: pale cast concrete, so it stands out from the asphalt as the real one does. */
const WALL = mat(0xd0ccc2, { roughness: 0.85, side: THREE.DoubleSide });
const LAMP_HEAD = mat(0x666666, { emissive: 0xffd9a0, emissiveIntensity: 0.1 });

/** Leaves, for the hedges. */
function leafTexture() {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#5d8a45';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 500; i++) {
    const l = 30 + Math.random() * 22;
    g.fillStyle = `hsl(${95 + Math.random() * 20},${30 + Math.random() * 20}%,${l}%)`;
    g.beginPath();
    g.ellipse(Math.random() * 128, Math.random() * 128, 2 + Math.random() * 4, 1.5 + Math.random() * 2.5, Math.random() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Lamps lit (in thick fog). */
export function setLampsOn(on: boolean) {
  LAMP_HEAD.emissiveIntensity = on ? 2.5 : 0.1;
}

// ---- geometry helpers

type Buf = { pos: number[]; idx: number[]; uv?: number[]; col?: number[] };
const newBuf = (uv = false, col = false): Buf => ({ pos: [], idx: [], uv: uv ? [] : undefined, col: col ? [] : undefined });
const F: Frame = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
type Along = (s: number) => number;
/** Texture coordinates and colour (linear rgb) of a corner; `edge` 0 is the xa side, 1 the xb side. */
type UvAt = (s: number, x: number, y: number, edge: 0 | 1) => [number, number];
type ColAt = (s: number, x: number) => readonly number[];

/** A ribbon along a road line between x = xa(s) and xb(s), at heights ya/yb above the road. */
function ribbon(line: RoadLine, b: Buf, s0: number, s1: number, ds: number, xa: Along, xb: Along, ya: Along, yb: Along, uv?: UvAt, col?: ColAt) {
  const n = Math.max(1, Math.ceil((s1 - s0) / ds));
  const base = b.pos.length / 3;
  for (let i = 0; i <= n; i++) {
    const s = s0 + ((s1 - s0) * i) / n;
    line.frame(s, F);
    const cx = Math.cos(F.h), cz = -Math.sin(F.h);
    for (const edge of [0, 1] as const) {
      const x = edge ? xb(s) : xa(s), y = edge ? yb(s) : ya(s);
      b.pos.push(F.x + cx * x, F.y + y, F.z + cz * x);
      if (b.uv) b.uv.push(...(uv?.(s, x, y, edge) ?? [0, 0]));
      if (b.col) b.col.push(...(col?.(s, x) ?? [1, 1, 1]));
    }
  }
  for (let i = 0; i < n; i++) {
    const a = base + i * 2;
    b.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
}

/** Asphalt: one lane across the texture. */
const laneUv: UvAt = (s, x) => [x / LANE_W, s / TILE];
/** Hedges: along the road and up the face. */
const hedgeUv: UvAt = (s, x, y) => [s / 1.6, (y + x) / 1.6];
/**
 * How pale a stretch of asphalt is: resurfaced here, older there, lane by lane; the shoulders dusty and hardly worn,
 * and mossy along their outer edge.
 */
function tone(road: number, lane: number, edge = Infinity): ColAt {
  return (s, x) => {
    const n = Math.sin(s * 0.013 + lane * 2.1 + road) * 0.05 + Math.sin(s * 0.047 + lane * 5.3) * 0.035 + (hash01(Math.round(s / 5) + lane * 31 + road * 7) - 0.5) * 0.05;
    const k = 1 + n, g = Math.abs(x - edge) < 0.02 ? 0.3 + 0.12 * Math.sin(s * 0.21) + 0.1 * Math.sin(s * 0.057) : 0;
    return [k * (1 - g), k * (1 - g * 0.88), k * 0.985 * (1 - g * 1.25)];
  };
}

/** A W-beam guardrail's face: [height, how far it stands out towards the road]. */
const BEAM: [number, number][] = [[0.5, 0], [0.555, 0.055], [0.625, 0.055], [0.67, 0.005], [0.715, 0.055], [0.785, 0.055], [0.84, 0]];
/** A rail along x = at(s), its face towards the road (`toRoad`: +1 that way is +x). */
function beam(line: RoadLine, b: Buf, s0: number, s1: number, at: Along, toRoad: number) {
  for (let k = 0; k + 1 < BEAM.length; k++) {
    const [[y0, o0], [y1, o1]] = toRoad > 0 ? [BEAM[k + 1], BEAM[k]] : [BEAM[k], BEAM[k + 1]];
    ribbon(line, b, s0, s1, 2, (s) => at(s) + o0 * toRoad, (s) => at(s) + o1 * toRoad, () => y0, () => y1);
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

// ---- which side of the road drops away (guardrail) and which is cut into the hill (drain)

/** 'median': the way down is right beside it, with a divider (or just a double line) between. */
export type SideKind = 'drop' | 'cut' | 'open' | 'median';
const SIDE_STEP = 4;
function sideKinds(line: RoadLine, hw: number): { left: SideKind[]; right: SideKind[] } {
  const n = Math.ceil(line.len / SIDE_STEP) + 1;
  const left: SideKind[] = [], right: SideKind[] = [];
  for (let i = 0; i < n; i++) {
    const s = i * SIDE_STEP;
    line.frame(s, F);
    const cx = Math.cos(F.h), cz = -Math.sin(F.h);
    for (const side of [1, -1]) {
      const d = hw + 12;
      const ground = Math.min(demAt(F.x + cx * d * side, F.z + cz * d * side), demAt(F.x + cx * (d + 10) * side, F.z + cz * (d + 10) * side));
      // Tight bends get a rail on the outside whatever the ground does.
      const outside = F.k * side < -1 / 70;
      (side > 0 ? left : right).push(ground < F.y - 2.2 || outside ? 'drop' : 'cut');
    }
  }
  // No short bits: a gap under 16 m in a rail is filled, a rail under 16 m is dropped.
  for (const arr of [left, right]) {
    for (const want of ['drop', 'cut'] as SideKind[]) {
      let i = 0;
      while (i < arr.length) {
        if (arr[i] === want) { i++; continue; }
        let j = i;
        while (j < arr.length && arr[j] !== want) j++;
        if (j - i < 4 && i > 0 && j < arr.length) for (let k = i; k < j; k++) arr[k] = want;
        i = j;
      }
    }
  }
  return { left, right };
}

/** Where side roads join the race road: the rail and drain stop there. */
function openings(line: RoadLine, kinds: { left: SideKind[]; right: SideKind[] }, hw: number) {
  for (const r of SIDE_ROADS) {
    for (const end of [0, r.x.length - 1]) {
      const px = r.x[end], pz = r.z[end];
      // Nearest point on the line.
      let bi = -1, bd = hw + 6;
      for (let i = 0; i < line.n; i += 2) {
        const d = Math.hypot(line.x[i] - px, line.z[i] - pz);
        if (d < bd) { bd = d; bi = i; }
      }
      if (bi < 0) continue;
      const s = bi * line.ds;
      line.frame(s, F);
      const side = Math.cos(F.h) * (px - F.x) - Math.sin(F.h) * (pz - F.z) > 0 ? 1 : -1;
      const arr = side > 0 ? kinds.left : kinds.right;
      const half = r.w / 2 + 5;
      for (let k = Math.floor((s - half) / SIDE_STEP); k <= Math.ceil((s + half) / SIDE_STEP); k++) if (k >= 0 && k < arr.length) arr[k] = 'open';
    }
  }
}

const M: MedianAt = { w: 0, kind: null, up: X_RIGHT, downEdge: NaN, downCentre: NaN, gap: Infinity };
const UP_SIDES = sideKinds(UP, HALF_W);
openings(UP, UP_SIDES, HALF_W);
const DOWN_SIDES = sideKinds(DOWN, DOWN_HW);
// Where the two run side by side, what's between them is the divider, not each road's own rail or drain.
UP_SIDES.right.forEach((_, i) => { if (medianAt(i * SIDE_STEP, M).gap < DIVIDER_MAX) UP_SIDES.right[i] = 'median'; });
DOWN_SIDES.right.forEach((_, i) => { if (downMedianAt(i * SIDE_STEP).gap < DIVIDER_MAX) DOWN_SIDES.right[i] = 'median'; });

/** What's beside the race road at s on a side (+1 left, -1 right). */
export function sideAt(s: number, side: number): SideKind {
  const arr = side > 0 ? UP_SIDES.left : UP_SIDES.right;
  return arr[Math.max(0, Math.min(arr.length - 1, Math.round(s / SIDE_STEP)))];
}

/** Runs [a, b) within [s0, s1) where kind(s) holds. */
function runs(s0: number, s1: number, test: (s: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let s = s0; s <= s1 + 0.01; s += SIDE_STEP) {
    const ok = s < s1 && test(s);
    if (ok && start < 0) start = s;
    if (!ok && start >= 0) { out.push([start, Math.min(s, s1)]); start = -1; }
  }
  return out;
}

// ---- signs (canvas textures)

const texCache = new Map<string, THREE.CanvasTexture>();
function canvasTex(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, W: number, H: number) => void) {
  const hit = texCache.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  texCache.set(key, t);
  return t;
}

/** A black chevron on yellow pointing the way the road turns (+1 = left). */
function chevronTex(dir: number) {
  return canvasTex(`chev${dir}`, 64, 80, (g, W, H) => {
    g.fillStyle = '#f2c200';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#111';
    g.beginPath();
    const a = dir > 0 ? 1 : -1, cx = W / 2;
    g.moveTo(cx + a * 18, 10); g.lineTo(cx - a * 12, H / 2); g.lineTo(cx + a * 18, H - 10);
    g.lineTo(cx + a * 4, H - 10); g.lineTo(cx - a * 26, H / 2); g.lineTo(cx + a * 4, 10);
    g.closePath();
    g.fill();
  });
}

interface SignLine { text: string; size: number; color?: string }
function boardTex(lines: SignLine[], w: number, h: number, bg: string, fg = '#f6f6f6', border = '#f2f2f2') {
  return canvasTex(JSON.stringify([lines, w, h, bg]), Math.round(w * 64), Math.round(h * 64), (g, W, H) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = border;
    g.lineWidth = 6;
    g.strokeRect(7, 7, W - 14, H - 14);
    const total = lines.reduce((a, l) => a + l.size, 0);
    let y = (H - total * 64) / 2;
    for (const l of lines) {
      const px = l.size * 64;
      g.font = `700 ${Math.round(px * 0.78)}px "Arial Narrow", Arial, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = l.color ?? fg;
      g.fillText(l.text, W / 2, y + px / 2, W - 24);
      y += px;
    }
  });
}

/** A yellow diamond warning sign: a hairpin (the road doubles back). */
function hairpinTex(dir: number) {
  return canvasTex(`hp${dir}`, 128, 128, (g, W, H) => {
    g.translate(W / 2, H / 2);
    g.rotate(Math.PI / 4);
    g.fillStyle = '#f2c200';
    g.fillRect(-42, -42, 84, 84);
    g.strokeStyle = '#111';
    g.lineWidth = 5;
    g.strokeRect(-38, -38, 76, 76);
    g.rotate(-Math.PI / 4);
    g.lineWidth = 8;
    g.lineCap = 'round';
    g.beginPath();
    const a = dir > 0 ? -1 : 1;
    g.moveTo(a * 14, 34); g.lineTo(a * 14, -6); g.arc(0, -6, 14, Math.PI * (a > 0 ? 0 : 1), Math.PI * (a > 0 ? 1 : 0) + 0.0001, a > 0); g.lineTo(-a * 14, 16);
    g.stroke();
    g.beginPath();
    g.moveTo(-a * 14, 30); g.lineTo(-a * 24, 14); g.lineTo(-a * 4, 14); g.closePath();
    g.fillStyle = '#111';
    g.fill();
  });
}

function signMesh(tex: THREE.Texture, w: number, h: number, postH: number, postW = 0.08) {
  const g = new THREE.Group();
  const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.1 }));
  // Faces traffic coming up the road (-z of the sign's frame).
  face.rotation.y = Math.PI;
  face.position.set(0, postH + h / 2, -0.04);
  const back = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), SIGN_POST);
  back.position.set(0, postH + h / 2, 0);
  const post = new THREE.Mesh(new THREE.BoxGeometry(postW, postH + h / 2, postW), SIGN_POST);
  post.position.set(0, (postH + h / 2) / 2, 0.05);
  g.add(back, face, post);
  return g;
}

/** Put an object beside the race road at s, x, facing traffic coming up. */
function placeUp(o: THREE.Object3D, s: number, x: number) {
  UP.frame(s, F);
  o.position.set(F.x + Math.cos(F.h) * x, F.y, F.z - Math.sin(F.h) * x);
  o.rotation.set(0, F.h, 0);
  // Stand on the ground if it's lower there (an embankment).
  const gy = groundAt(o.position.x, o.position.z);
  if (gy < o.position.y - 0.3) o.position.y = gy;
  return o;
}

// ---- the builder

export class Roads {
  readonly group = new THREE.Group();
  /** The street lamps' light (they're on in the mist). */
  light!: WorldLamps;
  private tmpObj = new THREE.Object3D();

  private cull: Culler;

  constructor(cull: Culler) {
    this.cull = cull;
    initAsphalt();
    HEDGE.map = leafTexture();
    for (let s0 = 0; s0 < UP.len; s0 += CH) this.upChunk(s0, Math.min(UP.len, s0 + CH));
    for (let s0 = 0; s0 < DOWN.len; s0 += CH) this.downChunk(s0, Math.min(DOWN.len, s0 + CH));
    this.sideRoads();
    this.roundabout();
    this.signs();
    this.lines();
  }

  private add(g: THREE.BufferGeometry, m: THREE.Material, shadow = false) {
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    mesh.castShadow = shadow;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    // Roads are seen from far (across the valleys); lines, rails and drains only close up.
    this.cull.add(mesh, m === ASPHALT || m === SIDE_ASPHALT ? 2600 : m === MARK || m === MARK_Y ? 700 : m === WEAR ? 260 : 450);
    return mesh;
  }

  // -------------------------------------------------------------- the race road

  private upChunk(s0: number, s1: number) {
    const z = () => 0;
    const a = newBuf(true, true);
    // Each lane, and the shoulders. (On a double line the right edge stops between the two lines, where the way
    // down's asphalt takes over.)
    const right = (s: number) => medianAt(s, M).up, inner = (s: number) => Math.max(right(s), X_RIGHT_LINE);
    ribbon(UP, a, s0, s1, 2, right, inner, z, z, laneUv, tone(0, 2));
    ribbon(UP, a, s0, s1, 2, inner, () => 0, z, z, laneUv, tone(0, 1));
    ribbon(UP, a, s0, s1, 2, () => 0, () => X_LEFT_LINE, z, z, laneUv, tone(0, 0));
    ribbon(UP, a, s0, s1, 2, () => X_LEFT_LINE, () => X_LEFT, z, z, laneUv, tone(0, 3, X_LEFT));
    this.add(toGeo(a), ASPHALT);
    this.wear(UP, s0, s1, 0);
    this.glints(s0, s1);
    // Lines: white on the left edge, yellow on the right (white where it's half of a double line down the
    // middle of one road), the lane line dashed on the straights and solid (no overtaking) round the tight bends.
    const m = newBuf(), my = newBuf();
    const y = () => 0.012;
    const line = (b: Buf, x: number, w: number, from: number, to: number) => { if (to - from > 0.3) ribbon(UP, b, from, to, 2, () => x - w / 2, () => x + w / 2, y, y); };
    line(m, X_LEFT_LINE, 0.15, s0, s1);
    const double = (s: number) => { medianAt(s, M); return M.kind === 'line' && M.gap < LINE_GAP; };
    for (const [a0, b0] of runs(s0, s1, double)) line(m, X_RIGHT_LINE, 0.15, a0, b0);
    for (const [a0, b0] of runs(s0, s1, (s) => !double(s))) line(my, X_RIGHT_LINE, 0.15, a0, b0);
    for (let s = Math.floor(s0 / 9) * 9; s < s1; s += 9) {
      const a0 = Math.max(s0, s), b0 = Math.min(s1, s + 9);
      if (b0 <= a0) continue;
      const tight = Math.abs(UP.frame(s + 4.5, F).k) > 1 / 90;
      line(m, 0, 0.13, a0, tight ? b0 : Math.min(b0, s + 3));
    }
    this.add(toGeo(m), MARK);
    this.add(toGeo(my), MARK_Y);
    this.edges(UP, UP_SIDES, X_LEFT, X_RIGHT, s0, s1, true);
    this.divider(s0, s1);
  }

  /** Cat's eyes along the lines and reflectors on the guardrails: they shine back in your headlight, in the mist. */
  private glints(s0: number, s1: number) {
    const g = new Reflectors(), WHITE = [1, 0.98, 0.92], RED = [1, 0.18, 0.09];
    const put = (s: number, x: number, y: number, rgb: readonly number[], size = 0.16) => {
      UP.frame(s, F);
      g.add(F.x + Math.cos(F.h) * x, F.y + y, F.z - Math.sin(F.h) * x, rgb, size);
    };
    for (let s = Math.ceil(s0 / 9) * 9; s < s1; s += 9) {
      put(s + 6, 0, 0.03, WHITE);
      put(s + 6, X_LEFT_LINE + 0.22, 0.03, RED);
      put(s + 6, X_RIGHT_LINE - 0.2, 0.03, AMBER_RGB);
      for (const side of [1, -1]) if (sideAt(s, side) === 'drop') put(s, side > 0 ? X_LEFT + 0.38 : X_RIGHT - 0.38, 0.67, side > 0 ? RED : AMBER_RGB, 0.24);
    }
    const p = g.build();
    this.group.add(p);
    this.cull.add(p, 260);
  }

  /** Patches, sealed cracks and oil in the lanes; rubber where they brake for a tight bend. */
  private wear(line: RoadLine, s0: number, s1: number, road: number) {
    const b = newBuf(true), y = () => 0.008;
    const put = (pic: number, s: number, len: number, x: number, w: number) => {
      const e = Math.min(s1, s + len), u = (k: 0 | 1) => (pic + 0.02 + k * 0.96) / 4;
      ribbon(line, b, s, e, 2, () => x - w / 2, () => x + w / 2, y, y, (t, _x, _y, k) => [u(k), (t - s) / len]);
    };
    const seed = s0 + road * 5000;
    for (let k = 0; k < Math.round((s1 - s0) / 22); k++) {
      const r = hash01(seed * 0.71 + k * 17.3), mid = LANE_W * (hash01(seed + k * 3.1) < 0.6 ? 0.5 : -0.5);
      const s = s0 + hash01(seed * 1.9 + k * 7.7) * (s1 - s0 - 8);
      if (r < 0.2) { const half = hash01(k * 5 + seed) < 0.4; put(PATCH, s, 5 + hash01(k + seed) * 18, mid + (half ? 0.85 * Math.sign(mid) : 0), half ? 1.6 : 3.2); }
      else if (r < 0.74) put(CRACK, s, 9 + hash01(k + seed) * 16, mid + (hash01(k * 9 + seed) - 0.5) * 2, 1.3);
      else put(OIL, s, 5 + hash01(k + seed) * 5, mid, 2);
    }
    for (let s = Math.ceil(s0 / 20) * 20; s + 30 < s1; s += 20) {
      const now = Math.abs(line.frame(s, F).k), then = Math.abs(line.frame(s + 45, F).k), n = hash01(s * 0.37 + road);
      if (then > 1 / 60 && now < 1 / 90 && n < 0.8) put(SKID, s + n * 12, 14 + n * 18, LANE_W * (n < 0.45 ? 0.5 : -0.5) + (n - 0.4) * 0.8, 2.2);
    }
    if (b.idx.length) this.add(toGeo(b), WEAR);
  }

  /**
   * Between the race road and the way down where they run side by side (on the race road's right): a double
   * guardrail, a concrete wall, or a hedge on a stone kerb, as on the real road; a kerbed island where a
   * double line opens out. Built across whatever gap there is between the two paved edges.
   */
  private divider(s0: number, s1: number) {
    type Part = 'rail' | 'wall' | 'hedge' | 'island';
    const partAt = (s: number): Part | null => {
      medianAt(s, M);
      if (!(M.gap >= 0.05 && M.gap < DIVIDER_MAX)) return null;
      if (M.kind === 'line') return M.gap < LINE_GAP ? null : 'island';
      return M.kind ?? 'wall';
    };
    const inner = (s: number) => medianAt(s, M).up, outer = (s: number) => medianAt(s, M).downEdge;
    const mid = (s: number) => { medianAt(s, M); return (M.up + M.downEdge) / 2; };
    const half = (s: number) => medianAt(s, M).gap / 2;
    const floor = newBuf(), rails = newBuf(), conc = newBuf(), wall = newBuf(), stone = newBuf(), hedge = newBuf(true);
    const posts: THREE.BufferGeometry[] = [];
    const c = (v: number) => () => v;
    for (const part of ['rail', 'wall', 'hedge', 'island'] as Part[]) {
      for (const [a, b] of runs(s0, s1, (s) => partAt(s) === part)) {
        if (part === 'rail') {
          // Two rails back to back (one where there's no room for two), posts between.
          ribbon(UP, floor, a, b, 2, outer, inner, c(-0.03), c(-0.03));
          const off = (s: number) => Math.min(0.25, half(s) * 0.5);
          beam(UP, rails, a, b, (s) => inner(s) - off(s), 1);
          beam(UP, rails, a, b, (s) => outer(s) + off(s), -1);
          for (let s = Math.ceil(a / 4) * 4; s < b; s += 4) {
            UP.frame(s, F);
            const x = mid(s);
            posts.push(new THREE.BoxGeometry(0.12, 1.5, 0.14).rotateY(F.h).translate(F.x + Math.cos(F.h) * x, F.y + 0.13, F.z - Math.sin(F.h) * x));
          }
        } else if (part === 'wall') {
          // A safety-shape concrete wall: 0.6 m at the foot, 0.2 m on top, 0.82 m high.
          ribbon(UP, floor, a, b, 2, outer, inner, c(-0.03), c(-0.03));
          const bw = (s: number) => Math.min(0.3, half(s)), k = (s: number) => bw(s) / 0.3;
          for (const side of [1, -1]) {
            ribbon(UP, wall, a, b, 2, (s) => mid(s) + side * bw(s), (s) => mid(s) + side * 0.2 * k(s), c(0), c(0.25));
            ribbon(UP, wall, a, b, 2, (s) => mid(s) + side * 0.2 * k(s), (s) => mid(s) + side * 0.1 * k(s), c(0.25), c(0.82));
          }
          ribbon(UP, wall, a, b, 2, (s) => mid(s) - 0.1 * k(s), (s) => mid(s) + 0.1 * k(s), c(0.82), c(0.82));
        } else {
          // A stone kerb each side, soil between, and (on the wider ones) a clipped hedge.
          const kh = part === 'hedge' ? 0.35 : 0.2;
          const dst = part === 'hedge' ? stone : conc;
          ribbon(UP, dst, a, b, 2, inner, inner, c(0), c(kh));
          ribbon(UP, dst, a, b, 2, outer, outer, c(0), c(kh));
          ribbon(UP, part === 'hedge' ? floor : conc, a, b, 2, outer, inner, c(kh), c(kh));
          if (part === 'hedge') {
            const hw = (s: number) => Math.max(0, half(s) - 0.3);
            const top = (s: number) => kh + 0.75 + (hash01(Math.round(s / 6)) - 0.5) * 0.16;
            for (const side of [1, -1]) ribbon(UP, hedge, a, b, 2, (s) => mid(s) + side * hw(s), (s) => mid(s) + side * hw(s) * 0.85, c(kh), top, hedgeUv);
            ribbon(UP, hedge, a, b, 2, (s) => mid(s) - hw(s) * 0.85, (s) => mid(s) + hw(s) * 0.85, top, top, hedgeUv);
          }
        }
      }
    }
    if (floor.pos.length) this.add(toGeo(floor), MEDIAN_FLOOR);
    if (rails.pos.length) this.add(toGeo(rails), RAIL);
    if (conc.pos.length) this.add(toGeo(conc), CONCRETE);
    if (wall.pos.length) this.add(toGeo(wall), WALL);
    if (stone.pos.length) this.add(toGeo(stone), STONE);
    if (hedge.pos.length) this.add(toGeo(hedge), HEDGE);
    if (posts.length) {
      this.add(mergeGeometries(posts, false)!, POST);
      for (const p of posts) p.dispose();
    }
  }

  /** Guardrails on the valley side, a kerb and drain along the hillside. */
  private edges(line: RoadLine, sides: { left: SideKind[]; right: SideKind[] }, xl: number, xr: number, s0: number, s1: number, drains: boolean) {
    const rails = newBuf(), conc = newBuf();
    const posts: THREE.BufferGeometry[] = [];
    for (const side of [1, -1]) {
      const arr = side > 0 ? sides.left : sides.right;
      const kind = (s: number) => arr[Math.max(0, Math.min(arr.length - 1, Math.round(s / SIDE_STEP)))];
      const xe = side > 0 ? xl : xr;
      for (const [a, b] of runs(s0, s1, (s) => kind(s) === 'drop')) {
        const xr0 = xe + side * 0.45;
        beam(line, rails, a, b, () => xr0, -side);
        for (let s = Math.ceil(a / 4) * 4; s < b; s += 4) {
          line.frame(s, F);
          const px = F.x + Math.cos(F.h) * (xr0 + side * 0.08), pz = F.z - Math.sin(F.h) * (xr0 + side * 0.08);
          posts.push(new THREE.BoxGeometry(0.1, 1.5, 0.14).rotateY(F.h).translate(px, F.y + 0.88 - 0.75, pz));
        }
      }
      if (!drains) continue;
      for (const [a, b] of runs(s0, s1, (s) => kind(s) === 'cut')) {
        // Kerb, then the drain's far lip rising to meet the cutting.
        const x0 = xe, x1 = xe + side * 0.3, x2 = xe + side * 1.1;
        ribbon(line, conc, a, b, 2, side > 0 ? () => x0 : () => x1, side > 0 ? () => x1 : () => x0, () => 0.18, () => 0.18);
        ribbon(line, conc, a, b, 2, side > 0 ? () => x1 : () => x2, side > 0 ? () => x2 : () => x1, side > 0 ? () => -0.25 : () => 0.35, side > 0 ? () => 0.35 : () => -0.25);
        ribbon(line, conc, a, b, 2, () => x0, () => x0, () => 0, () => 0.18);
      }
    }
    if (rails.pos.length) this.add(toGeo(rails), RAIL);
    if (conc.pos.length) this.add(toGeo(conc), CONCRETE);
    if (posts.length) {
      this.add(mergeGeometries(posts, false)!, POST);
      for (const p of posts) p.dispose();
    }
  }

  // -------------------------------------------------------------- the way down

  private downChunk(s0: number, s1: number) {
    // Skip the bits that lie on the race road (the roundabout and the top, where they share it). Only those:
    // beside it, on a double line, its centre is 7.3 m away.
    const off = (s: number) => {
      DOWN.frame(s, F);
      for (let i = 0; i < UP.n; i += 2) if ((UP.x[i] - F.x) ** 2 + (UP.z[i] - F.z) ** 2 < 4.5 * 4.5) return false;
      return true;
    };
    const z = () => 0, y = () => 0.012;
    for (const [a, b] of runs(s0, s1, off)) {
      const ab = newBuf(true, true);
      // Its edge on the race road's side: where the race road's asphalt ends (on a double line, a hair under it so
      // no crack shows), or its own shoulder.
      ribbon(DOWN, ab, a, b, 2, (s) => downMedianAt(s).edge - (downMedianAt(s).line ? 0.06 : 0), () => 0, (s) => (downMedianAt(s).line ? -0.01 : 0), z, laneUv, tone(1, 1));
      ribbon(DOWN, ab, a, b, 2, () => 0, () => LANE_W, z, z, laneUv, tone(1, 0));
      ribbon(DOWN, ab, a, b, 2, () => LANE_W, () => DOWN_HW, z, z, laneUv, tone(1, 3, DOWN_HW));
      this.add(toGeo(ab), ASPHALT);
      this.wear(DOWN, a, b, 1);
      const m = newBuf(), my = newBuf();
      ribbon(DOWN, m, a, b, 2, () => 3.4, () => 3.55, y, y);
      // The line on the race road's side: yellow, or white where it's the other half of a double line.
      for (const [c0, c1] of runs(a, b, (s) => downMedianAt(s).line)) ribbon(DOWN, m, c0, c1, 2, () => -3.55, () => -3.4, y, y);
      for (const [c0, c1] of runs(a, b, (s) => !downMedianAt(s).line)) ribbon(DOWN, my, c0, c1, 2, () => -3.55, () => -3.4, y, y);
      for (let s = Math.ceil(a / 9) * 9; s + 3 < b; s += 9) ribbon(DOWN, m, s, s + 3, 3, () => -0.065, () => 0.065, y, y);
      this.add(toGeo(m), MARK);
      if (my.pos.length) this.add(toGeo(my), MARK_Y);
      this.edges(DOWN, DOWN_SIDES, DOWN_HW, -DOWN_HW, a, b, false);
    }
  }

  // -------------------------------------------------------------- side roads, the roundabout

  private sideRoads() {
    const parts = new Map<number, Buf>();
    for (const r of SIDE_ROADS) {
      // Points every ~3 m, smoothly joined.
      const px: number[] = [], pz: number[] = [], py: number[] = [];
      for (let j = 0; j + 1 < r.x.length; j++) {
        const L = Math.hypot(r.x[j + 1] - r.x[j], r.z[j + 1] - r.z[j]);
        const n = Math.max(1, Math.ceil(L / 3));
        for (let k = 0; k < n; k++) {
          const t = k / n;
          px.push(r.x[j] + (r.x[j + 1] - r.x[j]) * t); pz.push(r.z[j] + (r.z[j + 1] - r.z[j]) * t); py.push(r.y[j] + (r.y[j + 1] - r.y[j]) * t);
        }
      }
      px.push(r.x.at(-1)!); pz.push(r.z.at(-1)!); py.push(r.y.at(-1)!);
      if (px.length < 2) continue;
      const key = Math.floor(px[0] / 600) * 1000 + Math.floor(pz[0] / 600);
      let b = parts.get(key);
      if (!b) parts.set(key, (b = newBuf(true)));
      const base = b.pos.length / 3;
      let along = 0;
      for (let i = 0; i < px.length; i++) {
        const a = Math.max(0, i - 1), c = Math.min(px.length - 1, i + 1);
        const hx = px[c] - px[a], hz = pz[c] - pz[a], L = Math.hypot(hx, hz) || 1;
        const lx = hz / L, lz = -hx / L;
        if (i > 0) along += Math.hypot(px[i] - px[i - 1], pz[i] - pz[i - 1]);
        // Sit on whichever is higher: the road's own line or the land (so it never sinks into a bump).
        for (const side of [-1, 1]) {
          const x = px[i] + lx * side * r.w / 2, zz = pz[i] + lz * side * r.w / 2;
          const yy = Math.max(py[i], groundAt(x, zz) + 0.05) + 0.06;
          b.pos.push(x, yy, zz);
          b.uv!.push(side, along / TILE);
        }
      }
      // Wound to face up (each pair is right edge, then left), like the roundabout's ring.
      for (let i = 0; i + 1 < px.length; i++) {
        const a = base + i * 2;
        b.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    for (const b of parts.values()) this.add(toGeo(b), SIDE_ASPHALT);
  }

  private roundabout() {
    if (!ROUNDABOUT) return;
    const { x, z, r } = ROUNDABOUT;
    // The ring's asphalt (the land is cut level for it), and a striped kerb round the island, which is
    // left as the hillock it is.
    const ring = newBuf(true), seg = 96, rin = r - 5.5, rout = r + 5.5;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      for (const rr of [rin, rout]) {
        const px = x + Math.cos(a) * rr, pz = z + Math.sin(a) * rr;
        ring.pos.push(px, groundAt(px, pz) + 0.27, pz);
        ring.uv!.push((rr - rin) / (11 / 3), (a * r) / TILE);
      }
    }
    for (let i = 0; i < seg; i++) { const a = i * 2; ring.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    this.add(toGeo(ring), SIDE_ASPHALT);
    // The kerb, only where it's clear of the race road.
    let near = 1e9;
    for (let i = 0; i < UP.n; i += 2) near = Math.min(near, Math.hypot(UP.x[i] - x, UP.z[i] - z));
    const rk = Math.min(rin - 0.2, near - HALF_W - 0.6);
    const parts: THREE.BufferGeometry[][] = [[], []];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const px = x + Math.cos(a) * rk, pz = z + Math.sin(a) * rk;
      parts[i % 2].push(new THREE.BoxGeometry(0.3, 0.35, (2 * Math.PI * rk) / 48).rotateY(-a).translate(px, groundAt(px, pz) + 0.35, pz));
    }
    this.add(mergeGeometries(parts[0], false)!, KERB_B);
    this.add(mergeGeometries(parts[1], false)!, KERB_A);
  }

  // -------------------------------------------------------------- signs and lamps

  private signs() {
    const sg = new THREE.Group();
    this.group.add(sg);
    // Chevrons round the outside of every tight bend (drawn in one go), and a hairpin warning before the tightest.
    const chevL: THREE.Matrix4[] = [], chevR: THREE.Matrix4[] = [];
    let lastWarn = -999;
    for (let s = START_S - 100; s < FINISH_S + 50; s += 2) {
      const k = UP.frame(s, F).k;
      const r = 1 / Math.max(1e-6, Math.abs(k));
      if (r < 75 && Math.round(s) % 12 === 0) {
        const dir = Math.sign(k);
        let x = dir > 0 ? X_RIGHT - 0.9 : X_LEFT + 0.9, lift = 0;
        if (dir > 0) {
          // On the right with the way down beside: on the divider (above the hedge), or past the way down.
          medianAt(s, M);
          if (M.gap >= LINE_GAP && M.gap < DIVIDER_MAX) { x = (M.up + M.downEdge) / 2; lift = M.kind === 'hedge' ? 0.5 : 0; }
          else if (M.gap < LINE_GAP) x = M.downCentre - DOWN_HW - 0.9;
        }
        placeUp(this.tmpObj, s, x);
        this.tmpObj.position.y += lift;
        this.tmpObj.updateMatrix();
        (dir > 0 ? chevL : chevR).push(this.tmpObj.matrix.clone());
      }
      if (r < 28 && s - lastWarn > 160) {
        lastWarn = s;
        const at = s - 70;
        sg.add(placeUp(signMesh(hairpinTex(Math.sign(k)), 0.95, 0.95, 1.6), at, X_LEFT + 1.2));
        if (hash01(s) < 0.35) sg.add(placeUp(signMesh(boardTex([{ text: 'KURANGKAN', size: 0.32 }, { text: 'LAJU', size: 0.32 }], 1.4, 0.8, '#f2c200', '#111', '#111'), 1.4, 0.8, 1.4), at - 40, X_LEFT + 1.2));
      }
    }
    const boardGeo = new THREE.PlaneGeometry(0.6, 0.75).rotateY(Math.PI).translate(0, 0.9 + 0.375, -0.04);
    const backGeo = mergeGeometries([new THREE.BoxGeometry(0.6, 0.75, 0.05).translate(0, 0.9 + 0.375, 0), new THREE.BoxGeometry(0.06, 1.28, 0.06).translate(0, 0.64, 0.05)], false)!;
    for (const [list, dir] of [[chevL, 1], [chevR, -1]] as const) {
      if (!list.length) continue;
      const tex = chevronTex(dir);
      const face = new THREE.InstancedMesh(boardGeo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.1 }), list.length);
      const back = new THREE.InstancedMesh(backGeo, SIGN_POST, list.length);
      list.forEach((m, i) => { face.setMatrixAt(i, m); back.setMatrixAt(i, m); });
      this.group.add(face, back);
    }
    const shine = new Reflectors(), at = new THREE.Vector3();
    for (const m of [...chevL, ...chevR]) { at.set(0, 1.28, -0.1).applyMatrix4(m); shine.add(at.x, at.y, at.z, AMBER_RGB, 0.34); }
    this.group.add(shine.build());
    // Distance to the top every kilometre, and the height every 100 m climbed.
    for (let km = 1; km * 1000 < FINISH_S - START_S; km++) {
      const left = (FINISH_S - START_S) / 1000 - km;
      if (left < 0.4) continue;
      sg.add(placeUp(signMesh(boardTex([{ text: 'Genting Highlands', size: 0.26 }, { text: `${left.toFixed(0)} km`, size: 0.36 }], 1.7, 0.75, '#1f5aa6'), 1.7, 0.75, 1.5), START_S + km * 1000, X_LEFT + 1.4));
    }
    let lastH = Math.ceil(UP.frame(START_S, F).y / 100) * 100;
    for (let s = START_S; s < FINISH_S - 50; s += 4) {
      const y = UP.frame(s, F).y;
      if (y >= lastH) {
        if (lastH % 200 === 0) sg.add(placeUp(signMesh(boardTex([{ text: `${lastH.toLocaleString('en-MY')} m`, size: 0.36 }, { text: 'dari paras laut', size: 0.2 }], 1.3, 0.7, '#0b6b3a'), 1.3, 0.7, 1.3), s + 6, X_LEFT + 1.4));
        lastH += 100;
      }
    }
    // Low gear signs at the start of the steep stretches.
    let lastGear = -999;
    for (let s = START_S + 50; s < FINISH_S - 200; s += 10) {
      const g = UP.frame(s, F).grade;
      if (Math.abs(g) > 0.1 && s - lastGear > 1500) {
        lastGear = s;
        sg.add(placeUp(signMesh(boardTex([{ text: g > 0 ? 'BUKIT CURAM' : 'TURUN CURAM', size: 0.3 }, { text: 'Gunakan gear rendah', size: 0.24 }], 1.8, 0.75, '#f2c200', '#111', '#111'), 1.8, 0.75, 1.4), s - 40, X_LEFT + 1.3));
      }
    }
    // Place names.
    const named = (name: string, sub: string, s: number) => sg.add(placeUp(signMesh(boardTex([{ text: name, size: 0.4 }, { text: sub, size: 0.24 }], 3.2, 1.0, '#0b6b3a'), 3.2, 1.0, 2.2, 0.12), s, X_LEFT + 1.8));
    named('GENTING SEMPAH', 'Genting Highlands 19 km', START_S + 140);
    const gj = LANDMARKS.find((l) => l.name === 'Gohtong Jaya');
    if (gj) named('GOHTONG JAYA', 'Selamat datang', gj.s - 420);
    const cs = LANDMARKS.find((l) => l.name === 'Chin Swee Caves Temple');
    if (cs) named('CHIN SWEE', 'Tokong Gua Chin Swee', cs.s - 160);
    named('RESORTS WORLD', 'GENTING', FINISH_S - 600);
    // Street lamps where there are buildings about (Gohtong Jaya, the top).
    const lampGeo = mergeGeometries([new THREE.CylinderGeometry(0.07, 0.1, 8, 6).translate(0, 4, 0), new THREE.BoxGeometry(0.12, 0.12, 1.6).translate(0, 8, -0.8)], false)!;
    const headGeo = new THREE.BoxGeometry(0.35, 0.12, 0.6).translate(0, 7.9, -1.5);
    const lamps: WorldLamp[] = [], glows = new Glows(160, false);
    for (let s = START_S; s < UP.len - 20; s += 36) {
      if (!this.townAt(s)) continue;
      const o = new THREE.Group();
      o.add(new THREE.Mesh(lampGeo, SIGN_POST), new THREE.Mesh(headGeo, LAMP_HEAD));
      placeUp(o, s, X_LEFT + 1.0);
      o.rotation.y += Math.PI / 2;
      sg.add(o);
      o.updateMatrix();
      at.set(0, 7.84, -1.5).applyMatrix4(o.matrix);
      lamps.push({ x: at.x, y: at.y, z: at.z, h: 7.8, rgb: SODIUM });
      glows.add(at.x, at.y - 0.1, at.z, STREET_RGB, 0.9, 2.4);
    }
    this.light = new WorldLamps(lamps);
    glows.commit();
    this.group.add(glows.points);
    sg.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
    sg.updateMatrixWorld(true);
    for (const o of sg.children) this.cull.add(o, 380);
  }

  /** Built-up here (lamps): Gohtong Jaya and the resort at the top. */
  private townAt(s: number) {
    const gj = LANDMARKS.find((l) => l.name === 'Gohtong Jaya');
    return (gj && Math.abs(s - gj.s) < 900) || s > FINISH_S - 900;
  }

  // -------------------------------------------------------------- start and finish

  private lines() {
    for (const s of [START_S, FINISH_S]) {
      const tex = canvasTex('chequer', 128, 32, (g, W, H) => {
        for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#f4f4f4'; g.fillRect(i * 8, j * 8, 8, 8); }
        void H; void W;
      });
      const b = newBuf(true);
      ribbon(UP, b, s - 0.8, s + 0.8, 0.8, () => X_RIGHT_LINE, () => X_LEFT_LINE, () => 0.015, () => 0.015);
      // UVs: across 0..1, along 0..1.
      for (let i = 0; i < b.uv!.length; i += 2) { b.uv![i] = (i / 2) % 2; b.uv![i + 1] = Math.floor(i / 4) / 2; }
      const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 });
      this.add(toGeo(b), m);
    }
  }
}
