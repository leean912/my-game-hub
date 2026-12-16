import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BUILDINGS, LANDMARKS, hash01, type BuildingData } from '../route/route.ts';
import { groundAt } from './terrain.ts';
import { sceneryGeo } from './sceneryModels.ts';
import { unseen } from './sightlines.ts';

// The buildings from OpenStreetMap, each footprint drawn in the style of what it is (OSM's building tag, its name,
// its size and where it stands), after how they look on Google Maps:
// - flats and condominiums: balconies on every floor, pastel or white, a lift room and water tanks on the roof;
// - hotels and the resort blocks at the top; the malls (SkyAvenue and co.) in glass;
// - Gohtong Jaya's shophouses: shopfronts with signboards (no lettering) under the upper floors;
// - houses, bungalows and the temples under hip roofs (the temples' orange glazed tiles, red pillars);
// - canopies (petrol stations, drop-offs) as a slab on posts, the mosque with a dome and a minaret;
// - landmarks: First World Hotel's patchwork of bright colours (walls and roofs), Genting Grand's crown of peaks,
//   Arena of Stars' striped dome.
// OSM has no height for many of them (or height=0): the builder guesses from the area (7, 11, 18 or 30 m), so
// guessed heights are trimmed to what each kind of building is (a temple isn't 18 m to the eaves), and the big
// hotels at the top get heights from their shadows on Google's satellite view (NAMED).
// Windows light up when the mist turns the lights on (setBuildingLights). Nothing here is a real logo or sign.
//
// Merged per 600 m cell and material (a few draw calls per town), switched off past 4.5 km.

// ------------------------------------------------------------------ facade textures

type FacadeKey = 'flats' | 'hotel' | 'glass' | 'shopUpper' | 'shopfront' | 'house' | 'temple' | 'plain' | 'parking';

interface Facade {
  /** Metres per window bay and per storey (the texture is 4 bays by 4 storeys; the shopfront 4 by 1). */
  bay: number;
  storey: number;
  roughness: number;
  rows: 1 | 4;
  /** Draw one cell (64 x 64 px) of the day texture, and its lit windows on the night one. */
  draw: (g: CanvasRenderingContext2D, e: CanvasRenderingContext2D, x: number, y: number, rnd: () => number) => void;
}

const WALL_PX = '#f3f3ef';
const SIGNS = ['#c0392b', '#e6b422', '#2e6da4', '#3c8d40', '#e67e22', '#8e44ad', '#d35400', '#16a085'];

function litColour(rnd: () => number) {
  return rnd() < 0.75 ? '#ffd08a' : '#e4edff';
}

