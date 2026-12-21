import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Physics } from '../core/physics.ts';
import { BOUNDS, bayDims, KERB_H, MAP, MAP_DEF, ROADS, frameAt, polylineLength, type V2 } from './mapData.ts';
import type { Poi, PoiCat } from './maps.ts';
import { addKerbWalls, buildLandscape } from './landscape.ts';
import { NightLights } from './nightLights.ts';
import { VEHICLE_NIGHT } from '../vehicle/carMesh.ts';

// Builds the 3D world from the OpenStreetMap-derived level: road surfaces,
// parking bays and markings, the five-foot ways, every building footprint
// extruded to a shophouse height, signboards on street-facing walls (with the
// real restaurants and shops from OpenStreetMap on their own lots), one-way /
// no-entry signs at the real street entrances, and the colliders.
// Everything repeated is merged into a few big meshes (one draw call each).

const C = {
  grass: '#6c7b52',
  base: '#a39d90',
  asphalt: '#4d5056',
  service: '#45484d',
  bay: '#55585e',
  walkway: '#c3b8a4',
  white: '#ecebe4',
  yellow: '#e2b42b',
  window: '#2a3744',
  pole: '#5d646b',
};

const FACADES = ['#e9d9b4', '#f0c79d', '#cfe1c3', '#bcd4e6', '#f2e3c6', '#e6b8a2', '#d9d0e8', '#f4efe4', '#c9b79c', '#a9c4b8', '#f1d27a', '#e8a87c', '#d4e4ef'];
const HOUSES = ['#e8e2d6', '#f2efe8', '#d9d2c3', '#cfc9bd'];

// Made-up names for shop lots that have no business on OpenStreetMap.
const SHOPS: { name: string; bg: string; fg: string }[] = [
  { name: 'RESTORAN NASI KANDAR SELERA', bg: '#c0392b', fg: '#fff' },
  { name: 'KEDAI KOPI SRI MAJU 茶室', bg: '#1f5fa8', fg: '#fff' },
  { name: 'BAK KUT TEH 肉骨茶', bg: '#7b1e1e', fg: '#ffd45c' },
  { name: 'KLINIK BAHAGIA', bg: '#ffffff', fg: '#1d7a46' },
  { name: 'DOBI LAJU', bg: '#2a9fd6', fg: '#fff' },
  { name: 'KEDAI GUNTING RAMBUT', bg: '#f6f1e1', fg: '#b3202a' },
  { name: 'FARMASI SIHAT', bg: '#2e8b57', fg: '#fff' },
  { name: 'KEDAI TELEFON 88', bg: '#ffcc00', fg: '#111' },
  { name: 'OPTIKAL JELAS', bg: '#ffffff', fg: '#1f4e9c' },
  { name: 'TUISYEN CEMERLANG', bg: '#4b2c83', fg: '#fff' },
  { name: 'RESTORAN MEE UDANG 虾面', bg: '#e67e22', fg: '#fff' },
  { name: 'KEDAI RUNCIT MURAH', bg: '#16a085', fg: '#fff' },
  { name: 'ROTI CANAI CORNER', bg: '#f1c40f', fg: '#7a1f00' },
  { name: 'SALUN AYU', bg: '#e91e63', fg: '#fff' },
  { name: 'KEDAI EMAS KILAU 金铺', bg: '#b8860b', fg: '#fff' },
  { name: 'PERABOT JAYA', bg: '#34495e', fg: '#fff' },
  { name: 'HOTEL BAJET 99', bg: '#8e44ad', fg: '#fff' },
  { name: 'DIM SUM PAGI 点心', bg: '#c0392b', fg: '#ffe08a' },
  { name: 'KEDAI CAT & HARDWARE', bg: '#f39c12', fg: '#222' },
  { name: 'NASI LEMAK ANTARABANGSA', bg: '#27ae60', fg: '#fff' },
];

const TO_LET = { name: 'UNTUK DISEWA  TO LET', bg: '#f4f1e8', fg: '#c62828' };

// Real businesses from OpenStreetMap (scripts/osm-pois.ts), per map (MAP_DEF.pois).
// Each goes on the shop lot it's mapped in; a second one in the same lot gets an upstairs sign.

