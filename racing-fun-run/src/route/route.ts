import data from './genting.json' with { type: 'json' };
import sepang from './sepang.json' with { type: 'json' };
import { MAP_ID, type MapId } from './current.ts';

// The race road, on the map being played (current.ts):
//
// - Genting Highlands: the real road up, from the Karak Highway ramp at Genting
//   Sempah to Jalan Tan Sri Lim Goh Tong at Resorts World (scripts/build-map.ts).
//   528 m at the start, up to ~950 m, down into Gohtong Jaya, then the long
//   climb with the hairpins to ~1,700 m.
// - Sepang International Circuit: one 5.5 km lap, raced clockwise
//   (scripts/build-sepang.ts). It closes on itself, so `s` keeps counting up lap
//   after lap and every lookup wraps it round.
//
// Both traced from OpenStreetMap at full size, heights from SRTM.
//
// Coordinates (same as Rempit Run): +X east, +Z south, +Y up, metres. A heading
// h faces (sin h, cos h). Along the road, `s` is the distance from the start of
// the line (which begins a little before the start line, so there's road behind
// the grid). Across it, `x` is the offset from the centre line, positive to the
// LEFT of the direction of travel. Genting's road up is one carriageway of two
// lanes (the way down is a separate road): lane 0 on the left (the slow lane),
// lane 1 on the right (the fast lane), a paved shoulder on the left, a narrow
// one on the right. Sepang's track is wider and varies, with kerbs, run-off,
// gravel and barriers beside it (trackAt, surfaceAt, wallsAt).

/** A circuit (laps) rather than a road from A to B. */
export const LOOP = MAP_ID === 'sepang';

export interface LineData { n: number; first: number[]; deltas: string }
/** A road line's samples, decoded. */
interface Pts { x: Float64Array; z: Float64Array; y: Float64Array }

/** Decode a road line (Int16 cm deltas, base64; see build-map.ts). */
function decode(l: LineData): Pts {
  const bin = Uint8Array.from(atob(l.deltas), (c) => c.charCodeAt(0));
  const d = new Int16Array(bin.buffer, bin.byteOffset, bin.byteLength / 2);
  const x = new Float64Array(l.n), z = new Float64Array(l.n), y = new Float64Array(l.n);
  let cx = l.first[0], cz = l.first[1], cy = l.first[2];
  x[0] = cx / 100; z[0] = cz / 100; y[0] = cy / 100;
  for (let i = 1; i < l.n; i++) {
    cx += d[(i - 1) * 3]; cz += d[(i - 1) * 3 + 1]; cy += d[(i - 1) * 3 + 2];
    x[i] = cx / 100; z[i] = cz / 100; y[i] = cy / 100;
  }
  return { x, z, y };
}

function gauss(a: Float64Array, sigma: number) {
  const h = Math.ceil(sigma * 3), n = a.length, out = new Float64Array(n);
  const k: number[] = [];
  let sum = 0;
  for (let i = -h; i <= h; i++) { const w = Math.exp(-0.5 * (i / sigma) ** 2); k.push(w); sum += w; }
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let j = -h; j <= h; j++) acc += a[Math.min(n - 1, Math.max(0, i + j))] * k[j + h];
    out[i] = acc / sum;
  }
  return out;
}

/** The same smoothing round a loop, where going once round adds `turn` (headings). */
function gaussRound(a: Float64Array, sigma: number, turn = 0) {
  const h = Math.ceil(sigma * 3), n = a.length, out = new Float64Array(n);
  const k: number[] = [];
  let sum = 0;
  for (let i = -h; i <= h; i++) { const w = Math.exp(-0.5 * (i / sigma) ** 2); k.push(w); sum += w; }
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let j = -h; j <= h; j++) { const m = i + j, q = Math.floor(m / n); acc += (a[m - q * n] + q * turn) * k[j + h]; }
    out[i] = acc / sum;
  }
  return out;
}

/** The samples of a loop with the first one again at the end (`turn` more, for headings), so it closes. */
function closeUp(a: Float64Array, turn = 0) {
  const out = new Float64Array(a.length + 1);
  out.set(a);
  out[a.length] = a[0] + turn;
  return out;
}