const FACADES: Record<FacadeKey, Facade> = {
  flats: {
    bay: 3.6, storey: 3, roughness: 0.85, rows: 4,
    draw(g, e, x, y, rnd) {
      g.fillStyle = '#d8d8d4'; g.fillRect(x + 8, y + 12, 48, 34);
      g.fillStyle = '#46586a'; g.fillRect(x + 10, y + 14, 44, 30);
      g.fillStyle = '#7189a0'; g.fillRect(x + 12, y + 16, 18, 12);
      // The balcony: slab, its shadow, the railing.
      g.fillStyle = '#e8e8e4'; g.fillRect(x, y + 46, 64, 5);
      g.fillStyle = '#a9aba8'; g.fillRect(x, y + 51, 64, 3);
      g.fillStyle = '#87929a';
      g.fillRect(x + 4, y + 36, 56, 2);
      for (let k = 6; k < 60; k += 5) g.fillRect(x + k, y + 36, 1, 10);
      if (rnd() < 0.3) { g.fillStyle = '#dcdcd8'; g.fillRect(x + 48, y + 30, 11, 8); g.fillStyle = '#9a9e9f'; g.fillRect(x + 50, y + 32, 7, 1); g.fillRect(x + 50, y + 35, 7, 1); }
      if (rnd() < 0.45) { e.fillStyle = litColour(rnd); e.fillRect(x + 10, y + 14, 44, 22); }
    },
  },
  hotel: {
    bay: 3.4, storey: 3.1, roughness: 0.8, rows: 4,
    draw(g, e, x, y, rnd) {
      g.fillStyle = '#d4d4d0'; g.fillRect(x + 7, y + 9, 50, 40);
      g.fillStyle = '#3f5568'; g.fillRect(x + 9, y + 11, 46, 36);
      g.fillStyle = '#6a8299'; g.fillRect(x + 11, y + 13, 16, 14);
      g.fillStyle = '#c9c9c4'; g.fillRect(x + 31, y + 11, 2, 36);
      g.fillStyle = '#e2e0da'; g.fillRect(x, y + 52, 64, 12);
      if (rnd() < 0.5) { e.fillStyle = litColour(rnd); e.fillRect(x + 9, y + 11, 46, 36); }
    },
  },
  glass: {
    bay: 3, storey: 4, roughness: 0.35, rows: 4,
    draw(g, e, x, y, rnd) {
      const grad = g.createLinearGradient(x, y, x + 64, y + 64);
      const t = rnd() * 0.15;
      grad.addColorStop(0, `rgb(${110 + t * 200},${145 + t * 150},${165 + t * 120})`);
      grad.addColorStop(1, '#4e6f84');
      g.fillStyle = grad; g.fillRect(x, y, 64, 56);
      g.fillStyle = '#c9d1d6'; g.fillRect(x, y, 3, 64); g.fillRect(x + 61, y, 3, 64);
      g.fillStyle = '#b8c2c8'; g.fillRect(x, y + 56, 64, 8);
      if (rnd() < 0.4) { e.fillStyle = rnd() < 0.5 ? '#bfae88' : '#a9b4c2'; e.fillRect(x + 3, y, 58, 56); }
    },
  },
  shopUpper: {
    bay: 4.8, storey: 3.4, roughness: 0.85, rows: 4,
    draw(g, e, x, y, rnd) {
      for (const wx of [8, 36]) {
        g.fillStyle = '#dcdcd6'; g.fillRect(x + wx - 2, y + 12, 24, 36);
        g.fillStyle = '#4b5560'; g.fillRect(x + wx, y + 14, 20, 32);
        g.fillStyle = '#9aa3a8';
        for (let k = 17; k < 46; k += 5) g.fillRect(x + wx, y + k, 20, 1);
        if (rnd() < 0.4) { e.fillStyle = litColour(rnd); e.fillRect(x + wx, y + 14, 20, 32); }
      }
      g.fillStyle = '#d0d0ca'; g.fillRect(x, y + 56, 64, 3);
    },
  },
  shopfront: {
    bay: 4.8, storey: 4.5, roughness: 0.8, rows: 1,
    draw(g, e, x, y, rnd) {
      // The signboard (blocks of "lettering", no words), then the shop: open, or the shutter part down.
      const sign = SIGNS[Math.floor(rnd() * SIGNS.length)];
      g.fillStyle = sign; g.fillRect(x + 2, y + 3, 60, 13);
      g.fillStyle = '#f7f3e8';
      for (let k = 8; k < 54; k += 10 + Math.floor(rnd() * 4)) g.fillRect(x + k, y + 7, 6, 5);
      e.fillStyle = sign; e.fillRect(x + 2, y + 3, 60, 13);
      g.fillStyle = '#2b2a28'; g.fillRect(x + 4, y + 19, 56, 45);
      const shut = rnd() < 0.35 ? 45 : rnd() < 0.5 ? 12 : 0;
      if (shut) {
        g.fillStyle = '#a3a39e'; g.fillRect(x + 4, y + 19, 56, shut);
        g.fillStyle = '#8a8a86';
        for (let k = 21; k < 19 + shut; k += 3) g.fillRect(x + 4, y + k, 56, 1);
      }
      if (shut < 40) {
        g.fillStyle = '#5b5148'; g.fillRect(x + 8, y + 40, 20, 24);
        g.fillStyle = '#6b6a5a'; g.fillRect(x + 34, y + 44, 20, 20);
        e.fillStyle = '#ffe0a8'; e.fillRect(x + 4, y + 19 + shut, 56, 45 - shut);
      }
    },
  },
  house: {
    bay: 4.5, storey: 3.2, roughness: 0.9, rows: 4,
    draw(g, e, x, y, rnd) {
      g.fillStyle = '#ffffff'; g.fillRect(x + 16, y + 14, 32, 32);
      g.fillStyle = '#4c5a66'; g.fillRect(x + 19, y + 17, 26, 26);
      g.fillStyle = '#f0f0ec'; g.fillRect(x + 31, y + 17, 2, 26);
      if (rnd() < 0.35) { e.fillStyle = litColour(rnd); e.fillRect(x + 19, y + 17, 26, 26); }
    },
  },
  temple: {
    bay: 3.2, storey: 4.2, roughness: 0.7, rows: 4,
    draw(g, e, x, y, rnd) {
      // Cream walls between red pillars, a red band at the floor, lattice windows in some bays.
      g.fillStyle = '#efdcaa'; g.fillRect(x, y, 64, 64);
      g.fillStyle = '#b8352a'; g.fillRect(x, y, 5, 64);
      g.fillStyle = '#9a2f25'; g.fillRect(x, y + 58, 64, 6);
      if (rnd() < 0.7) {
        g.fillStyle = '#8a2a22'; g.fillRect(x + 20, y + 14, 26, 28);
        g.fillStyle = '#c9a052';
        for (let k = 0; k < 4; k++) { g.fillRect(x + 22 + k * 6, y + 16, 1, 24); g.fillRect(x + 22, y + 18 + k * 6, 22, 1); }
        if (rnd() < 0.55) { e.fillStyle = '#ffb060'; e.fillRect(x + 22, y + 16, 22, 24); }
      }
    },
  },
  plain: {
    bay: 6, storey: 4, roughness: 0.9, rows: 4,
    draw(g, e, x, y, rnd) {
      g.fillStyle = '#5a6670'; g.fillRect(x + 8, y + 10, 48, 12);
      g.fillStyle = '#d2d2cc'; g.fillRect(x, y + 60, 64, 2);
      if (rnd() < 0.2) { e.fillStyle = '#e8f0ff'; e.fillRect(x + 8, y + 10, 48, 12); }
    },
  },
  parking: {
    bay: 5, storey: 3, roughness: 0.95, rows: 4,
    draw(g, e, x, y) {
      g.fillStyle = '#d6d6d2'; g.fillRect(x, y, 64, 14);
      g.fillStyle = '#c4c4c0'; g.fillRect(x, y + 14, 64, 8);
      g.fillStyle = '#3b3d40'; g.fillRect(x, y + 22, 64, 42);
      g.fillStyle = '#cfcfcb'; g.fillRect(x, y + 22, 5, 42);
      e.fillStyle = '#9fb8b0'; e.fillRect(x + 5, y + 24, 59, 2);
    },
  },
};

