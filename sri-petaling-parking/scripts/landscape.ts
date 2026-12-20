// Works out a map's land cover from its game map (src/world/maps/<map>.json) and
// the OpenStreetMap extract it was made from (data/<map>.osm), and writes
// src/world/maps/<map>-land.json:
//
//   node scripts/landscape.ts <map>          map = hartamas | ss15 | sri-petaling
//
// What's in it:
//   - drive: the outline of everything you can drive on (roads, junctions with
//     rounded corners, parking bays). The game puts the kerb along it and an
//     invisible wall on it, so grass, car parks and pavements are no shortcut.
//   - areas: ground that isn't plain grass, from OSM where it's mapped (car
//     parks, courts, construction sites, parks, overgrown plots, woods, water, playgrounds) plus
//     paved strips around buildings and along footpaths.
//   - trees: placed on the grass (dense in woods, along the verges, in parks),
//     never over the road or the bays.
//   - lotCars: cars filling the open-air car parks (they're full; you can't
//     drive in anyway).
//   - fences: construction hoarding, chain-link round the courts.
//   - highway: the motorway (SPRINT) and its ramps as scenery, with heights for
//     the flyovers. Not drivable.
//   - rail: elevated railway tracks (the LRT viaduct) as scenery.
//
// It works on a 0.25 m grid over the map's context area: every cell gets one
// kind of ground, then outlines are traced round each kind (marching squares)
// and simplified. Everything is seeded, so a re-run gives the same file.
//
// Map data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
import { readFileSync, writeFileSync } from 'node:fs';

type V = [number, number];
const mapId = process.argv[2] ?? 'hartamas';
const map = JSON.parse(readFileSync(`src/world/maps/${mapId}.json`, 'utf8'));
const xml = readFileSync(`data/${mapId}.osm`, 'utf8');
const { lat0, lon0 } = map.meta;
const KX = 111320 * Math.cos((lat0 * Math.PI) / 180), KZ = 110540;
const proj = (lat: number, lon: number): V => [(lon - lon0) * KX, (lat0 - lat) * KZ];
const B = map.bounds, CB = map.ctxBounds;
const r2 = (v: number) => Math.round(v * 100) / 100;

