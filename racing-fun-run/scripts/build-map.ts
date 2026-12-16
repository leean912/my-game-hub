// Builds the Genting Highlands map from real data:
//
//   node scripts/build-map.ts
//
// Inputs (downloaded into data/, which is git-ignored; see the README for the commands):
//   data/route-up.json    OSRM driving route, start -> finish (the race), with steps
//   data/route-down.json  OSRM driving route, finish -> start (gives us the downhill carriageway)
//   data/osm.json         OpenStreetMap roads, buildings and named places around the route (Overpass, JSON)
//   data/N03E101.hgt      SRTM 1-arc-second elevation tile (NASA, public domain)
//
// Outputs (committed):
//   src/route/genting.json          the race road (centre line every 2 m, with heights), the downhill
//                                   carriageway, the side roads, buildings and landmarks
//   src/route/genting-terrain.json  the land around it: an elevation grid (SRTM, ~31 m cells)
//
// Coordinates: local metres around the start, +X east, +Z south, +Y up (same as the game).
//
// Map data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
// Elevation: SRTM (NASA / USGS), public domain. Route geometry via OSRM.

import { readFileSync, writeFileSync } from 'node:fs';

const DATA = new URL('../data/', import.meta.url);
const OUT = new URL('../src/route/genting.json', import.meta.url);
const OUT_TERRAIN = new URL('../src/route/genting-terrain.json', import.meta.url);

const START = { lat: 3.347465, lon: 101.774654 };
const END = { lat: 3.421503, lon: 101.792037 };
/** Spacing of the centre-line samples (m). */
const DS = 2;

const R_EARTH = 6371008.8;
const KX = (Math.PI / 180) * R_EARTH * Math.cos((START.lat * Math.PI) / 180);
const KZ = (Math.PI / 180) * R_EARTH;
type V2 = [number, number];
const toXZ = (lat: number, lon: number): V2 => [(lon - START.lon) * KX, -(lat - START.lat) * KZ];
const toLL = (x: number, z: number) => ({ lat: START.lat - z / KZ, lon: START.lon + x / KX });
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const smoothstep = (a: number, b: number, t: number) => { const u = Math.min(1, Math.max(0, (t - a) / (b - a))); return u * u * (3 - 2 * u); };

// ------------------------------------------------------------------ elevation (SRTM)

const HGT = readFileSync(new URL('N03E101.hgt', DATA));
const HN = 3601;
const demCell = (r: number, c: number) => {
  const v = HGT.readInt16BE((Math.min(HN - 1, Math.max(0, r)) * HN + Math.min(HN - 1, Math.max(0, c))) * 2);
  return v === -32768 ? NaN : v;
};
function demLL(lat: number, lon: number) {
  const fr = (4 - lat) * 3600, fc = (lon - 101) * 3600;
  const r = Math.floor(fr), c = Math.floor(fc), tr = fr - r, tc = fc - c;
  const a = demCell(r, c), b = demCell(r, c + 1), d = demCell(r + 1, c), e = demCell(r + 1, c + 1);
  return (a * (1 - tc) + b * tc) * (1 - tr) + (d * (1 - tc) + e * tc) * tr;
}
const demXZ = (x: number, z: number) => { const ll = toLL(x, z); return demLL(ll.lat, ll.lon); };

// ------------------------------------------------------------------ polyline helpers

const dist = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function dedupe(pts: V2[], min = 0.05) {
  const out: V2[] = [pts[0]];
  for (const p of pts) if (dist(p, out[out.length - 1]) > min) out.push(p);
  return out;
}

function cumulative(pts: V2[]) {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + dist(pts[i], pts[i - 1]));
  return c;
}

/** Points every `step` m along a polyline (the last one at its end). */
function resample(pts: V2[], step: number): V2[] {
  const c = cumulative(pts);
  const L = c[c.length - 1];
  const n = Math.max(1, Math.round(L / step));
  const out: V2[] = [];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const s = (L * i) / n;
    while (j < pts.length - 2 && c[j + 1] < s) j++;
    const t = c[j + 1] > c[j] ? (s - c[j]) / (c[j + 1] - c[j]) : 0;
    out.push([pts[j][0] + (pts[j + 1][0] - pts[j][0]) * t, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * t]);
  }
  return out;
}

