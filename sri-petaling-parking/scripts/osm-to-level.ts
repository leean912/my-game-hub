// Converts an OpenStreetMap export (data/<map>.osm) into one of the game's map
// files (src/world/maps/<map>.json).
//
//   node scripts/osm-to-level.ts [map]      map = sri-petaling (default) | ss15 | hartamas
//
// What it does:
//   1. Projects lat/lng to local metres around the centre (equirectangular):
//      +X = east, +Z = south.
//   2. Splits drivable roads into segments at junctions, clips them to the play
//      area (cut points become map-edge "terminals"), and works out widths and
//      one-way rules from the OSM tags.
//   3. Keeps building footprints (with a height guess; OSM rarely has heights).
//   4. Generates perpendicular parking bays wherever a building faces a road,
//      plus the raised five-foot way between the bays and the shops. Bays are
//      NOT in OpenStreetMap, so this part is invented to look like the real place.
//   5. Picks spawn points on roads that enter the play area.
//
// Map data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const mapId = process.argv[2] ?? 'sri-petaling';
const input = `data/${mapId}.osm`;
const output = `src/world/maps/${mapId}.json`;

// ---------------------------------------------------------------- parse OSM XML

type Tags = Record<string, string>;
const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const attrs = (s: string) => {
  const o: Record<string, string> = {};
  for (const m of s.matchAll(/(\w+)="([^"]*)"/g)) o[m[1]] = decode(m[2]);
  return o;
};

const xml = readFileSync(input, 'utf8');
const osmNodes = new Map<string, { lat: number; lon: number }>();
for (const m of xml.matchAll(/<node\s([^>]*?)\/?>/g)) {
  const a = attrs(m[1]);
  osmNodes.set(a.id, { lat: +a.lat, lon: +a.lon });
}
interface OsmWay { id: string; tags: Tags; refs: string[] }
const osmWays: OsmWay[] = [];
for (const m of xml.matchAll(/<way\s([^>]*?)>([\s\S]*?)<\/way>/g)) {
  const a = attrs(m[1]);
  const refs = [...m[2].matchAll(/<nd\s+ref="(\d+)"/g)].map((r) => r[1]);
  const tags: Tags = {};
  for (const t of m[2].matchAll(/<tag\s([^>]*?)\/>/g)) {
    const ta = attrs(t[1]);
    tags[ta.k] = ta.v;
  }
  osmWays.push({ id: a.id, tags, refs });
}

// ---------------------------------------------------------------- projection

type V = [number, number];
type Rect = { x0: number; x1: number; z0: number; z1: number };
const named = (n: string) => osmWays.filter((w) => w.tags.highway && w.tags.name === n);
const wayNodes = (ws: OsmWay[]) => ws.flatMap((w) => w.refs.map((r) => osmNodes.get(r)!).filter(Boolean));
const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Each map's play area. `around` is the set of points whose bounding box is the
 * area (its centre is the map origin); `bounds` grows that box into the play
 * area once the projection exists.
 */