/** A road line with its headings, curvature and grade at every sample. */
export class RoadLine {
  readonly x: Float64Array;
  readonly z: Float64Array;
  readonly y: Float64Array;
  readonly h: Float64Array;
  readonly k: Float64Array;
  readonly g: Float64Array;
  readonly n: number;
  readonly ds: number;
  readonly len: number;
  /** Closed (a circuit): s wraps round. Its arrays end with the first sample again. */
  readonly loop: boolean;
  constructor(l: LineData | Pts, ds: number, loop = false) {
    const pts = 'deltas' in l ? decode(l) : l;
    // Samples worked out: all of them (a loop's last sample is added at the end, the first one again).
    const m = pts.x.length;
    const at = (i: number) => (loop ? ((i % m) + m) % m : Math.max(0, Math.min(m - 1, i)));
    const h = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      const a = at(i - 1), b = at(i + 1);
      h[i] = Math.atan2(pts.x[b] - pts.x[a], pts.z[b] - pts.z[a]);
      if (i > 0) { while (h[i] - h[i - 1] > Math.PI) h[i] -= 2 * Math.PI; while (h[i] - h[i - 1] < -Math.PI) h[i] += 2 * Math.PI; }
    }
    // Once round a loop turns it a whole turn (+ or -).
    const turn = loop ? Math.round((h[m - 1] - h[0]) / (2 * Math.PI)) * 2 * Math.PI : 0;
    const sh = loop ? gaussRound(h, 1, turn) : gauss(h, 1);
    const H = (i: number) => (loop ? sh[at(i)] + Math.floor(i / m) * turn : sh[at(i)]);
    const span = (i: number) => (loop ? 2 : at(i + 1) - at(i - 1)) * ds;
    const k = new Float64Array(m), g = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      k[i] = (H(i + 1) - H(i - 1)) / span(i);
      g[i] = (pts.y[at(i + 1)] - pts.y[at(i - 1)]) / span(i);
    }
    const sk = loop ? gaussRound(k, 1.5) : gauss(k, 1.5);
    const sg = loop ? gaussRound(g, 3) : gauss(g, 3);
    this.x = loop ? closeUp(pts.x) : pts.x;
    this.y = loop ? closeUp(pts.y) : pts.y;
    this.z = loop ? closeUp(pts.z) : pts.z;
    this.h = loop ? closeUp(sh, turn) : sh;
    this.k = loop ? closeUp(sk) : sk;
    this.g = loop ? closeUp(sg) : sg;
    this.n = this.x.length;
    this.ds = ds;
    this.len = (this.n - 1) * ds;
    this.loop = loop;
  }

  /** Position, heading, curvature (1/m, + = bending left) and grade at s. */
  frame(s: number, out: Frame) {
    const m = this.n - 1;
    const f = this.loop ? ((s / this.ds) % m + m) % m : Math.max(0, Math.min(this.n - 1.001, s / this.ds));
    const i = Math.floor(f), t = f - i;
    out.x = this.x[i] + (this.x[i + 1] - this.x[i]) * t;
    out.y = this.y[i] + (this.y[i + 1] - this.y[i]) * t;
    out.z = this.z[i] + (this.z[i + 1] - this.z[i]) * t;
    out.h = this.h[i] + (this.h[i + 1] - this.h[i]) * t;
    out.k = this.k[i] + (this.k[i + 1] - this.k[i]) * t;
    out.grade = this.g[i] + (this.g[i + 1] - this.g[i]) * t;
    return out;
  }

  /** The sample nearest s (wrapped round a loop, held at the ends of a road). */
  index(s: number) {
    const i = Math.round(s / this.ds);
    if (!this.loop) return Math.max(0, Math.min(this.n - 1, i));
    const m = this.n - 1;
    return ((i % m) + m) % m;
  }
}

export interface Frame { x: number; y: number; z: number; h: number; k: number; grade: number }

export const DS: number = LOOP ? sepang.ds : data.ds;
/** The race road (Genting's way up; Sepang's lap). */
export const UP = LOOP ? new RoadLine(sepang.line, DS, true) : new RoadLine(data.up, DS);

export const ROUTE_LEN = UP.len;
/** A lap of the circuit (0 on a road). */
export const LAP = LOOP ? UP.len : 0;
/**
 * The start line and the finish line. Round the circuit s starts one lap in (the grid, just behind the line,
 * never goes below zero); FINISH_S is one lap on, and a race sets its own number of laps (Game.finishS).
 */
export const START_S: number = LOOP ? UP.len : data.startS;
export const FINISH_S: number = LOOP ? START_S + UP.len : data.finishS;
export const RACE_LEN = FINISH_S - START_S;

/** How far a is past b along the road (round a circuit, the short way). */
export function gapAlong(a: number, b: number) {
  const d = a - b;
  return LOOP ? d - Math.round(d / UP.len) * UP.len : d;
}

/** Race distance covered at s (m), and left to go. */
export const raceKm = (s: number) => (s - START_S) / 1000;

// ---- the cross-section (x, metres from the centre line, + = left)