/** Gaussian smoothing of a sampled signal (sigma in samples), ends held. */
function gauss(a: number[], sigma: number): number[] {
  if (sigma <= 0) return a.slice();
  const h = Math.ceil(sigma * 3);
  const k: number[] = [];
  let sum = 0;
  for (let i = -h; i <= h; i++) { const w = Math.exp(-0.5 * (i / sigma) ** 2); k.push(w); sum += w; }
  const n = a.length;
  return a.map((_, i) => {
    let acc = 0;
    for (let j = -h; j <= h; j++) acc += a[Math.min(n - 1, Math.max(0, i + j))] * k[j + h];
    return acc / sum;
  });
}

function smoothLine(pts: V2[], sigmaM: number, step = 1): V2[] {
  const p = resample(pts, step);
  const xs = gauss(p.map((q) => q[0]), sigmaM / step), zs = gauss(p.map((q) => q[1]), sigmaM / step);
  // Keep the exact end points (the start and finish are where the user put them).
  return xs.map((x, i) => [x, zs[i]] as V2);
}

/** A grid of sampled points for nearest-point queries. */
class PointGrid {
  private cells = new Map<string, number[]>();
  readonly pts: V2[];
  readonly cell: number;
  constructor(pts: V2[], cell = 20) {
    this.pts = pts;
    this.cell = cell;
    pts.forEach((p, i) => {
      const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
      let l = this.cells.get(k);
      if (!l) this.cells.set(k, (l = []));
      l.push(i);
    });
  }
  /** Nearest point index within `max` m (or -1). */
  nearest(x: number, z: number, max: number): { i: number; d: number } {
    const c = this.cell, r = Math.ceil(max / c);
    const cx = Math.floor(x / c), cz = Math.floor(z / c);
    let bi = -1, bd = max;
    for (let a = cx - r; a <= cx + r; a++) for (let b = cz - r; b <= cz + r; b++) {
      for (const i of this.cells.get(`${a},${b}`) ?? []) {
        const d = Math.hypot(this.pts[i][0] - x, this.pts[i][1] - z);
        if (d < bd) { bd = d; bi = i; }
      }
    }
    return { i: bi, d: bd };
  }
}

// ------------------------------------------------------------------ OSM

interface OsmEl {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  members?: { type: string; role: string; geometry?: { lat: number; lon: number }[] }[];
  center?: { lat: number; lon: number };
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
}
const osm = JSON.parse(readFileSync(new URL('osm.json', DATA), 'utf8')).elements as OsmEl[];
const ROADS = osm.filter((e) => e.type === 'way' && e.tags?.highway && e.geometry);

/** Directed road graph by node position (to follow the road on past the route's ends). */
const keyLL = (p: { lat: number; lon: number }) => `${p.lat.toFixed(7)},${p.lon.toFixed(7)}`;
const graphOut = new Map<string, { lat: number; lon: number }[]>();
const graphIn = new Map<string, { lat: number; lon: number }[]>();
for (const w of ROADS) {
  const g = w.geometry!;
  const ow = w.tags!.oneway === 'yes' || w.tags!.highway === 'motorway' || w.tags!.junction === 'roundabout';
  const rev = w.tags!.oneway === '-1';
  for (let i = 0; i + 1 < g.length; i++) {
    const [a, b] = rev ? [g[i + 1], g[i]] : [g[i], g[i + 1]];
    const add = (m: Map<string, { lat: number; lon: number }[]>, k: string, v: { lat: number; lon: number }) => { let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(v); };
    add(graphOut, keyLL(a), b); add(graphIn, keyLL(b), a);
    if (!ow) { add(graphOut, keyLL(b), a); add(graphIn, keyLL(a), b); }
  }
}

// OSRM rounds its coordinates, so snap them to the nearest OSM node.
const nodeList = [...new Set([...graphOut.keys(), ...graphIn.keys()])].map((k) => { const [lat, lon] = k.split(',').map(Number); return { lat, lon }; });
const nodeGrid = new PointGrid(nodeList.map((n) => toXZ(n.lat, n.lon)), 10);
function snapNode(p: { lat: number; lon: number }) {
  const [x, z] = toXZ(p.lat, p.lon);
  const n = nodeGrid.nearest(x, z, 3);
  return n.i >= 0 ? nodeList[n.i] : p;
}