interface AreaDef {
  around: { lat: number; lon: number }[];
  bounds: (proj: (lat: number, lon: number) => V) => Rect;
  /** No bays in front of houses (SS15's edges are housing estates). */
  noBaysAtHouses?: boolean;
  /**
   * The shop outlines include the covered five-foot way, so there's barely any
   * walkway between the bays and the walls: set the shop fronts back to make one.
   */
  fiveFootWays?: boolean;
  /**
   * Narrow streets with parallel ("side") parking along one kerb and no room to double-park:
   * every road segment lying along the line `from` -> `to` (lat, lng) gets parallel bays on
   * its left, seen going from -> to, and none on the other side, instead of nose-in bays.
   */
  parallelLeft?: { from: [number, number]; to: [number, number] }[];
  /**
   * Car-park lanes (left out of the traffic otherwise) that are the only way out of somewhere: every piece
   * of road lying along the line `from` -> `to` (lat, lng) is open to traffic after all (but gets no bays).
   */
  wayOut?: { from: [number, number]; to: [number, number] }[];
  /**
   * Plain service roads (not driveways, alleys or car-park aisles, not private)
   * are real shop streets here: drive on them like any other street.
   */
  serviceStreets?: boolean;
}
const boxOf = (pts: V[], margin: number): Rect => ({
  x0: Math.min(...pts.map((p) => p[0])) - margin,
  x1: Math.max(...pts.map((p) => p[0])) + margin,
  z0: Math.min(...pts.map((p) => p[1])) - margin,
  z1: Math.max(...pts.map((p) => p[1])) + margin,
});
const AREAS: Record<string, () => AreaDef> = {
  // Bandar Baru Sri Petaling: the commercial centre inside its ring roads, plus a margin.
  'sri-petaling': () => {
    const ringNodes = wayNodes(['Jalan Radin Anum', 'Jalan Radin Bagus', 'Jalan Radin Tengah'].flatMap(named));
    return {
      around: ringNodes,
      bounds: (proj) => {
        const MARGIN = 22;
        const b = boxOf(ringNodes.map((n) => proj(n.lat, n.lon)), MARGIN);
        // The south ring road (Jalan Radin) sits just below Radin Tengah's extent: include it.
        const radinSouth = wayNodes(named('Jalan Radin')).map((n) => proj(n.lat, n.lon)).filter((p) => p[0] > b.x0 && p[0] < b.x1);
        if (radinSouth.length) b.z1 = Math.max(b.z1, Math.max(...radinSouth.map((p) => p[1])) + MARGIN);
        return b;
      },
    };
  },
  // SS15, Subang Jaya: the commercial centre between Persiaran Jengka and Jalan SS 15/8,
  // inside these corners (lat, lng; from Google Maps), plus a margin so the edge roads are in.
  ss15: () => {
    const corners = [[3.078577, 101.585815], [3.073456, 101.586395], [3.073407, 101.59066], [3.076128, 101.590703], [3.078614, 101.590263]]
      .map(([lat, lon]) => ({ lat, lon }));
    return { around: corners, bounds: (proj) => boxOf(corners.map((n) => proj(n.lat, n.lon)), 12), noBaysAtHouses: true, fiveFootWays: true };
  },
  // Desa Sri Hartamas, Kuala Lumpur: the shophouse grid of Jalan 19/70A to 36/70A, inside these
  // corners (lat, lng; from Google Maps), plus a margin so the edge roads are in.
  hartamas: () => {
    const corners = [[3.163525, 101.647495], [3.164198, 101.64835], [3.163046, 101.652913], [3.160108, 101.650198], [3.16157, 101.648707]]
      .map(([lat, lon]) => ({ lat, lon }));
    return {
      around: corners, bounds: (proj) => boxOf(corners.map((n) => proj(n.lat, n.lon)), 12), noBaysAtHouses: true, fiveFootWays: true, serviceStreets: true,
      // Jalan 27/70A (the user's two points): straight and narrow, side parking on the left only.
      parallelLeft: [{ from: [3.161902, 101.649021], to: [3.163634, 101.650658] }],
      // The car park off Jalan 23/70A: two one-way roads lead into its far corner, and this one-way lane out of it, to
      // Jalan 22A/70A. (Without it, traffic that turns in there never gets out again.)
      wayOut: [{ from: [3.163264, 101.651661], to: [3.162857, 101.652105] }],
    };
  },
};
if (!AREAS[mapId]) throw new Error(`unknown map "${mapId}" (known: ${Object.keys(AREAS).join(', ')})`);
const area = AREAS[mapId]();
const latMin = Math.min(...area.around.map((n) => n.lat)), latMax = Math.max(...area.around.map((n) => n.lat));
const lonMin = Math.min(...area.around.map((n) => n.lon)), lonMax = Math.max(...area.around.map((n) => n.lon));
const lat0 = (latMin + latMax) / 2, lon0 = (lonMin + lonMax) / 2;
const KX = 111320 * Math.cos((lat0 * Math.PI) / 180), KZ = 110540;
const proj = (lat: number, lon: number): V => [(lon - lon0) * KX, (lat0 - lat) * KZ];
const bounds = area.bounds(proj);
const CTX = 90; // extra context shown outside the play area (no gameplay)
const ctxBounds = { x0: bounds.x0 - CTX, x1: bounds.x1 + CTX, z0: bounds.z0 - CTX, z1: bounds.z1 + CTX };
const inside = (p: V, b = bounds, pad = 0) => p[0] >= b.x0 - pad && p[0] <= b.x1 + pad && p[1] >= b.z0 - pad && p[1] <= b.z1 + pad;