// ---------------------------------------------------------------- OSM

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const osmNodes = new Map<string, { lat: number; lon: number; tags: Record<string, string> }>();
for (const m of xml.matchAll(/<node\s([^>]*?)(\/>|>([\s\S]*?)<\/node>)/g)) {
  const id = m[1].match(/\bid="(\d+)"/)![1];
  const tags: Record<string, string> = {};
  for (const t of (m[3] ?? '').matchAll(/<tag k="([^"]*)" v="([^"]*)"/g)) tags[t[1]] = decode(t[2]);
  osmNodes.set(id, { lat: +m[1].match(/lat="([^"]+)"/)![1], lon: +m[1].match(/lon="([^"]+)"/)![1], tags });
}
interface Way { id: string; tags: Record<string, string>; refs: string[]; pts: V[] }
const ways: Way[] = [];
for (const m of xml.matchAll(/<way\s([^>]*?)>([\s\S]*?)<\/way>/g)) {
  const tags: Record<string, string> = {};
  for (const t of m[2].matchAll(/<tag k="([^"]*)" v="([^"]*)"/g)) tags[t[1]] = decode(t[2]);
  const refs = [...m[2].matchAll(/<nd\s+ref="(\d+)"/g)].map((r) => r[1]).filter((r) => osmNodes.has(r));
  ways.push({ id: m[1].match(/\bid="(\d+)"/)![1], tags, refs, pts: refs.map((r) => proj(osmNodes.get(r)!.lat, osmNodes.get(r)!.lon)) });
}
// Multipolygon relations (a wood, a car park): stitch their outer ways into rings.
const wayById = new Map(ways.map((w) => [w.id, w]));
interface Area { tags: Record<string, string>; rings: V[][] }
const relAreas: Area[] = [];
for (const m of xml.matchAll(/<relation\s([^>]*?)>([\s\S]*?)<\/relation>/g)) {
  const tags: Record<string, string> = {};
  for (const t of m[2].matchAll(/<tag k="([^"]*)" v="([^"]*)"/g)) tags[t[1]] = decode(t[2]);
  if (tags.type !== 'multipolygon') continue;
  const outer = [...m[2].matchAll(/<member type="way" ref="(\d+)" role="outer"\/>/g)].map((r) => wayById.get(r[1])).filter(Boolean) as Way[];
  relAreas.push({ tags, rings: stitch(outer.map((w) => w.refs)).map((ids) => ids.map((r) => proj(osmNodes.get(r)!.lat, osmNodes.get(r)!.lon))) });
}
function stitch(parts: string[][]): string[][] {
  const left = parts.map((p) => p.slice());
  const rings: string[][] = [];
  while (left.length) {
    let ring = left.shift()!;
    for (let guard = 0; ring[0] !== ring[ring.length - 1] && guard < 500; guard++) {
      const end = ring[ring.length - 1];
      const k = left.findIndex((p) => p[0] === end || p[p.length - 1] === end);
      if (k < 0) break;
      const p = left.splice(k, 1)[0];
      ring = ring.concat((p[0] === end ? p : p.slice().reverse()).slice(1));
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

// ---------------------------------------------------------------- the grid

const RES = 0.25;
const X0 = CB.x0, Z0 = CB.z0;
const W = Math.ceil((CB.x1 - CB.x0) / RES), H = Math.ceil((CB.z1 - CB.z0) / RES);
const N = W * H;
const cx = (i: number) => X0 + (i + 0.5) * RES; // cell centre
const cz = (j: number) => Z0 + (j + 0.5) * RES;
const toI = (x: number) => Math.floor((x - X0) / RES);
const toJ = (z: number) => Math.floor((z - Z0) / RES);
console.log(`grid ${W} x ${H} (${(N / 1e6).toFixed(1)} M cells)`);

/** Fill a polygon (even-odd) into a mask by scanlines through the cell centres. */
function fillPoly(mask: Uint8Array, pts: V[], v = 1) {
  if (pts.length < 3) return;
  const zs = pts.map((p) => p[1]);
  const j0 = Math.max(0, toJ(Math.min(...zs))), j1 = Math.min(H - 1, toJ(Math.max(...zs)));
  const xs: number[] = [];
  for (let j = j0; j <= j1; j++) {
    const z = cz(j);
    xs.length = 0;
    for (let k = 0, l = pts.length - 1; k < pts.length; l = k++) {
      const [ax, az] = pts[l], [bx, bz] = pts[k];
      if ((az > z) !== (bz > z)) xs.push(ax + ((z - az) / (bz - az)) * (bx - ax));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - X0) / RES - 0.5)), i1 = Math.min(W - 1, Math.floor((xs[k + 1] - X0) / RES - 0.5));
      if (i1 >= i0) mask.fill(v, j * W + i0, j * W + i1 + 1);
    }
  }
}
/** Every cell within `r` of the segment a-b. */
function fillCapsule(mask: Uint8Array, a: V, b: V, r: number, v = 1) {
  const i0 = Math.max(0, toI(Math.min(a[0], b[0]) - r)), i1 = Math.min(W - 1, toI(Math.max(a[0], b[0]) + r));
  const j0 = Math.max(0, toJ(Math.min(a[1], b[1]) - r)), j1 = Math.min(H - 1, toJ(Math.max(a[1], b[1]) + r));
  const ex = b[0] - a[0], ez = b[1] - a[1], l2 = ex * ex + ez * ez || 1e-9, rr = r * r;
  for (let j = j0; j <= j1; j++) {
    const z = cz(j);
    for (let i = i0; i <= i1; i++) {
      const x = cx(i);
      const t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / l2));
      const dx = x - a[0] - ex * t, dz = z - a[1] - ez * t;
      if (dx * dx + dz * dz <= rr) mask[j * W + i] = v;
    }
  }
}
/** A band of width w along a polyline (flat ends, round joins). */
function fillBand(mask: Uint8Array, pts: V[], w: number, v = 1) {
  for (let k = 0; k + 1 < pts.length; k++) {
    const a = pts[k], b = pts[k + 1];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) continue;
    const nx = ((b[1] - a[1]) / l) * (w / 2), nz = (-(b[0] - a[0]) / l) * (w / 2);
    fillPoly(mask, [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]], v);
  }
  for (let k = 1; k + 1 < pts.length; k++) fillCapsule(mask, pts[k], pts[k], w / 2, v);
}

/** Squared Euclidean distance (in cells) to the nearest cell where `src` is set (Felzenszwalb & Huttenlocher). */
function edt(src: Uint8Array): Float32Array {
  const INF = 1e20;
  const out = new Float32Array(N);
  const n = Math.max(W, H);
  const f = new Float64Array(n), d = new Float64Array(n), zz = new Float64Array(n + 1);
  const v = new Int32Array(n);
  const pass = (len: number) => {
    let k = 0;
    v[0] = 0; zz[0] = -INF; zz[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= zz[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; zz[k] = s; zz[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (zz[k + 1] < q) k++;
      d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
    }
  };
  for (let i = 0; i < W; i++) {
    for (let j = 0; j < H; j++) f[j] = src[j * W + i] ? 0 : INF;
    pass(H);
    for (let j = 0; j < H; j++) out[j * W + i] = d[j];
  }
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) f[i] = out[j * W + i];
    pass(W);
    for (let i = 0; i < W; i++) out[j * W + i] = d[i];
  }
  return out;
}
const distM = (d2: Float32Array, i: number) => Math.sqrt(d2[i]) * RES;

// ---------------------------------------------------------------- what you can drive on