export const LANE_W = 3.5;
export const LANES = 2;
/** The left edge line (lane 0's left side), and the paved shoulder past it. */
export const X_LEFT_LINE = LANE_W;
export const X_LEFT = X_LEFT_LINE + 1.1;
/** The right edge line (by the median or the hillside), and the narrow shoulder past it. */
export const X_RIGHT_LINE = -LANE_W;
export const X_RIGHT = X_RIGHT_LINE - 0.6;
/** Half the paved width, roughly (for the terrain and the world builder). */
export const HALF_W = Math.max(X_LEFT, -X_RIGHT);

/** Centre of lane i: 0 = left (slow), 1 = right (fast). */
export const laneX = (i: number) => LANE_W * (0.5 - i);
/** Which lane an x is in. */
export const laneOf = (x: number) => (x >= 0 ? 0 : 1);
export const FAST_LANE = 1;

/** The way down's half width (two lanes, a shoulder each side). */
export const DOWN_HW = 4.3;

// ---- the circuit: its width, run-off, gravel, barriers, kerbs and the racing line (every sample of the lap)

const bytesOf = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const metresOf = (b64: string) => Float32Array.from(bytesOf(b64), (v) => v / 5);
/** Beside the track, one side (metres beyond its edge): paved run-off out to `paved`, gravel from g0 to g1, the wall. */
export interface CircuitSide {
  paved: Float32Array;
  g0: Float32Array;
  g1: Float32Array;
  wall: Float32Array;
  /** What the wall is: 0 a guardrail, 1 a wall, 2 a fence. */
  kind: Uint8Array;
  /** The run-off's paint: 0 none, 1 grey, 2 blue, 3 teal, 4 dark; +8 a green strip against the kerb. */
  col: Uint8Array;
}
const sideOf = (d: typeof sepang.left): CircuitSide => ({ paved: metresOf(d.paved), g0: metresOf(d.g0), g1: metresOf(d.g1), wall: metresOf(d.wall), kind: bytesOf(d.kind), col: bytesOf(d.col) });
export const CIRCUIT = LOOP ? {
  widthL: metresOf(sepang.widthL),
  widthR: metresOf(sepang.widthR),
  left: sideOf(sepang.left),
  right: sideOf(sepang.right),
  /** Bits: 1 a kerb on the left, 2 on the right, 4 green paint behind the left one, 8 behind the right. */
  kerbs: bytesOf(sepang.kerbs),
  /** The racing line (x). */
  ideal: Float32Array.from(new Int8Array(bytesOf(sepang.ideal).buffer), (v) => v / 10),
} : null;

/** The starting grid round the circuit: staggered, the first slot `first` m behind the line, one every `step` m, `x` either side. */
export const GRID = { first: 4, step: 5, x: 2.8 };

/** A kerb runs this far out from the edge of the track, a painted green strip this much further. */
export const KERB_W = 1.6, GREEN_W = 1.5;

/** A per-sample array of the lap at s (between samples). */
function sampleLap(a: Float32Array, s: number) {
  const m = a.length, f = ((s / DS) % m + m) % m, i = Math.floor(f);
  return a[i] + (a[(i + 1) % m] - a[i]) * (f - i);
}

/** The edges of the road's asphalt: x of the left one (+) and of the right one (-). */
export interface Edges { left: number; right: number }
export function trackAt(s: number, out: Edges = { left: 0, right: 0 }): Edges {
  out.left = CIRCUIT ? sampleLap(CIRCUIT.widthL, s) : X_LEFT;
  out.right = CIRCUIT ? -sampleLap(CIRCUIT.widthR, s) : X_RIGHT;
  return out;
}

/** Where you can't get past: the guardrail or the drain beside the road; round the circuit, the barrier. */
export function wallsAt(s: number, out: Edges = { left: 0, right: 0 }): Edges {
  out.left = CIRCUIT ? sampleLap(CIRCUIT.widthL, s) + sampleLap(CIRCUIT.left.wall, s) : X_LEFT + 0.25;
  out.right = CIRCUIT ? -(sampleLap(CIRCUIT.widthR, s) + sampleLap(CIRCUIT.right.wall, s)) : X_RIGHT - 0.25;
  return out;
}

export type Surface = 'road' | 'kerb' | 'paved' | 'grass' | 'gravel';
/** What's under a wheel at (s, x). Genting's road, shoulders and all, is road. */
export function surfaceAt(s: number, x: number): Surface {
  const c = CIRCUIT;
  if (!c) return 'road';
  const i = UP.index(s), left = x > 0;
  const past = Math.abs(x) - (left ? c.widthL[i] : c.widthR[i]);
  if (past <= 0) return 'road';
  const kerb = c.kerbs[i] & (left ? 1 : 2);
  if (kerb && past < KERB_W) return 'kerb';
  if (c.kerbs[i] & (left ? 4 : 8) && past < KERB_W + GREEN_W) return 'paved';
  const side = left ? c.left : c.right;
  if (past < side.paved[i] + 0.2) return 'paved';
  return side.g1[i] > 0 && past >= side.g0[i] && past <= side.g1[i] ? 'gravel' : 'grass';
}