// ---------------------------------------------------------------- roads

const DRIVABLE = new Set(['primary', 'secondary', 'tertiary', 'tertiary_link', 'unclassified', 'residential', 'living_street', 'service']);
function roadWidth(t: Tags, oneway: boolean) {
  // Measured from the data: the side streets are only ~12-16 m between
  // building outlines (which include the five-foot way), so a one-way side
  // street is a single ~5 m lane with a row of bays on each side.
  const lanes = Number(t.lanes);
  if (lanes > 0) return Math.min(12, Math.max(4.5, lanes * 3.3));
  switch (t.highway) {
    case 'primary': case 'secondary': return oneway ? 7.5 : 11;
    case 'tertiary': return oneway ? 7 : 9.5;
    case 'tertiary_link': return 5.5;
    case 'unclassified': return oneway ? 5 : 7;
    case 'residential': case 'living_street': return oneway ? 5 : 6.5;
    case 'service': return t.service === 'parking_aisle' ? 5 : 4;
    default: return 6;
  }
}

const roadWays = osmWays.filter((w) => DRIVABLE.has(w.tags.highway) && w.tags.area !== 'yes' && w.refs.length >= 2);
// Junction = node used by 2+ drivable ways, or used twice by one way.
const useCount = new Map<string, number>();
for (const w of roadWays) for (const r of w.refs) useCount.set(r, (useCount.get(r) ?? 0) + 1);
for (const w of roadWays) { useCount.set(w.refs[0], (useCount.get(w.refs[0]) ?? 0) + 1); useCount.set(w.refs[w.refs.length - 1], (useCount.get(w.refs[w.refs.length - 1]) ?? 0) + 1); }

interface Seg { id: number; name: string; type: string; oneway: boolean; width: number; ai: boolean; a: string; b: string; pts: V[]; noDP?: boolean }
const segs: Seg[] = [];
const ctxRoads: { type: string; width: number; pts: V[] }[] = [];
const nodePos = new Map<string, V>();
let termN = 0;

