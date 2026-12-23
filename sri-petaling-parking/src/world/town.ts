import { frontUv, type FrontKind } from './facadeArt.ts';
import { FacadeKit, Frame, type Cell } from './facadeKit.ts';
import { hash, parapet, pick } from './facadeParts.ts';
import { flats, walls } from './landmarkKit.ts';
import { landmark } from './landmarks.ts';
import type { DriveArea } from './landscape.ts';
import { MAP, MAP_DEF, type V2 } from './mapData.ts';
import type { Poi, PoiCat } from './maps.ts';
import type { ShopAtlas } from './shopAtlas.ts';
import { backWall, house, roofClutter, shopFront, sideWall, type Spots } from './shoplots.ts';
import { isTiled, lookFor, lotHeight, parapetOf, SOFFIT, wraps, type Board, type Look, type LotStyle } from './lotStyles.ts';
import type { Emblem, SignDesign, SignSpec } from './shopSigns.ts';
import { knownLook, type SeenShop, type Street } from './streetShops.ts';
import { HARTAMAS } from './streetsHartamas.ts';
import { SRI_PETALING } from './streetsSriPetaling.ts';
import { SS15 } from './streetsSs15.ts';
import { of, shade } from './surface.ts';

// Dresses the map's footprints: which buildings are shop rows, houses, flats or
// landmarks, what each shop lot looks like and whose names go on its boards.
// Looks only: colliders are made from the footprints elsewhere, and are the same
// whatever is drawn here.

/** What the photos show of each town. */
const STREETS: Record<string, Street> = { ss15: SS15, 'sri-petaling': SRI_PETALING, hartamas: HARTAMAS };

export interface Face { ex: number; ez: number; len: number; ox: number; oz: number; mx: number; mz: number }
export interface LotSigns { main?: Poi; upper?: Poi; tenants?: Poi[] }

export interface TownOptions {
  kit: FacadeKit;
  signs: ShopAtlas;
  /** The drivable area: upper floors stand out over the pavement as far as its kerb, never beyond. */
  drive: DriveArea | null;
  /** Street-facing walls of each building (where its boards go). */
  faces: Face[][];
  businesses: Map<number, LotSigns>;
  /** A mall's walls cut into shop-wide sections. */
  sections(faces: Face[]): Face[];
  /** Buildings drawn by something else (the LRT station). */
  skip: Set<number>;
}

export interface Town {
  /** Is this spot under the upper floors of a shop row, or right up against them? (No place for a lamp post or a tree.) */
  covered(x: number, z: number): boolean;
}

// ------------------------------------------------------------ signboards

/** Board colours by kind of business (board, lettering), for places nobody has a picture of. */
const PALETTES: Record<PoiCat, [string, string][]> = {
  food: [['#c0392b', '#fff'], ['#7b1e1e', '#ffd45c'], ['#d35400', '#fff'], ['#f4f1e8', '#a8231c'], ['#1e5631', '#fff'], ['#f1c40f', '#7a1f00'], ['#17130f', '#e2bd62']],
  fastfood: [['#d32f2f', '#ffeb3b'], ['#e65100', '#fff'], ['#0d47a1', '#fff']],
  cafe: [['#4e342e', '#ffe0b2'], ['#1b5e20', '#fff'], ['#f4f1ea', '#22303a'], ['#fce4ec', '#ad1457'], ['#17181a', '#ffffff'], ['#ffecb3', '#5d4037']],
  bar: [['#1a237e', '#ffd54f'], ['#311b92', '#80deea'], ['#000000', '#ff4081']],
  bank: [['#0d47a1', '#fff'], ['#004d40', '#fff'], ['#b71c1c', '#fff'], ['#ffc107', '#111'], ['#263238', '#ffd54f']],
  health: [['#ffffff', '#1d7a46'], ['#ffffff', '#c62828'], ['#e8f5e9', '#1b5e20'], ['#ffffff', '#1565c0']],
  shop: [['#00897b', '#fff'], ['#f57c00', '#fff'], ['#1976d2', '#fff'], ['#fdd835', '#b71c1c'], ['#f4f3ee', '#222'], ['#17181a', '#f2e8d0'], ['#e91e63', '#fff']],
  hotel: [['#4a148c', '#fff'], ['#283593', '#ffd54f']],
  office: [['#37474f', '#fff'], ['#eceff1', '#263238']],
};

/** A shop: the board over it, what's behind it, and how the building above it looks if that's known. */
interface Dressed { sign: SignSpec; front: FrontKind; style?: LotStyle; wall?: string; blade?: 'round' | 'upright'; wide?: boolean }