function facadeTextures(f: Facade, seed: number) {
  const cv = document.createElement('canvas'), ev = document.createElement('canvas');
  cv.width = ev.width = 256;
  cv.height = ev.height = 64 * f.rows;
  const g = cv.getContext('2d')!, e = ev.getContext('2d')!;
  g.fillStyle = WALL_PX; g.fillRect(0, 0, cv.width, cv.height);
  e.fillStyle = '#000000'; e.fillRect(0, 0, ev.width, ev.height);
  let s = seed;
  const rnd = () => hash01((s += 1.618) * 13.37);
  for (let r = 0; r < f.rows; r++) for (let c = 0; c < 4; c++) f.draw(g, e, c * 64, r * 64, rnd);
  const tex = (canvas: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  return { map: tex(cv), emissiveMap: tex(ev) };
}

const FACADE_MATS = new Map<FacadeKey, THREE.MeshStandardMaterial>();
function facadeMaterial(k: FacadeKey) {
  let m = FACADE_MATS.get(k);
  if (m) return m;
  m = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: FACADES[k].roughness, emissive: 0xffffff, emissiveIntensity: 0 });
  if (typeof document !== 'undefined') Object.assign(m, facadeTextures(FACADES[k], Object.keys(FACADES).indexOf(k) * 17 + 3));
  FACADE_MATS.set(k, m);
  return m;
}
/** Roofs, plinths, parapets, canopies, domes: plain vertex colours, both sides. */
const PLAIN = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.88, side: THREE.DoubleSide });
const TANK_MAT = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.7 });

/** The windows (and signboards) glow when the lights are on (the mist). */
export function setBuildingLights(on: boolean) {
  for (const m of FACADE_MATS.values()) m.emissiveIntensity = on ? 0.9 : 0;
}

// ------------------------------------------------------------------ styles

type StyleKey = 'flats' | 'hotel' | 'glass' | 'shop' | 'house' | 'temple' | 'plain' | 'parking' | 'theme' | 'mosque' | 'canopy' | 'firstWorld' | 'grand' | 'arena';

interface Style {
  facade: FacadeKey;
  /** The ground floor's facade (the shopfronts), if not the same. */
  ground?: FacadeKey;
  walls: number[];
  roof: 'flat' | 'hip';
  roofs: number[];
  /** A lift room and water tanks on the roof (the taller blocks). */
  rooftop?: boolean;
  /** Water tanks straight on the roof (shophouses). */
  tanks?: boolean;
}

const STYLES: Record<Exclude<StyleKey, 'canopy'>, Style> = {
  flats: { facade: 'flats', walls: [0xf3efe6, 0xece6d6, 0xf4f1ea, 0xe3ebef, 0xf2e4cf, 0xe6eedf, 0xf0e0d8, 0xdfe6ee], roof: 'flat', roofs: [0x9a9a96, 0x8f8f8a], rooftop: true },
  hotel: { facade: 'hotel', walls: [0xf4efe2, 0xefe6d2, 0xe9e9e4, 0xf1e2c8, 0xe8dcc8], roof: 'flat', roofs: [0x8e8e8a], rooftop: true },
  glass: { facade: 'glass', walls: [0xffffff, 0xe6f0f4, 0xdfe8e2, 0xf0ece4], roof: 'flat', roofs: [0x9a9c9e] },
  shop: { facade: 'shopUpper', ground: 'shopfront', walls: [0xf2efe6, 0xf3e1c2, 0xdfe8ea, 0xf0d9cf, 0xe5edd8, 0xfaf3d9], roof: 'flat', roofs: [0x8c8c88], tanks: true },
  house: { facade: 'house', walls: [0xf5f2ea, 0xf1e7d2, 0xe9efe9, 0xf3e3d3, 0xece4f0], roof: 'hip', roofs: [0xb5523b, 0x9c4632, 0x4f5660, 0x3f6f9f, 0x4f7a54, 0xa8603a] },
  temple: { facade: 'temple', walls: [0xffffff], roof: 'hip', roofs: [0xe0782a, 0xd9692a] },
  plain: { facade: 'plain', walls: [0xe8e6df, 0xdcdad2, 0xe4e0d4, 0xd3d8da], roof: 'flat', roofs: [0x8a8a86] },
  parking: { facade: 'parking', walls: [0xe2e0da, 0xd8d6cf], roof: 'flat', roofs: [0x7d7d79] },
  theme: { facade: 'plain', walls: [0x4a90d9, 0xf2b134, 0xe2574c, 0x6cc070, 0x9b6bd1, 0x3fc1c9], roof: 'flat', roofs: [0x5c6ea8, 0xd8a03a] },
  mosque: { facade: 'house', walls: [0xf7f5ef], roof: 'flat', roofs: [0x9a9a96] },
  firstWorld: { facade: 'hotel', walls: [0xe8412c, 0xf2c12e, 0x2f8fd8, 0x3db34a, 0x8e4bb8, 0xf07f1d, 0x1fb5b0, 0xe85d9a], roof: 'flat', roofs: [0x3a6fd0, 0xd04a3a, 0xe8873a, 0xe8e4dc, 0x2f9a6a], rooftop: true },
  grand: { facade: 'hotel', walls: [0xf2ead8], roof: 'flat', roofs: [0x8e8e8a], rooftop: true },
  arena: { facade: 'glass', walls: [0xe9edf0], roof: 'flat', roofs: [0x8e8e8a] },
};

/** The landmarks at the top, by their OSM name: heights (m, from their shadows) where OSM has none, and styles. */
const NAMED: Record<string, { h?: number; style?: StyleKey }> = {
  'First World Complex': { h: 75, style: 'firstWorld' },
  'Genting Grand': { h: 70, style: 'grand' },
  'Highlands Hotel': { h: 50 },
  'Arena of Stars': { h: 14, style: 'arena' },
};

/** The builder's guesses from the area (no height or levels in OSM). */
const guessedHeight = (b: BuildingData) => !b.levels && [7, 11, 18, 30].includes(b.h);