/** Liang–Barsky: clip segment p->q to the rectangle; returns [t0, t1] or null. */
function clipT(p: V, q: V, b: typeof bounds): [number, number] | null {
  let t0 = 0, t1 = 1;
  const dx = q[0] - p[0], dz = q[1] - p[1];
  for (const [pp, qq] of [[-dx, p[0] - b.x0], [dx, b.x1 - p[0]], [-dz, p[1] - b.z0], [dz, b.z1 - p[1]]]) {
    if (pp === 0) { if (qq < 0) return null; continue; }
    const r = qq / pp;
    if (pp < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [t0, t1];
}
const lerpV = (p: V, q: V, t: number): V => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];

for (const w of roadWays) {
  const t = w.tags;
  let oneway = t.oneway === 'yes' || t.oneway === '1' || t.oneway === '-1' || t.junction === 'roundabout';
  let refs = w.refs.filter((r) => osmNodes.has(r));
  if (t.oneway === '-1') refs = refs.slice().reverse();
  if (t.oneway === 'no') oneway = false;
  // A service road that's really a shop street (only where the area says so).
  const street = t.highway === 'service' && !!area.serviceStreets && !t.service && t.access !== 'private' && t.access !== 'no';
  const width = street ? (oneway ? 5 : 6.5) : roadWidth(t, oneway);
  const pts = refs.map((r) => { const n = osmNodes.get(r)!; return proj(n.lat, n.lon); });
  // context copy (visual only)
  if (pts.some((p) => inside(p, ctxBounds))) ctxRoads.push({ type: t.highway, width, pts: pts.map((p) => [r2(p[0]), r2(p[1])]) });
  // split at junctions
  let cur: { ids: string[]; pts: V[] } = { ids: [refs[0]], pts: [pts[0]] };
  const pieces: { ids: string[]; pts: V[] }[] = [];
  for (let i = 1; i < refs.length; i++) {
    cur.ids.push(refs[i]);
    cur.pts.push(pts[i]);
    if ((useCount.get(refs[i]) ?? 0) >= 2 && i < refs.length - 1) {
      pieces.push(cur);
      cur = { ids: [refs[i]], pts: [pts[i]] };
    }
  }
  pieces.push(cur);
  // clip each piece to the play area
  for (const pc of pieces) {
    let run: V[] = [];
    let startId: string | null = null;
    const flush = (endId: string) => {
      if (run.length >= 2 && startId) {
        let len = 0;
        for (let k = 1; k < run.length; k++) len += Math.hypot(run[k][0] - run[k - 1][0], run[k][1] - run[k - 1][1]);
        if (len > 1) {
          segs.push({ id: segs.length, name: t.name ?? '', type: t.highway, oneway, width, ai: t.highway !== 'service' || street, a: startId, b: endId, pts: run });
          nodePos.set(startId, run[0]);
          nodePos.set(endId, run[run.length - 1]);
        }
      }
      run = [];
      startId = null;
    };
    for (let k = 0; k < pc.pts.length - 1; k++) {
      const p = pc.pts[k], q = pc.pts[k + 1];
      const c = clipT(p, q, bounds);
      if (!c) { if (run.length) flush(`T${termN++}`); continue; }
      const [t0, t1] = c;
      const a = lerpV(p, q, t0), b = lerpV(p, q, t1);
      if (run.length === 0) { startId = t0 > 0 ? `T${termN++}` : pc.ids[k]; run.push(a); }
      run.push(b);
      if (t1 < 1) flush(`T${termN++}`);
    }
    if (run.length) flush(pc.ids[pc.ids.length - 1]);
  }
}

// Node degrees / junction radii
const nodeInfo = new Map<string, { x: number; z: number; terminal: boolean; r: number; deg: number }>();
for (const s of segs) {
  for (const id of [s.a, s.b]) {
    const p = nodePos.get(id)!;
    const n = nodeInfo.get(id) ?? { x: p[0], z: p[1], terminal: id.startsWith('T'), r: 0, deg: 0 };
    n.deg++;
    n.r = Math.max(n.r, s.width / 2 + 1);
    nodeInfo.set(id, n);
  }
}
// Dead ends inside the map aren't terminals; real terminals are on the boundary.
for (const [, n] of nodeInfo) if (n.deg === 1 && !n.terminal) n.r = Math.max(n.r, 3);

// ---------------------------------------------------------------- buildings

interface Bld { kind: string; levels: number; pts: V[]; play: boolean }
const buildings: Bld[] = [];
function polyArea(pts: V[]) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}
for (const w of osmWays) {
  if (!w.tags.building || w.refs.length < 4) continue;
  let pts = w.refs.map((r) => osmNodes.get(r)).filter(Boolean).map((n) => proj(n!.lat, n!.lon));
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts = pts.slice(0, -1);
  if (pts.length < 3 || !pts.some((p) => inside(p, ctxBounds))) continue;
  if (polyArea(pts) < 0) pts.reverse(); // consistent winding
  const kind = w.tags.building;
  const tagged = Number(w.tags['building:levels']);
  const levels = tagged > 0 ? tagged : kind === 'commercial' || kind === 'retail' ? 0 : kind === 'house' || kind === 'terrace' ? 2 : kind === 'apartments' ? 8 : kind === 'school' ? 3 : 2;
  buildings.push({ kind, levels, pts: pts.map((p) => [r2(p[0]), r2(p[1])]), play: pts.every((p) => inside(p, bounds, 2)) });
}