/** Signboard colours by kind of business (name text, board). Not brand colours: just the feel of the street. */
const PALETTES: Record<PoiCat, [string, string][]> = {
  food: [['#c0392b', '#fff'], ['#7b1e1e', '#ffd45c'], ['#d35400', '#fff'], ['#a93226', '#ffe08a'], ['#1e5631', '#fff'], ['#f1c40f', '#7a1f00']],
  fastfood: [['#d32f2f', '#ffeb3b'], ['#e65100', '#fff'], ['#0d47a1', '#fff']],
  cafe: [['#4e342e', '#ffe0b2'], ['#1b5e20', '#fff'], ['#00695c', '#fff'], ['#fce4ec', '#ad1457'], ['#212121', '#ffffff'], ['#ffecb3', '#5d4037']],
  bar: [['#1a237e', '#ffd54f'], ['#311b92', '#80deea'], ['#000000', '#ff4081']],
  bank: [['#0d47a1', '#fff'], ['#004d40', '#fff'], ['#b71c1c', '#fff'], ['#ffc107', '#111'], ['#263238', '#ffd54f']],
  health: [['#ffffff', '#1d7a46'], ['#ffffff', '#c62828'], ['#e8f5e9', '#1b5e20'], ['#ffffff', '#1565c0']],
  shop: [['#00897b', '#fff'], ['#f57c00', '#fff'], ['#1976d2', '#fff'], ['#fdd835', '#b71c1c'], ['#6a1b9a', '#fff'], ['#e91e63', '#fff']],
  hotel: [['#4a148c', '#fff'], ['#283593', '#ffd54f']],
  office: [['#37474f', '#fff'], ['#eceff1', '#263238']],
};

/** First-come order when two businesses share a lot: food gets the shop front. */
const SIGN_PRIORITY: Record<PoiCat, number> = { food: 0, fastfood: 0, cafe: 1, bar: 2, shop: 3, bank: 3, health: 4, hotel: 4, office: 5 };

function hashStr(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

type Sign = { lines: string[]; bg: string; fg: string };

/** The sign for a real business: its name (and Chinese name, if mapped) in its category's colours. */
function businessSign(p: Poi): Sign {
  const pal = PALETTES[p.cat];
  const [bg, fg] = pal[hashStr(p.name) % pal.length];
  const lines = [p.name.toUpperCase()];
  if (p.zh) lines.push(p.zh);
  return { lines, bg, fg };
}

const hasDOM = typeof document !== 'undefined';

/** Small deterministic random generator so the town looks the same every load. */
function seeded(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Collects many small geometries with a flat colour each, then merges them into one mesh. */
class Batch {
  private parts: THREE.BufferGeometry[] = [];
  private c = new THREE.Color();

  add(g: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
    const geo = g.index ? g.toNonIndexed() : g;
    if (geo !== g) g.dispose();
    this.c.set(color);
    const n = geo.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = this.c.r; arr[i * 3 + 1] = this.c.g; arr[i * 3 + 2] = this.c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    this.parts.push(geo);
  }

  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: THREE.ColorRepresentation, rotY = 0) {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    if (rotY) g.rotateY(rotY);
    g.translate(cx, cy, cz);
    this.add(g, color);
  }

  /** Flat polygon (x, z points) lying at height y, facing up. */
  poly(pts: V2[], y: number, color: THREE.ColorRepresentation) {
    const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ShapeGeometry(shape);
    g.rotateX(-Math.PI / 2);
    g.translate(0, y, 0);
    this.add(g, color);
  }

  /** Thin flat strip from a to b, `w` wide, at height y. */
  strip(a: V2, b: V2, w: number, y: number, color: THREE.ColorRepresentation) {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const l = Math.hypot(dx, dz);
    if (l < 1e-3) return;
    const nx = (dz / l) * (w / 2), nz = (-dx / l) * (w / 2);
    this.poly([[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]], y, color);
  }

  disc(x: number, z: number, r: number, y: number, color: THREE.ColorRepresentation, segs = 14) {
    const g = new THREE.CircleGeometry(r, segs);
    g.rotateX(-Math.PI / 2);
    g.translate(x, y, z);
    this.add(g, color);
  }

  /** Footprint extruded from y0 to y1. */
  prism(pts: V2[], y0: number, y1: number, color: THREE.ColorRepresentation) {
    const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    g.translate(0, y0, 0);
    this.add(g, color);
  }

  build(mat: THREE.Material, shadows: { cast?: boolean; receive?: boolean } = {}) {
    const merged = this.parts.length ? mergeGeometries(this.parts, false) : new THREE.BufferGeometry();
    for (const p of this.parts) p.dispose();
    this.parts = [];
    const mesh = new THREE.Mesh(merged ?? new THREE.BufferGeometry(), mat);
    mesh.castShadow = !!shadows.cast;
    mesh.receiveShadow = !!shadows.receive;
    mesh.matrixAutoUpdate = false;
    return mesh;
  }
}

type Face = { ex: number; ez: number; len: number; ox: number; oz: number; mx: number; mz: number };

/** Walls of a footprint that face a road (where shop signboards go). Malls set back behind a driveway reach further. */
function streetFaces(pts: V2[], reach = 7, aiOnly = true) {
  const out: Face[] = [];
  for (let k = 0; k < pts.length; k++) {
    const a = pts[k], c = pts[(k + 1) % pts.length];
    const ex = c[0] - a[0], ez = c[1] - a[1];
    const len = Math.hypot(ex, ez);
    if (len < 3) continue;
    const ox = ez / len, oz = -ex / len; // outward normal (counter-clockwise footprints)
    const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
    const road = ROADS.nearest(mx + ox * 6, mz + oz * 6, aiOnly);
    if (!road || road.dist > road.seg.width / 2 + reach) continue;
    out.push({ ex, ez, len, ox, oz, mx, mz });
  }
  return out;
}

/** Distance from a point to a footprint (0 inside). */
function distToFootprint(x: number, z: number, P: V2[]) {
  let inside = false, best = Infinity;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [ax, az] = P[j], [bx, bz] = P[i];
    if ((bz > z) !== (az > z) && x < ((ax - bx) * (z - bz)) / (az - bz) + bx) inside = !inside;
    const ex = bx - ax, ez = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
    best = Math.min(best, Math.hypot(x - (ax + ex * t), z - (az + ez * t)));
  }
  return inside ? 0 : best;
}