/** The roads, junctions and bays themselves: always drivable, whatever OSM has drawn over them (a canopy, a walkway). */
const seed = new Uint8Array(N);
const nodeDeg = new Map<string, number>();
for (const s of map.segments) for (const id of [s.a, s.b]) nodeDeg.set(id, (nodeDeg.get(id) ?? 0) + 1);
for (const s of map.segments) fillBand(seed, s.pts, s.width);
for (const r of map.ctxRoads) fillBand(seed, r.pts, r.width);
for (const [id, n] of Object.entries(map.nodes) as [string, { x: number; z: number; terminal: boolean; r: number }][]) {
  if (n.terminal) continue;
  // Junctions as drawn (the widest road's half width); dead ends get a turning bulb.
  const dead = nodeDeg.get(id) === 1;
  fillCapsule(seed, [n.x, n.z], [n.x, n.z], dead ? Math.max(n.r, 4.5) : Math.max(2, n.r - 1));
}
/** Every bay's rectangle, and the strip just behind it (car bumpers overhang the kerb). */
const BAY_BACK = 0.35;
const bayExt = new Uint8Array(N);
for (const b of map.bays) {
  const w = b.p ? 6 : 2.5, dd = b.p ? 2.4 : 5;
  const tx = -b.uz, tz = b.ux;
  const mx = b.x - b.ux * (dd / 2), mz = b.z - b.uz * (dd / 2);
  const P = (a: number, d: number): V => [mx + tx * a + b.ux * d, mz + tz * a + b.uz * d];
  // (A little bigger than the bay, so tracing and simplifying the outline never shaves a corner off one.)
  fillPoly(seed, [P(-w / 2 - 0.2, 0), P(w / 2 + 0.2, 0), P(w / 2 + 0.2, dd + 0.2), P(-w / 2 - 0.2, dd + 0.2)]);
  fillPoly(bayExt, [P(-w / 2 + 0.05, dd - 0.2), P(w / 2 - 0.05, dd - 0.2), P(w / 2 - 0.05, dd + BAY_BACK), P(-w / 2 + 0.05, dd + BAY_BACK)]);
}
// Round off the inside corners (a morphological closing): you can turn a corner
// without scraping the kerb, and slivers of land between two roads are road.
const CLOSE = 2.5;
const dSeed = edt(seed);
const grown = new Uint8Array(N);
for (let i = 0; i < N; i++) grown[i] = dSeed[i] <= (CLOSE / RES) ** 2 ? 0 : 1; // 1 = outside the grown area
const dOut = edt(grown);

const buildings = new Uint8Array(N);
for (const b of map.buildings) fillPoly(buildings, b.pts);
const walk = new Uint8Array(N);
for (const w of map.walkways) fillPoly(walk, w);

const drive = new Uint8Array(N);
for (let i = 0; i < N; i++) {
  const closed = dOut[i] > (CLOSE / RES) ** 2 - 1e-6;
  if (seed[i] || ((closed || bayExt[i]) && !buildings[i] && !(walk[i] && !bayExt[i]))) drive[i] = 1;
}

// ---------------------------------------------------------------- land cover

// Kinds of ground, lowest priority first (a cell keeps the highest kind that covers it).
const KINDS = ['grass', 'park', 'scrub', 'wood', 'dirt', 'paved', 'parking', 'playground', 'pitch', 'water', 'motorway', 'walkway', 'building', 'drive'] as const;
type Kind = (typeof KINDS)[number];
const K = Object.fromEntries(KINDS.map((k, i) => [k, i])) as Record<Kind, number>;
const cls = new Uint8Array(N); // 0 = grass
const paint = (mask: Uint8Array, kind: Kind) => { const v = K[kind]; for (let i = 0; i < N; i++) if (mask[i] && cls[i] < v) cls[i] = v; };
const polyMask = (rings: V[][]) => { const m = new Uint8Array(N); for (const r of rings) fillPoly(m, r); return m; };

function landKind(t: Record<string, string>): Kind | null {
  if (t.leisure === 'park' || t.leisure === 'garden' || t.landuse === 'grass' || t.landuse === 'recreation_ground' || t.landuse === 'village_green') return 'park';
  if (t.natural === 'wood' || t.landuse === 'forest' || t.natural === 'scrub') return 'wood';
  if (t.landuse === 'construction') return 'dirt';
  // Vacant plots here are overgrown, not bare earth.
  if (t.landuse === 'brownfield' || t.landuse === 'greenfield') return 'scrub';
  if (t.amenity === 'parking' && t.parking !== 'multi-storey' && t.parking !== 'underground') return 'parking';
  if (t.leisure === 'playground') return 'playground';
  if (t.leisure === 'pitch') return 'pitch';
  if (t.natural === 'water' || t.leisure === 'swimming_pool') return 'water';
  return null;
}
const inCtx = (pts: V[]) => pts.some((p) => p[0] >= CB.x0 && p[0] <= CB.x1 && p[1] >= CB.z0 && p[1] <= CB.z1);
const osmAreas: (Area & { kind: Kind })[] = [];
for (const w of ways) {
  const k = landKind(w.tags);
  if (!k || w.refs.length < 4 || w.refs[0] !== w.refs[w.refs.length - 1] || !inCtx(w.pts)) continue;
  osmAreas.push({ tags: w.tags, rings: [w.pts.slice(0, -1)], kind: k });
}
for (const a of relAreas) {
  const k = landKind(a.tags);
  if (k && a.rings.some(inCtx)) osmAreas.push({ ...a, kind: k });
}
const byPriority = (a: { kind: Kind }, b: { kind: Kind }) => K[a.kind] - K[b.kind];
for (const a of osmAreas.slice().sort(byPriority)) if (a.kind !== 'paved') paint(polyMask(a.rings), a.kind);