/** Follow the road on from `from` (coming from `prev`) for about `len` m, as straight on as it goes. */
function follow(prev: { lat: number; lon: number }, from: { lat: number; lon: number }, len: number, back: boolean): V2[] {
  const out: V2[] = [];
  let a = prev, b = snapNode(from), total = 0;
  const seen = new Set<string>();
  while (total < len) {
    const next = (back ? graphIn : graphOut).get(keyLL(b)) ?? [];
    const [ax, az] = toXZ(a.lat, a.lon), [bx, bz] = toXZ(b.lat, b.lon);
    const h = Math.atan2(bx - ax, bz - az);
    let best: { lat: number; lon: number } | null = null, bestTurn = 1.2;
    for (const n of next) {
      if (seen.has(keyLL(n))) continue;
      const [nx, nz] = toXZ(n.lat, n.lon);
      const t = Math.abs(Math.atan2(Math.sin(Math.atan2(nx - bx, nz - bz) - h), Math.cos(Math.atan2(nx - bx, nz - bz) - h)));
      if (t < bestTurn) { bestTurn = t; best = n; }
    }
    if (!best) break;
    seen.add(keyLL(best));
    const p = toXZ(best.lat, best.lon);
    total += Math.hypot(p[0] - bx, p[1] - bz);
    out.push(p);
    a = b; b = best;
  }
  return out;
}

// ------------------------------------------------------------------ the race road (uphill)

interface Osrm { routes: { geometry: { coordinates: [number, number][] }; legs: { steps: { name: string; distance: number; maneuver: { type: string; location: [number, number] } }[] }[] }[] }
const up = JSON.parse(readFileSync(new URL('route-up.json', DATA), 'utf8')) as Osrm;
const down = JSON.parse(readFileSync(new URL('route-down.json', DATA), 'utf8')) as Osrm;
const upLL = up.routes[0].geometry.coordinates.map(([lon, lat]) => ({ lat, lon }));

/** The OSM road segment a point is on, given the next point along the way: its node behind and its node ahead. */
function segmentAt(p: { lat: number; lon: number }, next: { lat: number; lon: number }) {
  const [px, pz] = toXZ(p.lat, p.lon), [qx, qz] = toXZ(next.lat, next.lon);
  let best: { a: { lat: number; lon: number }; b: { lat: number; lon: number } } | null = null, bd = 4;
  for (const w of ROADS) {
    const g = w.geometry!;
    for (let i = 0; i + 1 < g.length; i++) {
      const [ax, az] = toXZ(g[i].lat, g[i].lon), [bx, bz] = toXZ(g[i + 1].lat, g[i + 1].lon);
      const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz;
      if (L2 < 0.01) continue;
      const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / L2));
      const d = Math.hypot(ax + vx * t - px, az + vz * t - pz);
      if (d >= bd) continue;
      const along = vx * (qx - px) + vz * (qz - pz);
      bd = d;
      best = along >= 0 ? { a: g[i], b: g[i + 1] } : { a: g[i + 1], b: g[i] };
    }
  }
  return best;
}

const PRE = 260, POST = 220;
const segStart = segmentAt(upLL[0], upLL[1]);
const segEnd = segmentAt(upLL[upLL.length - 1], { lat: 2 * upLL[upLL.length - 1].lat - upLL[upLL.length - 2].lat, lon: 2 * upLL[upLL.length - 1].lon - upLL[upLL.length - 2].lon });
const before = segStart ? [...follow(upLL[0], segStart.a, PRE, true).reverse(), toXZ(segStart.a.lat, segStart.a.lon)] : [];
const after = segEnd ? [toXZ(segEnd.b.lat, segEnd.b.lon), ...follow(upLL[upLL.length - 1], segEnd.b, POST, false)] : [];
console.log(`extended the road ${before.length ? cumulative(dedupe([...before, toXZ(upLL[0].lat, upLL[0].lon)])).at(-1)!.toFixed(0) : 0} m back and ${after.length ? cumulative(dedupe([toXZ(upLL.at(-1)!.lat, upLL.at(-1)!.lon), ...after])).at(-1)!.toFixed(0) : 0} m on`);
const core = dedupe(upLL.map((p) => toXZ(p.lat, p.lon)));
const rawUp = dedupe([...before, ...core, ...after]);
// The start and finish, measured along the raw line, then carried over to the smoothed one.
const startRaw = cumulative(dedupe([...before, core[0]])).at(-1)!;
const finishRaw = startRaw + cumulative(core).at(-1)!;

interface Line { x: number[]; z: number[]; y: number[]; len: number }

/** Smooth a road's centre line and resample it every DS m; heights from SRTM, smoothed and grade-limited. */
function buildLine(raw: V2[], sigma: number, ySigma: number, maxGrade: number, rMin: number): Line {
  const sm = resample(enforceMinRadius(smoothLine(raw, sigma), rMin), DS);
  const x = sm.map((p) => p[0]), z = sm.map((p) => p[1]);
  let y = sm.map((p) => demXZ(p[0], p[1]));
  y = gauss(y, ySigma / DS);
  y = limitGrade(y, maxGrade);
  y = gauss(y, 10 / DS);
  return { x, z, y, len: (sm.length - 1) * DS };
}

