// Builds the Sepang International Circuit map from real data:
//
//   node scripts/build-sepang.ts
//
// Inputs (downloaded into data/, which is git-ignored; see the README for the commands):
//   data/sepang-osm/osm.json        OpenStreetMap: the circuit, its width, gravel, grass, walls, buildings,
//                                   roads and trees round it (Overpass, JSON, `out body geom`)
//   data/sepang-srtm/N02E101.hgt    SRTM 1-arc-second elevation tile (NASA, public domain)
//
// Outputs (committed):
//   src/route/sepang.json           the lap (centre line every ~2 m with heights and width), what's beside it on
//                                   each side (run-off, gravel, wall), kerbs, and the land features round it
//   src/route/sepang-terrain.json   the ground: a fine grid over the circuit and a coarse one out to the horizon
//
// Coordinates: local metres around the middle of the circuit, +X east, +Z south, +Y up (same as the game).
// The lap runs clockwise from the start line (s = 0), as raced.
//
// Map data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
// Elevation: SRTM (NASA / USGS), public domain.

import { readFileSync, writeFileSync } from 'node:fs';

const DATA = new URL('../data/', import.meta.url);
const OUT = new URL('../src/route/sepang.json', import.meta.url);
const OUT_TERRAIN = new URL('../src/route/sepang-terrain.json', import.meta.url);

const ORIGIN = { lat: 2.7607, lon: 101.7376 };
/** Target spacing of the centre-line samples (m); the exact one divides the lap evenly. */
const DS = 2;

const R_EARTH = 6371008.8;
const KX = (Math.PI / 180) * R_EARTH * Math.cos((ORIGIN.lat * Math.PI) / 180);
const KZ = (Math.PI / 180) * R_EARTH;
type V2 = [number, number];
const toXZ = (lat: number, lon: number): V2 => [(lon - ORIGIN.lon) * KX, -(lat - ORIGIN.lat) * KZ];
const toLL = (x: number, z: number) => ({ lat: ORIGIN.lat - z / KZ, lon: ORIGIN.lon + x / KX });
const r1 = (v: number) => Math.round(v * 10) / 10;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const smoothstep = (a: number, b: number, t: number) => { const u = clamp((t - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
const dist = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ------------------------------------------------------------------ OSM

interface LL { lat: number; lon: number }
interface OsmEl {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  geometry?: LL[];
  members?: { type: string; ref: number; role: string; geometry?: LL[] }[];
}
const osm = JSON.parse(readFileSync(new URL('sepang-osm/osm.json', DATA), 'utf8')).elements as OsmEl[];
const byId = new Map(osm.map((e) => [`${e.type}/${e.id}`, e]));
const wayXZ = (e: OsmEl) => (e.geometry ?? []).map((p) => toXZ(p.lat, p.lon));

/** A relation's member ways joined end to end into closed rings (by role). */
function ringsOf(e: OsmEl, role: 'outer' | 'inner'): V2[][] {
  if (e.type === 'way') return role === 'outer' ? [wayXZ(e)] : [];
  const parts = (e.members ?? []).filter((m) => m.type === 'way' && (m.role || 'outer') === role && m.geometry).map((m) => m.geometry!.map((p) => toXZ(p.lat, p.lon)));
  const rings: V2[][] = [];
  while (parts.length) {
    const ring = parts.pop()!;
    for (let guard = 0; guard < 500 && dist(ring[0], ring[ring.length - 1]) > 0.5; guard++) {
      const end = ring[ring.length - 1];
      let j = parts.findIndex((p) => dist(p[0], end) < 0.5);
      if (j >= 0) { ring.push(...parts.splice(j, 1)[0].slice(1)); continue; }
      j = parts.findIndex((p) => dist(p[p.length - 1], end) < 0.5);
      if (j >= 0) { ring.push(...parts.splice(j, 1)[0].reverse().slice(1)); continue; }
      break;
    }
    rings.push(ring);
  }
  return rings;
}

const ringArea = (r: V2[]) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
function inRing(r: V2[], x: number, z: number) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i], [xj, zj] = r[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
/** A polygon with holes, with a bounding box for quick rejection. */
interface Poly { outer: V2[][]; inner: V2[][]; box: [number, number, number, number]; e: OsmEl }
function polyOf(e: OsmEl): Poly | null {
  const outer = ringsOf(e, 'outer').filter((r) => r.length > 2), inner = ringsOf(e, 'inner').filter((r) => r.length > 2);
  if (!outer.length) return null;
  const all = outer.flat();
  return { outer, inner, box: [Math.min(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[0])), Math.max(...all.map((p) => p[1]))], e };
}
const inPoly = (p: Poly, x: number, z: number) =>
  x >= p.box[0] && x <= p.box[2] && z >= p.box[1] && z <= p.box[3] && p.outer.some((r) => inRing(r, x, z)) && !p.inner.some((r) => inRing(r, x, z));

const isClosed = (g: V2[]) => g.length > 3 && dist(g[0], g[g.length - 1]) < 0.5;

// ------------------------------------------------------------------ the lap

const circuit = byId.get('relation/284496')!;
const startNode = byId.get('node/1578189278')!;
const START = toXZ(startNode.lat!, startNode.lon!);
// OSM lists the circuit's ways against the direction they're raced in.
const lapWays = circuit.members!.filter((m) => m.type === 'way' && m.role === '').map((m) => byId.get(`way/${m.ref}`)!).reverse();
const raw: V2[] = [];
for (const w of lapWays) {
  const g = wayXZ(w);
  if (raw.length && dist(raw[raw.length - 1], g[0]) > 0.5) throw new Error(`the circuit has a gap before way ${w.id}`);
  for (const p of g) if (!raw.length || dist(raw[raw.length - 1], p) > 0.05) raw.push(p);
}
if (dist(raw[0], raw[raw.length - 1]) < 0.5) raw.pop();

/** A closed polyline re-sampled into n points, the first at the point of it nearest `from`. */
function resampleClosed(pts: V2[], step: number, from: V2): V2[] {
  const n = pts.length;
  let best = 1e9, bi = 0, bt = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const t = clamp(((from[0] - a[0]) * ex + (from[1] - a[1]) * ez) / (ex * ex + ez * ez || 1), 0, 1);
    const d = Math.hypot(a[0] + ex * t - from[0], a[1] + ez * t - from[1]);
    if (d < best) { best = d; bi = i; bt = t; }
  }
  const a = pts[bi], b = pts[(bi + 1) % n];
  const seq: V2[] = [[a[0] + (b[0] - a[0]) * bt, a[1] + (b[1] - a[1]) * bt]];
  for (let k = 1; k <= n; k++) seq.push(pts[(bi + k) % n]);
  seq.push(seq[0]);
  const cum = [0];
  for (let i = 1; i < seq.length; i++) cum.push(cum[i - 1] + dist(seq[i], seq[i - 1]));
  const len = cum[cum.length - 1];
  const count = Math.round(len / step);
  const out: V2[] = [];
  for (let q = 0, j = 0; q < count; q++) {
    const L = (q * len) / count;
    while (cum[j + 1] < L) j++;
    const t = (L - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    out.push([seq[j][0] + (seq[j + 1][0] - seq[j][0]) * t, seq[j][1] + (seq[j + 1][1] - seq[j][1]) * t]);
  }
  return out;
}

/** Gaussian smoothing round a loop (sigma in samples). */
function gaussLoop(a: ArrayLike<number>, sigma: number): number[] {
  const n = a.length, h = Math.ceil(sigma * 3);
  const k: number[] = [];
  let sum = 0;
  for (let i = -h; i <= h; i++) { const w = Math.exp(-0.5 * (i / sigma) ** 2); k.push(w); sum += w; }
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let j = -h; j <= h; j++) acc += a[(((i + j) % n) + n) % n] * k[j + h];
    out[i] = acc / sum;
  }
  return out;
}