// Paved: a strip round every building (shop aprons, back lanes, porches) and the footpaths.
const dBld = edt(buildings);
const apron = new Uint8Array(N);
const isHouse = new Uint8Array(N);
for (const b of map.buildings) if (['house', 'terrace', 'semidetached_house', 'detached', 'bungalow', 'residential'].includes(b.kind)) fillPoly(isHouse, b.pts);
const dHouse = edt(isHouse);
for (let i = 0; i < N; i++) {
  const d = distM(dBld, i);
  // Houses get a narrow apron (gardens round them), shops and offices a wider one.
  if (d <= 1.2 || (d <= 2.2 && distM(dHouse, i) > d + 0.01)) apron[i] = 1;
}
for (const w of ways) {
  const hw = w.tags.highway;
  if ((hw === 'footway' || hw === 'path' || hw === 'steps' || hw === 'pedestrian') && w.tags.footway !== 'crossing' && inCtx(w.pts)) fillBand(apron, w.pts, 1.6);
}
for (let i = 0; i < N; i++) if (apron[i] && cls[i] < K.paved && cls[i] !== K.parking) cls[i] = K.paved;

// The motorway on the ground (flyovers are drawn in the air and leave the ground alone).
interface Hwy { pts: V[]; w: number; lanes: number; layer: number; bridge: boolean; link: boolean; refs: string[] }
const hwys: Hwy[] = [];
for (const w of ways) {
  const hw = w.tags.highway;
  if ((hw !== 'motorway' && hw !== 'motorway_link' && hw !== 'trunk' && hw !== 'trunk_link') || !inCtx(w.pts)) continue;
  const lanes = Math.max(1, Number(w.tags.lanes) || (hw.endsWith('link') ? 1 : 2));
  const bridge = w.tags.bridge === 'yes' || w.tags.bridge === 'viaduct';
  hwys.push({ pts: w.pts, w: lanes * 3.5 + 2, lanes, layer: bridge ? Math.max(1, Number(w.tags.layer) || 1) : 0, bridge, link: hw.endsWith('link'), refs: w.refs });
}
const mway = new Uint8Array(N);
for (const h of hwys) if (!h.bridge) fillBand(mway, h.pts, h.w + 1);
paint(mway, 'motorway');
paint(walk, 'walkway');
paint(buildings, 'building');
paint(drive, 'drive');

// ---------------------------------------------------------------- outlines (marching squares)

/**
 * Outlines of the set cells, as closed loops of points, simplified. Going
 * round, the set side is always on the left as seen from above with +x right
 * and +z down the screen (north up): outer rings run anticlockwise on screen,
 * which is a negative signed area (ringArea) in x,z, and holes the other way.
 * So the outside of an outline is to the right of each edge: (-dz, dx).
 */