/**
 * No bend tighter than rMin (m): where the line turns tighter (a junction corner, the odd OSM kink), smooth it
 * locally until it doesn't. (The physics works in road coordinates, which need the radius to stay well over the
 * road's half width.)
 */
function enforceMinRadius(pts: V2[], rMin: number): V2[] {
  let p = resample(pts, 1);
  for (let iter = 0; iter < 400; iter++) {
    const n = p.length;
    const bad: number[] = [];
    for (let i = 2; i < n - 2; i++) {
      const h1 = Math.atan2(p[i][0] - p[i - 2][0], p[i][1] - p[i - 2][1]);
      const h2 = Math.atan2(p[i + 2][0] - p[i][0], p[i + 2][1] - p[i][1]);
      let dh = h2 - h1;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      const L = (dist(p[i], p[i - 2]) + dist(p[i + 2], p[i])) / 2;
      if (Math.abs(dh) / L > 1 / rMin) bad.push(i);
    }
    if (!bad.length) break;
    const mask = new Uint8Array(n);
    for (const i of bad) for (let j = Math.max(1, i - 12); j <= Math.min(n - 2, i + 12); j++) mask[j] = 1;
    const q = p.map((v) => [v[0], v[1]] as V2);
    for (let i = 1; i < n - 1; i++) if (mask[i]) q[i] = [(p[i - 1][0] + 2 * p[i][0] + p[i + 1][0]) / 4, (p[i - 1][1] + 2 * p[i][1] + p[i + 1][1]) / 4];
    p = iter % 10 === 9 ? resample(q, 1) : q;
  }
  return p;
}

/** No steeper than maxGrade: pull the profile in from both ends. */
function limitGrade(y: number[], g: number) {
  const out = y.slice();
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < out.length; i++) out[i] = Math.min(out[i - 1] + g * DS, Math.max(out[i - 1] - g * DS, out[i]));
    for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i + 1] + g * DS, Math.max(out[i + 1] - g * DS, out[i]));
  }
  return out;
}

const upLine = buildLine(rawUp, 5, 45, 0.15, 12);
const upPts: V2[] = upLine.x.map((x, i) => [x, upLine.z[i]]);
const upGrid = new PointGrid(upPts);
// Where the start and finish are on the smoothed line: the nearest point to each (searching near where they
// were on the raw line, as the road passes close to itself on the hairpins).
function sNear(p: V2, approx: number) {
  let bi = 0, bd = 1e9;
  for (let i = 0; i < upPts.length; i++) {
    if (Math.abs(i * DS - approx) > 400) continue;
    const d = dist(upPts[i], p);
    if (d < bd) { bd = d; bi = i; }
  }
  return r1(bi * DS);
}
const scaleS = upLine.len / cumulative(resample(rawUp, 1)).at(-1)!;
const START_S = sNear(toXZ(START.lat, START.lon), startRaw * scaleS), FINISH_S = sNear(toXZ(END.lat, END.lon), finishRaw * scaleS);

// Curvature, for the report.
function curvature(l: Line) {
  const h: number[] = [];
  for (let i = 0; i < l.x.length; i++) {
    const a = Math.max(0, i - 1), b = Math.min(l.x.length - 1, i + 1);
    h.push(Math.atan2(l.x[b] - l.x[a], l.z[b] - l.z[a]));
  }
  for (let i = 1; i < h.length; i++) { while (h[i] - h[i - 1] > Math.PI) h[i] -= 2 * Math.PI; while (h[i] - h[i - 1] < -Math.PI) h[i] += 2 * Math.PI; }
  const k = h.map((_, i) => (h[Math.min(h.length - 1, i + 1)] - h[Math.max(0, i - 1)]) / (2 * DS));
  return gauss(k, 1.5);
}

// ------------------------------------------------------------------ the downhill carriageway