// spatial grid for building edges
const CELL = 16;
const grid = new Map<string, number[]>();
const cellKey = (cx: number, cz: number) => `${cx},${cz}`;
buildings.forEach((b, i) => {
  const xs = b.pts.map((p) => p[0]), zs = b.pts.map((p) => p[1]);
  for (let cx = Math.floor(Math.min(...xs) / CELL); cx <= Math.floor(Math.max(...xs) / CELL); cx++) {
    for (let cz = Math.floor(Math.min(...zs) / CELL); cz <= Math.floor(Math.max(...zs) / CELL); cz++) {
      const k = cellKey(cx, cz);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k)!.push(i);
    }
  }
});
const nearBuildings = (x0: number, z0: number, x1: number, z1: number) => {
  const out = new Set<number>();
  for (let cx = Math.floor(Math.min(x0, x1) / CELL); cx <= Math.floor(Math.max(x0, x1) / CELL); cx++) {
    for (let cz = Math.floor(Math.min(z0, z1) / CELL); cz <= Math.floor(Math.max(z0, z1) / CELL); cz++) {
      for (const i of grid.get(cellKey(cx, cz)) ?? []) out.add(i);
    }
  }
  return [...out];
};
/** Distance along a ray to the nearest building wall, and which building that is. */
function rayHitBuilding(o: V, d: V, maxD: number) {
  let best = Infinity, hitIdx = -1;
  for (const i of nearBuildings(o[0], o[1], o[0] + d[0] * maxD, o[1] + d[1] * maxD)) {
    const pts = buildings[i].pts;
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k], b = pts[(k + 1) % pts.length];
      const ex = b[0] - a[0], ez = b[1] - a[1];
      const den = d[0] * ez - d[1] * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((a[0] - o[0]) * ez - (a[1] - o[1]) * ex) / den;
      const u = ((a[0] - o[0]) * d[1] - (a[1] - o[1]) * d[0]) / den;
      if (t > 0 && t < best && u >= 0 && u <= 1) { best = t; hitIdx = i; }
    }
  }
  return { t: best, i: hitIdx };
}
const RESIDENTIAL = new Set(['house', 'terrace', 'semidetached_house', 'detached', 'bungalow', 'residential', 'apartments']);
function insideAnyBuilding(p: V) {
  for (const i of nearBuildings(p[0], p[1], p[0], p[1])) {
    const pts = buildings[i].pts;
    let c = false;
    for (let k = 0, j = pts.length - 1; k < pts.length; j = k++) {
      if ((pts[k][1] > p[1]) !== (pts[j][1] > p[1]) && p[0] < ((pts[j][0] - pts[k][0]) * (p[1] - pts[k][1])) / (pts[j][1] - pts[k][1]) + pts[k][0]) c = !c;
    }
    if (c) return true;
  }
  return false;
}
function distToSeg(p: V, a: V, b: V) {
  const ex = b[0] - a[0], ez = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / (ex * ex + ez * ez || 1)));
  return Math.hypot(p[0] - (a[0] + ex * t), p[1] - (a[1] + ez * t));
}
/** Is point p on the carriageway of any road other than `skip` (or inside a junction)? */
function onOtherRoad(p: V, skip: number, pad: number) {
  for (const s of segs) {
    if (s.id === skip) continue;
    for (let k = 0; k < s.pts.length - 1; k++) if (distToSeg(p, s.pts[k], s.pts[k + 1]) < s.width / 2 + pad) return true;
  }
  return false;
}

// ---------------------------------------------------------------- parking bays

const BAY_W = 2.5, BAY_D = 5, WALK = 2.5;
/** Parallel bays: long along the kerb, shallow (p: 1 in the output). */
const PAR_L = 6, PAR_D = 2.4;
interface BayOut { x: number; z: number; ux: number; uz: number; seg: number; s: number; side: 1 | -1; p?: 1 }
const bays: BayOut[] = [];
const walkways: V[][] = [];
const bayRects: V[][] = [];
/** Where a bay's walkway goes: `w` along the kerb, from depth `d` (the back of the bay) to the shops. */
const walkSpots: { corner: (along: number, out: number) => V; mouth: V; n: V; bld: number; hit: number; w: number; d: number }[] = [];
function segLength(s: Seg) { let l = 0; for (let k = 1; k < s.pts.length; k++) l += Math.hypot(s.pts[k][0] - s.pts[k - 1][0], s.pts[k][1] - s.pts[k - 1][1]); return l; }
function frameAt(s: Seg, at: number): { p: V; t: V } {
  let acc = 0;
  for (let k = 1; k < s.pts.length; k++) {
    const a = s.pts[k - 1], b = s.pts[k];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + l >= at || k === s.pts.length - 1) {
      const f = l > 0 ? Math.min(1, (at - acc) / l) : 0;
      return { p: lerpV(a, b, f), t: [(b[0] - a[0]) / (l || 1), (b[1] - a[1]) / (l || 1)] };
    }
    acc += l;
  }
  return { p: s.pts[0], t: [1, 0] };
}
const rectsTouch = (A: V[], B: V[]) => {
  for (const poly of [A, B]) {
    for (let k = 0; k < 4; k++) {
      const p = poly[k], q = poly[(k + 1) % 4];
      const nx = q[1] - p[1], nz = p[0] - q[0];
      const pa = A.map((v) => v[0] * nx + v[1] * nz), pb = B.map((v) => v[0] * nx + v[1] * nz);
      if (Math.max(...pa) <= Math.min(...pb) + 0.05 || Math.max(...pb) <= Math.min(...pa) + 0.05) return false;
    }
  }
  return true;
};

