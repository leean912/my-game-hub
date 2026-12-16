import data from './genting.json' with { type: 'json' };

// The race road: the real road up Genting Highlands, from the Karak Highway
// ramp at Genting Sempah to Jalan Tan Sri Lim Goh Tong at Resorts World,
// traced from OpenStreetMap (scripts/build-map.ts), at full size. Heights come
// from SRTM elevation data: 528 m at the start, up to ~950 m, down into
// Gohtong Jaya, then the long climb with the hairpins to ~1,700 m.
//
// Coordinates (same as Rempit Run): +X east, +Z south, +Y up, metres. A heading
// h faces (sin h, cos h). Along the road, `s` is the distance from the start of
// the line (which begins a little before the start line, so there's road behind
// the grid). Across it, `x` is the offset from the centre line, positive to the
// LEFT of the direction of travel. The road up is one carriageway of two lanes
// (the way down is a separate road): lane 0 on the left (the slow lane), lane 1
// on the right (the fast lane), a paved shoulder on the left, a narrow one on
// the right.

export interface LineData { n: number; first: number[]; deltas: string }

/** Decode a road line (Int16 cm deltas, base64; see build-map.ts). */
function decode(l: LineData) {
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
  constructor(l: LineData, ds: number) {
    const { x, z, y } = decode(l);
    this.x = x; this.z = z; this.y = y;
    this.n = l.n;
    this.ds = ds;
    this.len = (l.n - 1) * ds;
    const n = l.n;
    const h = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      h[i] = Math.atan2(x[b] - x[a], z[b] - z[a]);
      if (i > 0) { while (h[i] - h[i - 1] > Math.PI) h[i] -= 2 * Math.PI; while (h[i] - h[i - 1] < -Math.PI) h[i] += 2 * Math.PI; }
    }
    this.h = gauss(h, 1);
    const k = new Float64Array(n), g = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      k[i] = (this.h[b] - this.h[a]) / ((b - a) * ds);
      g[i] = (y[b] - y[a]) / ((b - a) * ds);
    }
    this.k = gauss(k, 1.5);
    this.g = gauss(g, 3);
  }

  /** Position, heading, curvature (1/m, + = bending left) and grade at s. */
  frame(s: number, out: Frame) {
    const f = Math.max(0, Math.min(this.n - 1.001, s / this.ds));
    const i = Math.floor(f), t = f - i;
    out.x = this.x[i] + (this.x[i + 1] - this.x[i]) * t;
    out.y = this.y[i] + (this.y[i + 1] - this.y[i]) * t;
    out.z = this.z[i] + (this.z[i + 1] - this.z[i]) * t;
    out.h = this.h[i] + (this.h[i + 1] - this.h[i]) * t;
    out.k = this.k[i] + (this.k[i + 1] - this.k[i]) * t;
    out.grade = this.g[i] + (this.g[i + 1] - this.g[i]) * t;
    return out;
  }
}

export interface Frame { x: number; y: number; z: number; h: number; k: number; grade: number }

export const DS: number = data.ds;
/** The race road (uphill). */
export const UP = new RoadLine(data.up, DS);
/** The downhill carriageway (from the top down), for scenery and oncoming traffic. */
export const DOWN = new RoadLine(data.down, DS);

export const ROUTE_LEN = UP.len;
/** The start line (the start point you gave) and the finish line (the end point). */
export const START_S: number = data.startS;
export const FINISH_S: number = data.finishS;
export const RACE_LEN = FINISH_S - START_S;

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

/** A deterministic pseudo-random 0..1 from a number (so the world is the same every run). */
export function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

// ---- what's along the road

export interface Landmark { name: string; kind: string; s: number; side: number; d: number; x: number; z: number }
export const LANDMARKS: Landmark[] = data.landmarks;
export const ROUNDABOUT: { x: number; z: number; r: number } | null = data.roundabout;

/** Places on the route, for signs and the HUD strip: race km from the start. */
const sOfPlace = (name: string, fallback: number) => LANDMARKS.find((l) => l.name === name)?.s ?? fallback;
export const PLACES: { s: number; name: string; short: string }[] = [
  { s: START_S, name: 'Genting Sempah', short: 'Sempah' },
  { s: sOfPlace('Gohtong Jaya', START_S + 9870), name: 'Gohtong Jaya', short: 'Gohtong Jaya' },
  { s: sOfPlace('Chin Swee Caves Temple', START_S + 15970), name: 'Chin Swee', short: 'Chin Swee' },
  { s: FINISH_S, name: 'Resorts World Genting', short: 'Puncak' },
];

export interface SideRoad { kind: string; w: number; x: number[]; z: number[]; y: number[]; name?: string }
export const SIDE_ROADS: SideRoad[] = data.sideRoads;
/** An OSM footprint: `kind` is its building tag when not just "yes" (apartments, hotel, roof = a canopy, ...). */
export interface BuildingData { pts: number[]; h: number; name?: string; kind?: string; levels?: number; colour?: string; roof?: string; roofColour?: string }
export const BUILDINGS: BuildingData[] = data.buildings;

/** Credit for the map (shown in the menu). */
export const MAP_SOURCE: string = data.source;