/** The racing line: where across the track the quickest way round goes (0 on a road). */
export const idealX = (s: number) => (CIRCUIT ? sampleLap(CIRCUIT.ideal, s) : 0);

/**
 * How much the way you'd drive flat out bends, per sample: the racing line round the circuit, the road's own
 * curvature elsewhere. For working out how fast a bend can be taken.
 */
export const LINE_K: Float64Array = CIRCUIT ? (() => {
  const m = UP.n - 1, a = CIRCUIT.ideal;
  const px = Float64Array.from({ length: m }, (_, i) => UP.x[i] + Math.cos(UP.h[i]) * a[i]);
  const pz = Float64Array.from({ length: m }, (_, i) => UP.z[i] - Math.sin(UP.h[i]) * a[i]);
  const k = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    const p = (i - 1 + m) % m, q = (i + 1) % m;
    const h0 = Math.atan2(px[i] - px[p], pz[i] - pz[p]), h1 = Math.atan2(px[q] - px[i], pz[q] - pz[i]);
    const len = (Math.hypot(px[i] - px[p], pz[i] - pz[p]) + Math.hypot(px[q] - px[i], pz[q] - pz[i])) / 2;
    k[i] = Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0)) / len;
  }
  return closeUp(gaussRound(k, 1.5));
})() : UP.k;

/** The circuit's corners as they're numbered there: the lap distance of each apex. */
export const CORNERS: { n: number; s: number }[] = LOOP ? sepang.corners : [];

// ---- the way down, and what divides it from the race road
//
// From Genting Sempah to past Awana the two directions run side by side, and
// OpenStreetMap draws them as two one-way roads whose lines wander: anywhere
// from 6 to 16 m apart, though the real roads are a fixed width apart. Taken
// as they are, the two overlapped (the way down's guardrail stood in the fast
// lane, and where its line came too close it wasn't drawn at all, leaving
// grass). So wherever it runs beside the race road the way down is laid out
// again, level with it, at the real spacing for what divides them there.

export type MedianKind = 'rail' | 'wall' | 'hedge' | 'line';

/** What divides the two directions, by race km, from Google Street View (May 2024). */
const MEDIAN_KM: [number, number, MedianKind][] = [
  [0, 2.3, 'rail'], // Genting Sempah: a double guardrail on a strip of grass
  [2.3, 7.55, 'wall'], // a low concrete wall (where the two aren't apart)
  [7.55, 9.75, 'hedge'], // Gohtong Jaya: a hedge on a stone kerb
  [10.15, 10.9, 'line'], // Jln Utama Genting Highlands: one wide road, a double white line down the middle
  [10.9, 11.1, 'hedge'],
  [11.1, 11.35, 'wall'], // painted with chevrons round the bend
  [11.35, 12.55, 'hedge'], // the Premium Outlets and Awana junctions
  [12.55, 14.7, 'line'],
];

/**
 * For each kind, across the race road: its paved right edge (its x), the way down's paved edge on that
 * side (the way down's own x), and the width of the divider between. On a double line the two halves of
 * the road meet between the two lines.
 */
const MEDIAN_SPEC: Record<MedianKind, { up: number; down: number; gap: number }> = {
  line: { up: -3.65, down: -3.65, gap: 0 },
  wall: { up: X_RIGHT, down: -DOWN_HW, gap: 0.6 },
  rail: { up: X_RIGHT, down: -DOWN_HW, gap: 1 },
  hedge: { up: X_RIGHT, down: -DOWN_HW, gap: 1.6 },
};
/** Fully alongside when OSM has the way down within PAIR_FULL m; left as it is beyond PAIR_NONE m. */
const PAIR_FULL = 14, PAIR_NONE = 20;
/** How much of the way laid out again counts as alongside. */
export const PAIRED = 0.995;
/** Up to this gap between the two paved edges a double line divides them (the road is one). */
export const LINE_GAP = 0.25;
/** Up to this gap a divider is built between them; beyond it each road has its own edge and the land is between. */
export const DIVIDER_MAX = 3;

const smooth01 = (a: number, b: number, t: number) => { const u = Math.min(1, Math.max(0, (t - a) / (b - a))); return u * u * (3 - 2 * u); };
const kindAtS = (s: number): MedianKind | null => {
  const km = (s - START_S) / 1000;
  for (const [a, b, k] of MEDIAN_KM) if (km >= a && km < b) return k;
  return null;
};