// A metre-fine line, lightly smoothed (OSM's nodes make small kinks), then every ~2 m from the start line.
const fine = resampleClosed(raw, 1, START);
const sx = gaussLoop(fine.map((p) => p[0]), 2.5), sz = gaussLoop(fine.map((p) => p[1]), 2.5);
const line = resampleClosed(sx.map((x, i) => [x, sz[i]] as V2), DS, START);
const N = line.length;
let lapLen = 0;
for (let i = 0; i < N; i++) lapLen += dist(line[i], line[(i + 1) % N]);
const ds = lapLen / N;
const at = <T>(a: T[], i: number) => a[((i % N) + N) % N];

/** Heading and curvature (+ = bending left) round the loop, the same way the game works them out. */
const heading = line.map((_, i) => { const a = at(line, i - 1), b = at(line, i + 1); return Math.atan2(b[0] - a[0], b[1] - a[1]); });
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const curvature = gaussLoop(heading.map((_, i) => wrap(at(heading, i + 1) - at(heading, i - 1)) / (2 * ds)), 1.5);
const left = heading.map((h) => [Math.cos(h), -Math.sin(h)] as V2);

// A grid of the line's samples, for finding the lap near a point.
const CELL = 20;
const grid = new Map<string, number[]>();
line.forEach((p, i) => {
  const k = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`;
  let l = grid.get(k);
  if (!l) grid.set(k, (l = []));
  l.push(i);
});
/** The samples of the lap within r m of (x, z): [index, distance]. */
function near(x: number, z: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  const n = Math.ceil(r / CELL), cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
    for (const i of grid.get(`${cx + a},${cz + b}`) ?? []) {
      const d = Math.hypot(line[i][0] - x, line[i][1] - z);
      if (d <= r) out.push([i, d]);
    }
  }
  return out;
}
const nearest = (x: number, z: number, r: number) => near(x, z, r).reduce<[number, number]>((best, c) => (c[1] < best[1] ? c : best), [-1, Infinity]);
const loopGap = (i: number, j: number) => { const d = Math.abs(i - j); return Math.min(d, N - d) * ds; };

// ------------------------------------------------------------------ the track's width, from its outline in OSM

const trackArea = polyOf(byId.get('relation/21393969')!)!;
const trackEdges: [V2, V2][] = [...trackArea.outer, ...trackArea.inner].flatMap((r) => r.map((p, i) => [p, r[(i + 1) % r.length]] as [V2, V2]));
/** Distance along the ray from p in direction d to the segment a-b (or Infinity). */
function rayHit(p: V2, d: V2, a: V2, b: V2) {
  const ex = b[0] - a[0], ez = b[1] - a[1];
  const den = d[0] * ez - d[1] * ex;
  if (Math.abs(den) < 1e-9) return Infinity;
  const t = ((a[0] - p[0]) * ez - (a[1] - p[1]) * ex) / den;
  const u = ((a[0] - p[0]) * d[1] - (a[1] - p[1]) * d[0]) / den;
  return t > 0 && u >= 0 && u <= 1 ? t : Infinity;
}
function halfWidths(side: 1 | -1) {
  const w = line.map((p, i) => {
    const d: V2 = [left[i][0] * side, left[i][1] * side];
    let best = Infinity;
    for (const [a, b] of trackEdges) {
      if (Math.min(a[0], b[0]) > p[0] + 30 || Math.max(a[0], b[0]) < p[0] - 30 || Math.min(a[1], b[1]) > p[1] + 30 || Math.max(a[1], b[1]) < p[1] - 30) continue;
      best = Math.min(best, rayHit(p, d, a, b));
    }
    return best > 13 ? NaN : best;
  });
  // Where the pit lane or another layout joins, the outline swells: take the middle of the neighbourhood.
  const med = w.map((_, i) => {
    const s: number[] = [];
    for (let j = -12; j <= 12; j++) { const v = at(w, i + j); if (Number.isFinite(v)) s.push(v); }
    s.sort((a, b) => a - b);
    return s.length ? s[s.length >> 1] : 7.5;
  });
  return gaussLoop(med, 4).map((v) => clamp(v, 6, 9.5));
}
const widthL = halfWidths(1), widthR = halfWidths(-1);

// ------------------------------------------------------------------ the racing line

// Where the quickest way round goes: as little curving as the width allows (in from the outside, clip the
// inside, out wide again). The rivals follow it, and the rubber on the asphalt is painted along it. It's a
// box-constrained minimum-curvature line: every point moves across to even out the second differences,
// first on a coarse version of the lap (long straights and sweeps settle quickly there), then finer.
/** The line keeps this far from the track's edge (a car's half width and a little, for a wheel on the kerb). */
const MARGIN = 1.1;
function racingLine() {
  const off = new Float64Array(N);
  for (const [step, rounds] of [[16, 4000], [8, 3000], [4, 2000], [2, 1000], [1, 500]] as const) {
    const M = Math.round(N / step);
    const idx = Array.from({ length: M }, (_, k) => Math.round((k * N) / M) % N);
    const narrowest = (w: number[], i: number) => { let v = Infinity; for (let j = -step; j <= step; j++) v = Math.min(v, at(w, i + j)); return v - MARGIN; };
    const lo = idx.map((i) => -narrowest(widthR, i)), hi = idx.map((i) => narrowest(widthL, i));
    const x = idx.map((i, k) => clamp(off[i], lo[k], hi[k]));
    const px = new Float64Array(M), pz = new Float64Array(M);
    const put = (k: number) => { const i = idx[k]; px[k] = line[i][0] + left[i][0] * x[k]; pz[k] = line[i][1] + left[i][1] * x[k]; };
    for (let k = 0; k < M; k++) put(k);
    const wrapM = (k: number) => ((k % M) + M) % M;
    // Each second difference counts by 1/h³ (h the spacing there), so it's curvature² per metre: otherwise the
    // points bunched up on the inside of a hairpin would make hugging it look cheap.
    const w = new Float64Array(M);
    for (let it = 0; it < rounds; it++) {
      if (it % 4 === 0) for (let k = 0; k < M; k++) {
        const b = wrapM(k - 1), c = wrapM(k + 1);
        const h = (Math.hypot(px[k] - px[b], pz[k] - pz[b]) + Math.hypot(px[c] - px[k], pz[c] - pz[k])) / 2;
        w[k] = 1 / h ** 3;
      }
      for (let k = 0; k < M; k++) {
        const a = wrapM(k - 2), b = wrapM(k - 1), c = wrapM(k + 1), d = wrapM(k + 2);
        const gx = w[b] * (px[a] - 2 * px[b] + px[k]) - 2 * w[k] * (px[b] - 2 * px[k] + px[c]) + w[c] * (px[k] - 2 * px[c] + px[d]);
        const gz = w[b] * (pz[a] - 2 * pz[b] + pz[k]) - 2 * w[k] * (pz[b] - 2 * pz[k] + pz[c]) + w[c] * (pz[k] - 2 * pz[c] + pz[d]);
        const i = idx[k];
        x[k] = clamp(x[k] - (1.3 * (left[i][0] * gx + left[i][1] * gz)) / (w[b] + 4 * w[k] + w[c]), lo[k], hi[k]);
        put(k);
      }
    }
    // Back onto every sample (straight between the points worked out).
    for (let k = 0; k < M; k++) {
      const i0 = idx[k], i1 = k + 1 < M ? idx[k + 1] : idx[0] + N;
      for (let i = i0; i < i1; i++) off[i % N] = x[k] + (x[wrapM(k + 1)] - x[k]) * ((i - i0) / (i1 - i0));
    }
  }
  return gaussLoop(off, 1.5);
}
const ideal = racingLine();

/** The corners as they're numbered at the circuit: metres round the lap to each apex (checked against the curvature). */
const CORNERS = [626, 780, 1000, 1594, 1960, 2210, 2578, 2687, 3175, 3289, 3521, 3865, 3997, 4235, 5155];

// ------------------------------------------------------------------ what's on the ground

const tag = (e: OsmEl) => e.tags ?? {};
const polys = osm.filter((e) => e.type !== 'node' && e.tags).map(polyOf).filter((p): p is Poly => !!p && (p.e.type === 'relation' || isClosed(wayXZ(p.e))));
const gravel = polys.filter((p) => tag(p.e).natural === 'shingle' || tag(p.e).surface === 'gravel' || tag(p.e).natural === 'sand');
const paved = polys.filter((p) => tag(p.e).amenity === 'parking' || tag(p.e).surface === 'asphalt' || tag(p.e).surface === 'paved' || tag(p.e)['area:highway'] === 'service');
const buildings = polys.filter((p) => tag(p.e).building);
const barrierWays = osm.filter((e) => e.type === 'way' && /^(wall|fence|guard_rail)$/.test(tag(e).barrier ?? '')).map((e) => ({ kind: tag(e).barrier!, pts: wayXZ(e) }));

// ------------------------------------------------------------------ elevation (SRTM)

const HGT = readFileSync(new URL('sepang-srtm/N02E101.hgt', DATA));
const HN = 3601;
const demCell = (r: number, c: number) => {
  const v = HGT.readInt16BE((clamp(r, 0, HN - 1) * HN + clamp(c, 0, HN - 1)) * 2);
  return v === -32768 ? NaN : v;
};

// The posts of the tile round the circuit. The satellite's radar saw the grandstand roofs and the big
// buildings, not the ground under them: posts on or near them are dropped and filled in from around.
const BOX = 2800;
const a0 = toLL(-BOX, BOX), a1 = toLL(BOX, -BOX);
const r0 = Math.floor((3 - a1.lat) * 3600), r1_ = Math.ceil((3 - a0.lat) * 3600);
const c0 = Math.floor((a0.lon - 101) * 3600), c1 = Math.ceil((a1.lon - 101) * 3600);
const gNX = c1 - c0 + 1, gNZ = r1_ - r0 + 1;
const dem = new Float64Array(gNX * gNZ);
const masked = new Uint8Array(gNX * gNZ);
const postXZ = (r: number, c: number) => toXZ(3 - r / 3600, 101 + c / 3600);
const roofed = buildings.filter((p) => tag(p.e).building === 'grandstand' || Math.abs(ringArea(p.outer[0])) > 600);
for (let r = r0; r <= r1_; r++) {
  for (let c = c0; c <= c1; c++) {
    const i = (r - r0) * gNX + (c - c0);
    dem[i] = demCell(r, c);
    const [x, z] = postXZ(r, c);
    const off = [[0, 0], [18, 0], [-18, 0], [0, 18], [0, -18]];
    if (Number.isNaN(dem[i]) || roofed.some((p) => off.some(([dx, dz]) => inPoly(p, x + dx, z + dz)))) masked[i] = 1;
  }
}
{
  // Fill the dropped posts from their neighbours, round and round until it settles.
  const ok = dem.filter((v, i) => !masked[i] && Number.isFinite(v));
  const mean = ok.reduce((a, b) => a + b, 0) / ok.length;
  for (let i = 0; i < dem.length; i++) if (masked[i]) dem[i] = mean;
  for (let it = 0; it < 400; it++) {
    for (let r = 0; r < gNZ; r++) for (let c = 0; c < gNX; c++) {
      const i = r * gNX + c;
      if (!masked[i]) continue;
      dem[i] = (dem[r > 0 ? i - gNX : i] + dem[r < gNZ - 1 ? i + gNX : i] + dem[c > 0 ? i - 1 : i] + dem[c < gNX - 1 ? i + 1 : i]) / 4;
    }
  }
}
/** Blur the grid (the radar's speckle; the circuit is graded smooth). */
function blurGrid(src: Float64Array, sigma: number) {
  const h = Math.ceil(sigma * 3);
  const k: number[] = [];
  let sum = 0;
  for (let i = -h; i <= h; i++) { const w = Math.exp(-0.5 * (i / sigma) ** 2); k.push(w); sum += w; }
  const tmp = new Float64Array(src.length), out = new Float64Array(src.length);
  for (let r = 0; r < gNZ; r++) for (let c = 0; c < gNX; c++) {
    let a = 0;
    for (let j = -h; j <= h; j++) a += src[r * gNX + clamp(c + j, 0, gNX - 1)] * k[j + h];
    tmp[r * gNX + c] = a / sum;
  }
  for (let r = 0; r < gNZ; r++) for (let c = 0; c < gNX; c++) {
    let a = 0;
    for (let j = -h; j <= h; j++) a += tmp[clamp(r + j, 0, gNZ - 1) * gNX + c] * k[j + h];
    out[r * gNX + c] = a / sum;
  }
  return out;
}
const smoothDem = blurGrid(dem, 1.3);
/** The smoothed ground height at (x, z), bilinear between the posts. */
function demAt(x: number, z: number) {
  const ll = toLL(x, z);
  const fr = clamp((3 - ll.lat) * 3600 - r0, 0, gNZ - 1.001), fc = clamp((ll.lon - 101) * 3600 - c0, 0, gNX - 1.001);
  const r = Math.floor(fr), c = Math.floor(fc), tr = fr - r, tc = fc - c;
  const q = (rr: number, cc: number) => smoothDem[rr * gNX + cc];
  return (q(r, c) * (1 - tc) + q(r, c + 1) * tc) * (1 - tr) + (q(r + 1, c) * (1 - tc) + q(r + 1, c + 1) * tc) * tr;
}

/** No steeper than g round the loop: pull the profile in from both ways round. */
function limitGradeLoop(y: number[], g: number) {
  const out = y.slice(), step = g * ds;
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 1; i <= 2 * N; i++) { const a = at(out, i - 1); out[i % N] = clamp(out[i % N], a - step, a + step); }
    for (let i = 2 * N - 2; i >= 0; i--) { const b = at(out, i + 1); out[i % N] = clamp(out[i % N], b - step, b + step); }
  }
  return out;
}
let height = line.map((p) => demAt(p[0], p[1]));
height = gaussLoop(height, 35 / ds);
height = limitGradeLoop(height, 0.05);
height = gaussLoop(height, 12 / ds);

// ------------------------------------------------------------------ surveyed by eye

// What OSM doesn't map, read off Google satellite imagery (2026) and Street View (2013), then checked against the
// lap built here. `s` is metres round the lap from the start line.

/** Paved run-off beyond the edge: side 1 = left, -1 = right; width in m; a painted green strip against the kerb. */
const RUNOFF: { from: number; to: number; side: 1 | -1; width: number; col: 'grey' | 'blue' | 'teal' | 'dark'; green?: boolean; taper?: boolean }[] = [
  { from: 608, to: 722, side: 1, width: 11, col: 'blue' }, // T1
  { from: 1595, to: 1705, side: 1, width: 15, col: 'grey' }, // T4
  { from: 1850, to: 2095, side: -1, width: 12, col: 'grey', green: true }, // T5
  { from: 2570, to: 2855, side: 1, width: 13, col: 'grey', green: true }, // T7/T8
  { from: 3878, to: 4048, side: -1, width: 24, col: 'dark', green: true, taper: true }, // T12
  { from: 4040, to: 4200, side: 1, width: 12, col: 'teal', green: true }, // T14
];

/** What spans the track. */
const GANTRIES = [
  { s: 38, kind: 'start' }, // the start lights under a long banner
  { s: 1283, kind: 'bridge' },
  { s: 1725, kind: 'truss' },
  { s: 2995, kind: 'bridge' },
  { s: 4395, kind: 'banner' },
  { s: 4762, kind: 'lights' },
];

/** Paint on the ground: the Jalur Gemilang beside the K1 stand, and the brick-red mall between T1 and the stands. */
const PAINT: { c: string; p: V2[] }[] = [
  { c: '#f4f1ea', p: [[-596, -143], [-580, -138], [-567, -131], [-557, -124], [-541, -113], [-541, -108], [-557, -117], [-566, -119], [-575, -127], [-597, -140]] },
  { c: '#2a3570', p: [[-558, -123], [-541.5, -112], [-542, -102], [-548, -93], [-561, -114]] },
  { c: '#6fa8c4', p: [[-555, -102], [-542.5, -98], [-553, -77], [-559.5, -85]] },
  { c: '#6fa8c4', p: [[-562, -113], [-558, -106], [-571, -84], [-583, -62], [-586, -61], [-575, -88]] },
  { c: '#a8604e', p: [[-555, 79], [-242, 56], [-232, 127], [-489, 147], [-522, 170], [-548, 185], [-556, 170]] },
  // The big grey crosses painted over the mall.
  ...[-492, -431, -367, -306, -262].flatMap((x) => [1, -1].map((way): { c: string; p: V2[] } => {
    const top = (at: number) => 79 - (at + 555) * 0.0735, foot = (at: number) => 147 - (at + 489) * 0.078;
    const x0 = x - 27 * way, x1 = x + 27 * way;
    return { c: '#908a84', p: [[x0 - 1.4, top(x0) + 1], [x0 + 1.4, top(x0) + 1], [x1 + 1.4, foot(x1) - 1], [x1 - 1.4, foot(x1) - 1]] };
  })),
];
/** Painted rings on the mall: centre and radius. */
const RINGS: [number, number, number][] = [[-335, 101, 15], [-393, 108, 11], [-510, 125, 8]];
/** The flag's star and crescent: centre x, z and radius. */
const FLAG_STAR: [number, number, number] = [-550.5, -111.4, 4.6];
const FLAG_MOON: [number, number, number] = [-547.5, -107.3, 5.8];

/** The grass banks you see from the track in Street View (all on the left), rising from behind the fence: the lap
 *  stretch, how high, how wide on top (m), and what grows along the crest. The elevation data is too coarse for them. */
const BANKS: { from: number; to: number; top: number; flat: number; trees: 'row' | 'hedge' | '' }[] = [
  { from: 240, to: 560, top: 4, flat: 2, trees: 'hedge' }, // the hedge along the mall, pit straight side
  { from: 905, to: 1110, top: 8, flat: 12, trees: 'row' }, // K2 hillstand
  { from: 1360, to: 1500, top: 4, flat: 4, trees: 'hedge' },
  { from: 1500, to: 2170, top: 11, flat: 10, trees: 'row' }, // G1-G3 hillstands
  { from: 2560, to: 2840, top: 8, flat: 10, trees: 'row' }, // E and D
  { from: 2840, to: 3000, top: 13, flat: 14, trees: '' }, // C3, under its roof
  { from: 2935, to: 3560, top: 11, flat: 85, trees: 'row' }, // C2, with the long roof 90 m out
  { from: 3788, to: 4228, top: 6, flat: 10, trees: 'row' }, // B
  { from: 4240, to: 4440, top: 5, flat: 3, trees: 'hedge' }, // the hedge along the mall, back straight side
];
const BANK_RISE = 0.45;

// ------------------------------------------------------------------ beside the track: run-off, gravel, walls

/** Per sample and side (metres beyond the track's edge): paved run-off out to `paved`, gravel g0..g1, the wall. */
interface Side { paved: number[]; g0: number[]; g1: number[]; wall: number[]; wallKind: string[]; col: number[] }
const stepLen = 0.5, REACH = 48;
const RUNOFF_COL: Record<string, number> = { grey: 1, blue: 2, teal: 3, dark: 4 };

/** The nearest barrier or building along the ray from the track's edge: [distance, kind]. */
function barrierAt(p: V2, d: V2): [number, string] {
  let best = REACH, kind = '';
  const q: V2 = [p[0] + d[0] * REACH, p[1] + d[1] * REACH];
  const x0 = Math.min(p[0], q[0]), x1 = Math.max(p[0], q[0]), z0 = Math.min(p[1], q[1]), z1 = Math.max(p[1], q[1]);
  const test = (pts: V2[], k: string) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      if (Math.min(a[0], b[0]) > x1 || Math.max(a[0], b[0]) < x0 || Math.min(a[1], b[1]) > z1 || Math.max(a[1], b[1]) < z0) continue;
      const t = rayHit(p, d, a, b);
      if (t < best) { best = t; kind = k; }
    }
  };
  for (const w of barrierWays) test(w.pts, w.kind);
  for (const b of buildings) {
    if (b.box[0] > x1 || b.box[2] < x0 || b.box[1] > z1 || b.box[3] < z0) continue;
    for (const r of b.outer) test([...r, r[0]], 'wall');
  }
  return [best, kind];
}

/** How far out the ground is still this bit of track's: up to half way to another part of the lap. */
function ownGround(i: number, d: V2, edge: number) {
  for (let o = 1; o <= REACH; o += 0.5) {
    const x = line[i][0] + d[0] * (edge + o), z = line[i][1] + d[1] * (edge + o);
    for (const [j, dd] of near(x, z, o + 12)) {
      if (loopGap(i, j) > 90 && dd - Math.max(widthL[j], widthR[j]) < o + 0.5) return o;
    }
  }
  return REACH;
}

/** The tightest bend towards this side near sample i (its radius from the centre line). */
function insideRadius(i: number, side: 1 | -1) {
  let k = 0;
  for (let j = -15; j <= 15; j++) k = Math.max(k, at(curvature, i + j) * side);
  return k > 1e-4 ? 1 / k : 1e4;
}

function sideOf(side: 1 | -1): Side {
  const out: Side = { paved: [], g0: [], g1: [], wall: [], wallKind: [], col: [] };
  const width = side > 0 ? widthL : widthR;
  for (let i = 0; i < N; i++) {
    const d: V2 = [left[i][0] * side, left[i][1] * side];
    const e = width[i];
    const edge: V2 = [line[i][0] + d[0] * e, line[i][1] + d[1] * e];
    const [bar, kind] = barrierAt(edge, d);
    // What's underfoot, going out.
    let pv = 0, g0 = -1, g1 = -1, lastPaved = true;
    for (let o = stepLen; o < Math.min(bar, REACH); o += stepLen) {
      const x = edge[0] + d[0] * o, z = edge[1] + d[1] * o;
      const isG = gravel.some((p) => inPoly(p, x, z));
      if (isG) { if (g0 < 0) g0 = o; g1 = o; lastPaved = false; continue; }
      if (lastPaved && paved.some((p) => inPoly(p, x, z))) pv = o; else lastPaved = false;
    }
    // The wall: the barrier that's there, or a rail set back a sensible way (further on the outside of a bend,
    // beyond any gravel), and never out across another part of the lap or round the inside of a hairpin.
    let outer = 0;
    for (let j = -25; j <= 25; j++) outer = Math.max(outer, -at(curvature, i + j) * side);
    let wall = bar < REACH ? bar - 0.4 : outer > 1 / 150 ? 30 : 13;
    if (bar >= REACH && g1 > 0) wall = Math.max(wall, g1 + 3);
    wall = Math.min(wall, ownGround(i, d, e) - 0.5, insideRadius(i, side) * 0.78 - e);
    out.paved.push(pv);
    out.g0.push(g0 < 0 ? 0 : g0);
    out.g1.push(g0 < 0 ? 0 : g1);
    out.wall.push(Math.max(1.6, wall));
    out.wallKind.push(bar < REACH ? kind : 'guard_rail');
  }
  // Walls run smoothly along the track (no teeth), erring on the near side.
  const nearSide = out.wall.map((_, i) => { let m = Infinity; for (let j = -3; j <= 3; j++) m = Math.min(m, at(out.wall, i + j)); return m; });
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i <= 2 * N; i++) nearSide[i % N] = Math.min(nearSide[i % N], at(nearSide, i - 1) + 0.8);
    for (let i = 2 * N - 2; i >= 0; i--) nearSide[i % N] = Math.min(nearSide[i % N], at(nearSide, i + 1) + 0.8);
  }
  out.wall = gaussLoop(nearSide, 2).map((v, i) => Math.min(v, nearSide[i] + 0.6));
  // The surveyed run-off: asphalt first, any gravel beyond it, all inside the wall.
  for (let i = 0; i < N; i++) {
    const s = i * ds;
    const run = RUNOFF.find((r) => r.side === side && s >= r.from && s <= r.to);
    let col = out.paved[i] > 0 ? RUNOFF_COL.grey : 0, pv = out.paved[i];
    if (run) {
      // Ends ease in and out over 12 m (a triangle of asphalt where it says taper).
      const ease = run.taper
        ? Math.min(1, (s - run.from) / (0.4 * (run.to - run.from)), (run.to - s) / (0.4 * (run.to - run.from)))
        : Math.min(1, (s - run.from) / 12, (run.to - s) / 12);
      pv = Math.max(run.width * clamp(ease, 0, 1), pv);
      col = RUNOFF_COL[run.col] | (run.green ? 8 : 0);
      // Make sure there's room for it before the wall.
      out.wall[i] = Math.max(out.wall[i], Math.min(pv + 4, REACH, ownGround(i, [left[i][0] * side, left[i][1] * side], width[i]) - 0.5));
    }
    pv = Math.min(pv, out.wall[i] - 0.5);
    out.paved[i] = Math.max(0, pv);
    out.col.push(col);
    if (out.g1[i] > 0) {
      out.g0[i] = Math.max(out.g0[i], out.paved[i] + (out.paved[i] > 0 ? 0.3 : 0));
      out.g1[i] = Math.min(out.g1[i], out.wall[i] - 0.3);
      if (out.g1[i] <= out.g0[i]) out.g0[i] = out.g1[i] = 0;
    }
  }
  return out;
}
const sideL = sideOf(1), sideR = sideOf(-1);

// ------------------------------------------------------------------ kerbs

/** Per sample bits: 1 kerb on the left, 2 kerb on the right, 4 green paint behind the left one, 8 behind the right. */
const kerbs = new Uint8Array(N);
{
  const bend = curvature.map((k) => (Math.abs(k) > 1 / 260 ? Math.sign(k) : 0));
  // The corners as runs of one direction of bend (short gaps joined).
  const runs: { a: number; b: number; dir: number }[] = [];
  for (let i = 0; i < N; i++) {
    if (!bend[i]) continue;
    const last = runs[runs.length - 1];
    if (last && last.dir === bend[i] && i - last.b <= 12) last.b = i;
    else runs.push({ a: i, b: i, dir: bend[i] });
  }
  const mark = (from: number, to: number, bit: number) => { for (let i = from; i <= to; i++) kerbs[((i % N) + N) % N] |= bit; };
  for (const r of runs) {
    if (r.b - r.a < 6) continue;
    const inside = r.dir > 0 ? 1 : 2, outside = r.dir > 0 ? 2 : 1;
    let kMax = 0;
    for (let i = r.a; i <= r.b; i++) kMax = Math.max(kMax, Math.abs(curvature[i]));
    // The inside, through the middle of the corner; the outside, where you run out to on the way out.
    mark(r.a - 4, r.b + 4, inside);
    mark(r.b - 4, r.b + Math.round(60 / ds), outside);
    mark(r.b - 4, r.b + Math.round(60 / ds), outside * 4);
    // Approaching the tight ones, on the outside too.
    if (kMax > 1 / 60) mark(r.a - Math.round(35 / ds), r.a, outside);
  }
}

// ------------------------------------------------------------------ the land features round the circuit

const dm = (v: number) => Math.round(v * 10);
const flat = (r: V2[]) => r.flatMap(([x, z]) => [dm(x), dm(z)]);
const centreOf = (r: V2[]): V2 => [r.reduce((a, p) => a + p[0], 0) / r.length, r.reduce((a, p) => a + p[1], 0) / r.length];
const nearLap = (r: V2[], d: number) => r.some((p) => nearest(p[0], p[1], d)[0] >= 0) || near(...centreOf(r), d).length > 0;

/** Ground polygons: k = what (grass, gravel, paved, water, wood, orchard, hill = a hillstand's grass bank). */
interface Area { k: string; o: number[][]; i?: number[][]; name?: string }
const areas: Area[] = [];
for (const p of polys) {
  const t = tag(p.e);
  let k = '';
  if (t['area:highway'] === 'raceway') continue;
  if (t.name?.includes('Hillstand')) k = 'hill';
  else if (t.natural === 'shingle' || t.surface === 'gravel' || t.natural === 'sand') k = 'gravel';
  else if (t.natural === 'water' || t.water || t.landuse === 'reservoir') k = 'water';
  else if (t.building) continue;
  else if (t.amenity === 'parking' || t.surface === 'asphalt' || t.surface === 'paved' || t['area:highway'] === 'service') k = 'paved';
  else if (t.surface === 'unpaved' || t.surface === 'dirt' || t.landuse === 'construction') k = 'dirt';
  else if (t.landuse === 'grass' || t.natural === 'grassland' || t.leisure === 'garden' || t.leisure === 'pitch') k = 'grass';
  else if (t.natural === 'wood' || t.natural === 'scrub' || t.landuse === 'forest') k = 'wood';
  else if (t.landuse === 'orchard') k = 'orchard';
  else continue;
  if (!p.outer.some((r) => nearLap(r, 2400))) continue;
  const a: Area = { k, o: p.outer.map(flat) };
  if (p.inner.length) a.i = p.inner.map(flat);
  if (t.name) a.name = t.name;
  areas.push(a);
}

/** Ways drawn as strips: roads, paths, drains, streams, the other little circuits. */
interface Way { k: string; w: number; p: number[] }
const ways: Way[] = [];
const onLap = (pts: V2[]) => pts.filter((p) => { const [i, d] = nearest(p[0], p[1], 12); return i >= 0 && d < Math.max(widthL[i], widthR[i]); }).length / pts.length;
for (const e of osm) {
  if (e.type !== 'way' || !e.geometry) continue;
  const t = tag(e);
  const pts = wayXZ(e);
  if (pts.length < 2 || !nearLap(pts, 2400)) continue;
  let k = '', w = 0;
  if (t.highway === 'raceway') { if (lapWays.includes(e) || onLap(pts) > 0.6) continue; k = t.sport === 'karting' ? 'kart' : 'circuit'; w = t.sport === 'karting' ? 8 : 11; if (t.name === 'Pit Lane') continue; }
  else if (t.highway === 'primary' || t.highway === 'secondary') { k = 'road'; w = 10; }
  else if (t.highway === 'tertiary' || t.highway === 'secondary_link' || t.highway === 'primary_link') { k = 'road'; w = 7.5; }
  else if (t.highway === 'residential') { k = 'road'; w = 6.5; }
  else if (t.highway === 'service' && t.area !== 'yes') { k = 'service'; w = 5; }
  else if (t.highway === 'track') { k = 'track'; w = 3.5; }
  else if (t.highway === 'footway' || t.highway === 'path' || t.highway === 'pedestrian') { k = 'path'; w = 2.2; }
  else if (t.waterway === 'river') { k = 'water'; w = 9; }
  else if (t.waterway === 'stream') { k = 'water'; w = 3; }
  else if (t.waterway === 'drain' || t.waterway === 'ditch') { k = 'drain'; w = 1.6; }
  else continue;
  ways.push({ k, w, p: flat(pts) });
}

/** The pit lane, its two ways end to end. */
const pit: V2[] = [];
for (const m of circuit.members!.filter((x) => x.role === 'pit_lane')) {
  let g = wayXZ(byId.get(`way/${m.ref}`)!);
  if (pit.length && dist(pit[pit.length - 1], g[g.length - 1]) < dist(pit[pit.length - 1], g[0])) g = g.reverse();
  for (const p of g) if (!pit.length || dist(pit[pit.length - 1], p) > 0.1) pit.push(p);
}

/** Footprints traced over the track's edge (the maps trace roofs, which overhang) are set back behind it. */
function setBack(ring: V2[]): V2[] {
  let moved = false;
  const out: V2[] = [];
  ring.forEach((p, n) => {
    const q = ring[(n + 1) % ring.length], steps = Math.max(1, Math.round(dist(p, q) / 4));
    for (let k = 0; k < steps; k++) {
      const x = p[0] + ((q[0] - p[0]) * k) / steps, z = p[1] + ((q[1] - p[1]) * k) / steps;
      const [i] = nearest(x, z, 24);
      const across = i < 0 ? Infinity : (x - line[i][0]) * left[i][0] + (z - line[i][1]) * left[i][1];
      const need = i < 0 ? 0 : (across >= 0 ? widthL[i] : widthR[i]) + 3;
      if (Math.abs(across) >= need) { out.push([x, z]); continue; }
      moved = true;
      const by = (need - Math.abs(across)) * (across >= 0 ? 1 : -1);
      out.push([x + left[i][0] * by, z + left[i][1] * by]);
    }
  });
  return moved ? out : ring;
}

/** Buildings within reach of the circuit: footprint, height, what it is. */
interface Bld { p: number[]; h: number; k?: string; name?: string }
const blds: Bld[] = [];
for (const p of buildings) {
  const t = tag(p.e);
  if (Number(t.layer) < 0) continue;
  for (const ring0 of p.outer) {
    let ring = ring0.slice();
    if (isClosed(ring)) ring.pop();
    if (ring.length < 3 || !nearLap(ring, 800)) continue;
    let area = ringArea(ring);
    if (area < 0) { ring = ring.reverse(); area = -area; }
    if (area < 15) continue;
    if (t.building !== 'roof') ring = setBack(ring);
    const levels = Number(t['building:levels']) || 0, tall = parseFloat(t.height ?? '') || 0;
    const h = t.building === 'roof' && area > 5000 ? 5 : tall > 2 ? tall : levels > 0 ? levels * 3.4 + 1 : area < 60 ? 3.5 : area < 300 ? 4.5 : area < 2000 ? 7 : 9;
    const b: Bld = { p: flat(ring), h: r1(h) };
    if (t.building !== 'yes') b.k = t.building;
    if (t.name) b.name = t.name;
    blds.push(b);
  }
}

{
  // The roof on top of the C3 hillstand (in Street View, not in OSM).
  const at = (m: number, out: number): V2 => {
    const i = Math.round(m / ds) % N, d = widthL[i] + sideL.wall[i] + 2 + 13 / BANK_RISE + out;
    return [line[i][0] + left[i][0] * d, line[i][1] + left[i][1] * d];
  };
  const along = [2926, 2938, 2950, 2962, 2974, 2986];
  const ring = [...along.map((m) => at(m, 0)), ...along.slice().reverse().map((m) => at(m, 10))];
  if (ringArea(ring) < 0) ring.reverse();
  blds.push({ p: flat(ring), h: 5, k: 'roof' });
}

/** Trees mapped one by one, and along tree rows. */
const trees: number[] = [];
for (const e of osm) {
  const t = tag(e);
  if (e.type === 'node' && t.natural === 'tree') {
    const [x, z] = toXZ(e.lat!, e.lon!);
    if (near(x, z, 900).length) trees.push(dm(x), dm(z));
  } else if (e.type === 'way' && t.natural === 'tree_row' && e.geometry) {
    const pts = wayXZ(e);
    for (let i = 0; i + 1 < pts.length; i++) {
      const L = dist(pts[i], pts[i + 1]);
      for (let d = 0; d < L; d += 9) trees.push(dm(pts[i][0] + ((pts[i + 1][0] - pts[i][0]) * d) / L), dm(pts[i][1] + ((pts[i + 1][1] - pts[i][1]) * d) / L));
    }
  }
}

// Palms along the crest of each bank.
for (const b of BANKS) {
  if (!b.trees) continue;
  const step = b.trees === 'hedge' ? 6 : 9;
  for (const [row, back] of (b.trees === 'hedge' ? [0, 3.5] : [1.5]).entries()) {
    for (let at = b.from + 6 + (row * step) / 2; at < b.to - 6; at += step) {
      const i = Math.round(at / ds) % N;
      const d = widthL[i] + sideL.wall[i] + 2 + b.top / BANK_RISE + back;
      const x = line[i][0] + left[i][0] * d, z = line[i][1] + left[i][1] * d;
      const [j, dd] = nearest(x, z, d + 4);
      if (j >= 0 && dd < widthL[j] + 6) continue;
      if (buildings.some((p) => inPoly(p, x, z))) continue;
      trees.push(dm(x), dm(z));
    }
  }
}

/** Each bank's face and top, to paint as grass over whatever roads and paint the map has there. */
const bankFaces = BANKS.map((b) => {
  const front: V2[] = [], back: V2[] = [];
  for (let at = b.from - 20; at <= b.to + 20; at += 6) {
    const i = (Math.round(at / ds) + N) % N, edge = widthL[i] + sideL.wall[i];
    const to = (d: number): V2 => [line[i][0] + left[i][0] * d, line[i][1] + left[i][1] * d];
    front.push(to(edge + 1));
    back.push(to(edge + 2 + b.top / BANK_RISE + Math.min(b.flat, 14)));
  }
  return flat([...front, ...back.reverse()]);
});

// ------------------------------------------------------------------ the ground

/** Fine cells over the circuit (painted), coarse cells out to the horizon. */
const FINE = { x0: -960, z0: -780, cell: 5, nx: 0, nz: 0 };
FINE.nx = Math.round(1800 / FINE.cell) + 1;
FINE.nz = Math.round(1500 / FINE.cell) + 1;
const COARSE = { x0: -2800, z0: -2800, cell: 40, nx: 141, nz: 141 };

/** How high the banks stand at (x, z), above the track they belong to. */
function bankAt(x: number, z: number, lap: { d: number; edge: number }) {
  let h = 0;
  for (const b of BANKS) {
    // The nearest bit of this stretch.
    let best = 170 * 170, at = -1;
    for (let i = Math.floor((b.from - 40) / ds); i <= Math.ceil((b.to + 40) / ds); i++) {
      const j = (i + N) % N;
      const d = (x - line[j][0]) ** 2 + (z - line[j][1]) ** 2;
      if (d < best) { best = d; at = j; }
    }
    if (at < 0 || (x - line[at][0]) * left[at][0] + (z - line[at][1]) * left[at][1] < 0) continue;
    const out = Math.sqrt(best) - widthL[at] - sideL.wall[at] - 2;
    if (out <= 0) continue;
    const s = at * ds, crest = b.top / BANK_RISE;
    const along = smoothstep(b.from - 30, b.from + 10, s) * (1 - smoothstep(b.to - 10, b.to + 30, s));
    const profile = Math.min(out * BANK_RISE, b.top, b.top - (out - crest - b.flat) * 0.35);
    h = Math.max(h, profile * along);
  }
  // Never up against another stretch of the lap.
  return Math.min(h, Math.max(0, (lap.d - lap.edge - 2) * BANK_RISE));
}

const flatGround = buildings.filter((p) => tag(p.e).building === 'grandstand' || /Paddock|Padock|Medical|Welcome/.test(tag(p.e).name ?? ''));

/** The height of the closest bit of the lap to (x, z), the distance to it and how far out its wall is there. */
function lapNear(x: number, z: number, r: number) {
  const found = near(x, z, r);
  let y = 0, w = 0, d = Infinity, edge = 0;
  for (const [i, dd] of found) {
    if (dd >= d) continue;
    d = dd;
    const side = (x - line[i][0]) * left[i][0] + (z - line[i][1]) * left[i][1] >= 0 ? 1 : -1;
    edge = side > 0 ? widthL[i] + sideL.wall[i] : widthR[i] + sideR.wall[i];
  }
  // Only the samples about as close as the closest: the other leg of a hairpin, higher up, doesn't count.
  for (const [i, dd] of found) {
    const k = Math.exp(-(((dd - d) / 2.5) ** 2));
    y += height[i] * k;
    w += k;
  }
  return { y: w ? y / w : 0, d, edge };
}

function groundHeight(x: number, z: number) {
  let h = demAt(x, z);
  const lap = lapNear(x, z, 180);
  if (lap.d < Infinity) {
    // Level with the track out to the wall and a bit, then blending into the land.
    const flatTo = Math.max(lap.edge + 3, 16);
    h = lap.y - 0.06 + (h - (lap.y - 0.06)) * smoothstep(flatTo, flatTo + 30, lap.d);
    const bank = bankAt(x, z, lap);
    if (bank > 0) h = Math.max(h, lap.y - 0.06 + bank);
  }
  // Grandstands, the pit building and the paddock stand on level ground at the track's height.
  if (flatGround.some((p) => inPoly(p, x, z))) {
    const l = lapNear(x, z, 140);
    if (l.d < Infinity) h = l.y - 0.06;
  }
  return h;
}

function gridOf(g: { x0: number; z0: number; cell: number; nx: number; nz: number }) {
  const out = new Int16Array(g.nx * g.nz);
  for (let r = 0; r < g.nz; r++) for (let c = 0; c < g.nx; c++) out[r * g.nx + c] = Math.round(groundHeight(g.x0 + c * g.cell, g.z0 + r * g.cell) * 10);
  return { x0: g.x0, z0: g.z0, cell: g.cell, nx: g.nx, nz: g.nz, data: Buffer.from(out.buffer).toString('base64') };
}
const terrain = { fine: gridOf(FINE), coarse: gridOf(COARSE) };

// ------------------------------------------------------------------ write

/** A road line, compactly: the first point in cm, then each step as Int16 deltas in cm (x, z, y interleaved). */
function encLine() {
  const cm = (v: number) => Math.round(v * 100);
  const d = new Int16Array((N - 1) * 3);
  for (let i = 1; i < N; i++) {
    d[(i - 1) * 3] = cm(line[i][0]) - cm(line[i - 1][0]);
    d[(i - 1) * 3 + 1] = cm(line[i][1]) - cm(line[i - 1][1]);
    d[(i - 1) * 3 + 2] = cm(height[i]) - cm(height[i - 1]);
  }
  return { n: N, first: [cm(line[0][0]), cm(line[0][1]), cm(height[0])], deltas: Buffer.from(d.buffer).toString('base64') };
}
/** Metres per sample, packed as bytes in units of 0.2 m (up to 51 m). */
const bytes = (a: number[]) => Buffer.from(Uint8Array.from(a, (v) => clamp(Math.round(v * 5), 0, 255))).toString('base64');
const kindCode: Record<string, number> = { guard_rail: 0, wall: 1, fence: 2 };
const u8 = (a: number[]) => Buffer.from(Uint8Array.from(a)).toString('base64');
const sideOut = (s: Side) => ({ paved: bytes(s.paved), g0: bytes(s.g0), g1: bytes(s.g1), wall: bytes(s.wall), kind: u8(s.wallKind.map((k) => kindCode[k] ?? 0)), col: u8(s.col) });

const out = {
  source: 'Circuit and buildings © OpenStreetMap contributors (ODbL); elevation SRTM (NASA/USGS)',
  origin: ORIGIN,
  ds: Math.round(ds * 1e6) / 1e6,
  line: encLine(),
  widthL: bytes(widthL),
  widthR: bytes(widthR),
  left: sideOut(sideL),
  right: sideOut(sideR),
  kerbs: Buffer.from(kerbs).toString('base64'),
  // The racing line: how far across at every sample, in decimetres.
  ideal: Buffer.from(Int8Array.from(ideal, (v) => Math.round(v * 10)).buffer).toString('base64'),
  corners: CORNERS.map((s, i) => ({ n: i + 1, s })),
  gantries: GANTRIES,
  paint: PAINT.map((p) => ({ c: p.c, p: flat(p.p) })),
  rings: RINGS,
  flag: { star: FLAG_STAR, moon: FLAG_MOON },
  pit: flat(pit),
  areas,
  banks: bankFaces,
  ways,
  buildings: blds,
  barriers: barrierWays.filter((w) => w.pts.length > 1 && nearLap(w.pts, 900)).map((w) => ({ k: w.kind, p: flat(w.pts) })),
  trees,
};
writeFileSync(OUT, JSON.stringify(out));
writeFileSync(OUT_TERRAIN, JSON.stringify(terrain));

// ------------------------------------------------------------------ report

const radius = curvature.map((k) => 1 / Math.max(1e-6, Math.abs(k)));
let maxG = 0;
for (let i = 0; i < N; i++) maxG = Math.max(maxG, Math.abs(at(height, i + 1) - height[i]) / ds);
let corners = 0;
for (let i = 0; i < N; i++) if (radius[i] < 120 && at(radius, i - 1) >= 120) corners++;
const range = (a: number[]) => `${Math.min(...a).toFixed(1)}..${Math.max(...a).toFixed(1)}`;
const clockwise = ringArea(line) > 0; // (x, z) with z south: positive area = clockwise on the map
console.log(`lap: ${(lapLen / 1000).toFixed(3)} km (${N} samples every ${ds.toFixed(3)} m), ${clockwise ? 'clockwise' : 'anticlockwise'}`);
console.log(`  start line at ${line[0].map((v) => v.toFixed(0)).join(', ')} heading ${((heading[0] * 180) / Math.PI).toFixed(0)}°`);
console.log(`  height ${range(height)} m; steepest ${(maxG * 100).toFixed(1)}%`);
console.log(`  bends under 120 m radius: ${corners}; tightest ${Math.min(...radius).toFixed(1)} m`);
console.log(`  width: left ${range(widthL)} m, right ${range(widthR)} m`);
{
  const p = line.map((q, i) => [q[0] + left[i][0] * ideal[i], q[1] + left[i][1] * ideal[i]] as V2);
  const hd = p.map((_, i) => { const a = at(p, i - 1), b = at(p, i + 1); return Math.atan2(b[0] - a[0], b[1] - a[1]); });
  const kp = gaussLoop(hd.map((_, i) => wrap(at(hd, i + 1) - at(hd, i - 1)) / (dist(at(p, i - 1), at(p, i)) + dist(at(p, i), at(p, i + 1)))), 1.5);
  let len = 0;
  for (let i = 0; i < N; i++) len += dist(p[i], at(p, i + 1));
  console.log(`  racing line: ${(len / 1000).toFixed(3)} km, tightest ${(1 / Math.max(...kp.map(Math.abs))).toFixed(1)} m, ${range(ideal)} m across; at the apexes ${CORNERS.map((s, n) => `T${n + 1} ${(1 / Math.max(1e-6, Math.abs(kp[Math.round(s / ds) % N]))).toFixed(0)}`).join(' ')}`);
}
console.log(`  walls: left ${range(sideL.wall)} m, right ${range(sideR.wall)} m beyond the edge`);
console.log(`  gravel beside ${sideL.g1.filter((v) => v > 0).length + sideR.g1.filter((v) => v > 0).length} samples; paved run-off beside ${sideL.paved.filter((v) => v > 0).length + sideR.paved.filter((v) => v > 0).length}`);
console.log(`  areas ${areas.length}, ways ${ways.length}, buildings ${blds.length}, trees ${trees.length / 2}, pit lane ${pit.length} points`);
console.log(`terrain: fine ${FINE.nx} x ${FINE.nz}, coarse ${COARSE.nx} x ${COARSE.nz}`);
// Heights and widths every 200 m, to check against the real place.
for (let s = 0; s < lapLen; s += 200) {
  const i = Math.round(s / ds) % N;
  console.log(`  s ${String(s).padStart(4)}  y ${height[i].toFixed(1)}  w ${widthL[i].toFixed(1)}/${widthR[i].toFixed(1)}  R ${radius[i] > 2000 ? '-' : (curvature[i] > 0 ? 'L ' : 'R ') + radius[i].toFixed(0)}  wall ${sideL.wall[i].toFixed(0)}/${sideR.wall[i].toFixed(0)}  gravel L ${sideL.g0[i].toFixed(0)}-${sideL.g1[i].toFixed(0)} R ${sideR.g0[i].toFixed(0)}-${sideR.g1[i].toFixed(0)}`);
}
