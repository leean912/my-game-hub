import { clamp, wrapAngle } from '../core/math.ts';
import type { GEdge } from './roadGraph.ts';

// The road a motorbike is about to ride, as one line: along its lane, across the junction, into the next
// lane, and so on. Everything on that road is then so far along the line and so far to one side of it, so a
// bike can pick its way through the traffic right through a junction too (see updateBikeLine in traffic.ts).

export interface RoadLine {
  x: number[];
  z: number[];
  /** Distance along the line. 0 is where the lane it was made for starts; the lane before that is < 0. */
  s: number[];
  /** The lane each point is on. (Between the last point of one lane and the first of the next: a junction.) */
  lane: GEdge[];
}

export interface OnLine {
  /** Distance along the line. */
  s: number;
  /** Distance to one side of it (+ = left). */
  lat: number;
  /** Which way the line runs there. */
  tx: number;
  tz: number;
  /** The stretch it's on: from point i - 1 to point i. */
  i: number;
}

/** The road line along `lanes`, one after the other. s = 0 at the start of lanes[k0]; of the lanes before it, only the last bit. */
export function roadLine(lanes: readonly GEdge[], k0 = 0): RoadLine {
  const R: RoadLine = { x: [], z: [], s: [], lane: [] };
  let zero = 0;
  lanes.forEach((l, k) => {
    const pts = k < k0 ? l.pts.slice(-2) : l.pts;
    pts.forEach((p, j) => {
      const n = R.x.length;
      const d = n ? Math.hypot(p[0] - R.x[n - 1], p[1] - R.z[n - 1]) : 0;
      const s = n ? R.s[n - 1] + d : 0;
      if (k === k0 && j === 0) zero = s;
      if (n && d < 0.05) return;
      R.x.push(p[0]);
      R.z.push(p[1]);
      R.s.push(s);
      R.lane.push(l);
    });
  });
  for (let i = 0; i < R.s.length; i++) R.s[i] -= zero;
  return R;
}

const ROADS = new WeakMap<GEdge, RoadLine>();
/** The road line of lane `e` on its own. */
export function laneRoad(e: GEdge) {
  let R = ROADS.get(e);
  if (!R) ROADS.set(e, R = roadLine([e]));
  return R;
}

/** Where (x, z) is on road line R (it runs on straight past both ends). */
export function onLine(R: RoadLine, x: number, z: number): OnLine {
  const n = R.x.length;
  let best = Infinity, bi = 1, bt = 0;
  for (let i = 1; i < n; i++) {
    const ax = R.x[i - 1], az = R.z[i - 1], dx = R.x[i] - ax, dz = R.z[i] - az;
    let t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
    if (t < 0 && i > 1) t = 0;
    else if (t > 1 && i < n - 1) t = 1;
    const ex = x - ax - dx * t, ez = z - az - dz * t, d = ex * ex + ez * ez;
    if (d < best) { best = d; bi = i; bt = t; }
  }
  const len = R.s[bi] - R.s[bi - 1];
  let tx = (R.x[bi] - R.x[bi - 1]) / len, tz = (R.z[bi] - R.z[bi - 1]) / len;
  const side = (x - R.x[bi - 1]) * tz - (z - R.z[bi - 1]) * tx, lat = Math.sign(side) * Math.sqrt(best);
  // (Off the corner of a bend, on the outside of it: the road goes round that corner, square to the way out to it.)
  if ((bt === 1 || (bt === 0 && bi > 1)) && Math.abs(lat) > 0.1) {
    const v = bi - 1 + bt;
    tx = (R.z[v] - z) / lat;
    tz = (x - R.x[v]) / lat;
  }
  return { s: R.s[bi - 1] + bt * len, lat, tx, tz, i: bi };
}

/** Where lane `l` starts on road line R. */
export const laneStart = (R: RoadLine, l: GEdge) => R.s[R.lane.indexOf(l)] ?? 0;

/** The stretch of road line R (from point i - 1 to point i) that `s` is on. */
export function stretchAt(R: RoadLine, s: number) {
  let i = 1;
  while (i < R.s.length - 1 && R.s[i] < s) i++;
  return i;
}