/** A grid of a line's samples, for nearest-sample lookups. */
function sampleGrid(x: Float64Array, z: Float64Array, cell: number) {
  const g = new Map<number, number[]>();
  const key = (cx: number, cz: number) => cx * 100003 + cz;
  for (let i = 0; i < x.length; i++) {
    const k = key(Math.floor(x[i] / cell), Math.floor(z[i] / cell));
    let l = g.get(k);
    if (!l) g.set(k, (l = []));
    l.push(i);
  }
  /** The nearest sample within r m of (px, pz), or -1. */
  return (px: number, pz: number, r: number) => {
    const n = Math.ceil(r / cell), cx = Math.floor(px / cell), cz = Math.floor(pz / cell);
    let bd = r * r, bi = -1;
    for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
      for (const i of g.get(key(cx + a, cz + b)) ?? []) {
        const d = (x[i] - px) ** 2 + (z[i] - pz) ** 2;
        if (d < bd) { bd = d; bi = i; }
      }
    }
    return bi;
  };
}

const headingOf = (p: Pts, i: number) => {
  const a = Math.max(0, i - 1), b = Math.min(p.x.length - 1, i + 1);
  return Math.atan2(p.x[b] - p.x[a], p.z[b] - p.z[a]);
};

/** Along the race road (per sample): how far the way down is laid out beside it, and where things sit across it. */
interface Alongside {
  /** 0..1: 1 = the way down beside the race road at the real spacing. */
  w: Float32Array;
  /** The divider here (null where the way down goes its own way). */
  kind: (MedianKind | null)[];
  /** The race road's paved right edge (x). */
  up: Float32Array;
  /** The way down's centre line (race road x; NaN where it isn't near). */
  centre: Float32Array;
  /** The way down's paved edge on the race road's side (its own x). */
  downEdge: Float32Array;
  /** Between the two paved edges, as laid out (m; Infinity where the way down isn't beside it). */
  gap: Float32Array;
}