const downSteps = down.routes[0].legs[0].steps;
const mergeStep = downSteps.find((st) => st.maneuver.type === 'merge' && /Karak/i.test(st.name));
const downLLAll = down.routes[0].geometry.coordinates.map(([lon, lat]) => ({ lat, lon }));
let cutAt = downLLAll.length;
if (mergeStep) {
  const [ml, mt] = mergeStep.maneuver.location;
  let bd = 1e9;
  downLLAll.forEach((p, i) => { const d = Math.hypot(p.lon - ml, p.lat - mt); if (d < bd) { bd = d; cutAt = i + 1; } });
}
const downRaw = dedupe(downLLAll.slice(0, cutAt).map((p) => toXZ(p.lat, p.lon)));
const downLine = buildLine(downRaw, 5, 45, 0.15, 10);
// Beside the race road the two carriageways sit level with each other.
{
  const y = downLine.y.map((yy, i) => {
    const n = upGrid.nearest(downLine.x[i], downLine.z[i], 45);
    if (n.i < 0) return yy;
    return yy + (upLine.y[n.i] - yy) * (1 - smoothstep(14, 45, n.d));
  });
  downLine.y = gauss(y, 8 / DS);
}

// ------------------------------------------------------------------ side roads

const HALF_UP = 4.6; // the race road's half width with its shoulders (matches route.ts)
const widthOf = (t: Record<string, string>) => {
  const hw = t.highway;
  const lanes = Number(t.lanes) || 0;
  if (hw === 'motorway') return Math.max(3, lanes || 3) * 3.6 + 1.5;
  if (hw === 'trunk' || hw === 'primary') return Math.max(2, lanes || 2) * 3.5 + 1;
  if (hw.endsWith('_link')) return Math.max(1, lanes || 1) * 3.6 + 1.2;
  if (hw === 'secondary') return 7.5;
  if (hw === 'tertiary') return 7;
  if (hw === 'service') return 4;
  return 5.5;
};
const downPts: V2[] = downLine.x.map((x, i) => [x, downLine.z[i]]);
const downGrid = new PointGrid(downPts);
const mainNear = (x: number, z: number, max: number) => {
  const a = upGrid.nearest(x, z, max), b = downGrid.nearest(x, z, max);
  if (a.i >= 0 && (b.i < 0 || a.d <= b.d)) return { d: a.d, y: upLine.y[a.i] };
  if (b.i >= 0) return { d: b.d, y: downLine.y[b.i] };
  return null;
};