function footprintArea(P: V2[]) {
  let a = 0;
  for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(a / 2);
}

/** Bigger than this with 2+ businesses mapped inside, it's a mall or market hall rather than one shop lot. */
const MALL_AREA = 1000;
/** Width of one shop front along a mall's walls. */
const MALL_SECTION = 9;

/**
 * Big buildings with real businesses in them (within 1 m: mappers drop the pin on the wall line):
 * how many. With 2+ it's a mall (SS15 Courtyard, Subang Square...), with 1 a big
 * single business (a market hall, a hotel). Both are often set back behind a driveway or car park.
 */
function findBigShops(): Map<number, number> {
  const out = new Map<number, number>();
  MAP.buildings.forEach((b, i) => {
    if (!b.play || footprintArea(b.pts) < MALL_AREA) return;
    let n = 0;
    for (const p of MAP_DEF.pois) if (distToFootprint(p.x, p.z, b.pts) <= 1) n++;
    if (n) out.set(i, n);
  });
  return out;
}
const mallsOf = (big: Map<number, number>) => new Set([...big].filter(([, n]) => n >= 2).map(([i]) => i));

/** Street-facing walls of every building in play (big shops reach further, over their driveways and car parks). */
function buildingFaces(big: Map<number, number>) {
  return MAP.buildings.map((b, i) => (!b.play ? [] : big.has(i) ? streetFaces(b.pts, 16, false) : streetFaces(b.pts)));
}

/** A mall's walls cut into shop-wide sections, longest wall first: one tenant's board each. */
function mallSections(faces: Face[]): Face[] {
  const out: Face[] = [];
  for (const f of faces.slice().sort((a, b) => b.len - a.len)) {
    const n = Math.max(1, Math.floor(f.len / MALL_SECTION));
    for (let k = 0; k < n; k++) {
      const off = ((k + 0.5) / n - 0.5) * f.len;
      out.push({ ...f, mx: f.mx + (f.ex / f.len) * off, mz: f.mz + (f.ez / f.len) * off, len: f.len / n });
    }
  }
  return out;
}

interface LotSigns { main?: Poi; upper?: Poi; /** Malls only: every business inside, the mall's own name first. */ tenants?: Poi[] }

/**
 * Which real business goes on which building: the lot it's mapped inside, or
 * failing that the nearest shop lot within 15 m. Food goes first; if its lot
 * already has a shop front, a business gets the upstairs sign, then the lot next door.
 * In a mall every business inside gets its own board along the walls (and upstairs once those run out).
 */
function placeBusinesses(faces: Face[][], malls: Set<number>) {
  const placed = new Map<number, LotSigns>();
  const order = MAP_DEF.pois.slice().sort((a, b) => SIGN_PRIORITY[a.cat] - SIGN_PRIORITY[b.cat]);
  for (const p of order) {
    const cands: { i: number; d: number }[] = [];
    MAP.buildings.forEach((b, i) => {
      if (!b.play || faces[i].length === 0) return;
      const d = distToFootprint(p.x, p.z, b.pts);
      // Any building it's actually in; otherwise only shop lots nearby.
      if (d === 0 || (d < 15 && (b.kind === 'commercial' || b.kind === 'retail'))) cands.push({ i, d });
    });
    cands.sort((a, b) => a.d - b.d);
    if (!cands.length) continue;
    const slot = (i: number) => {
      let sl = placed.get(i);
      if (!sl) placed.set(i, (sl = {}));
      return sl;
    };
    if (malls.has(cands[0].i) && cands[0].d <= 1) {
      const sl = slot(cands[0].i);
      const room = mallSections(faces[cands[0].i]).length * 2; // a board along the front, then upstairs
      sl.tenants ??= [];
      if (sl.tenants.length < room) {
        if (p.mall) sl.tenants.unshift(p);
        else sl.tenants.push(p);
      }
      continue;
    }
    const freeFront = cands.find((c) => !placed.get(c.i)?.main);
    const freeUpstairs = cands.find((c) => !placed.get(c.i)?.upper);
    const own = slot(cands[0].i);
    const eatery = p.cat === 'food' || p.cat === 'fastfood' || p.cat === 'cafe' || p.cat === 'bar';
    if (eatery) {
      // Restaurants are on the ground floor: the lot next door rather than upstairs.
      if (freeFront) slot(freeFront.i).main = p;
      else if (freeUpstairs) slot(freeUpstairs.i).upper = p;
    } else if (!own.main) own.main = p;
    else if (!own.upper) own.upper = p; // clinic, spa, tuition, office: upstairs is normal
    else if (freeFront) slot(freeFront.i).main = p;
    else if (freeUpstairs) slot(freeUpstairs.i).upper = p;
  }
  for (const [i, sl] of placed) if (!sl.main && !sl.upper && !sl.tenants?.length) placed.delete(i);
  return placed;
}