/** How tall to draw it: the real height if OSM has one, else trimmed to what the kind of building is. */
function heightOf(b: BuildingData, key: StyleKey, area: number) {
  const named = NAMED[b.name ?? '']?.h;
  if (named) return named;
  if (!guessedHeight(b)) return b.h;
  switch (key) {
    case 'temple': return Math.min(b.h, area > 600 ? 12 : 8);
    case 'mosque': return Math.min(b.h, 10);
    case 'house': return Math.min(b.h, 7);
    // Two or three floors over the shops.
    case 'shop': return b.h >= 18 ? 4.5 + 3 * 3.4 : 4.5 + 2 * 3.4;
    case 'plain': return area < 1000 ? Math.min(b.h, 9) : b.h;
    default: return b.h;
  }
}

/** Temples and mosques: the untagged buildings within a few tens of metres of one (not the prayer rooms in the resort). */
const WORSHIP = LANDMARKS.filter((l) => l.kind === 'worship' && !/prayer room/i.test(l.name) && !(l.x > 1500 && l.z < -7900 && !/masjid/i.test(l.name)));

/** The resort at the top (its unnamed blocks are hotels and malls, not shophouses). */
const atTheTop = (x: number, z: number) => x > 1500 && z < -7900;

const THEME = /skyworlds|samba|moonhaven|planet of the apes|independence day|mad ramp|ice age|asteroid|studio plaza|epic gifts|vila festa/i;
const GLASSY = /sky ?avenue|mall|antara|pavilion|sentral|arena|halt|escalator|outlet/i;

function styleOf(b: BuildingData, area: number, cx: number, cz: number, seed: number): StyleKey {
  const n = b.name ?? '', k = b.kind ?? '', h = b.h;
  if (k === 'roof') return 'canopy';
  const named = NAMED[n]?.style;
  if (named) return named;
  if (!k && !n) {
    const w = WORSHIP.find((l) => (l.x - cx) ** 2 + (l.z - cz) ** 2 < 45 * 45);
    if (w) return /masjid|mosque/i.test(w.name) ? 'mosque' : 'temple';
  }
  if (/petron|petronas|shell|caltex|bhp/i.test(n)) return 'plain';
  if (k === 'mosque' || /masjid|mosque/i.test(n)) return 'mosque';
  if (k === 'temple' || /temple|gong\b|kaaliamman|tokong|kuil/i.test(n)) return 'temple';
  if (THEME.test(n)) return 'theme';
  if (GLASSY.test(n)) return 'glass';
  if (k === 'garage' || k === 'parking' || /car ?park/i.test(n)) return 'parking';
  if (k === 'apartments' || /apartment|residen|condo|block|tower/i.test(n)) return h > 14 || area > 250 ? 'flats' : 'house';
  if (k === 'hotel' || /hotel|resort|\brsc\b|wing/i.test(n)) return 'hotel';
  if (k === 'house' || k === 'bungalow' || k === 'guardhouse') return 'house';
  if (k === 'commercial' || k === 'retail') return h <= 20 ? 'shop' : 'glass';
  if (k) return 'plain';
  // Untagged: by size, height and place.
  if (area < 220 && h <= 11) return 'house';
  if (h >= 40) return 'flats';
  if (atTheTop(cx, cz)) return area > 2500 ? 'glass' : seed < 0.5 ? 'hotel' : 'flats';
  if (h <= 20 && area < 2500) return seed < 0.55 ? 'shop' : 'flats';
  return 'plain';
}

// ------------------------------------------------------------------ geometry

/** Triangles for one material: positions, colours, and UVs for the facades. */
class Acc {
  pos: number[] = [];
  col: number[] = [];
  uv: number[] = [];
  tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, c: THREE.Color) {
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    for (let k = 0; k < 3; k++) this.col.push(c.r, c.g, c.b);
  }
  geometry(uv: boolean) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeVertexNormals();
    return g;
  }
}

/** A footprint's oriented bounding box: centre, unit axes u (long) and v, half lengths a >= b. */
interface Obb { cx: number; cz: number; ux: number; uz: number; vx: number; vz: number; a: number; b: number }
function obbOf(xs: number[], zs: number[]): Obb {
  let best: Obb | null = null, bestArea = Infinity;
  const n = xs.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const L = Math.hypot(xs[j] - xs[i], zs[j] - zs[i]);
    if (L < 0.5) continue;
    const ux = (xs[j] - xs[i]) / L, uz = (zs[j] - zs[i]) / L, vx = -uz, vz = ux;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let k = 0; k < n; k++) {
      const pu = xs[k] * ux + zs[k] * uz, pv = xs[k] * vx + zs[k] * vz;
      u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); v0 = Math.min(v0, pv); v1 = Math.max(v1, pv);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (area < bestArea) {
      bestArea = area;
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      const o: Obb = { cx: ux * cu + vx * cv, cz: uz * cu + vz * cv, ux, uz, vx, vz, a: (u1 - u0) / 2, b: (v1 - v0) / 2 };
      if (o.a < o.b) { [o.ux, o.uz, o.vx, o.vz, o.a, o.b] = [o.vx, o.vz, -o.ux, -o.uz, o.b, o.a]; }
      best = o;
    }
  }
  return best!;
}
const obbAt = (o: Obb, s: number, t: number): [number, number] => [o.cx + o.ux * s + o.vx * t, o.cz + o.uz * s + o.vz * t];

function inside(xs: number[], zs: number[], x: number, z: number) {
  let c = false;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    if ((zs[i] > z) !== (zs[j] > z) && x < ((xs[j] - xs[i]) * (z - zs[i])) / (zs[j] - zs[i]) + xs[i]) c = !c;
  }
  return c;
}

const polyArea = (xs: number[], zs: number[]) => {
  let a = 0;
  for (let i = 0; i < xs.length; i++) { const j = (i + 1) % xs.length; a += xs[i] * zs[j] - xs[j] * zs[i]; }
  return Math.abs(a / 2);
};