function pairWayDown() {
  const raw = decode(data.down);
  const n = UP.n, ds = UP.ds;
  const nearRaw = sampleGrid(raw.x, raw.z, 16);

  // 1. Along the race road: is the way down beside it (the other way, on its right), and how far?
  const want = new Float64Array(n), lat = new Float64Array(n).fill(NaN), dist = new Float64Array(n).fill(1e9);
  const cT = new Float64Array(n), upT = new Float64Array(n), dnT = new Float64Array(n);
  const kinds: (MedianKind | null)[] = [];
  for (let i = 0; i < n; i++) {
    const kind = kindAtS(i * ds);
    kinds.push(kind);
    const spec = MEDIAN_SPEC[kind ?? 'wall'];
    cT[i] = spec.up - spec.gap + spec.down;
    upT[i] = kind ? spec.up : X_RIGHT;
    dnT[i] = kind ? spec.down : -DOWN_HW;
    const j = nearRaw(UP.x[i], UP.z[i], PAIR_NONE + 6);
    if (j < 0) continue;
    const h = UP.h[i], hd = headingOf(raw, j);
    const dx = raw.x[j] - UP.x[i], dz = raw.z[j] - UP.z[i];
    const a = Math.cos(h) * dx - Math.sin(h) * dz;
    const dot = Math.sin(h) * Math.sin(hd) + Math.cos(h) * Math.cos(hd);
    if (dot > -0.5 || a >= 0) continue;
    dist[i] = Math.hypot(dx, dz);
    lat[i] = a;
    if (kind && dot < -0.85) want[i] = 1 - smooth01(PAIR_FULL, PAIR_NONE, Math.hypot(dx, dz));
  }
  // Short breaks (OSM's line bulging out a little for a bit) are closed, within a stretch of one kind. Where
  // it goes further off, it really goes its own way (it cuts across inside a bend at km 6.5).
  const R = 30;
  const dil = want.map((_, i) => { let m = 0; for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) if (kinds[j] === kinds[i]) m = Math.max(m, want[j]); return m; });
  const closed = dil.map((_, i) => { let m = kinds[i] ? 1 : 0; for (let j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) if (kinds[j] === kinds[i]) m = Math.min(m, dil[j]); return Math.min(m, 1 - smooth01(PAIR_NONE + 2, PAIR_NONE + 6, dist[i])); });
  // On the inside of a tight right-hand bend a line that far across would fold over itself: let it go there.
  for (let i = 0; i < n; i++) {
    let K = 0;
    for (let j = Math.max(0, i - 8); j <= Math.min(n - 1, i + 8); j++) K = Math.max(K, -UP.k[j]);
    closed[i] = Math.min(closed[i], 1 - smooth01(0.35, 0.55, K * -cT[i]));
  }
  // Then everything eases in and out (the gaps first widened by the easing's reach, so it can't half fill a short one).
  const E = 20;
  const eroded = closed.map((_, i) => { let m = 1; for (let j = Math.max(0, i - E); j <= Math.min(n - 1, i + E); j++) m = Math.min(m, closed[j]); return m; });
  const w = gauss(eroded, 10), cS = gauss(cT, 8), upS = gauss(upT, 8), dnS = gauss(dnT, 8);
  const along: Alongside = { w: new Float32Array(n), kind: [], up: new Float32Array(n), centre: new Float32Array(n), downEdge: new Float32Array(n), gap: new Float32Array(n).fill(Infinity) };
  for (let i = 0; i < n; i++) {
    const wi = w[i] < 0.001 ? 0 : w[i] > 0.999 ? 1 : w[i];
    along.w[i] = wi;
    along.kind.push(wi > 0 ? kinds[i] : null);
    along.up[i] = X_RIGHT + wi * (upS[i] - X_RIGHT);
    along.downEdge[i] = -DOWN_HW + wi * (dnS[i] + DOWN_HW);
    // Never so near that its paved edge crosses the race road's.
    along.centre[i] = Number.isNaN(lat[i]) ? NaN : Math.min(lat[i] + wi * (cS[i] - lat[i]), along.up[i] + along.downEdge[i]);
  }
  const at = (arr: Float32Array, f: number) => { const i = Math.min(n - 2, Math.floor(f)), t = f - i; return arr[i] + (arr[i + 1] - arr[i]) * t; };
  const cAt = (f: number) => { const i = Math.min(n - 2, Math.floor(f)), t = f - i; return cS[i] + (cS[i + 1] - cS[i]) * t; };

  // 2. Move each point of the way down across to where it belongs, and level it with the race road.
  const nearUp = sampleGrid(UP.x, UP.z, 16);
  const m = raw.x.length;
  const px = new Float64Array(m), pz = new Float64Array(m), py = new Float64Array(m), pw = new Float64Array(m), pe = new Float64Array(m);
  const F2: Frame = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
  for (let j = 0; j < m; j++) {
    px[j] = raw.x[j]; pz[j] = raw.z[j]; py[j] = raw.y[j]; pe[j] = -DOWN_HW;
    const i = nearUp(raw.x[j], raw.z[j], PAIR_NONE + 10);
    if (i < 0) continue;
    // The foot of the perpendicular on the race road (between samples, so it moves smoothly).
    let f = i;
    for (const [a, b] of [[i - 1, i], [i, i + 1]]) {
      if (a < 0 || b >= n) continue;
      const ex = UP.x[b] - UP.x[a], ez = UP.z[b] - UP.z[a];
      const t = ((raw.x[j] - UP.x[a]) * ex + (raw.z[j] - UP.z[a]) * ez) / (ex * ex + ez * ez);
      if (t >= 0 && t <= 1) { f = a + t; break; }
    }
    const wj = at(along.w, f);
    if (wj <= 0) continue;
    UP.frame(f * ds, F2);
    const hd = headingOf(raw, j);
    // (Not another road crossing, or the far leg of a hairpin. Where it only swings out, it follows the weight.)
    if (Math.sin(F2.h) * Math.sin(hd) + Math.cos(F2.h) * Math.cos(hd) > -0.5) continue;
    const lx = Math.cos(F2.h), lz = -Math.sin(F2.h);
    const a = (raw.x[j] - F2.x) * lx + (raw.z[j] - F2.z) * lz;
    if (a >= 0) continue;
    const upE = at(along.up, f), dnE = at(along.downEdge, f);
    const t = Math.min(a + wj * (cAt(f) - a), upE + dnE);
    px[j] += lx * (t - a); pz[j] += lz * (t - a);
    py[j] += wj * (F2.y - py[j]);
    pw[j] = wj;
    pe[j] = dnE;
  }

  // 3. Every DS m again along the new line.
  const cum = new Float64Array(m);
  for (let j = 1; j < m; j++) cum[j] = cum[j - 1] + Math.hypot(px[j] - px[j - 1], pz[j] - pz[j - 1]);
  const count = Math.floor(cum[m - 1] / DS) + 1;
  const out: Pts = { x: new Float64Array(count), z: new Float64Array(count), y: new Float64Array(count) };
  const downW = new Float32Array(count), downEdge = new Float32Array(count);
  for (let q = 0, j = 0; q < count; q++) {
    const L = q * DS;
    while (j < m - 2 && cum[j + 1] < L) j++;
    const t = Math.min(1, Math.max(0, (L - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j])));
    out.x[q] = px[j] + (px[j + 1] - px[j]) * t;
    out.z[q] = pz[j] + (pz[j + 1] - pz[j]) * t;
    out.y[q] = py[j] + (py[j + 1] - py[j]) * t;
    downW[q] = pw[j] + (pw[j + 1] - pw[j]) * t;
    downEdge[q] = pe[j] + (pe[j + 1] - pe[j]) * t;
  }

  // 4. As laid out: where the way down's centre and paved edge are across the race road, and the gap between
  //    their paved edges (what the divider fills), seen from both roads.
  const nearOut = sampleGrid(out.x, out.z, 16);
  for (let i = 0; i < n; i++) {
    along.centre[i] = NaN;
    const q = nearOut(UP.x[i], UP.z[i], 40);
    if (q < 0) continue;
    const h = UP.h[i], hd = headingOf(out, q);
    if (Math.sin(h) * Math.sin(hd) + Math.cos(h) * Math.cos(hd) > -0.5) continue;
    // The point of the way down straight across (between its samples).
    let qx = out.x[q], qz = out.z[q];
    for (const [a, b] of [[q - 1, q], [q, q + 1]]) {
      if (a < 0 || b >= count) continue;
      const ex = out.x[b] - out.x[a], ez = out.z[b] - out.z[a];
      const t = ((UP.x[i] - out.x[a]) * ex + (UP.z[i] - out.z[a]) * ez) / (ex * ex + ez * ez);
      if (t >= 0 && t <= 1) { qx = out.x[a] + ex * t; qz = out.z[a] + ez * t; break; }
    }
    const c = Math.cos(h) * (qx - UP.x[i]) - Math.sin(h) * (qz - UP.z[i]);
    if (c >= 0) continue;
    along.centre[i] = c;
    along.downEdge[i] = downEdge[q];
    along.gap[i] = along.up[i] - (c - downEdge[q]);
  }
  const downGap = new Float32Array(count).fill(Infinity), downLine = new Uint8Array(count);
  for (let q = 0; q < count; q++) {
    const i = nearUp(out.x[q], out.z[q], 40);
    if (i < 0 || Number.isNaN(along.centre[i])) continue;
    downGap[q] = along.gap[i];
    downLine[q] = along.kind[i] === 'line' && along.gap[i] < LINE_GAP ? 1 : 0;
  }
  /** How far the way down moved near (x, z) (OSM's line, before), so what joins it can move with it. */
  const nearOld = sampleGrid(raw.x, raw.z, 16);
  const moved = (x: number, z: number) => {
    const j = nearOld(x, z, 30);
    if (j < 0) return null;
    return { d: Math.hypot(raw.x[j] - x, raw.z[j] - z), dx: px[j] - raw.x[j], dz: pz[j] - raw.z[j], dy: py[j] - raw.y[j] };
  };
  return { pts: out, along, downW, downEdge, downGap, downLine, moved, nearUp };
}