function trace(mask: Uint8Array, tol: number, minArea: number): V[][] {
  const at = (i: number, j: number) => (i >= 0 && j >= 0 && i < W && j < H ? mask[j * W + i] : 0);
  // Corner points live on cell-edge midpoints: key = (2i+1 or 2i, 2j...) on a doubled grid.
  const next = new Map<number, number>(); // start key -> end key
  const KEYW = 2 * W + 8;
  const key = (u: number, v: number) => (v + 4) * KEYW + (u + 4);
  const add = (a: number, b: number) => next.set(a, b);
  for (let j = -1; j < H; j++) {
    for (let i = -1; i < W; i++) {
      // Square with sample corners tl=(i,j) tr=(i+1,j) br=(i+1,j+1) bl=(i,j+1) (cell centres).
      const tl = at(i, j), tr = at(i + 1, j), br = at(i + 1, j + 1), bl = at(i, j + 1);
      const c = tl * 8 + tr * 4 + br * 2 + bl;
      if (c === 0 || c === 15) continue;
      // Edge midpoints on the doubled grid (cell centre i -> 2i+1).
      const T = key(2 * i + 2, 2 * j + 1), R = key(2 * i + 3, 2 * j + 2), Bm = key(2 * i + 2, 2 * j + 3), L = key(2 * i + 1, 2 * j + 2);
      // Inside on the left of each segment (in x right, z down coordinates "left" = counter-clockwise).
      switch (c) {
        case 1: add(Bm, L); break;
        case 2: add(R, Bm); break;
        case 3: add(R, L); break;
        case 4: add(T, R); break;
        case 5: add(T, L); add(Bm, R); break; // tr + bl (kept apart)
        case 6: add(T, Bm); break;
        case 7: add(T, L); break;
        case 8: add(L, T); break;
        case 9: add(Bm, T); break;
        case 10: add(L, Bm); add(R, T); break; // tl + br
        case 11: add(R, T); break;
        case 12: add(L, R); break;
        case 13: add(Bm, R); break;
        case 14: add(L, Bm); break;
      }
    }
  }
  const loops: V[][] = [];
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const ring: V[] = [];
    let k = start;
    for (let guard = 0; guard < 5e6; guard++) {
      if (seen.has(k)) break;
      seen.add(k);
      const u = (k % KEYW) - 4, v = Math.floor(k / KEYW) - 4;
      ring.push([X0 + (u / 2) * RES, Z0 + (v / 2) * RES]);
      const n = next.get(k);
      if (n === undefined) break;
      k = n;
    }
    if (ring.length < 4) continue;
    const s = simplifyRing(ring, tol);
    if (s.length >= 3 && Math.abs(ringArea(s)) >= minArea) loops.push(s);
  }
  return loops;
}
function ringArea(p: V[]) {
  let a = 0;
  for (let k = 0, l = p.length - 1; k < p.length; l = k++) a += p[l][0] * p[k][1] - p[k][0] * p[l][1];
  return a / 2;
}
function simplifyRing(p: V[], tol: number): V[] {
  // Split at the two points farthest apart, simplify each half (Douglas-Peucker).
  let far = 0, fd = -1;
  for (let k = 1; k < p.length; k++) { const d = (p[k][0] - p[0][0]) ** 2 + (p[k][1] - p[0][1]) ** 2; if (d > fd) { fd = d; far = k; } }
  const a = dp(p.slice(0, far + 1), tol), b = dp(p.slice(far).concat([p[0]]), tol);
  return a.slice(0, -1).concat(b.slice(0, -1));
}
function dp(p: V[], tol: number): V[] {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, az] = p[a], [bx, bz] = p[b];
    const ex = bx - ax, ez = bz - az, l = Math.hypot(ex, ez) || 1e-9;
    let best = -1, bd = tol;
    for (let k = a + 1; k < b; k++) {
      const d = Math.abs((p[k][0] - ax) * ez - (p[k][1] - az) * ex) / l;
      if (d > bd) { bd = d; best = k; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return p.filter((_, k) => keep[k]);
}
/** Group loops into polygons: each outer ring (negative signed area: see trace) with the holes inside it. */
function polygons(loops: V[][]): V[][][] {
  const outers = loops.filter((l) => ringArea(l) < 0).map((l) => ({ ring: l, area: -ringArea(l), holes: [] as V[][] }));
  outers.sort((a, b) => a.area - b.area);
  for (const h of loops.filter((l) => ringArea(l) > 0)) {
    const o = outers.find((o) => pointInRing(o.ring, h[0][0] + 1e-3, h[0][1] + 1e-3) || pointInRing(o.ring, h[1][0], h[1][1]));
    if (o) o.holes.push(h);
  }
  return outers.map((o) => [o.ring, ...o.holes]);
}
function pointInRing(p: V[], x: number, z: number) {
  let c = false;
  for (let k = 0, l = p.length - 1; k < p.length; l = k++) {
    if ((p[k][1] > z) !== (p[l][1] > z) && x < ((p[l][0] - p[k][0]) * (z - p[k][1])) / (p[l][1] - p[k][1]) + p[k][0]) c = !c;
  }
  return c;
}

const kindMask = (k: Kind) => { const m = new Uint8Array(N); const v = K[k]; for (let i = 0; i < N; i++) if (cls[i] === v) m[i] = 1; return m; };
const drivePolys = polygons(trace(drive, 0.12, 2));
/** Every ring of the drivable area (outer rings and holes), in the order they're written out. */
const driveLoops = drivePolys.flat();
// What's on the far side of each outline edge (for the kerb): one letter per edge.
const LETTER: Record<Kind, string> = { grass: 'g', park: 'g', scrub: 'g', wood: 'g', dirt: 'd', paved: 'p', parking: 'c', playground: 'p', pitch: 'g', water: 'w', motorway: 'm', walkway: 'k', building: 'b', drive: 'r' };
const kindAt = (x: number, z: number): Kind | null => {
  const i = toI(x), j = toJ(z);
  return i < 0 || j < 0 || i >= W || j >= H ? null : KINDS[cls[j * W + i]];
};
const beyond = driveLoops.map((loop) => loop.map((a, k) => {
  const b = loop[(k + 1) % loop.length];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  // Right of the edge is outside the drivable area. Vote along the edge.
  const nx = -(b[1] - a[1]) / l, nz = (b[0] - a[0]) / l;
  const votes = new Map<string, number>();
  const n = Math.max(1, Math.round(l / 0.5));
  for (let s = 0; s < n; s++) {
    const t = (s + 0.5) / n;
    const k2 = kindAt(a[0] + (b[0] - a[0]) * t + nx * 0.45, a[1] + (b[1] - a[1]) * t + nz * 0.45);
    const ch = k2 ? LETTER[k2] : 'x';
    votes.set(ch, (votes.get(ch) ?? 0) + 1);
  }
  return [...votes].sort((p, q) => q[1] - p[1])[0][0];
}).join(''));

const areas: Record<string, V[][][]> = {};
for (const k of ['park', 'scrub', 'wood', 'dirt', 'paved', 'parking', 'playground', 'pitch', 'water'] as Kind[]) areas[k] = polygons(trace(kindMask(k), 0.2, 1.5));

// ---------------------------------------------------------------- trees

function rng(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = rng(7071);
const dDrive = edt(drive);
// Distance to anything that isn't green ground (trunks stay off paving, car parks, water...).
const notGreen = new Uint8Array(N);
for (let i = 0; i < N; i++) notGreen[i] = cls[i] === K.grass || cls[i] === K.park || cls[i] === K.scrub || cls[i] === K.wood || cls[i] === K.dirt ? 0 : 1;
const dHard = edt(notGreen);
const dMway = edt(mway);
// Tree kinds: 0 rain tree (wide umbrella), 1 round broadleaf, 2 palm, 3 shrub, 4 forest tree.
const trees: number[] = [];
const placed: V[] = [];
const tooClose = (x: number, z: number, r: number) => placed.some((p) => (p[0] - x) ** 2 + (p[1] - z) ** 2 < r * r);
const SP = 4.5;
const cand: V[] = [];
for (let z = CB.z0 + SP / 2; z < CB.z1; z += SP) for (let x = CB.x0 + SP / 2; x < CB.x1; x += SP) cand.push([x + (rnd() - 0.5) * SP * 0.9, z + (rnd() - 0.5) * SP * 0.9]);
const grid = new Map<string, V[]>();
const near = (x: number, z: number, r: number) => {
  const out: V[] = [];
  for (let a = Math.floor((x - r) / 10); a <= Math.floor((x + r) / 10); a++) for (let b = Math.floor((z - r) / 10); b <= Math.floor((z + r) / 10); b++) out.push(...(grid.get(`${a},${b}`) ?? []));
  return out.filter((p) => (p[0] - x) ** 2 + (p[1] - z) ** 2 < r * r);
};
for (const [x, z] of cand) {
  const i = toI(x), j = toJ(z);
  if (i < 0 || j < 0 || i >= W || j >= H) continue;
  const c = j * W + i;
  const kind = KINDS[cls[c]];
  if (kind !== 'grass' && kind !== 'park' && kind !== 'scrub' && kind !== 'wood' && kind !== 'dirt') continue;
  const dd = distM(dDrive, c), db = distM(dBld, c), dh = distM(dHard, c), dm = distM(dMway, c);
  if (dd < 1.6 || db < 2 || dh < 0.8 || dm < 2) continue;
  const roomy = Math.min(dd, db + 1.5, dh + 1.5, dm + 1);
  let p: number;
  if (kind === 'wood') p = 0.9;
  else if (kind === 'dirt') p = 0.06;
  else if (kind === 'park') p = 0.4;
  else if (kind === 'scrub') p = 0.5;
  else p = dd < 9 ? 0.42 : 0.24; // verges get street trees
  // Fewer out in the scenery (gardens, far side of the motorway) than in the streets you drive.
  if (x < B.x0 || x > B.x1 || z < B.z0 || z > B.z1) p *= 0.6;
  if (rnd() > p) continue;
  // What grows here, and how big it can get without reaching over the road (or into a wall).
  let t: number, r: number;
  const q = rnd();
  if (kind === 'wood') { t = q < 0.8 ? 4 : 0; r = 2.6 + rnd() * 2.2; }
  else if (kind === 'scrub') { t = q < 0.6 ? 3 : q < 0.85 ? 1 : 4; r = t === 3 ? 0.8 + rnd() * 0.9 : 2 + rnd() * 1.6; }
  else if (roomy < 3) { t = q < 0.55 ? 3 : 2; r = t === 3 ? 0.7 + rnd() * 0.5 : 2.2; }
  else if (q < 0.42) { t = 0; r = 3.4 + rnd() * 2.6; }
  else if (q < 0.78) { t = 1; r = 2.2 + rnd() * 1.4; }
  else if (q < 0.9) { t = 2; r = 2.2 + rnd() * 0.6; }
  else { t = 3; r = 0.7 + rnd() * 0.6; }
  // No canopy over the road or the bays (it would hide your car from the overhead camera).
  r = Math.min(r, dd + 0.4, db + 1.8, dm + 1);
  if (t === 0 && r < 2.6) t = 1;
  if (t === 1 && r < 1.6) { t = 3; r = Math.min(1.2, r); }
  if (t !== 3 && near(x, z, r * 0.9 + 1).length) continue;
  if (t === 3 && near(x, z, 1.2).length) continue;
  const key = `${Math.floor(x / 10)},${Math.floor(z / 10)}`;
  if (!grid.has(key)) grid.set(key, []);
  grid.get(key)!.push([x, z]);
  placed.push([x, z]);
  trees.push(r2(x), r2(z), t, Math.round(r * 10) / 10);
}
// Trees mapped one by one in OSM.
for (const n of osmNodes.values()) {
  if (n.tags.natural !== 'tree') continue;
  const [x, z] = proj(n.lat, n.lon);
  if (x < CB.x0 || x > CB.x1 || z < CB.z0 || z > CB.z1 || tooClose(x, z, 2)) continue;
  const c = toJ(z) * W + toI(x);
  if (drive[c] || buildings[c]) continue;
  trees.push(r2(x), r2(z), 0, Math.round(Math.min(4.5, distM(dDrive, c) + 0.4) * 10) / 10);
}
console.log(`${trees.length / 4} trees`);

// ---------------------------------------------------------------- cars in the car parks

const lotCars: number[] = [];
const lotRnd = rng(99);
const parkingMask = kindMask('parking');
const lotOk = (x: number, z: number) => { const i = toI(x), j = toJ(z); return i >= 0 && j >= 0 && i < W && j < H && parkingMask[j * W + i] === 1; };
const carRects: V[][] = [];
const rectsOverlap = (A: V[], Bq: V[]) => {
  for (const poly of [A, Bq]) for (let k = 0; k < 4; k++) {
    const p = poly[k], q = poly[(k + 1) % 4];
    const nx = q[1] - p[1], nz = p[0] - q[0];
    const pa = A.map((v) => v[0] * nx + v[1] * nz), pb = Bq.map((v) => v[0] * nx + v[1] * nz);
    if (Math.max(...pa) <= Math.min(...pb) || Math.max(...pb) <= Math.min(...pa)) return false;
  }
  return true;
};
function tryCar(x: number, z: number, ux: number, uz: number) {
  // (ux, uz) = the way the car points. Slot 2.5 x 5 m.
  const tx = -uz, tz = ux;
  const R = (a: number, d: number): V => [x + tx * a + ux * d, z + tz * a + uz * d];
  const rect = [R(-1.2, -2.45), R(1.2, -2.45), R(1.2, 2.45), R(-1.2, 2.45)];
  if (!rect.every((p) => lotOk(p[0], p[1])) || !lotOk(x, z)) return false;
  if (carRects.some((r) => Math.abs(r[0][0] - rect[0][0]) < 8 && Math.abs(r[0][1] - rect[0][1]) < 8 && rectsOverlap(r, rect))) return false;
  carRects.push(rect);
  lotCars.push(r2(x), r2(z), Math.round(Math.atan2(ux, uz) * 1000) / 1000);
  return true;
}
// Rows nose-in along every car-park edge that faces a road, then rows behind them.
driveLoops.forEach((loop, li) => {
  loop.forEach((a, k) => {
    if (beyond[li][k] !== 'c') return;
    const b = loop[(k + 1) % loop.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 2.5) return;
    const ex = (b[0] - a[0]) / l, ez = (b[1] - a[1]) / l;
    const nx = -ez, nz = ex; // into the car park (right of the edge, outside the drivable area)
    for (let s = 1.3; s <= l - 1.3; s += 2.6) {
      for (const depth of [2.6, 7.8]) {
        const x = a[0] + ex * s + nx * depth, z = a[1] + ez * s + nz * depth;
        tryCar(x, z, depth < 5 ? -nx : nx, depth < 5 ? -nz : nz);
      }
    }
  });
});
// Big car parks: fill the rest with rows (two rows back to back, then an aisle) along the longest side.
for (const a of osmAreas) {
  if (a.kind !== 'parking') continue;
  const ring = a.rings[0];
  let best = 0, ang = 0;
  for (let k = 0; k < ring.length; k++) {
    const p = ring[k], q = ring[(k + 1) % ring.length];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l > best) { best = l; ang = Math.atan2(q[1] - p[1], q[0] - p[0]); }
  }
  const ex = Math.cos(ang), ez = Math.sin(ang), nx = -ez, nz = ex;
  const xs = ring.map((p) => p[0] * ex + p[1] * ez), ns = ring.map((p) => p[0] * nx + p[1] * nz);
  for (let n = Math.min(...ns) + 2.5; n < Math.max(...ns); n += 16) {
    for (const [off, dir] of [[0, 1], [5.1, -1]] as const) {
      for (let s = Math.min(...xs) + 1.3; s < Math.max(...xs); s += 2.6) {
        const x = ex * s + nx * (n + off), z = ez * s + nz * (n + off);
        if (lotRnd() < 0.95) tryCar(x, z, nx * dir, nz * dir);
      }
    }
  }
}
console.log(`${lotCars.length / 3} cars in the car parks`);

// ---------------------------------------------------------------- fences

const fences: { kind: string; pts: number[] }[] = [];
for (const a of osmAreas) {
  const kind = a.kind === 'dirt' && a.tags.landuse === 'construction' ? 'hoarding' : a.kind === 'pitch' ? 'mesh' : null;
  if (!kind) continue;
  for (const ring of a.rings) {
    // Just inside the outline, broken wherever that would be on the road or in a building.
    const inset = shrinkRing(ring, 0.8);
    const pts: { p: V; ok: boolean }[] = [];
    for (let k = 0; k < inset.length; k++) {
      const p = inset[k], q = inset[(k + 1) % inset.length];
      const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 1.5));
      for (let s = 0; s < n; s++) {
        const x = p[0] + ((q[0] - p[0]) * s) / n, z = p[1] + ((q[1] - p[1]) * s) / n;
        const kk = kindAt(x, z);
        pts.push({ p: [x, z], ok: !(kk === 'drive' || kk === 'building' || kk === 'walkway' || kk === null) });
      }
    }
    // Start the walk at a gap (if there is one) so a run never wraps round the start.
    const gap = pts.findIndex((q) => !q.ok);
    const order = gap < 0 ? pts.concat([pts[0]]) : pts.slice(gap).concat(pts.slice(0, gap));
    let run: V[] = [];
    const flush = () => { if (run.length >= 2) fences.push({ kind, pts: dp(run, 0.05).flatMap((p) => [r2(p[0]), r2(p[1])]) }); run = []; };
    for (const q of order) {
      if (q.ok) run.push(q.p);
      else flush();
    }
    flush();
  }
}
function shrinkRing(ring: V[], d: number): V[] {
  const sgn = ringArea(ring) > 0 ? 1 : -1;
  return ring.map((p, k) => {
    const a = ring[(k - 1 + ring.length) % ring.length], b = ring[(k + 1) % ring.length];
    const n1 = norm([-(p[1] - a[1]), p[0] - a[0]]), n2 = norm([-(b[1] - p[1]), b[0] - p[0]]);
    const n = norm([n1[0] + n2[0], n1[1] + n2[1]]);
    return [p[0] + n[0] * d * sgn, p[1] + n[1] * d * sgn] as V;
  });
}
function norm(v: V): V { const l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; }