// Side-parking streets: which segments, and which side ("left" going from -> to) is the kerb with the bays.
const parallelSide = new Map<number, 1 | -1>();
for (const rule of area.parallelLeft ?? []) {
  const A = proj(...rule.from), B = proj(...rule.to);
  const len = Math.hypot(B[0] - A[0], B[1] - A[1]), ux = (B[0] - A[0]) / len, uz = (B[1] - A[1]) / len;
  const along = (q: V) => (q[0] - A[0]) * ux + (q[1] - A[1]) * uz, lat = (q: V) => (q[0] - A[0]) * uz - (q[1] - A[1]) * ux;
  for (const s of segs) {
    // The whole street: every piece of road lying along the line, junction to junction.
    if (!s.ai || !s.pts.every((q) => Math.abs(lat(q)) < 6 && along(q) > -80 && along(q) < len + 20)) continue;
    parallelSide.set(s.id, along(s.pts[s.pts.length - 1]) > along(s.pts[0]) ? 1 : -1);
    s.noDP = true;
  }
}

for (const s of segs) {
  if (!s.ai || s.type === 'tertiary_link') continue;
  const L = segLength(s);
  const ra = (nodeInfo.get(s.a)!.terminal ? 0 : nodeInfo.get(s.a)!.r) + 5;
  const rb = (nodeInfo.get(s.b)!.terminal ? 0 : nodeInfo.get(s.b)!.r) + 5;
  const pside = parallelSide.get(s.id);
  if (pside) {
    // Parallel bays end to end along one kerb, shops or not (people park along any kerb here).
    for (let at = ra + PAR_L / 2; at <= L - rb - PAR_L / 2; at += PAR_L) {
      const f0 = frameAt(s, at - PAR_L / 2), f1 = frameAt(s, at + PAR_L / 2);
      if (f0.t[0] * f1.t[0] + f0.t[1] * f1.t[1] < 0.99) continue;
      const { p, t } = frameAt(s, at);
      const n: V = [pside * t[1], pside * -t[0]];
      const mouth: V = [p[0] + n[0] * s.width / 2, p[1] + n[1] * s.width / 2];
      const rh = rayHitBuilding(mouth, n, 30);
      if (rh.t < PAR_D) continue;
      const corner = (along: number, out: number): V => [mouth[0] + t[0] * along + n[0] * out, mouth[1] + t[1] * along + n[1] * out];
      const rect = [corner(-PAR_L / 2, 0.05), corner(PAR_L / 2, 0.05), corner(PAR_L / 2, PAR_D - 0.05), corner(-PAR_L / 2, PAR_D - 0.05)];
      const probe = [...rect, corner(0, PAR_D / 2)];
      if (probe.some((q) => insideAnyBuilding(q) || !inside(q, bounds, -1))) continue;
      if (probe.some((q) => onOtherRoad(q, s.id, 0.4))) continue;
      if (bayRects.some((r) => rectsTouch(r, rect))) continue;
      bayRects.push(rect);
      const c = corner(0, PAR_D / 2);
      bays.push({ x: r2(c[0]), z: r2(c[1]), ux: r2(n[0] * 1000) / 1000, uz: r2(n[1] * 1000) / 1000, seg: s.id, s: r2(at), side: pside, p: 1 });
      walkSpots.push({ corner, mouth, n, bld: rh.i, hit: rh.t, w: PAR_L, d: PAR_D });
    }
    continue;
  }
  for (let at = ra + BAY_W / 2; at <= L - rb - BAY_W / 2; at += BAY_W) {
    const f0 = frameAt(s, at - 2), f1 = frameAt(s, at + 2);
    if (f0.t[0] * f1.t[0] + f0.t[1] * f1.t[1] < 0.97) continue; // too curvy here
    const { p, t } = frameAt(s, at);
    for (const side of [1, -1] as const) {
      const n: V = [side * t[1], side * -t[0]]; // left of travel = (tz, -tx)
      const mouth: V = [p[0] + n[0] * s.width / 2, p[1] + n[1] * s.width / 2];
      const rh = rayHitBuilding(mouth, n, 30), hit = rh.t;
      // Only where shops face the road. OSM outlines include the five-foot way,
      // so the bays can run right up to the building line.
      if (!(hit >= BAY_D && hit <= 30)) continue;
      // Not in front of houses (people park on their own porch there).
      if (area.noBaysAtHouses && RESIDENTIAL.has(buildings[rh.i].kind)) continue;
      const corner = (along: number, out: number): V => [mouth[0] + t[0] * along + n[0] * out, mouth[1] + t[1] * along + n[1] * out];
      const rect = [corner(-BAY_W / 2, 0.05), corner(BAY_W / 2, 0.05), corner(BAY_W / 2, BAY_D - 0.05), corner(-BAY_W / 2, BAY_D - 0.05)];
      const probe = [...rect, corner(0, BAY_D / 2)];
      if (probe.some((q) => insideAnyBuilding(q) || !inside(q, bounds, -1))) continue;
      if (probe.some((q) => onOtherRoad(q, s.id, 0.4))) continue;
      if (bayRects.some((r) => rectsTouch(r, rect))) continue;
      bayRects.push(rect);
      const c = corner(0, BAY_D / 2);
      bays.push({ x: r2(c[0]), z: r2(c[1]), ux: r2(n[0] * 1000) / 1000, uz: r2(n[1] * 1000) / 1000, seg: s.id, s: r2(at), side });
      walkSpots.push({ corner, mouth, n, bld: rh.i, hit, w: BAY_W, d: BAY_D });
    }
  }
}