/** (Genting only: the circuit has no other carriageway.) */
const PAIRING = LOOP ? null : pairWayDown();
/** The downhill carriageway (from the top down), for scenery and oncoming traffic. */
export const DOWN = new RoadLine(PAIRING?.pts ?? { x: Float64Array.of(0, 0), z: Float64Array.of(0, 1), y: Float64Array.of(0, 0) }, DS);

export interface MedianAt {
  /** 0..1: how far the way down is laid out beside the race road here (PAIRED and over = alongside). */
  w: number;
  /** What divides them here (null where the way down goes its own way). */
  kind: MedianKind | null;
  /** The race road's paved right edge (x). */
  up: number;
  /** The way down's paved edge on this side, and its centre line (race road x; NaN where it isn't near). */
  downEdge: number;
  downCentre: number;
  /** Between the two paved edges (m; Infinity where the way down isn't beside it). */
  gap: number;
}

/** What's on the race road's right at s: the way down beside it, and what divides them. */
export function medianAt(s: number, out: MedianAt = { w: 0, kind: null, up: X_RIGHT, downEdge: NaN, downCentre: NaN, gap: Infinity }): MedianAt {
  if (!PAIRING) return out;
  const A = PAIRING.along;
  const f = Math.max(0, Math.min(UP.n - 1.001, s / UP.ds));
  const i = Math.floor(f), t = f - i;
  const lerp = (a: Float32Array) => a[i] + (a[i + 1] - a[i]) * t;
  out.w = lerp(A.w);
  out.kind = A.kind[Math.round(f)];
  out.up = lerp(A.up);
  out.downCentre = lerp(A.centre);
  out.downEdge = out.downCentre - lerp(A.downEdge);
  out.gap = lerp(A.gap);
  if (Number.isNaN(out.downCentre) || !Number.isFinite(out.gap)) { out.downCentre = out.downEdge = NaN; out.gap = Infinity; }
  return out;
}

/**
 * Along the way down (its own s): how far it's beside the race road, its paved edge on that side (its own x),
 * the gap to the race road's edge, and whether a double line divides them.
 */