// ---------------------------------------------------------------- motorway (scenery)

// Height of every node: on the ground if any ground-level way uses it, else its flyover's deck.
const LAYER_H = 6.8;
const nodeH = new Map<string, number>();
for (const h of hwys) for (const r of [h.refs[0], h.refs[h.refs.length - 1]]) {
  const want = h.bridge ? h.layer * LAYER_H : 0;
  nodeH.set(r, nodeH.has(r) ? Math.min(nodeH.get(r)!, want) : want);
}
const SLOPE = 0.06;
const highway = hwys.map((h) => {
  const s: number[] = [0];
  for (let k = 1; k < h.pts.length; k++) s.push(s[k - 1] + Math.hypot(h.pts[k][0] - h.pts[k - 1][0], h.pts[k][1] - h.pts[k - 1][1]));
  const L = s[s.length - 1];
  const top = h.layer * LAYER_H;
  const hA = nodeH.get(h.refs[0]) ?? top, hB = nodeH.get(h.refs[h.refs.length - 1]) ?? top;
  // Climb from whichever end is lower at a steady gradient, capped at the deck height.
  const ys = s.map((d) => (h.bridge ? Math.min(top, hA + d * SLOPE, hB + (L - d) * SLOPE) : 0));
  return { w: Math.round(h.w * 10) / 10, lanes: h.lanes, link: h.link ? 1 : 0, bridge: h.bridge ? 1 : 0, pts: h.pts.flatMap((p, k) => [r2(p[0]), r2(ys[k]), r2(p[1])]) };
});