/** Which real businesses get a signboard, and which don't (for tests and debugging). */
export function shopSignPlan() {
  const big = findBigShops();
  const placed = placeBusinesses(buildingFaces(big), mallsOf(big));
  const onSign = new Set<Poi>();
  for (const slot of placed.values()) {
    if (slot.main) onSign.add(slot.main);
    if (slot.upper) onSign.add(slot.upper);
    for (const t of slot.tenants ?? []) onSign.add(t);
  }
  // (Not counting places inside scenery buildings outside the streets you play in, like a petrol station at the edge.)
  const inPoly = (P: [number, number][], x: number, z: number) => {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      if ((P[i][1] > z) !== (P[j][1] > z) && x < ((P[j][0] - P[i][0]) * (z - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
    }
    return c;
  };
  const scenery = (p: Poi) => MAP.buildings.some((b) => !b.play && inPoly(b.pts, p.x, p.z));
  const inArea = MAP_DEF.pois.filter((p) => p.x > BOUNDS.x0 && p.x < BOUNDS.x1 && p.z > BOUNDS.z0 && p.z < BOUNDS.z1 && !scenery(p));
  return {
    inArea: inArea.length,
    placed: inArea.filter((p) => onSign.has(p)),
    missing: inArea.filter((p) => !onSign.has(p)),
    upstairs: [...placed.values()].filter((s) => s.upper).map((s) => s.upper!),
    malls: [...placed.entries()].filter(([, s]) => s.tenants).map(([i, s]) => ({ building: i, tenants: s.tenants!.map((t) => t.name) })),
  };
}

/** Draw a signboard (board, border, centred text lines) into a canvas region. */
function drawSign(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, lines: string[], bg: string, fg: string, fontPx: number) {
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = 6;
  ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lh = h / lines.length;
  lines.forEach((line, i) => {
    let size = fontPx / Math.max(1, lines.length * 0.75);
    const font = (px: number) => `900 ${px}px "Arial Black", "Helvetica Neue", Arial, "PingFang SC", "Hiragino Sans GB", sans-serif`;
    ctx.font = font(size);
    while (ctx.measureText(line).width > w - 30 && size > 10) ctx.font = font((size -= 2));
    ctx.fillText(line, x + w / 2, y + lh * (i + 0.5) + 2);
  });
}

function textTexture(lines: string[], bg: string, fg: string, w = 512, h = 96, fontPx = 46) {
  if (!hasDOM) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  drawSign(canvas.getContext('2d')!, 0, 0, w, h, lines, bg, fg, fontPx);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function arrowShape() {
  const s = new THREE.Shape();
  s.moveTo(-0.2, -1.6);
  s.lineTo(0.2, -1.6);
  s.lineTo(0.2, 0.3);
  s.lineTo(0.6, 0.3);
  s.lineTo(0, 1.6);
  s.lineTo(-0.6, 0.3);
  s.lineTo(-0.2, 0.3);
  s.closePath();
  return s;
}

/** Vertical textured quads (signs) grouped by texture into one mesh each. */
class SignBatch {
  private groups = new Map<THREE.Texture | null, THREE.BufferGeometry[]>();
  add(tex: THREE.Texture | null, x: number, y: number, z: number, w: number, h: number, faceX: number, faceZ: number) {
    const g = new THREE.PlaneGeometry(w, h);
    g.rotateY(Math.atan2(faceX, faceZ));
    g.translate(x, y, z);
    if (!this.groups.has(tex)) this.groups.set(tex, []);
    this.groups.get(tex)!.push(g);
  }
  build(group: THREE.Group, glowMats: THREE.MeshStandardMaterial[], doubleSided = false) {
    for (const [tex, parts] of this.groups) {
      const mat = new THREE.MeshStandardMaterial({
        map: tex, emissiveMap: tex, emissive: tex ? 0xffffff : 0x000000, emissiveIntensity: 0.12, roughness: 0.6,
        side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      });
      if (!tex) mat.color.set('#ddd');
      glowMats.push(mat);
      const m = new THREE.Mesh(mergeGeometries(parts, false) ?? new THREE.BufferGeometry(), mat);
      m.matrixAutoUpdate = false;
      group.add(m);
      for (const p of parts) p.dispose();
    }
  }
}

/**
 * Shop signboards: every different sign is drawn once into one big texture
 * atlas and each board's quad points at its cell, so a hundred different shop
 * names still cost a single draw call.
 */
class SignAtlas {
  private designs = new Map<string, { lines: string[]; bg: string; fg: string; cell: number }>();
  private quads: { cell: number; g: THREE.PlaneGeometry }[] = [];

  add(sign: { lines: string[]; bg: string; fg: string }, x: number, y: number, z: number, w: number, h: number, faceX: number, faceZ: number) {
    const key = `${sign.lines.join('\n')}|${sign.bg}|${sign.fg}`;
    let d = this.designs.get(key);
    if (!d) {
      d = { ...sign, cell: this.designs.size };
      this.designs.set(key, d);
    }
    const g = new THREE.PlaneGeometry(w, h);
    g.rotateY(Math.atan2(faceX, faceZ));
    g.translate(x, y, z);
    this.quads.push({ cell: d.cell, g });
  }

  get count() {
    return this.designs.size;
  }

  build(group: THREE.Group, glowMats: THREE.MeshStandardMaterial[]) {
    const CW = 512, CH = 96, COLS = 4, PAD = 3;
    const rows = Math.max(1, Math.ceil(this.designs.size / COLS));
    const W = CW * COLS, H = CH * rows;
    let tex: THREE.Texture | null = null;
    if (hasDOM) {
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d')!;
      for (const d of this.designs.values()) drawSign(ctx, (d.cell % COLS) * CW, Math.floor(d.cell / COLS) * CH, CW, CH, d.lines, d.bg, d.fg, 46);
      tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
    }
    // Point each quad's UVs at its cell (canvas y runs down; texture v runs up).
    for (const { cell, g } of this.quads) {
      const col = cell % COLS, row = Math.floor(cell / COLS);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, (col * CW + PAD + uv.getX(i) * (CW - 2 * PAD)) / W, 1 - (row * CH + PAD + (1 - uv.getY(i)) * (CH - 2 * PAD)) / H);
      }
    }
    const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: tex ? 0xffffff : 0x000000, emissiveIntensity: 0.12, roughness: 0.6 });
    if (!tex) mat.color.set('#ddd');
    glowMats.push(mat);
    const m = new THREE.Mesh(mergeGeometries(this.quads.map((q) => q.g), false) ?? new THREE.BufferGeometry(), mat);
    m.matrixAutoUpdate = false;
    group.add(m);
    for (const q of this.quads) q.g.dispose();
  }
}