const CA = new THREE.Color(), CB = new THREE.Color();

/**
 * The walls from y0 to y1 all round the footprint, facing out. UVs: u along the perimeter in texture widths (4 bays),
 * v from `vRef` in texture heights (4 storeys, or the band itself when `band`). `colour(piece)` per piece of wall:
 * the walls are cut into pieces of `pieceLen` m (for a patchwork; Infinity = whole edges).
 */
function walls(acc: Acc, xs: number[], zs: number[], y0: number, y1: number, f: Facade | null, vRef: number, band: boolean, colour: (piece: number) => THREE.Color, pieceLen = Infinity) {
  const n = xs.length;
  let along = 0, piece = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const L = Math.hypot(xs[j] - xs[i], zs[j] - zs[i]);
    const cuts = Math.max(1, Math.round(L / Math.min(pieceLen, 1e9)));
    for (let c = 0; c < cuts; c++) {
      const t0 = c / cuts, t1 = (c + 1) / cuts;
      const ax = xs[i] + (xs[j] - xs[i]) * t0, az = zs[i] + (zs[j] - zs[i]) * t0;
      const bx = xs[i] + (xs[j] - xs[i]) * t1, bz = zs[i] + (zs[j] - zs[i]) * t1;
      const col = colour(piece++);
      // The footprints go round with positive area in (x, z), so this winding faces out.
      acc.tri(ax, y0, az, bx, y1, bz, bx, y0, bz, col);
      acc.tri(ax, y0, az, ax, y1, az, bx, y1, bz, col);
      if (f) {
        const u0 = (along + L * t0) / (4 * f.bay), u1 = (along + L * t1) / (4 * f.bay);
        const v0 = band ? 0 : (y0 - vRef) / (f.rows * f.storey), v1 = band ? 1 : (y1 - vRef) / (f.rows * f.storey);
        acc.uv.push(u0, v0, u1, v1, u1, v0, u0, v0, u0, v1, u1, v1);
      }
    }
    along += L;
  }
}

/** A flat polygon (the footprint) at height y. */
function flat(acc: Acc, xs: number[], zs: number[], y: number, col: THREE.Color) {
  const shape = new THREE.Shape(xs.map((x, i) => new THREE.Vector2(x, -zs[i])));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position, idx = g.index!;
  for (let k = 0; k < idx.count; k += 3) {
    const a = idx.getX(k), b = idx.getX(k + 1), c = idx.getX(k + 2);
    acc.tri(p.getX(a), y, p.getZ(a), p.getX(b), y, p.getZ(b), p.getX(c), y, p.getZ(c), col);
  }
  g.dispose();
}

/** A box on the OBB's axes, centred at (x, z), half sizes ha (along u) and hb, from y0 to y1. */
function box(acc: Acc, o: Obb, x: number, z: number, ha: number, hb: number, y0: number, y1: number, col: THREE.Color) {
  const P = (s: number, t: number): [number, number] => [x + o.ux * s + o.vx * t, z + o.uz * s + o.vz * t];
  const c = [P(-ha, -hb), P(ha, -hb), P(ha, hb), P(-ha, hb)];
  walls(acc, c.map((p) => p[0]), c.map((p) => p[1]), y0, y1, null, 0, false, () => col);
  acc.tri(c[0][0], y1, c[0][1], c[1][0], y1, c[1][1], c[2][0], y1, c[2][1], col);
  acc.tri(c[0][0], y1, c[0][1], c[2][0], y1, c[2][1], c[3][0], y1, c[3][1], col);
}

/** A hip roof over the OBB (plus `over` m of eaves) from height y, pitched `pitch` rad. pyramid: no ridge. */
function hipRoof(acc: Acc, o: Obb, y: number, pitch: number, over: number, col: THREE.Color, pyramid = false) {
  const a = o.a + over, b = o.b + over;
  const rise = b * Math.tan(pitch);
  const r = pyramid ? 0 : a - b;
  const P = (s: number, t: number) => obbAt(o, s, t);
  const [p00, p10, p11, p01] = [P(-a, -b), P(a, -b), P(a, b), P(-a, b)];
  const [r0, r1] = [P(-r, 0), P(r, 0)];
  const yr = y + rise;
  CB.copy(col).multiplyScalar(0.85);
  // The long sides, then the ends (a shade darker).
  acc.tri(p01[0], y, p01[1], p11[0], y, p11[1], r1[0], yr, r1[1], col);
  acc.tri(p01[0], y, p01[1], r1[0], yr, r1[1], r0[0], yr, r0[1], col);
  acc.tri(p10[0], y, p10[1], p00[0], y, p00[1], r0[0], yr, r0[1], col);
  acc.tri(p10[0], y, p10[1], r0[0], yr, r0[1], r1[0], yr, r1[1], col);
  acc.tri(p11[0], y, p11[1], p10[0], y, p10[1], r1[0], yr, r1[1], CB);
  acc.tri(p00[0], y, p00[1], p01[0], y, p01[1], r0[0], yr, r0[1], CB);
  return rise;
}

// ------------------------------------------------------------------ the buildings

interface Cell { facades: Map<FacadeKey, Acc>; plain: Acc; tanks: THREE.Matrix4[] }

/** How far the buildings are drawn (m). */
const DRAW = 4500;
/** Always built, whether or not the walls are in sight (their extras stand up over the roof). */
const EXTRAS = new Set<StyleKey>(['grand', 'mosque', 'arena', 'firstWorld']);

/** A footprint worked out: where it stands, its style, its height. */
interface Shape { b: BuildingData; bi: number; xs: number[]; zs: number[]; lo: number; hi: number; cx: number; cz: number; area: number; seed: number; key: StyleKey; o: Obb; top: number }