/** The point `s` m along road line R and `lat` m to the left of it. */
export function linePoint(R: RoadLine, s: number, lat: number, i = stretchAt(R, s)) {
  const len = R.s[i] - R.s[i - 1], t = (s - R.s[i - 1]) / len;
  const tx = (R.x[i] - R.x[i - 1]) / len, tz = (R.z[i] - R.z[i - 1]) / len;
  return { x: R.x[i - 1] + (R.x[i] - R.x[i - 1]) * t + tz * lat, z: R.z[i - 1] + (R.z[i] - R.z[i - 1]) * t - tx * lat, tx, tz };
}

/** Is the stretch up to point i of road line R a junction, from one lane to the next? */
export const inJunction = (R: RoadLine, i: number) => i > 0 && R.lane[i] !== R.lane[i - 1];

/** How sharply road line R turns at its point i (radians, + = left). */
export function bendAt(R: RoadLine, i: number) {
  if (i < 1 || i > R.x.length - 2) return 0;
  return wrapAngle(Math.atan2(R.x[i + 1] - R.x[i], R.z[i + 1] - R.z[i]) - Math.atan2(R.x[i] - R.x[i - 1], R.z[i] - R.z[i - 1]));
}

/**
 * A line beside road line R, `lat(s, i)` m to the left of it (i: the stretch, see OnLine), from s1 to s2: a
 * point at each of its bends, at the places `at`, and every `step` m or so in between. Round a bend it keeps
 * its distance from R (rather than folding back on itself on the inside). Each point with the lane it's on.
 */
export function lineBeside(R: RoadLine, s1: number, s2: number, lat: (s: number, i: number) => number, at: readonly number[] = [], step = 8): [number, number, number][] {
  const out: [number, number, number][] = [];
  const n = R.x.length;
  // Round a sharp bend the points near it on the inside would double back past the corner: leave them out.
  const near = (i: number, l: number) => { const b = Math.abs(bendAt(R, i)); return b < 0.25 ? 0 : Math.min(6, Math.abs(l) * Math.tan(Math.min(b, 2.6) / 2) + 0.5); };
  for (let i = 1; i < n; i++) {
    const a = i === 1 ? s1 : Math.max(s1, R.s[i - 1]), b = i === n - 1 ? s2 : Math.min(s2, R.s[i]);
    if (b < a) continue;
    const ss = at.filter((s) => s > a && s < b);
    if (a === s1) ss.push(a);
    if (b === s2) ss.push(b);
    for (let k = 1, m = Math.ceil((b - a) / step); k < m; k++) ss.push(a + ((b - a) * k) / m);
    ss.sort((p, q) => p - q);
    for (const s of ss) {
      const l = lat(s, i);
      if (s - R.s[i - 1] < near(i - 1, l) || R.s[i] - s < near(i, l)) continue;
      const p = linePoint(R, s, l, i);
      out.push([p.x, p.z, R.lane[i].id]);
    }
    if (i === n - 1 || R.s[i] >= s2) break;
    // The bend itself: out along the line that halves it, so it's `lat` from both stretches. (Where a lane
    // meets a junction, as far over as it is on the lane.)
    const l1 = lat(R.s[i], i), l2 = lat(R.s[i], i + 1), j1 = inJunction(R, i), j2 = inJunction(R, i + 1);
    const l = j1 === j2 ? (Math.abs(l1) < Math.abs(l2) ? l1 : l2) : j1 ? l2 : l1;
    const h1 = Math.atan2(R.x[i] - R.x[i - 1], R.z[i] - R.z[i - 1]), half = bendAt(R, i) / 2, h = h1 + half;
    const k = l / clamp(Math.cos(half), 0.6, 1);
    if (R.s[i] > s1) out.push([R.x[i] + Math.cos(h) * k, R.z[i] - Math.sin(h) * k, R.lane[i].id]);
  }
  return out;
}

/**
 * Leaves out the points where a line doubles back on itself for a few metres (the inside of two bends close
 * together, or a lane a metre long in the middle of a junction): nobody can ride that, only go round in
 * circles trying.
 */
export function noFolds(pts: readonly [number, number, number][]): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && p !== pts[pts.length - 1] && Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.6) continue;
    out.push(p);
    while (out.length > 2) {
      const [a, b, c] = out.slice(-3);
      const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1];
      const u = Math.hypot(ux, uz), v = Math.hypot(vx, vz);
      if (Math.min(u, v) > 3.5 || ux * vx + uz * vz > -0.17 * u * v) break; // (less than a 100 degree turn)
      out.splice(-2, 1);
    }
  }
  return out;
}