/** Douglas-Peucker: drop points within tol (m) of the line between their neighbours (and within yTol in height). */
function simplify(p: number[][], tol: number, yTol: number): number[][] {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let bi = -1, bd = 0;
    const vx = p[b][0] - p[a][0], vz = p[b][1] - p[a][1], L2 = vx * vx + vz * vz || 1e-9;
    for (let i = a + 1; i < b; i++) {
      const t = Math.max(0, Math.min(1, ((p[i][0] - p[a][0]) * vx + (p[i][1] - p[a][1]) * vz) / L2));
      const dxz = Math.hypot(p[a][0] + vx * t - p[i][0], p[a][1] + vz * t - p[i][1]) / tol;
      const dy = Math.abs(p[a][2] + (p[b][2] - p[a][2]) * t - p[i][2]) / yTol;
      const d = Math.max(dxz, dy);
      if (d > bd) { bd = d; bi = i; }
    }
    if (bd > 1 && bi > 0) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

interface SideRoad { kind: string; w: number; x: number[]; z: number[]; y: number[]; name?: string }
const sideRoads: SideRoad[] = [];
for (const w of ROADS) {
  const t = w.tags!;
  const raw = dedupe(w.geometry!.map((p) => toXZ(p.lat, p.lon)));
  if (raw.length < 2 || cumulative(raw).at(-1)! < 8) continue;
  const pts = resample(raw, 2);
  // Part of the race road or the downhill carriageway: already drawn.
  const onMain = pts.filter((p) => { const m = mainNear(p[0], p[1], 6); return m && m.d < 4; }).length;
  if (onMain / pts.length > 0.5) continue;
  // Too far from the race to matter.
  if (pts.every((p) => upGrid.nearest(p[0], p[1], 900).i < 0)) continue;
  if (t.highway === 'service' && pts.every((p) => upGrid.nearest(p[0], p[1], 350).i < 0)) continue;
  const width = widthOf(t);
  const sm = resample(smoothLine(raw, 1.5), 2);
  let y = gauss(sm.map((p) => demXZ(p[0], p[1])), 12);
  // Where it joins a main road, meet it at its height.
  y = y.map((yy, i) => { const m = mainNear(sm[i][0], sm[i][1], 40); return m ? yy + (m.y - yy) * (1 - smoothstep(width / 2 + HALF_UP, 40, m.d)) : yy; });
  y = gauss(y, 3);
  // Split into the runs that are off the main roads (they start at the main road's edge).
  let run: number[] = [];
  const flush = () => {
    if (run.length >= 2) {
      const keep = simplify(run.map((i) => [sm[i][0], sm[i][1], y[i]]), 0.25, 0.3);
      sideRoads.push({ kind: t.highway, w: r1(width), x: keep.map((q) => r1(q[0])), z: keep.map((q) => r1(q[1])), y: keep.map((q) => r1(q[2])), name: t.name });
    }
    run = [];
  };
  sm.forEach((p, i) => {
    const m = mainNear(p[0], p[1], 20);
    if (m && m.d < HALF_UP + 0.3) flush(); else run.push(i);
  });
  flush();
}

// ------------------------------------------------------------------ buildings

/**
 * A footprint (x, z pairs), its height, and what OSM says it is (`kind`: the building tag, e.g. apartments, hotel,
 * roof for a canopy) plus any colours and roof shape it's tagged with. The game styles it from these.
 */
interface Building { pts: number[]; h: number; name?: string; kind?: string; levels?: number; colour?: string; roof?: string; roofColour?: string }
const buildings: Building[] = [];
const ringArea = (r: V2[]) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
for (const e of osm) {
  const t = e.tags;
  if (!t?.building) continue;
  // Not the outlines underground (the theme park's), nor the rides tagged as buildings. (height=0 is common at the
  // top and just means unknown.)
  if (Number(t.layer) < 0 || t.attraction) continue;
  const rings: V2[][] = [];
  if (e.type === 'way' && e.geometry) rings.push(e.geometry.map((p) => toXZ(p.lat, p.lon)));
  if (e.type === 'relation') for (const m of e.members ?? []) if (m.role === 'outer' && m.geometry) rings.push(m.geometry.map((p) => toXZ(p.lat, p.lon)));
  for (let ring of rings) {
    ring = dedupe(ring, 0.3);
    if (ring.length > 2 && dist(ring[0], ring[ring.length - 1]) < 0.5) ring.pop();
    if (ring.length < 3) continue;
    if (ring.every((p) => upGrid.nearest(p[0], p[1], 800).i < 0)) continue;
    // Anything built over the road (link bridges) would block it.
    if (ring.some((p) => { const m = mainNear(p[0], p[1], 8); return m && m.d < HALF_UP + 1; })) continue;
    let area = ringArea(ring);
    if (area < 0) { ring.reverse(); area = -area; }
    if (area < 12) continue;
    const levels = Number(t['building:levels']) || 0;
    const ht = parseFloat(t.height ?? '') || 0;
    const h = ht > 2 ? ht : levels > 0 ? levels * 3.3 + 1 : area < 150 ? 7 : area < 600 ? 11 : area < 3000 ? 18 : 30;
    const b: Building = { pts: ring.flatMap((p) => [r1(p[0]), r1(p[1])]), h: r1(h), name: t.name };
    if (t.building !== 'yes') b.kind = t.building;
    if (levels > 0) b.levels = levels;
    if (t['building:colour']) b.colour = t['building:colour'];
    if (t['roof:shape']) b.roof = t['roof:shape'];
    if (t['roof:colour']) b.roofColour = t['roof:colour'];
    // The same footprint twice (a building and a relation over it): keep the taller.
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    const twin = buildings.findIndex((o) => {
      const n = o.pts.length / 2;
      let ox = 0, oz = 0, oa = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        ox += o.pts[i * 2] / n; oz += o.pts[i * 2 + 1] / n;
        oa += o.pts[i * 2] * o.pts[j * 2 + 1] - o.pts[j * 2] * o.pts[i * 2 + 1];
      }
      return Math.hypot(ox - cx, oz - cz) < 3 && Math.abs(Math.abs(oa / 2) - area) < 0.03 * area;
    });
    if (twin >= 0) { if (buildings[twin].h < b.h) buildings[twin] = b; continue; }
    buildings.push(b);
  }
}

// ------------------------------------------------------------------ landmarks along the way