function hashStr(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** What the name says the place is, when the map only says "shop". */
const TRADES: [RegExp, Emblem, FrontKind, string?][] = [
  [/dental|dentist|pergigian|\bgigi\b/i, 'tooth', 'clinic', 'KLINIK PERGIGIAN'],
  [/klinik|clinic|medical|health|poliklinik/i, 'cross', 'clinic'],
  [/pharmacy|farmasi/i, 'cross', 'pharmacy'],
  [/optic|optik|optomet|vision/i, 'glasses', 'boutique', 'KEDAI OPTIK'],
  [/hair|salon|saloon|barber|gunting/i, 'scissors', 'salon'],
  [/coffee|kopi|caf[eé]|\btea\b|boba|bubble/i, 'cup', 'cafe'],
  [/tuition|tuisyen|academy|learning|book|study|tadika|kindergarten/i, 'book', 'office'],
  [/\b(car|auto|tyre|tayar|motor)\b|bengkel/i, 'wheel', 'workshop'],
  [/fruit|durian|buah/i, 'fruit', 'fruit', 'KEDAI BUAH-BUAHAN'],
  [/mart\b|grocer|runcit|market/i, 'bag', 'mart'],
  [/phone|mobile|telefon|gadget|computer/i, 'bag', 'phones'],
  [/hotel|\binn\b|residence/i, 'bed', 'office'],
];

const FRONT_FOR: Record<PoiCat, FrontKind[]> = {
  food: ['eatery', 'eatery', 'hawker'],
  fastfood: ['eatery'],
  cafe: ['cafe'],
  bar: ['cafe'],
  bank: ['bank'],
  health: ['clinic'],
  shop: ['boutique', 'boutique', 'mart', 'phones'],
  hotel: ['office'],
  office: ['office'],
};

/** The board for a real business on the map. */
function dress(p: Poi): Dressed {
  const look = knownLook(p.name);
  const h = hashStr(p.name);
  const trade = TRADES.find(([re]) => re.test(p.name));
  const fronts = FRONT_FOR[p.cat];
  const front = look?.front ?? trade?.[2] ?? fronts[h % fronts.length];
  const name = p.name.toUpperCase();
  if (look) {
    return { sign: { name, zh: look.zh ?? p.zh, bg: look.bg, fg: look.fg, accent: look.accent, design: look.design, emblem: look.emblem, tag: look.tag }, front, style: look.style, wall: look.wall, blade: look.blade };
  }
  const pal = PALETTES[p.cat];
  const [bg, fg] = pal[h % pal.length];
  const eatery = p.cat === 'food' || p.cat === 'fastfood';
  const designs: SignDesign[] = eatery ? ['plain', 'wood', 'band', 'plain', 'emblem'] : p.cat === 'cafe' ? ['serif', 'script', 'emblem', 'plain'] : p.cat === 'shop' ? ['plain', 'band', 'serif', 'plain'] : ['plain'];
  let design: SignDesign = designs[(h >>> 5) % designs.length];
  let emblem: Emblem | undefined = trade?.[1] ?? (p.cat === 'health' ? 'cross' : p.cat === 'bank' ? 'bank' : p.cat === 'hotel' ? 'bed' : design === 'emblem' ? (eatery ? 'bowl' : 'cup') : undefined);
  if (design === 'script' || design === 'wood') emblem = undefined;
  if (p.zh) design = (h & 1) === 0 ? 'twoLine' : design === 'script' ? 'plain' : design === 'emblem' ? 'plain' : design;
  const tag = trade?.[3] ?? (eatery && (h & 3) === 0 && !/restoran|kedai|kafe/i.test(name) ? 'RESTORAN' : undefined);
  return { sign: { name, zh: p.zh, bg, fg, design, emblem, tag }, front };
}

const made = (name: string, bg: string, fg: string, front: FrontKind, more: Partial<SignSpec> = {}): Dressed => ({ sign: { name, bg, fg, ...more }, front });

/** Made-up names for lots that have no business on the map or in the photos. */
const MADE_UP: Dressed[] = [
  made('NASI KANDAR SELERA', '#c0392b', '#fff', 'eatery', { tag: 'RESTORAN', design: 'plate' }),
  made('KEDAI KOPI SRI MAJU', '#2c1b12', '#f4e6c8', 'hawker', { zh: '茂记茶室', design: 'wood' }),
  made('BAK KUT TEH', '#7b1e1e', '#ffd45c', 'eatery', { zh: '肉骨茶', tag: 'RESTORAN' }),
  made('KLINIK BAHAGIA', '#ffffff', '#1d7a46', 'clinic', { emblem: 'cross' }),
  made('DOBI LAJU', '#2a9fd6', '#fff', 'mart', { design: 'band', tag: 'KEDAI DOBI' }),
  made('GUNTING AH FATT', '#f6f1e1', '#b3202a', 'salon', { emblem: 'scissors', tag: 'KEDAI GUNTING RAMBUT' }),
  made('FARMASI SIHAT', '#2e8b57', '#fff', 'pharmacy', { emblem: 'cross' }),
  made('TELEFON 88', '#ffcc00', '#111', 'phones', { tag: 'KEDAI' }),
  made('OPTIK JELAS', '#ffffff', '#1f4e9c', 'boutique', { emblem: 'glasses' }),
  made('TUISYEN CEMERLANG', '#4b2c83', '#fff', 'office', { emblem: 'book' }),
  made('MEE UDANG PAK DIN', '#e67e22', '#fff', 'hawker', { zh: '虾面', tag: 'RESTORAN' }),
  made('RUNCIT MURAH', '#16a085', '#fff', 'mart', { tag: 'KEDAI' }),
  made('ROTI CANAI CORNER', '#f1c40f', '#7a1f00', 'hawker', { design: 'plate' }),
  made('SALUN AYU', '#e91e63', '#fff', 'salon', { design: 'script' }),
  made('EMAS KILAU', '#8c1c1c', '#ffdc7a', 'boutique', { zh: '金铺', design: 'serif' }),
  made('PERABOT JAYA', '#34495e', '#fff', 'boutique', { design: 'band' }),
  made('DIM SUM PAGI', '#c0392b', '#ffe08a', 'eatery', { zh: '点心' }),
  made('CAT & HARDWARE', '#f39c12', '#222', 'workshop', { tag: 'KEDAI' }),
  made('NASI LEMAK WANJO', '#27ae60', '#fff', 'eatery', { tag: 'RESTORAN', design: 'plate' }),
  made('BUBUR HANGAT', '#f4efe2', '#8a2016', 'hawker', { zh: '靓粥' }),
  made('NASI AYAM MELAKA', '#f6f3ec', '#b3202a', 'eatery', { zh: '鸡饭', emblem: 'bowl' }),
  made('TEH TARIK MASTER', '#5a3420', '#ffe9c2', 'cafe', { emblem: 'cup' }),
  made('YONG TAU FOO', '#1f6b50', '#fff', 'hawker', { zh: '酿豆腐', tag: 'RESTORAN' }),
  made('CETAK & ALAT TULIS', '#1d4fa3', '#fff', 'office', { emblem: 'book', tag: 'KEDAI' }),
  made('BOBA LAB', '#111111', '#7ee0c0', 'cafe', { design: 'script' }),
  made('AUTO SPARE PARTS', '#f4f4f2', '#c8232b', 'workshop', { emblem: 'wheel', design: 'band' }),
  made('BUNGA MELUR', '#f7e7ee', '#7a2a58', 'boutique', { design: 'script', tag: 'KEDAI BUNGA' }),
  made('PENGURUP WANG', '#f4c531', '#14213d', 'office', { tag: 'MONEY CHANGER' }),
  made('PELANCONGAN SERI', '#1c64b8', '#fff', 'office', { design: 'serif' }),
  made('PET WORLD', '#ffe2b0', '#5b3a1a', 'boutique', { tag: 'KEDAI HAIWAN' }),
  made('KARI KEPALA IKAN', '#d9531e', '#fff6d8', 'eatery', { zh: '咖喱鱼头', tag: 'RESTORAN' }),
  made('CLAYPOT HOUSE', '#26211d', '#e8c27a', 'eatery', { zh: '瓦煲', design: 'wood' }),
  made('TOMYAM SEAFOOD', '#0f7a5a', '#ffe45c', 'hawker', { tag: 'RESTORAN', design: 'plate' }),
  made('KEDAI JAM TEPAT', '#f3f1ec', '#22303a', 'boutique', { zh: '钟表', design: 'serif' }),
  made('TUKANG JAHIT', '#e6dcc6', '#5b2a1a', 'office', { design: 'serif' }),
  made('PINK CLOUD NAILS', '#f8c8d6', '#8a1f4d', 'salon', { design: 'script' }),
  made('KEDAI BASIKAL', '#1f7ac2', '#ffffff', 'workshop', { emblem: 'wheel' }),
  made('SUPER TILAM', '#e8f0f6', '#174a86', 'boutique', { emblem: 'bed', tag: 'KEDAI' }),
  made('DURIAN 365', '#f2d43c', '#1f5a24', 'fruit', { emblem: 'fruit', zh: '榴莲' }),
  made('HERBA TRADISI', '#4a1b14', '#f1cf7a', 'pharmacy', { zh: '参茸药行', design: 'serif' }),
  made('WANTAN MEE', '#f7f1df', '#c62f1f', 'hawker', { zh: '云吞面', tag: 'RESTORAN' }),
  made('STEAMBOAT CITY', '#9d1420', '#ffe7a3', 'eatery', { zh: '火锅', tag: 'RESTORAN' }),
  made('KOMPUTER TEKNO', '#10294f', '#7fd4ff', 'phones', { tag: 'KEDAI' }),
  made('LIGHTS & FANS', '#ffffff', '#d2691e', 'boutique', { design: 'band', accent: '#f0b429', tag: 'KEDAI LAMPU' }),
  made('TAYAR & BATERI', '#ffd21f', '#15151a', 'workshop', { emblem: 'wheel', tag: 'BENGKEL' }),
  made('ROTI SEGAR', '#f6e4c4', '#7a4312', 'cafe', { tag: 'KEDAI ROTI', design: 'serif' }),
  made('MOMO DESSERT', '#efe6f6', '#5c3a8a', 'cafe', { zh: '甜品', design: 'script' }),
  made('ARKED BUKU', '#2f4f3a', '#f3ecd4', 'office', { emblem: 'book', design: 'serif' }),
];
const TO_LET: Dressed = made('UNTUK DISEWA · TO LET', '#f4f1e8', '#c62828', 'shutterOld');

/** Businesses upstairs, made up as well: there's a board on most floors here. */
const UPSTAIRS: SignSpec[] = [
  { name: 'PUSAT TUISYEN', zh: '补习中心', bg: '#f4f2ea', fg: '#1c3f8f' },
  { name: 'SPA & REFLEKSOLOGI', zh: '足疗', bg: '#1f4d3a', fg: '#f2e6b8' },
  { name: 'FIRMA GUAMAN LIM & RAHIM', bg: '#e9e4d6', fg: '#2a2118', design: 'serif' },
  { name: 'YOGA STUDIO', bg: '#f7f1ea', fg: '#6a4a8a', design: 'script' },
  { name: 'AKAUNTAN & SETIAUSAHA', bg: '#223a5e', fg: '#ffffff' },
  { name: 'STUDIO GAMBAR', bg: '#141414', fg: '#f4d03f' },
  { name: 'PUSAT KECANTIKAN', bg: '#fbe3ea', fg: '#a8265a', design: 'serif' },
  { name: 'SNOOKER & DART', bg: '#0f3d2a', fg: '#ffffff' },
  { name: 'KLINIK PERGIGIAN SENYUM', bg: '#ffffff', fg: '#1a6fb0', emblem: 'tooth' },
  { name: 'AGENSI PEKERJAAN', bg: '#f3f4f5', fg: '#b3202a', design: 'band' },
  { name: 'AKADEMI MUZIK', bg: '#5a1f4a', fg: '#f7e3f0', design: 'serif' },
  { name: 'GYM 24 JAM', bg: '#16181b', fg: '#c6f135' },
  { name: 'HOTEL BAJET', bg: '#7a1f1f', fg: '#ffe08a', emblem: 'bed' },
  { name: 'PUSAT BAHASA', bg: '#f6c945', fg: '#1a2c5b', emblem: 'book' },
  { name: 'INSURANS & TAKAFUL', bg: '#0f6e8c', fg: '#ffffff' },
  { name: 'HAIR ACADEMY', bg: '#f1efe9', fg: '#1b1b1b', emblem: 'scissors' },
  { name: 'ARKITEK & PERUNDING', bg: '#3c4247', fg: '#f3f1ea', design: 'serif' },
  { name: 'URUT TRADISIONAL', zh: '推拿', bg: '#6a2b7d', fg: '#ffffff' },
];

/** A name without the words that only say what kind of place it is ("Restoran", "Klinik Pergigian"). */
const KIND_WORDS = /\b(restoran|restaurant|kedai|kopitiam|kopi|makan|makanan|runcit|klinik|clinic|pergigian|dental|poliklinik|pusat|kafe|cafe|café|hotel|farmasi|pharmacy|bank|syarikat|the|sdn|bhd)\b/gi;
const core = (name: string) => name.replace(KIND_WORDS, ' ').toLowerCase().replace(/[^a-z0-9]/g, '');

/** The business on the map that a shop seen in the photos is, if the map has one of that name about there. */
function onMap(s: SeenShop) {
  const b = core(s.name);
  return MAP_DEF.pois.find((p) => {
    if (Math.hypot(p.x - s.x, p.z - s.z) > 45) return false;
    const a = core(p.name), k = Math.min(a.length, b.length, 10);
    return (k >= 3 && a.slice(0, k) === b.slice(0, k)) || (!!s.zh && p.zh === s.zh);
  });
}

// ------------------------------------------------------------ footprints

const centroid = (pts: V2[]): V2 => {
  let x = 0, z = 0;
  for (const p of pts) { x += p[0] / pts.length; z += p[1] / pts.length; }
  return [x, z];
};

function inside(x: number, z: number, P: V2[]) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    if ((P[i][1] > z) !== (P[j][1] > z) && x < ((P[j][0] - P[i][0]) * (z - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
  }
  return c;
}

/** Which building (other than `self`) a point is in, or -1. */
function footprintIndex() {
  const CELL = 24;
  const grid = new Map<string, number[]>();
  MAP.buildings.forEach((b, i) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of b.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
      for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
        const key = `${cx},${cz}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key)!.push(i);
      }
    }
  });
  return (x: number, z: number, self: number) => {
    for (const i of grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      if (i !== self && inside(x, z, MAP.buildings[i].pts)) return i;
    }
    return -1;
  };
}

/** A wall that has another building up against it (a party wall): nobody sees it. */
function party(at: ReturnType<typeof footprintIndex>, F: Frame, self: number) {
  let n = 0, other = -1;
  for (const t of [0.2, 0.5, 0.8]) {
    const [x, , z] = F.p(F.len * t, 0, 0.45);
    const i = at(x, z, self);
    if (i >= 0) { n++; other = i; }
  }
  return n >= 2 ? other : -1;
}

// ------------------------------------------------------------ rows of shops

/** One wall of a footprint. */
interface Wall {
  F: Frame;
  /** The building right up against it (a party wall: nobody sees it), or -1. */
  next: number;
  /** A street front, the long side of a corner lot on a street, or neither. */
  is: 'front' | 'side' | 'back';
  /** How far the upper floors stand out from it, and how far back from it the shop is: the five-foot way is both together. */
  out: number;
  back: number;
}

/** A footprint's walls in order: the next one along is at the left end of this one. */
const beside = (list: Wall[], j: number, step: 1 | -1) => {
  for (let k = 1; k < list.length; k++) {
    const w = list[(j + step * k + list.length * 2) % list.length];
    if (w.F.len >= 1) return w;
  }
  return list[j];
};
const leftOf = (list: Wall[], j: number) => beside(list, j, 1);
const rightOf = (list: Wall[], j: number) => beside(list, j, -1);

/** A walkway about two metres deep: as much of it as fits outside the footprint, the rest inside. */
function walkway(room: number, busy: boolean) {
  const out = room < 0.35 ? 0 : Math.min(room - 0.05, busy ? 3.1 : 2.2);
  return { out, back: out < 1.3 ? 2.1 - out : out < 1.8 ? Math.min(0.5, 1.8 - out) : 0 };
}

/** How much longer (or shorter) a wall `d1` out gets where it meets the next one, `d2` out, at a corner. */
function corner(F: Frame, G: Frame, d1: number, d2: number, right: boolean) {
  const along = (right ? 1 : -1) * (F.oz * G.ox - F.ox * G.oz); // this wall's direction toward the corner, against the other's normal
  if (Math.abs(along) < 0.25) return 0;
  return Math.max(-5, Math.min(5, (d2 - d1 * (F.ox * G.ox + F.oz * G.oz)) / along));
}

// ------------------------------------------------------------ the town

const SHOP_KINDS = new Set(['commercial', 'retail']);
const HOUSE_KINDS = new Set(['house', 'terrace', 'semidetached_house', 'detached', 'residential']);
const HOUSE_WALLS = ['#e8e2d6', '#f2efe8', '#d9d2c3', '#cfc9bd', '#e6ddc4', '#d8e0e2'];
const FLAT_WALLS = ['#e4e1da', '#d9d5cb', '#eceae4', '#cfd4d6', '#e3d8c4'];
const FLAT_ROOFS = ['#8d8a84', '#99948c', '#7f7a76', '#8c817a', '#a2a5a7', '#85736a'];

const area = (pts: V2[]) => Math.abs(pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);

/** What's known about a lot before it's drawn. */
interface Lot { main?: Dressed; upper: SignSpec[]; blade?: { shape: 'round' | 'upright'; sign?: SignSpec }; style?: LotStyle; wall?: string; trim?: string; floors?: number }

export function dressTown(o: TownOptions): Town {
  const { kit, signs, faces, businesses, drive } = o;
  const at = footprintIndex();
  const B = MAP.buildings, street: Street = STREETS[MAP_DEF.id] ?? { rows: [], landmarks: [], shops: [] };
  const centres = B.map((b) => centroid(b.pts));

  // Landmarks, found by a point inside them.
  const marks = new Map<number, Street['landmarks'][number]['kind']>();
  for (const l of street.landmarks) {
    const i = at(l.at[0], l.at[1], -1);
    if (i >= 0) marks.set(i, l.kind);
  }

  const wallsOf: Wall[][] = B.map((b, i) => walls(b.pts, 0.02).map((F) => ({ F, next: F.len < 2.5 ? -1 : party(at, F, i), is: 'back', out: 0, back: 0 })));
  const isShop = B.map((b, i) => !marks.has(i) && !o.skip.has(i) && (SHOP_KINDS.has(b.kind) || businesses.has(i)));
  // Lots of a row that nobody has put a kind to: as big as the shop next door, and against it.
  for (let again = true; again;) {
    again = false;
    B.forEach((b, i) => {
      if (isShop[i] || marks.has(i) || b.kind !== 'yes' || !wallsOf[i].some((w) => w.next >= 0 && isShop[w.next] && Math.abs(area(B[w.next].pts) / area(b.pts) - 1) < 0.25)) return;
      isShop[i] = again = true;
    });
  }

  // Shop lots joined by party walls are one row.
  const root = B.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  wallsOf.forEach((list, i) => { if (isShop[i]) for (const w of list) if (w.next >= 0 && isShop[w.next]) root[find(i)] = find(w.next); });

  // ---- the walls on a street
  const streetWalls: { i: number; w: Wall }[] = [];
  B.forEach((b, i) => {
    if (!isShop[i] || !b.play) return;
    for (const w of wallsOf[i]) {
      const [x, , z] = w.F.p(w.F.len / 2, 0, 0);
      if (w.next < 0 && faces[i].some((f) => Math.hypot(f.mx - x, f.mz - z) < 0.3)) { w.is = 'side'; streetWalls.push({ i, w }); }
    }
  });

  // ---- who's on which lot: the map's businesses first, then what the photos show
  const lots = new Map<number, Lot>();
  const lot = (i: number) => {
    let l = lots.get(i);
    if (!l) lots.set(i, (l = { upper: [] }));
    return l;
  };
  for (const [i, sl] of businesses) {
    if (sl.tenants || marks.has(i)) continue;
    if (sl.main) {
      const d = dress(sl.main);
      Object.assign(lot(i), { main: d, style: d.style, wall: d.wall, blade: d.blade && { shape: d.blade } });
    }
    if (sl.upper) lot(i).upper.push(dress(sl.upper).sign);
  }
  /** One of the map's businesses, its board painted as in the photo. */
  const repaint = (p: Poi, sign: SignSpec, front?: FrontKind, wide?: boolean) => {
    for (const [i, sl] of businesses) {
      const l = lots.get(i);
      if (sl.main === p && l?.main) l.main = { ...l.main, sign: { ...l.main.sign, ...sign, name: l.main.sign.name, zh: sign.zh ?? l.main.sign.zh }, front: front ?? l.main.front, wide };
      if (sl.upper === p && l) l.upper[0] = { ...l.upper[0], ...sign, name: l.upper[0].name, zh: sign.zh ?? l.upper[0].zh };
    }
  };
  const moved: { near: { i: number }[]; blade?: 'round' | 'upright'; main: Dressed }[] = [];
  const settle = (i: number, main: Dressed, blade?: 'round' | 'upright') => { Object.assign(lot(i), { main }, blade && { blade: { shape: blade } }); };
  for (const s of street.shops) {
    const near = streetWalls.map(({ i, w }) => { const [x, , z] = w.F.p(w.F.len / 2, 0, 0); return { i, d: Math.hypot(x - s.x, z - s.z) }; }).filter((c) => c.d < 9).sort((a, b) => a.d - b.d);
    if (!near.length) continue;
    const here = lot(near[0].i);
    here.style = s.style ?? here.style;
    here.wall = s.wall ?? here.wall;
    here.trim = s.trim ?? here.trim;
    here.floors ??= s.floors;
    const sign: SignSpec = { name: s.name, zh: s.zh, bg: s.bg, fg: s.fg, accent: s.accent, design: s.design, emblem: s.emblem, tag: s.tag };
    const known = s.name ? onMap(s) : undefined;
    if (!s.name || known) {
      if (s.blade) here.blade = { shape: s.blade };
      if (known) repaint(known, sign, s.front, s.wide);
      continue;
    }
    if (s.upper) {
      here.upper.push(sign);
      if (s.blade) here.blade = { shape: s.blade, sign };
      continue;
    }
    const main: Dressed = { sign, front: s.front ?? 'boutique', wide: s.wide };
    if (here.main) moved.push({ near, blade: s.blade, main }); else settle(near[0].i, main, s.blade);
  }
  // Where someone else is by now, the shop in the photo goes next door if that's free.
  for (const m of moved) {
    const free = m.near.find((c) => !lots.get(c.i)?.main);
    if (free) settle(free.i, m.main, m.blade);
  }

  // ---- how each lot is built
  const looks = new Map<number, { look: Look; floors: number; H: number }>();
  B.forEach((b, i) => {
    if (!isShop[i]) return;
    const [x, z] = centres[i], l = lots.get(i), row = street.rows.find((r) => r.where(x, z));
    const wide = wallsOf[i].filter((w) => w.is === 'side').map((w) => w.F.len), narrow = wide.length > 0 && Math.max(...wide) < 4.2;
    const style = l?.style ?? (narrow ? 'plain' : pick(row?.styles ?? (['plain'] as const), hash(i, 3)));
    const floors = l?.floors ?? row?.floors ?? (b.levels > 0 ? b.levels : hash(i, 2) % 100 < 55 ? 3 : 4);
    looks.set(i, { look: lookFor(style, i, { wall: l?.wall, walls: row?.walls?.[style], trim: l?.trim ?? row?.trims?.[style] }), floors, H: lotHeight(style, floors) });
  });

  // ---- which of them are shop fronts, and how deep the walkway along them can be
  interface Front { i: number; w: Wall; room: number; busy: boolean }
  const rows = new Map<string, Front[]>();
  B.forEach((_, i) => {
    const list = wallsOf[i], street = list.map((w, j) => ({ w, j })).filter(({ w }) => w.is === 'side');
    if (!street.length) return;
    // beside a party wall; the other street wall of a corner lot is its long blank side, unless the front goes on round
    const attached = street.filter(({ j }) => leftOf(list, j).next >= 0 || rightOf(list, j).next >= 0);
    const all = !attached.length || wraps(looks.get(i)!.look.style);
    for (const { w } of all ? street : attached) w.is = 'front';
    // a corner cut off between two fronts is one as well
    list.forEach((w, j) => { if (w.is === 'back' && w.next < 0 && w.F.len >= 1.5 && w.F.len < 8 && leftOf(list, j).is === 'front' && rightOf(list, j).is === 'front') w.is = 'front'; });
    for (const w of list) {
      if (w.is !== 'front') continue;
      let room = 4;
      if (drive) for (const t of [0.06, 0.28, 0.5, 0.72, 0.94]) {
        let d = 0.05;
        for (; d < room; d += 0.15) { const [x, , z] = w.F.p(w.F.len * t, 0, d); if (drive.contains(x, z) || at(x, z, i) >= 0) break; }
        room = Math.min(room, d);
      }
      const [px, , pz] = w.F.p(w.F.len / 2, 0, 1);
      const key = `${find(i)}|${Math.round(Math.atan2(w.F.ox, w.F.oz) / (Math.PI / 12))}`;
      let row = rows.get(key);
      if (!row) rows.set(key, (row = []));
      row.push({ i, w, room, busy: MAP.walkways.some((P) => inside(px, pz, P)) });
    }
  });
  for (const row of rows.values()) {
    // The whole row stands out alike, except where there isn't the room.
    const rooms = row.map((f) => f.room).sort((a, b) => a - b), mid = rooms[rooms.length >> 1], low = rooms[Math.floor(rooms.length * 0.2)];
    const line = mid - low < 0.5 ? low : mid;
    for (const f of row) Object.assign(f.w, walkway(Math.min(f.room, line), f.busy));
  }

  const tiled = (i: number) => { const l = looks.get(i)?.look; return !!l && isTiled(l.style); };

  // ---- signs
  /** A board on a wall, on its shallow box. */
  const hang = (c: Cell, b: Board, sign: SignSpec) => {
    const [x, y, z] = b.F.p(b.s, b.y, b.d + 0.012);
    c.solid.box(b.F, b.s - b.w / 2 - 0.04, b.s + b.w / 2 + 0.04, b.y - b.h / 2 - 0.04, b.y + b.h / 2 + 0.04, 0, b.d, shade(sign.bg, 0.55));
    signs.add(sign, x, y, z, b.w, b.h, b.F.ox, b.F.oz);
  };
  /** A sign standing out from the wall on two arms. */
  const stand = (c: Cell, b: Spots['blade'][number], sign: SignSpec, shape: 'round' | 'upright') => {
    const w = shape === 'round' ? 0.92 : 0.74, h = shape === 'round' ? 0.92 : 2.1, d0 = b.d + 0.16, y = b.y + (shape === 'round' ? 0 : 0.7);
    const rim = shade(sign.bg, 0.5);
    for (const k of shape === 'round' ? [0] : [-0.32, 0.32]) c.solid.box(b.F, b.s - 0.025, b.s + 0.025, y + k * h - 0.025, y + k * h + 0.025, 0, d0 + 0.02, '#3a3d41');
    if (shape === 'upright') c.solid.box(b.F, b.s - 0.05, b.s + 0.05, y - h / 2, y + h / 2, d0, d0 + w, rim);
    else {
      const n = 14, r = w / 2, P = (a: number, s: number) => b.F.p(b.s + s, y + Math.sin(a) * r, d0 + r + Math.cos(a) * r);
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, e = ((i + 1) / n) * Math.PI * 2; c.solid.quad(P(a, 0.055), P(e, 0.055), P(e, -0.055), P(a, -0.055), rim); }
    }
    signs.blade(sign, shape, b.F, b.s, y, d0, d0 + w, h, 0.125);
  };
  const madeUp = (i: number): Dressed => {
    const h = hash(i, 23);
    if (h % 19 === 0) return TO_LET;
    const m = pick(MADE_UP, h >>> 4);
    // now and then the same shop with its colours the other way round
    return h & 8 && !m.sign.accent ? { ...m, sign: { ...m.sign, bg: m.sign.fg, fg: m.sign.bg } } : m;
  };

  // ---- drawing
  const shelter: V2[][] = [];
  const drawLot = (i: number) => {
    const b = B[i], list = wallsOf[i], { look, floors, H } = looks.get(i)!, l = lots.get(i), seed = hash(i, 7);
    const c = kit.at(...centres[i]), wall = of('plaster', look.wall), p = parapetOf(look.style);
    const roof = look.style === 'gable' ? of('tile', look.roof) : of('concrete', pick(FLAT_ROOFS, seed));
    c.bold.slab(b.pts, H, roof);
    if (!b.play) {
      for (const w of list) {
        if (w.next >= 0) c.bold.rect(w.F, 0, w.F.len, 0, H, 0, wall); else c.bold.worn(w.F, 0, w.F.len, 0, H, 0, wall, look.worn);
        if (w.next < 0 && w.F.len >= 4) backWall(kit, w.F, floors, seed, true);
      }
      return;
    }
    const main = l?.main ?? madeUp(i);
    const h = hash(i, 41);
    const upper = l?.upper.slice() ?? [];
    if (!upper.length && floors >= 3 && h % 100 < 52) upper.push(pick(UPSTAIRS, h >>> 8));
    if (upper.length === 1 && floors >= 3 && (h >>> 13) % 100 < 26) upper.push(pick(UPSTAIRS, (h >>> 9) + 7));
    const blade = l?.blade ?? ((h >>> 20) % 100 < 34 ? { shape: h & 0x400 ? 'round' as const : 'upright' as const } : undefined);

    list.forEach((w, j) => {
      const L = leftOf(list, j), R = rightOf(list, j), W = w.F.len;
      if (w.is === 'front') {
        const turnL = L.is === 'front' && L !== w, turnR = R.is === 'front' && R !== w;
        // where two fronts meet at a corner, both reach as far as they stand out; the shop
        // behind reaches the next wall, whatever the angle between them
        const outTo = (G: Wall, turn: boolean, right: boolean) => (turn ? corner(w.F, G.F, w.out, G.out, right) : 0);
        const backTo = (G: Wall, turn: boolean, right: boolean) => corner(w.F, G.F, -w.back, turn ? -G.back : 0, right);
        const U = w.F.sub(-outTo(L, turnL, false), W + outTo(R, turnR, true), w.out);
        const S = w.F.sub(-backTo(L, turnL, false), W + backTo(R, turnR, true), -w.back);
        const spots = shopFront(c, {
          U, S, foot: w.F, way: w.out + w.back, out: w.out,
          endL: !turnL && !(L.next >= 0 && tiled(L.next)), endR: !turnR && !(R.next >= 0 && tiled(R.next)),
          capL: !turnL, capR: !turnR, roof,
        }, { floors, height: H, look, ground: main.front });
        // (a wide one hangs in front of the pillars, from end to end)
        hang(c, main.wide ? { ...spots.main, s: U.len / 2, y: spots.main.y + 0.3, w: U.len - 0.8, h: 1.5, d: spots.main.d + 0.5 } : spots.main, main.sign);
        upper.slice(0, spots.upper.length).forEach((sign, k) => hang(c, spots.upper[k], sign));
        if (blade && !main.wide) stand(c, spots.blade[blade.sign ? 1 : 0], blade.sign ?? main.sign, blade.shape);
        shelter.push([[-0.35, -w.back], [U.len + 0.35, -w.back], [U.len + 0.35, w.out + 0.45], [-0.35, w.out + 0.45]].map(([s, d]) => { const [x, , z] = U.p(s, 0, d - w.out); return [x, z]; }));
        return;
      }
      // the walkway runs on through the ends of the walls beside it (in an inside corner it stops there: less than nothing is open)
      const openTo = (G: Wall, right: boolean) => (G.is === 'front' ? -corner(w.F, G.F, 0, -G.back, right) : 0);
      const open0 = openTo(L, false), open1 = openTo(R, true);
      if (w.next < 0 && (w.is === 'side' || (W >= 8 && (L.is === 'front' || R.is === 'front')))) {
        const spots = sideWall(c, w.F, { floors, height: H, look, ground: main.front, near: L.is === 'front', shop: w.is === 'side', open: L.is === 'front' ? open0 : open1, far: L.is === 'front' ? open1 : open0 });
        if (w.is === 'side') { hang(c, spots.main, main.sign); if (upper[0]) hang(c, spots.upper[0], upper[0]); }
      } else {
        const top = H + (w.next < 0 ? p : 0), cut = Math.max(SOFFIT, top - 2.4);
        c.bold.rect(w.F, open0, W - open1, 0, SOFFIT, 0, wall);
        if (cut > SOFFIT) c.bold.rect(w.F, 0, W, SOFFIT, cut, 0, wall);
        c.bold.quad(w.F.p(0, cut, 0), w.F.p(W, cut, 0), w.F.p(W, top, 0), w.F.p(0, top, 0), wall, undefined, 0, look.worn);
        if (w.next < 0 && W >= 3) backWall(kit, w.F, floors, seed);
      }
      if (p && w.next < 0) parapet(c, w.F, 0, W, H, H + p, wall, look.worn);
    });
    if ((hash(i, 5) & 3) === 0) roofClutter(kit, b.pts, H, hash(i, 9));
  };

  const drawOther = (i: number) => {
    const b = B[i], seed = hash(i, 7), levels = b.levels > 0 ? b.levels : 2, H = levels * 3.2, tall = levels >= 4;
    const seen = wallsOf[i].filter((w) => w.next < 0 && w.F.len >= 2.5).map((w) => w.F);
    const wall = of('plaster', pick(tall ? FLAT_WALLS : HOUSE_WALLS, seed)), c = kit.at(...centres[i]);
    c.bold.prism(b.pts, 0, H, wall, tall ? 0.6 : 0.45, of('concrete', '#8d8a84'));
    // (small blocks nobody has put a kind to are terrace houses, back extensions and all)
    const home = HOUSE_KINDS.has(b.kind) || (b.kind === 'yes' && levels <= 3 && area(b.pts) < 170);
    if (tall) {
      for (const F of seen) flats(kit, F, 0.2, H - 0.4, seed);
      for (let k = 0; k < 3; k++) roofClutter(kit, b.pts, H, hash(seed, k));
    } else if (home) {
      house(kit, b.pts, H, b.play ? faces[i] : [], wall, seed);
      if (!b.play || !faces[i].length) for (const F of seen) if (F.len >= 4) backWall(kit, F, levels, seed, true);
    } else if (b.kind === 'roof') {
      // a covered hall: metal roof oversailing posts and louvres
      for (const F of seen) {
        const [x, , z] = F.p(F.len / 2, 0, 0), m = kit.at(x, z);
        for (let s = 0; s <= F.len - 0.2; s += 3.4) m.solid.box(F, s, s + 0.2, 0, H + 0.5, 0, 0.18, '#d5d3cc');
        for (let y = 3.4; y < H - 0.5; y += 0.45) m.solid.ledge(F, 0, F.len, y, y + 0.12, 0, 0.12, '#8f969b');
        m.bold.slope(F, -0.3, F.len + 0.3, H - 0.1, 0.8, H + 0.9, -0.6, 'metal#7f8890');
      }
    } else {
      for (const F of seen) if (F.len >= 3) backWall(kit, F, levels, seed, !b.play);
      if (b.play) roofClutter(kit, b.pts, H, seed);
    }
  };

  B.forEach((b, i) => {
    if (o.skip.has(i)) return;
    const mark = marks.get(i), biz = businesses.get(i);
    if (!mark) { if (isShop[i]) drawLot(i); else drawOther(i); return; }
    for (const s of landmark(kit, mark, b.pts, hash(i, 7))) signs.add(s.sign, ...s.at, s.w, s.h, ...s.face);
    // whoever trades there keeps their board along the street
    const tenants = biz?.tenants ?? [biz?.main, biz?.upper].filter((p): p is Poi => !!p);
    o.sections(faces[i]).slice(0, tenants.length).forEach((sec, k) => {
      const F = new Frame(sec.mx, sec.mz, sec.ox, sec.oz, sec.len), w = Math.min(sec.len - 0.8, 7), s0 = (sec.len - w) / 2;
      const [x, , z] = F.p(sec.len / 2, 0, 0);
      const m = kit.at(x, z), d = dress(tenants[k]);
      m.front.rect(F, s0, s0 + w, 0.14, 2.75, 0.07, '#ffffff', frontUv(d.front));
      hang(m, { F, s: sec.len / 2, y: 3.33, w, h: 1, d: 0.2 }, d.sign);
    });
  });

  const under = new Map<string, V2[][]>();
  for (const P of shelter) {
    const xs = P.map((p) => p[0]), zs = P.map((p) => p[1]);
    for (let a = Math.floor(Math.min(...xs) / 8); a <= Math.floor(Math.max(...xs) / 8); a++) for (let b = Math.floor(Math.min(...zs) / 8); b <= Math.floor(Math.max(...zs) / 8); b++) {
      const key = `${a},${b}`, list = under.get(key);
      if (list) list.push(P); else under.set(key, [P]);
    }
  }
  return { covered: (x, z) => !!under.get(`${Math.floor(x / 8)},${Math.floor(z / 8)}`)?.some((P) => inside(x, z, P)) };
}