// Five-foot ways: the raised walkway between each bay and the shop behind it.
const MIN_FIVE_FOOT = 2.2;
function clipHalfPlane(pts: V[], o: V, n: V, d: number): V[] {
  // Keep the part at least d metres from o along n (Sutherland–Hodgman against one line).
  const f = (p: V) => (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1] - d;
  const out: V[] = [];
  for (let k = 0; k < pts.length; k++) {
    const a = pts[k], b = pts[(k + 1) % pts.length];
    const fa = f(a), fb = f(b);
    if (fa >= 0) out.push(a);
    if ((fa >= 0) !== (fb >= 0)) out.push(lerpV(a, b, fa / (fa - fb)));
  }
  return out;
}
if (area.fiveFootWays) {
  // Set shop fronts back so there's a proper five-foot way behind every bay
  // (it's under the first floor in real life; the outline is the roof).
  const cuts = new Map<number, { mouth: V; n: V; d: number }[]>();
  for (const w of walkSpots) {
    if (w.bld < 0 || w.hit >= w.d + MIN_FIVE_FOOT) continue;
    if (!cuts.has(w.bld)) cuts.set(w.bld, []);
    cuts.get(w.bld)!.push(w);
  }
  let cut = 0;
  for (const [i, list] of cuts) {
    let pts = buildings[i].pts;
    const a0 = Math.abs(polyArea(pts));
    for (const { mouth, n, d } of list) {
      const c = clipHalfPlane(pts, mouth, n, d + MIN_FIVE_FOOT);
      if (c.length >= 3 && Math.abs(polyArea(c)) > a0 * 0.6) pts = c;
    }
    if (pts !== buildings[i].pts) cut++;
    buildings[i].pts = pts.map((p) => [r2(p[0]), r2(p[1])] as V);
  }
  console.log(`set back ${cut} shop fronts for five-foot ways`);
}
for (const w of walkSpots) {
  const hit = area.fiveFootWays ? rayHitBuilding(w.mouth, w.n, 30).t : w.hit;
  const wEnd = Math.min(hit, w.d + WALK + 1);
  if (wEnd - w.d > 0.3) walkways.push([w.corner(-w.w / 2, w.d), w.corner(w.w / 2, w.d), w.corner(w.w / 2, wEnd), w.corner(-w.w / 2, wEnd)].map((v) => [r2(v[0]), r2(v[1])] as V));
}