/** Arc length at sample i of the race road. */
const sOf = (i: number) => i * DS;
interface Landmark { name: string; kind: string; s: number; side: number; d: number; x: number; z: number }
const landmarks: Landmark[] = [];
const kUp = curvature(upLine);
for (const e of osm) {
  const t = e.tags;
  if (!t?.name) continue;
  let lat = e.lat, lon = e.lon;
  if (lat === undefined && e.geometry?.length) { lat = e.geometry.reduce((a, p) => a + p.lat, 0) / e.geometry.length; lon = e.geometry.reduce((a, p) => a + p.lon, 0) / e.geometry.length; }
  if (lat === undefined && e.members) {
    const g = e.members.flatMap((m) => m.geometry ?? []);
    if (g.length) { lat = g.reduce((a, p) => a + p.lat, 0) / g.length; lon = g.reduce((a, p) => a + p.lon, 0) / g.length; }
  }
  if (lat === undefined || lon === undefined) continue;
  const kind = t.place ? 'place' : t.natural === 'peak' ? 'peak' : t.amenity === 'place_of_worship' ? 'worship' : t.tourism ? 'tourism' : t.amenity ?? '';
  if (!['place', 'worship', 'tourism', 'peak', 'fuel', 'police'].includes(kind)) continue;
  const [x, z] = toXZ(lat, lon);
  const n = upGrid.nearest(x, z, kind === 'peak' ? 4000 : 600);
  if (n.i < 0) continue;
  // Which side of the road it's on (+ = left).
  const a = Math.max(0, n.i - 1), b = Math.min(upPts.length - 1, n.i + 1);
  const hx = upPts[b][0] - upPts[a][0], hz = upPts[b][1] - upPts[a][1];
  const side = Math.sign(hz * (x - upPts[n.i][0]) * -1 + hx * (z - upPts[n.i][1]) * -1) || 1;
  landmarks.push({ name: t.name, kind, s: sOf(n.i), side, d: Math.round(n.d), x: r1(x), z: r1(z) });
}
landmarks.sort((p, q) => p.s - q.s);

// The Gohtong Jaya roundabout: its centre and radius from the ring roads.
const ring = ROADS.filter((w) => w.tags!.junction === 'roundabout' || /Bulatan/i.test(w.tags!.name ?? ''))
  .map((w) => w.geometry!.map((p) => toXZ(p.lat, p.lon)))
  .filter((g) => g.some((p) => upGrid.nearest(p[0], p[1], 30).i >= 0));
let roundabout: { x: number; z: number; r: number } | null = null;
if (ring.length) {
  const all = ring.flat();
  const cx = all.reduce((a, p) => a + p[0], 0) / all.length, cz = all.reduce((a, p) => a + p[1], 0) / all.length;
  const r = all.reduce((a, p) => a + Math.hypot(p[0] - cx, p[1] - cz), 0) / all.length;
  roundabout = { x: r1(cx), z: r1(cz), r: r1(r) };
}

// ------------------------------------------------------------------ terrain grid

const allX = [...upLine.x, ...downLine.x], allZ = [...upLine.z, ...downLine.z];
const MARGIN = 3200;
const llA = toLL(Math.min(...allX) - MARGIN, Math.max(...allZ) + MARGIN); // south-west
const llB = toLL(Math.max(...allX) + MARGIN, Math.min(...allZ) - MARGIN); // north-east
const r0 = Math.floor((4 - llB.lat) * 3600), r1_ = Math.ceil((4 - llA.lat) * 3600);
const c0 = Math.floor((llA.lon - 101) * 3600), c1 = Math.ceil((llB.lon - 101) * 3600);
const nz = r1_ - r0 + 1, nx = c1 - c0 + 1;
let grid: number[] = [];
for (let r = r0; r <= r1_; r++) for (let c = c0; c <= c1; c++) grid.push(demCell(r, c));
// Fill any voids from their neighbours, then soften the radar speckle a little.
for (let pass = 0; pass < 20 && grid.some(Number.isNaN); pass++) {
  grid = grid.map((v, i) => {
    if (!Number.isNaN(v)) return v;
    const r = Math.floor(i / nx), c = i % nx;
    const n = [[r - 1, c], [r + 1, c], [r, c - 1], [r, c + 1]].filter(([a, b]) => a >= 0 && a < nz && b >= 0 && b < nx).map(([a, b]) => grid[a * nx + b]).filter((q) => !Number.isNaN(q));
    return n.length ? n.reduce((a, b) => a + b, 0) / n.length : NaN;
  });
}
const blurred = grid.map((v, i) => {
  const r = Math.floor(i / nx), c = i % nx;
  let acc = 0, w = 0;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
    const rr = r + a, cc = c + b;
    if (rr < 0 || rr >= nz || cc < 0 || cc >= nx) continue;
    const k = a === 0 && b === 0 ? 4 : a === 0 || b === 0 ? 2 : 1;
    acc += grid[rr * nx + cc] * k; w += k;
  }
  return acc / w;
});
const dm = new Int16Array(blurred.map((v) => Math.round(v * 10)));
const [tx0, tz0] = toXZ(4 - r0 / 3600, 101 + c0 / 3600);
const terrain = {
  x0: r2(tx0), z0: r2(tz0), dx: r2(KX / 3600), dz: r2(KZ / 3600), nx, nz,
  /** Heights in decimetres, row by row from the north edge, Int16 little-endian, base64. */
  data: Buffer.from(dm.buffer).toString('base64'),
};