function shapeOf(b: BuildingData, bi: number): Shape {
  const n = b.pts.length / 2;
  const xs: number[] = [], zs: number[] = [];
  for (let i = 0; i < n; i++) { xs.push(b.pts[i * 2]); zs.push(b.pts[i * 2 + 1]); }
  let lo = 1e9, hi = -1e9, cx = 0, cz = 0;
  for (let i = 0; i < n; i++) {
    const y = groundAt(xs[i], zs[i]);
    lo = Math.min(lo, y); hi = Math.max(hi, y);
    cx += xs[i] / n; cz += zs[i] / n;
  }
  const area = polyArea(xs, zs);
  const seed = hash01(bi * 7.77 + 0.5);
  const key = styleOf(b, area, cx, cz, seed);
  const h = key === 'canopy' ? 0 : /petron|petronas|shell|caltex|bhp/i.test(b.name ?? '') ? 5 : heightOf(b, key, area);
  return { b, bi, xs, zs, lo, hi, cx, cz, area, seed, key, o: obbOf(xs, zs), top: hi + h };
}

export class Buildings {
  readonly group = new THREE.Group();
  private cells = new Map<string, Cell>();

  constructor() {
    const shapes = BUILDINGS.map(shapeOf);
    // Left out: the buildings out of sight from everywhere on the race road (sightlines.ts). Canopies are open
    // underneath (they hide nothing) and stand by the roads: always built.
    const hidden = unseen(shapes.map((s) => s.key === 'canopy' ? null : { xs: s.xs, zs: s.zs, base: s.lo - 1.5, top: s.top, keep: EXTRAS.has(s.key) }), DRAW);
    for (const s of shapes) if (!hidden.has(s.bi)) this.building(s);
    for (const cell of this.cells.values()) this.flush(cell);
  }

  private cell(x: number, z: number) {
    const key = `${Math.floor(x / 600)},${Math.floor(z / 600)}`;
    let c = this.cells.get(key);
    if (!c) this.cells.set(key, (c = { facades: new Map(), plain: new Acc(), tanks: [] }));
    return c;
  }
  private facadeAcc(cell: Cell, k: FacadeKey) {
    let a = cell.facades.get(k);
    if (!a) cell.facades.set(k, (a = new Acc()));
    return a;
  }

  private building({ b, bi, xs, zs, lo, area, seed, key, o, top }: Shape) {
    const cell = this.cell(xs[0], zs[0]);
    if (key === 'canopy') return this.canopy(cell, xs, zs, o, area, seed);

    const st = STYLES[key];
    const pick = (list: number[], k: number) => list[Math.floor(hash01(bi * 3.1 + k) * list.length) % list.length];
    const wall = new THREE.Color(b.colour ?? pick(st.walls, 1));
    const roofCol = new THREE.Color(b.roofColour ?? pick(st.roofs, 2));
    const base = lo - 1.5;
    const f = FACADES[st.facade];

    // The plinth, the ground floor (shopfronts), the floors above.
    CA.copy(wall).multiplyScalar(0.72);
    walls(cell.plain, xs, zs, base, lo, null, 0, false, () => CA);
    let y = lo;
    if (st.ground && top - lo > 6) {
      const g = FACADES[st.ground];
      walls(this.facadeAcc(cell, st.ground), xs, zs, lo, lo + g.storey, g, lo, true, () => wall);
      y = lo + g.storey;
    }
    const patch = key === 'firstWorld';
    const pieceCol = new THREE.Color();
    walls(this.facadeAcc(cell, st.facade), xs, zs, y, top, f, lo, false,
      patch ? (p) => pieceCol.setHex(st.walls[Math.floor(hash01(bi * 13 + p * 3.7) * st.walls.length)]) : () => wall,
      patch ? 3 * f.bay : Infinity);

    const fill = area / (4 * o.a * o.b);
    const hip = (st.roof === 'hip' || b.roof === 'gabled' || b.roof === 'hipped' || b.roof === 'pyramidal') && b.roof !== 'flat' && fill > 0.72 && o.b < 22;
    if (hip) {
      const temple = key === 'temple';
      // A temple's roof: steeper, wider eaves, a second tier on top.
      const rise = hipRoof(cell.plain, o, top, temple ? 0.62 : 0.5, temple ? 1.2 : 0.6, roofCol, b.roof === 'pyramidal');
      if (temple && o.b > 4) {
        const small: Obb = { ...o, a: o.a * 0.55, b: o.b * 0.55 };
        CA.copy(wall).setHex(0xb8352a);
        box(cell.plain, o, o.cx, o.cz, small.a, small.b, top + rise * 0.45, top + rise * 0.45 + 2.2, CA);
        hipRoof(cell.plain, small, top + rise * 0.45 + 2.2, 0.66, 0.9, roofCol);
      }
      return;
    }

    // A flat roof behind a parapet.
    const par = top + 0.9;
    CA.copy(wall).multiplyScalar(0.92);
    walls(cell.plain, xs, zs, top, par, null, 0, false, () => CA);
    flat(cell.plain, xs, zs, top, roofCol);
    if (patch) this.patchworkRoof(cell, xs, zs, o, top + 0.08, st.roofs, bi);
    if (key === 'grand') this.crown(cell, xs, zs, par, wall);
    if (key === 'mosque') this.dome(cell, xs, zs, o, lo, top, par);
    if (key === 'arena') this.arenaDome(cell, o, par);

    const centreIn = inside(xs, zs, o.cx, o.cz);
    if (st.rooftop && centreIn && top - lo > 14 && area > 250) {
      // The lift and stair room, and water tanks on it.
      const ha = Math.min(o.a * 0.3, 7), hb = Math.min(o.b * 0.35, 4.5);
      CA.copy(wall).multiplyScalar(0.95);
      box(cell.plain, o, o.cx, o.cz, ha, hb, top, top + 3.6, CA);
      const nT = ha > 4 ? 2 : 1;
      for (let k = 0; k < nT; k++) {
        const s = nT === 1 ? 0 : (k - 0.5) * ha;
        const [tx, tz] = obbAt(o, s, 0);
        cell.tanks.push(this.tankAt(tx, top + 3.6, tz, o));
      }
    } else if ((st.tanks || st.rooftop) && top - lo > 5 && area > 60) {
      // Tanks straight on the roof, one per bit of a row of shophouses.
      const count = Math.min(6, Math.max(1, Math.round((o.a * 2) / 14)));
      for (let k = 0; k < count; k++) {
        const s = ((k + 0.5) / count - 0.5) * 2 * o.a * 0.8;
        const t = (hash01(bi + k * 1.3) - 0.5) * o.b;
        const [tx, tz] = obbAt(o, s, t);
        if (inside(xs, zs, tx, tz) && hash01(bi * 2.1 + k) < 0.8) cell.tanks.push(this.tankAt(tx, top, tz, o));
      }
    }
  }