export type TimeOfDay = 'morning' | 'noon' | 'dusk' | 'night';

export interface World {
  group: THREE.Group;
  sun: THREE.DirectionalLight;
  /** Street lights and the vehicles' lamps after dark. */
  night: NightLights;
  /** Keep the shadow camera centred on the player. */
  follow(x: number, z: number): void;
  /** Per-frame animation (motorway traffic). */
  tick(dt: number): void;
  /** After dark, once a frame when everything has moved: the glow of every lamp seen from `cam`; `more` adds the game's vehicles. */
  lights(cam: THREE.Vector3, more: (n: NightLights) => void): void;
  setTimeOfDay(t: TimeOfDay): void;
}

export function buildWorld(scene: THREE.Scene, physics: Physics): World {
  const group = new THREE.Group();
  scene.add(group);
  const flatMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  const markMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const bldgMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  const glowMats: THREE.MeshStandardMaterial[] = [];

  const ground = new Batch();
  const roads = new Batch();
  const marks = new Batch();
  const walks = new Batch();
  const bldg = new Batch();
  const details = new Batch();
  const props = new Batch();
  const shopSigns = new SignAtlas();
  const roadSigns = new SignBatch();

  // ---- ground --------------------------------------------------------------
  const cb = MAP.ctxBounds;
  // Grass as a frame around the town rather than one huge sheet under it: overlapping
  // near-coplanar giant triangles z-fight on some GPUs (the grass showed through).
  const G = 1500;
  ground.poly([[-G, -G], [G, -G], [G, cb.z0], [-G, cb.z0]], -0.02, C.grass);
  ground.poly([[-G, cb.z1], [G, cb.z1], [G, G], [-G, G]], -0.02, C.grass);
  ground.poly([[-G, cb.z0], [cb.x0, cb.z0], [cb.x0, cb.z1], [-G, cb.z1]], -0.02, C.grass);
  ground.poly([[cb.x1, cb.z0], [G, cb.z0], [G, cb.z1], [cb.x1, cb.z1]], -0.02, C.grass);
  // With land cover (grass, car parks, paving...) the town sits on grass; otherwise on bare ground.
  const land = MAP_DEF.land;
  ground.poly([[cb.x0, cb.z0], [cb.x1, cb.z0], [cb.x1, cb.z1], [cb.x0, cb.z1]], 0, land ? C.grass : C.base);
  physics.addStaticBox(0, -0.5, 0, 1500, 0.5, 1500, 'ground');

  // ---- roads (play area + context around it) --------------------------------
  const ribbon = (pts: V2[], w: number, color: string, y: number) => {
    for (let k = 0; k < pts.length - 1; k++) roads.strip(pts[k], pts[k + 1], w, y, color);
    for (let k = 1; k < pts.length - 1; k++) roads.disc(pts[k][0], pts[k][1], w / 2, y, color, 10);
  };
  for (const r of MAP.ctxRoads) {
    if (r.pts.every((p) => p[0] > BOUNDS.x0 && p[0] < BOUNDS.x1 && p[1] > BOUNDS.z0 && p[1] < BOUNDS.z1)) continue;
    ribbon(r.pts, r.width, r.type === 'service' ? C.service : C.asphalt, 0.008);
  }
  for (const s of MAP.segments) ribbon(s.pts, s.width, s.ai ? C.asphalt : C.service, 0.01);
  for (const n of Object.values(MAP.nodes)) if (!n.terminal) roads.disc(n.x, n.z, Math.max(2, n.r - 1), 0.01, C.asphalt, 16);

  // ---- parking bays, lines, five-foot ways ----------------------------------
  const Y = 0.025;
  for (const b of MAP.bays) {
    const { w: W, d: D } = bayDims(b); // (parallel bays: long along the kerb, shallow)
    const tx = -b.uz, tz = b.ux; // across the bay
    const mx = b.x - b.ux * (D / 2), mz = b.z - b.uz * (D / 2);
    const P = (a: number, d: number): V2 => [mx + tx * a + b.ux * d, mz + tz * a + b.uz * d];
    roads.poly([P(-W / 2, 0), P(W / 2, 0), P(W / 2, D), P(-W / 2, D)], 0.012, C.bay);
    for (const a of [-W / 2, W / 2]) marks.strip(P(a, 0), P(a, D), 0.1, Y, C.white);
    marks.strip(P(-W / 2, D - 0.05), P(W / 2, D - 0.05), 0.1, Y, C.white);
  }
  for (const w of MAP.walkways) walks.prism(w, 0, KERB_H, C.walkway);

  // one-way arrows down the middle of one-way roads, centre dashes on two-way roads
  for (const s of MAP.segments) {
    if (!s.ai) continue;
    const L = polylineLength(s.pts);
    const ra = MAP.nodes[s.a].r + 3, rb = MAP.nodes[s.b].r + 3;
    if (s.oneway) {
      for (let at = ra + 4; at < L - rb - 2; at += 24) {
        const f = frameAt(s.pts, at);
        const g = new THREE.ShapeGeometry(arrowShape());
        g.rotateX(-Math.PI / 2); // arrow now points to -Z
        g.rotateY(Math.atan2(-f.tx, -f.tz));
        g.translate(f.x, Y, f.z);
        marks.add(g, C.white);
      }
    } else {
      for (let at = ra; at + 3 < L - rb; at += 6) {
        const a = frameAt(s.pts, at), b = frameAt(s.pts, at + 3);
        marks.strip([a.x, a.z], [b.x, b.z], 0.12, Y, C.white);
      }
    }
  }

  // ---- buildings --------------------------------------------------------------
  // Every shop lot gets a signboard on each wall that faces a road. Real
  // businesses (OpenStreetMap) go on the lot they're in; the rest get made-up names.
  const big = findBigShops();
  const faces = buildingFaces(big);
  const businesses = placeBusinesses(faces, mallsOf(big));
  MAP.buildings.forEach((b, i) => {
    const rnd = seeded(i * 7919 + 17);
    const biz = businesses.get(i);
    const commercial = b.kind === 'commercial' || b.kind === 'retail' || !!biz;
    const floors = b.levels > 0 ? b.levels : commercial ? (rnd() < 0.55 ? 3 : 4) : 2;
    const H = commercial ? 3.6 + (floors - 1) * 3.2 : floors * 3.2;
    const color = commercial ? FACADES[Math.floor(rnd() * FACADES.length)] : HOUSES[Math.floor(rnd() * HOUSES.length)];
    bldg.prism(b.pts, 0, H, color);
    bldg.prism(b.pts.map(([x, z]) => [x, z] as V2), H, H + 0.05, '#8d8a84'); // roof tone
    if (b.play) physics.addStaticPrism(b.pts, 0, 6, 'building');
    if (!commercial || !b.play) return;

    const upperFloor = floors >= 3 ? 2 : 1;
    const madeUp = () => {
      const m = rnd() < 0.06 ? TO_LET : SHOPS[Math.floor(rnd() * SHOPS.length)];
      return { lines: [m.name], bg: m.bg, fg: m.fg };
    };
    const made = madeUp(); // drawn even when unused, so every lot keeps its look
    if (biz?.tenants) {
      // A mall: a row of shop fronts along every street-facing wall, each with its own tenant
      // (the mall's name first, on the main front); the rest go upstairs, then made-up shops.
      const secs = mallSections(faces[i]);
      const t = biz.tenants;
      secs.forEach((sec, k) => shopFront(sec, t[k] ? businessSign(t[k]) : madeUp(), t[secs.length + k] ? businessSign(t[secs.length + k]) : null));
      return;
    }
    // One name per lot, on every street-facing wall (corner shops show it on both streets).
    const main = biz?.main ? businessSign(biz.main) : made;
    const upper = biz?.upper ? businessSign(biz.upper) : null;
    for (const f of faces[i]) shopFront(f, main, upper);

    /** Signboard, upstairs windows (or an upstairs business's board) and a shop front on one wall. */
    function shopFront({ ex, ez, len, ox, oz, mx, mz }: Face, main: Sign, upper: Sign | null) {
      const rot = Math.atan2(ex, ez) + Math.PI / 2;
      const w = Math.min(len * 0.9, 9);
      details.box(mx + ox * 0.06, 4.4, mz + oz * 0.06, w + 0.1, 1.15, 0.12, '#efefef', rot);
      shopSigns.add(main, mx + ox * 0.14, 4.4, mz + oz * 0.14, w, 1.0, ox, oz);
      for (let f = 1; f < floors; f++) {
        const wy = 3.6 + (f - 1) * 3.2 + 1.75;
        if (upper && f === upperFloor) {
          // Upstairs business (clinic, spa, tuition...): its own board instead of windows.
          const uw = Math.min(len * 0.7, 5.5);
          details.box(mx + ox * 0.05, wy, mz + oz * 0.05, uw + 0.1, 1.05, 0.1, '#efefef', rot);
          shopSigns.add(upper, mx + ox * 0.12, wy, mz + oz * 0.12, uw, 0.9, ox, oz);
          continue;
        }
        details.box(mx + ox * 0.04, wy, mz + oz * 0.04, Math.min(len * 0.8, 8), 1.3, 0.08, C.window, rot);
      }
      // a shutter / glass shop front at street level
      details.box(mx + ox * 0.03, 1.5, mz + oz * 0.03, Math.min(len * 0.8, 8), 2.7, 0.06, rnd() < 0.3 ? '#7e858c' : '#44525e', rot);
    }
  });

  // ---- one-way / no-entry signs at real street entrances ------------------------
  const oneWayTex = textTexture(['⬆', 'SEHALA'], '#1d4fa3', '#ffffff', 192, 192, 70);
  const noEntryTex = hasDOM ? (() => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 192;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#d32020';
    ctx.beginPath(); ctx.arc(96, 96, 92, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillRect(28, 80, 136, 32);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })() : null;
  const signPost = (x: number, z: number, faceX: number, faceZ: number, tex: THREE.Texture | null) => {
    props.box(x, 1.35, z, 0.08, 2.7, 0.08, C.pole);
    roadSigns.add(tex, x + faceX * 0.06, 2.3, z + faceZ * 0.06, 0.8, 0.8, faceX, faceZ);
  };
  const oneways = MAP.segments.filter((s) => s.ai && s.oneway);
  for (const s of oneways) {
    const L = polylineLength(s.pts);
    if (L < 12) continue;
    const continues = (node: string, end: 'a' | 'b') => oneways.some((o) => o !== s && o.name === s.name && s.name !== '' && o[end] === node);
    if (!MAP.nodes[s.a].terminal && !continues(s.a, 'b')) {
      // entrance: SEHALA on the driver's left, facing them
      const f = frameAt(s.pts, 3);
      signPost(f.x + f.tz * (s.width / 2 + 0.6), f.z - f.tx * (s.width / 2 + 0.6), -f.tx, -f.tz, oneWayTex);
    }
    if (!MAP.nodes[s.b].terminal && !continues(s.b, 'a')) {
      // exit: no-entry, facing anyone trying to drive in from this end
      const f = frameAt(s.pts, L - 3);
      signPost(f.x - f.tz * (s.width / 2 + 0.6), f.z + f.tx * (s.width / 2 + 0.6), f.tx, f.tz, noEntryTex);
    }
  }

  // ---- map edge: barriers across roads leaving the play area, invisible walls ----
  for (const s of MAP.segments) {
    for (const [id, at] of [[s.a, 0.6], [s.b, polylineLength(s.pts) - 0.6]] as const) {
      if (!MAP.nodes[id].terminal) continue;
      const f = frameAt(s.pts, at);
      const n = Math.max(2, Math.round(s.width / 1.5));
      for (let k = 0; k < n; k++) {
        const o = (k - (n - 1) / 2) * 1.5;
        props.box(f.x + f.tz * o, 0.55, f.z - f.tx * o, 1.5, 0.3, 0.25, k % 2 ? '#f2f2f2' : '#d8342b', Math.atan2(f.tx, f.tz) + Math.PI / 2);
      }
    }
  }
  // The kerb along every road edge is a wall: no cutting across verges, car parks or pavements.
  if (land) addKerbWalls(physics, land, BOUNDS);
  const T = 1;
  const cx = (BOUNDS.x0 + BOUNDS.x1) / 2, cz = (BOUNDS.z0 + BOUNDS.z1) / 2;
  const hx = (BOUNDS.x1 - BOUNDS.x0) / 2, hz = (BOUNDS.z1 - BOUNDS.z0) / 2;
  physics.addStaticBox(cx, 3, BOUNDS.z0 - T, hx + 2, 3, T, 'wall');
  physics.addStaticBox(cx, 3, BOUNDS.z1 + T, hx + 2, 3, T, 'wall');
  physics.addStaticBox(BOUNDS.x0 - T, 3, cz, T, 3, hz + 2, 'wall');
  physics.addStaticBox(BOUNDS.x1 + T, 3, cz, T, 3, hz + 2, 'wall');

  // ---- distant skyline (KL condos) ----------------------------------------------
  const sky = seeded(4242);
  for (let i = 0; i < 46; i++) {
    const a = (i / 46) * Math.PI * 2 + (sky() - 0.5) * 0.1;
    const r = 520 + sky() * 260;
    const h = 30 + sky() * 90;
    bldg.box(Math.cos(a) * r, h / 2, Math.sin(a) * r, 18 + sky() * 22, h, 18 + sky() * 22, ['#b9c3cc', '#c9c4b8', '#a7b4bf', '#d3d0c8'][Math.floor(sky() * 4)]);
  }

  group.add(ground.build(flatMat, { receive: true }));
  group.add(roads.build(flatMat, { receive: true }));
  group.add(marks.build(markMat, { receive: true }));
  group.add(walks.build(flatMat, { receive: true }));
  group.add(bldg.build(bldgMat, { receive: true, cast: true }));
  group.add(details.build(flatMat, { receive: true }));
  group.add(props.build(flatMat, { receive: true, cast: true }));
  shopSigns.build(group, glowMats);
  roadSigns.build(group, [], true);
  const landscape = land ? buildLandscape(group, land, BOUNDS, flatMat, markMat) : null;
  const night = new NightLights();
  night.setStreetLamps(landscape?.lampHeads ?? []);
  scene.add(night.group);

  // ---- lighting -------------------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x8a7a62, 1.0);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -55; sc.right = 55; sc.top = 55; sc.bottom = -55; sc.near = 1; sc.far = 260;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const sunDir = new THREE.Vector3(0.5, 0.8, 0.35).normalize();
  const skyTop = new THREE.Color();
  const skyBottom = new THREE.Color();

  const makeSky = () => {
    if (!hasDOM) return null;
    const cv = document.createElement('canvas');
    cv.width = 2; cv.height = 256;
    const ctx = cv.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#' + skyTop.getHexString());
    g.addColorStop(1, '#' + skyBottom.getHexString());
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 2, 256);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };

  return {
    group,
    sun,
    night,
    follow(x, z) {
      sun.position.set(x + sunDir.x * 100, sunDir.y * 100, z + sunDir.z * 100);
      sun.target.position.set(x, 0, z);
      landscape?.follow(x, z);
    },
    tick: (dt) => landscape?.tick(dt),
    lights(cam, more) {
      if (!night.on) return;
      night.begin(cam);
      landscape?.lights(night);
      more(night);
      night.end();
    },
    setTimeOfDay(t) {
      // After dark (dusk too) the street lights come on, and everything on the road drives with its lights on.
      VEHICLE_NIGHT.on = t === 'dusk' || t === 'night';
      night.set(VEHICLE_NIGHT.on, t === 'night' ? 1 : 0.55);
      let glow = 0.12;
      if (t === 'morning') {
        sunDir.set(-0.6, 0.55, 0.4).normalize();
        sun.color.set(0xffe2b8); sun.intensity = 2.2;
        hemi.color.set(0xcfe4ff); hemi.groundColor.set(0x8a7a62); hemi.intensity = 1.35;
        skyTop.set('#6fb2ec'); skyBottom.set('#e9f1f4');
      } else if (t === 'noon') {
        sunDir.set(0.25, 0.92, 0.3).normalize();
        sun.color.set(0xfffaf0); sun.intensity = 2.8;
        hemi.color.set(0xd8ecff); hemi.groundColor.set(0x93826a); hemi.intensity = 1.3;
        skyTop.set('#3f8fe0'); skyBottom.set('#d6e9f7');
      } else if (t === 'night') {
        // Moonlight from high up (short shadows), a navy sky and every shop sign lit.
        sunDir.set(-0.35, 0.75, 0.4).normalize();
        sun.color.set(0xa8b8ff); sun.intensity = 1.0;
        hemi.color.set(0x7080c0); hemi.groundColor.set(0x403848); hemi.intensity = 1.05;
        skyTop.set('#060a1c'); skyBottom.set('#2a3160');
        glow = 1.6;
      } else {
        sunDir.set(0.75, 0.22, -0.3).normalize();
        sun.color.set(0xff9a55); sun.intensity = 1.7;
        hemi.color.set(0xa99be0); hemi.groundColor.set(0x6a5650); hemi.intensity = 1.25;
        skyTop.set('#2c3c7a'); skyBottom.set('#f08a5d');
        glow = 0.9;
      }
      for (const m of glowMats) m.emissiveIntensity = glow;
      const bg = makeSky();
      if (bg) {
        if (scene.background instanceof THREE.Texture) scene.background.dispose();
        scene.background = bg;
      }
      scene.fog = new THREE.Fog(skyBottom.getHex(), 160, 620);
    },
  };
}