export function downMedianAt(s: number) {
  if (!PAIRING) return { w: 0, edge: -DOWN_HW, gap: Infinity, line: false };
  const i = Math.max(0, Math.min(DOWN.n - 1, Math.round(s / DOWN.ds)));
  return { w: PAIRING.downW[i], edge: PAIRING.downEdge[i], gap: PAIRING.downGap[i], line: PAIRING.downLine[i] === 1 };
}

// ---- frames

const F: Frame = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };

/** The centre line at distance s: position, heading, curvature and grade. */
export function frameAt(s: number, out: Frame = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 }): Frame {
  return UP.frame(s, out);
}

/** World position of the point x across the road at distance s (on the road surface). */
export function worldAt(s: number, x: number, out: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 }) {
  UP.frame(s, F);
  out.x = F.x + Math.cos(F.h) * x;
  out.y = F.y;
  out.z = F.z - Math.sin(F.h) * x;
  return out;
}

/** The same on the downhill carriageway (its own s, from the top). */
export function downWorldAt(s: number, x: number, out: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 }) {
  DOWN.frame(s, F);
  out.x = F.x + Math.cos(F.h) * x;
  out.y = F.y;
  out.z = F.z - Math.sin(F.h) * x;
  return out;
}

export const headingAt = (s: number) => UP.frame(s, F).h;
export const heightAt = (s: number) => UP.frame(s, F).y;
export const curvatureAt = (s: number) => UP.frame(s, F).k;

/** A map's road from above, for its card on the map screen (whichever map is being played). */
export function outlineOf(map: MapId): { x: ArrayLike<number>; z: ArrayLike<number>; loop: boolean } {
  if (map === 'sepang') { const p = decode(sepang.line); return { x: p.x, z: p.z, loop: true }; }
  const p = decode(data.up), i0 = Math.round(data.startS / data.ds), i1 = Math.round(data.finishS / data.ds);
  return { x: p.x.subarray(i0, i1 + 1), z: p.z.subarray(i0, i1 + 1), loop: false };
}

/** A deterministic pseudo-random 0..1 from a number (so the world is the same every run). */
export function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

// ---- what's along the road

export interface Landmark { name: string; kind: string; s: number; side: number; d: number; x: number; z: number }
export const LANDMARKS: Landmark[] = LOOP ? [] : data.landmarks;
export const ROUNDABOUT: { x: number; z: number; r: number } | null = LOOP ? null : data.roundabout;

/** Places on the route, for signs and the HUD strip: race km from the start. */
const sOfPlace = (name: string, fallback: number) => LANDMARKS.find((l) => l.name === name)?.s ?? fallback;
export const PLACES: { s: number; name: string; short: string }[] = LOOP ? [] : [
  { s: START_S, name: 'Genting Sempah', short: 'Sempah' },
  { s: sOfPlace('Gohtong Jaya', START_S + 9870), name: 'Gohtong Jaya', short: 'Gohtong Jaya' },
  { s: sOfPlace('Chin Swee Caves Temple', START_S + 15970), name: 'Chin Swee', short: 'Chin Swee' },
  { s: FINISH_S, name: 'Resorts World Genting', short: 'Puncak' },
];

export interface SideRoad { kind: string; w: number; x: number[]; z: number[]; y: number[]; name?: string }
/**
 * The side roads. Those joining the way down move with it where it was laid out again (fading out over
 * 30 m), so they still meet its edge; not near the race road's edge, so its junctions stay put.
 */
export const SIDE_ROADS: SideRoad[] = (PAIRING ? (data.sideRoads as SideRoad[]) : []).map((r) => {
  const out: SideRoad = { ...r, x: r.x.slice(), z: r.z.slice(), y: r.y.slice() };
  for (let k = 0; k < r.x.length; k++) {
    const m = PAIRING!.moved(r.x[k], r.z[k]);
    if (!m) continue;
    const i = PAIRING!.nearUp(r.x[k], r.z[k], 12);
    const dUp = i < 0 ? 12 : Math.hypot(UP.x[i] - r.x[k], UP.z[i] - r.z[k]);
    const w = (1 - smooth01(8, 30, m.d)) * smooth01(HALF_W, 10, dUp);
    out.x[k] += m.dx * w; out.z[k] += m.dz * w; out.y[k] += m.dy * w;
  }
  return out;
});
/** An OSM footprint: `kind` is its building tag when not just "yes" (apartments, hotel, roof = a canopy, ...). */
export interface BuildingData { pts: number[]; h: number; name?: string; kind?: string; levels?: number; colour?: string; roof?: string; roofColour?: string }
export const BUILDINGS: BuildingData[] = LOOP ? [] : data.buildings;

/** Credit for the map (shown in the menu). */
export const MAP_SOURCE: string = LOOP ? sepang.source : data.source;