// ------------------------------------------------------------------ write

/** A road line, compactly: the first point in cm, then each step as Int16 deltas in cm (x, z, y interleaved), base64. */
function encLine(l: Line) {
  const n = l.x.length;
  const cm = (v: number) => Math.round(v * 100);
  const d = new Int16Array((n - 1) * 3);
  for (let i = 1; i < n; i++) {
    d[(i - 1) * 3] = cm(l.x[i]) - cm(l.x[i - 1]);
    d[(i - 1) * 3 + 1] = cm(l.z[i]) - cm(l.z[i - 1]);
    d[(i - 1) * 3 + 2] = cm(l.y[i]) - cm(l.y[i - 1]);
  }
  return { n, first: [cm(l.x[0]), cm(l.z[0]), cm(l.y[0])], deltas: Buffer.from(d.buffer).toString('base64') };
}

const out = {
  source: 'Road and buildings © OpenStreetMap contributors (ODbL); elevation SRTM (NASA/USGS); route via OSRM',
  origin: START,
  end: END,
  ds: DS,
  startS: START_S,
  finishS: FINISH_S,
  up: encLine(upLine),
  down: encLine(downLine),
  roundabout,
  sideRoads,
  buildings,
  landmarks,
};
writeFileSync(OUT, JSON.stringify(out));
writeFileSync(OUT_TERRAIN, JSON.stringify(terrain));

// ------------------------------------------------------------------ report

const radius = kUp.map((k) => 1 / Math.max(1e-6, Math.abs(k)));
const inRace = (i: number) => sOf(i) >= START_S && sOf(i) <= FINISH_S;
const minR = Math.min(...radius.filter((_, i) => inRace(i)));
let corners = 0, tight = 0;
for (let i = 1; i < radius.length; i++) {
  if (!inRace(i)) continue;
  if (radius[i] < 60 && radius[i - 1] >= 60) corners++;
  if (radius[i] < 25 && radius[i - 1] >= 25) tight++;
}
const yS = upLine.y[Math.round(START_S / DS)], yF = upLine.y[Math.round(FINISH_S / DS)];
let climb = 0, drop = 0, maxG = 0;
for (let i = Math.round(START_S / DS) + 1; i <= Math.round(FINISH_S / DS); i++) {
  const d = upLine.y[i] - upLine.y[i - 1];
  if (d > 0) climb += d; else drop -= d;
  maxG = Math.max(maxG, Math.abs(d) / DS);
}
console.log(`race road: ${(upLine.len / 1000).toFixed(2)} km of line, start at s=${START_S}, finish at s=${FINISH_S} (race ${((FINISH_S - START_S) / 1000).toFixed(2)} km)`);
console.log(`  height ${yS.toFixed(0)} m -> ${yF.toFixed(0)} m, climbing ${climb.toFixed(0)} m and dropping ${drop.toFixed(0)} m; steepest ${(maxG * 100).toFixed(1)}%`);
console.log(`  bends under 60 m radius: ${corners}; hairpins under 25 m: ${tight}; tightest ${minR.toFixed(1)} m`);
console.log(`  finish point check: ${dist([upLine.x[Math.round(FINISH_S / DS)], upLine.z[Math.round(FINISH_S / DS)]], toXZ(END.lat, END.lon)).toFixed(1)} m from the given end`);
console.log(`downhill carriageway: ${(downLine.len / 1000).toFixed(2)} km`);
console.log(`side roads: ${sideRoads.length} runs; buildings: ${buildings.length}; landmarks: ${landmarks.length}; roundabout: ${JSON.stringify(roundabout)}`);
console.log(`terrain: ${nx} x ${nz} cells (${((nx * terrain.dx) / 1000).toFixed(1)} x ${((nz * terrain.dz) / 1000).toFixed(1)} km)`);
for (const l of landmarks) if (l.kind !== 'peak' || l.d < 1500) console.log(`  ${(l.s / 1000).toFixed(2)} km  ${l.kind.padEnd(8)} ${l.name} (${l.d} m ${l.side > 0 ? 'left' : 'right'})`);