  private tankAt(x: number, y: number, z: number, o: Obb) {
    const m = new THREE.Matrix4().makeRotationY(Math.atan2(o.ux, o.uz));
    m.setPosition(x, y, z);
    return m;
  }

  /** First World's roofs: a patchwork of bright panels. */
  private patchworkRoof(cell: Cell, xs: number[], zs: number[], o: Obb, y: number, cols: number[], bi: number) {
    const S = 14;
    for (let s = -o.a; s < o.a - 1; s += S) for (let t = -o.b; t < o.b - 1; t += S) {
      const s1 = Math.min(s + S, o.a), t1 = Math.min(t + S, o.b);
      const c = [obbAt(o, s, t), obbAt(o, s1, t), obbAt(o, s1, t1), obbAt(o, s, t1)];
      if (!c.every((p) => inside(xs, zs, p[0], p[1]))) continue;
      CA.setHex(cols[Math.floor(hash01(bi + s * 0.37 + t * 0.71) * cols.length)]);
      cell.plain.tri(c[0][0], y, c[0][1], c[1][0], y, c[1][1], c[2][0], y, c[2][1], CA);
      cell.plain.tri(c[0][0], y, c[0][1], c[2][0], y, c[2][1], c[3][0], y, c[3][1], CA);
    }
  }

  /** Genting Grand's crown: a row of tall peaks along the top of every wall. */
  private crown(cell: Cell, xs: number[], zs: number[], y: number, wall: THREE.Color) {
    CA.copy(wall).multiplyScalar(1.05);
    for (let i = 0; i < xs.length; i++) {
      const j = (i + 1) % xs.length;
      const L = Math.hypot(xs[j] - xs[i], zs[j] - zs[i]);
      const k = Math.floor(L / 7);
      for (let q = 0; q < k; q++) {
        const t0 = (q + 0.5 * (L / 7 - k)) * 7 / L, t1 = t0 + 7 / L, tm = (t0 + t1) / 2;
        const P = (t: number): [number, number] => [xs[i] + (xs[j] - xs[i]) * t, zs[i] + (zs[j] - zs[i]) * t];
        const [a, bb, m] = [P(t0), P(t1), P(tm)];
        cell.plain.tri(a[0], y, a[1], bb[0], y, bb[1], m[0], y + 9, m[1], CA);
      }
    }
  }