// ---------------------------------------------------------------- elevated railway (scenery)

// The LRT on its viaduct: each track as a polyline at deck height (from its layer),
// cut to the stretch near the map so a train running along it stays in view.
const rail: { y: number; pts: number[] }[] = [];
const RAIL_PAD = 80;
const nearCtx = (p: V) => p[0] > CB.x0 - RAIL_PAD && p[0] < CB.x1 + RAIL_PAD && p[1] > CB.z0 - RAIL_PAD && p[1] < CB.z1 + RAIL_PAD;
for (const w of ways) {
  const r = w.tags.railway;
  if ((r !== 'light_rail' && r !== 'subway' && r !== 'rail' && r !== 'monorail') || !w.tags.bridge || !inCtx(w.pts)) continue;
  const y = Math.max(1, Number(w.tags.layer) || 1) * 3.6;
  let run: V[] = [];
  const flush = () => { if (run.length >= 2) rail.push({ y, pts: run.flatMap((p) => [r2(p[0]), r2(p[1])]) }); run = []; };
  for (const p of w.pts) { if (nearCtx(p)) run.push(p); else flush(); }
  flush();
}

// ---------------------------------------------------------------- write

const flat = (rings: V[][][]) => rings.map((poly) => poly.map((ring) => ring.flatMap((p) => [r2(p[0]), r2(p[1])])));
const out = {
  note: 'Generated by scripts/landscape.ts from the map and OpenStreetMap (© OpenStreetMap contributors, ODbL 1.0). Trees, car-park cars and paving are placed by rule.',
  drive: flat(drivePolys),
  /** For every ring of `drive` in order (outer, its holes, next outer...): what's beyond each edge. */
  beyond,
  areas: Object.fromEntries(Object.entries(areas).map(([k, v]) => [k, flat(v)])),
  trees,
  lotCars,
  fences,
  highway,
  rail,
};
const file = `src/world/maps/${mapId}-land.json`;
writeFileSync(file, JSON.stringify(out));
const inPlay = (l: V[]) => l.some((p) => p[0] > B.x0 && p[0] < B.x1 && p[1] > B.z0 && p[1] < B.z1);
console.log(`${driveLoops.length} drivable outlines (${driveLoops.filter(inPlay).length} in play), ${driveLoops.reduce((n, l) => n + l.length, 0)} points`);
console.log(`areas: ${Object.entries(areas).map(([k, v]) => `${k} ${v.length}`).join(', ')}`);
console.log(`${fences.length} fences, ${highway.length} motorway pieces, ${rail.length} railway viaducts`);
console.log(`wrote ${file} (${(JSON.stringify(out).length / 1024).toFixed(0)} KB)`);