// ---------------------------------------------------------------- spawns

// Player spawns: on a long straight stretch of a through road, in the legal
// direction (keep left on two-way roads), with ~25 m of road behind for tailgaters.
const spawns: { x: number; z: number; heading: number; seg: number; name: string }[] = [];
for (const s of segs) {
  if (!s.ai || s.type === 'service' || s.type === 'tertiary_link') continue;
  const L = segLength(s);
  const ra = nodeInfo.get(s.a)!.r + 4, rb = nodeInfo.get(s.b)!.r + 4;
  for (const fwd of s.oneway ? [true] : [true, false]) {
    for (let at = ra + 26; at <= L - rb - 12; at += 35) {
      const sAt = fwd ? at : L - at;
      const f = frameAt(s, sAt), back = frameAt(s, fwd ? sAt - 24 : sAt + 24), ahead = frameAt(s, fwd ? sAt + 12 : sAt - 12);
      if (back.t[0] * f.t[0] + back.t[1] * f.t[1] < 0.97 || ahead.t[0] * f.t[0] + ahead.t[1] * f.t[1] < 0.97) continue;
      const t: V = fwd ? f.t : [-f.t[0], -f.t[1]];
      const off = s.oneway ? 0 : s.width / 4;
      const left: V = [t[1], -t[0]];
      const p: V = [f.p[0] + left[0] * off, f.p[1] + left[1] * off];
      if (spawns.some((q) => Math.hypot(q.x - p[0], q.z - p[1]) < 60)) continue;
      spawns.push({ x: r2(p[0]), z: r2(p[1]), heading: r2(Math.atan2(t[0], t[1]) * 1000) / 1000, seg: s.id, name: s.name });
    }
  }
}

// ---------------------------------------------------------------- write

for (const rule of area.wayOut ?? []) {
  const A = proj(...rule.from), B = proj(...rule.to), len = Math.hypot(B[0] - A[0], B[1] - A[1]), ux = (B[0] - A[0]) / len, uz = (B[1] - A[1]) / len;
  for (const s of segs) {
    if (s.pts.every(([x, z]) => Math.abs((x - A[0]) * uz - (z - A[1]) * ux) < 2 && Math.abs((x - A[0]) * ux + (z - A[1]) * uz - len / 2) < len / 2 + 2)) s.ai = true;
  }
}

const out = {
  meta: {
    source: 'OpenStreetMap',
    attribution: '© OpenStreetMap contributors (ODbL 1.0)',
    note: 'Roads, one-way rules and building footprints from OSM. Parking bays, building heights and walkways are generated.',
    lat0, lon0,
  },
  bounds: Object.fromEntries(Object.entries(bounds).map(([k, v]) => [k, r2(v)])),
  ctxBounds: Object.fromEntries(Object.entries(ctxBounds).map(([k, v]) => [k, r2(v)])),
  nodes: Object.fromEntries([...nodeInfo].map(([id, n]) => [id, { x: r2(n.x), z: r2(n.z), terminal: n.terminal, r: r2(n.r) }])),
  segments: segs.map((s) => ({ ...s, pts: s.pts.map((p) => [r2(p[0]), r2(p[1])]) })),
  ctxRoads,
  buildings,
  bays,
  walkways,
  spawns,
};
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, JSON.stringify(out));
const oneways = segs.filter((s) => s.oneway).length;
console.log(`play area ${r2(bounds.x1 - bounds.x0)} x ${r2(bounds.z1 - bounds.z0)} m`);
console.log(`${segs.length} road segments (${segs.filter((s) => s.ai).length} for AI traffic, ${oneways} one-way), ${[...nodeInfo.values()].filter((n) => n.terminal).length} map-edge terminals`);
console.log(`${buildings.length} buildings (${buildings.filter((b) => b.play).length} in play), ${bays.length} parking bays, ${spawns.length} spawn points`);
console.log(`wrote ${output} (${(JSON.stringify(out).length / 1024).toFixed(0)} KB)`);