  /** A mosque: a dome on a drum in the middle, and a minaret at one corner. */
  private dome(cell: Cell, xs: number[], zs: number[], o: Obb, lo: number, top: number, par: number) {
    if (!inside(xs, zs, o.cx, o.cz)) return;
    const R = Math.min(o.b * 0.55, 9);
    const geo = new THREE.SphereGeometry(R, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed();
    geo.translate(o.cx, par + 2, o.cz);
    const p = geo.attributes.position;
    CA.setHex(0x2f7d5a);
    for (let k = 0; k < p.count; k += 3) cell.plain.tri(p.getX(k), p.getY(k), p.getZ(k), p.getX(k + 1), p.getY(k + 1), p.getZ(k + 1), p.getX(k + 2), p.getY(k + 2), p.getZ(k + 2), CA);
    geo.dispose();
    CB.setHex(0xf2efe6);
    const ring = Array.from({ length: 12 }, (_, k) => [o.cx + Math.cos((k / 12) * Math.PI * 2) * R, o.cz - Math.sin((k / 12) * Math.PI * 2) * R]);
    walls(cell.plain, ring.map((q) => q[0]), ring.map((q) => q[1]), top, par + 2, null, 0, false, () => CB);
    // The minaret, on the corner furthest from the road side (any corner will do).
    const [mx, mz] = obbAt(o, o.a - 2, o.b - 2);
    const r = 1.3;
    const mRing = Array.from({ length: 8 }, (_, k) => [mx + Math.cos((k / 8) * Math.PI * 2) * r, mz - Math.sin((k / 8) * Math.PI * 2) * r]);
    walls(cell.plain, mRing.map((q) => q[0]), mRing.map((q) => q[1]), lo, top + 14, null, 0, false, () => CB);
    const cap = new THREE.ConeGeometry(r * 1.25, 3.2, 8).toNonIndexed();
    cap.translate(mx, top + 15.6, mz);
    const cp = cap.attributes.position;
    for (let k = 0; k < cp.count; k += 3) cell.plain.tri(cp.getX(k), cp.getY(k), cp.getZ(k), cp.getX(k + 1), cp.getY(k + 1), cp.getZ(k + 1), cp.getX(k + 2), cp.getY(k + 2), cp.getZ(k + 2), CA);
    cap.dispose();
  }

  /** Arena of Stars: a low dome in yellow and blue stripes. */
  private arenaDome(cell: Cell, o: Obb, y: number) {
    const R = o.b * 1.05;
    const geo = new THREE.SphereGeometry(R, 32, 7, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed();
    geo.scale(o.a / o.b, 0.42, 1);
    geo.rotateY(Math.atan2(o.uz, o.ux));
    geo.translate(o.cx, y - 0.5, o.cz);
    const p = geo.attributes.position;
    for (let k = 0; k < p.count; k += 3) {
      const mx = (p.getX(k) + p.getX(k + 1) + p.getX(k + 2)) / 3 - o.cx, mz = (p.getZ(k) + p.getZ(k + 1) + p.getZ(k + 2)) / 3 - o.cz;
      const seg = Math.floor(((Math.atan2(mz, mx) + Math.PI) / (Math.PI * 2)) * 32);
      CA.setHex(seg % 2 ? 0xe8c23a : 0x2f5fb0);
      cell.plain.tri(p.getX(k), p.getY(k), p.getZ(k), p.getX(k + 1), p.getY(k + 1), p.getZ(k + 1), p.getX(k + 2), p.getY(k + 2), p.getZ(k + 2), CA);
    }
    geo.dispose();
  }

  /**
   * A canopy (petrol station, drop-off, covered stairs down a hillside): a slab on posts, following the ground
   * (each corner `H` m over the land there).
   */
  private canopy(cell: Cell, xs: number[], zs: number[], o: Obb, area: number, seed: number) {
    const H = area > 1200 ? 6.5 : 5.2, T = 0.7;
    const n = xs.length;
    const gy = xs.map((x, i) => groundAt(x, zs[i]) + H);
    const tris = THREE.ShapeUtils.triangulateShape(xs.map((x, i) => new THREE.Vector2(x, zs[i])), []);
    CA.setHex(0xeeeeea);
    CB.setHex(0xd8d8d4);
    for (const [a, b, c] of tris) {
      cell.plain.tri(xs[a], gy[a], zs[a], xs[b], gy[b], zs[b], xs[c], gy[c], zs[c], CA);
      cell.plain.tri(xs[a], gy[a] - T, zs[a], xs[b], gy[b] - T, zs[b], xs[c], gy[c] - T, zs[c], CB);
    }
    // The fascia, with a coloured stripe along the top.
    const stripe = new THREE.Color([0x2e6da4, 0x3c8d40, 0xd35400, 0xc0392b][Math.floor(seed * 4)]);
    CA.setHex(0xf4f4f0);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      for (const [d0, d1, col] of [[-T, -0.25, CA], [-0.25, 0, stripe]] as const) {
        cell.plain.tri(xs[i], gy[i] + d0, zs[i], xs[j], gy[j] + d1, zs[j], xs[j], gy[j] + d0, zs[j], col);
        cell.plain.tri(xs[i], gy[i] + d0, zs[i], xs[i], gy[i] + d1, zs[i], xs[j], gy[j] + d1, zs[j], col);
      }
    }
    // Posts: in from each corner, and on a grid under big ones.
    CA.setHex(0xcfcfcb);
    const posts: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const dx = o.cx - xs[i], dz = o.cz - zs[i], d = Math.hypot(dx, dz) || 1;
      const px = xs[i] + (dx / d) * 1.4, pz = zs[i] + (dz / d) * 1.4;
      if (inside(xs, zs, px, pz) && posts.every((p) => Math.hypot(p[0] - px, p[1] - pz) > 5)) posts.push([px, pz]);
    }
    for (let s = -o.a + 9; s < o.a - 4; s += 13) for (let t = -o.b + 7; t < o.b - 3; t += 13) {
      const [px, pz] = obbAt(o, s, t);
      if (posts.length < 40 && inside(xs, zs, px, pz) && posts.every((p) => Math.hypot(p[0] - px, p[1] - pz) > 5)) posts.push([px, pz]);
    }
    for (const [px, pz] of posts) {
      const g = groundAt(px, pz);
      box(cell.plain, o, px, pz, 0.22, 0.22, g - 0.3, g + H - T, CA);
    }
  }

  private flush(cell: Cell) {
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, shadow: boolean) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = shadow;
      m.receiveShadow = true;
      m.userData.cull = DRAW;
      this.group.add(m);
    };
    for (const [k, acc] of cell.facades) if (acc.pos.length) add(acc.geometry(true), facadeMaterial(k), true);
    if (cell.plain.pos.length) add(cell.plain.geometry(false), PLAIN, true);
    if (cell.tanks.length) {
      const geo = sceneryGeo('waterTank') ?? tankStandIn();
      const im = new THREE.InstancedMesh(geo, TANK_MAT, cell.tanks.length);
      cell.tanks.forEach((m, j) => im.setMatrixAt(j, m));
      im.computeBoundingSphere();
      im.userData.cull = 500;
      this.group.add(im);
    }
  }
}

let TANK_STAND_IN: THREE.BufferGeometry | null = null;
/** A plain grey-blue tank, if the model isn't there. */
function tankStandIn() {
  if (TANK_STAND_IN) return TANK_STAND_IN;
  const g = new THREE.BoxGeometry(3.2, 2.6, 2.6).translate(0, 1.5, 0).toNonIndexed();
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  CA.setHex(0x98b1bb);
  for (let i = 0; i < n; i++) { col[i * 3] = CA.r; col[i * 3 + 1] = CA.g; col[i * 3 + 2] = CA.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return (TANK_STAND_IN = mergeGeometries([g], false)!);
}
