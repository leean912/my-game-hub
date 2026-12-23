import { frontUv, type FrontKind } from './facadeArt.ts';
import { FacadeKit, Frame, type Cell } from './facadeKit.ts';
import { hash, parapet, pick } from './facadeParts.ts';
import { flats, walls } from './landmarkKit.ts';
import { landmark } from './landmarks.ts';
import type { DriveArea } from './landscape.ts';
import { OFFICES, SHOPS, TO_LET } from './madeUpShops.ts';
import { MAP, MAP_DEF, type V2 } from './mapData.ts';
import type { Poi, PoiCat } from './maps.ts';
import type { ShopAtlas } from './shopAtlas.ts';
import { backWall, house, roofClutter, shopFront, shopsAlong, sideWall, type Spots } from './shoplots.ts';
import { isTiled, lookFor, lotHeight, parapetOf, SOFFIT, wraps, type Board, type Look, type LotStyle } from './lotStyles.ts';
import type { Emblem, SignDesign, SignSpec } from './shopSigns.ts';
import { knownLook, type SeenShop, type Street } from './streetShops.ts';
import { HARTAMAS } from './streetsHartamas.ts';
import { SRI_PETALING } from './streetsSriPetaling.ts';
import { SS15 } from './streetsSs15.ts';
import { of, shade } from './surface.ts';

// Dresses the map's footprints: which buildings are shop rows, houses, flats or
// landmarks, how each is built, and whose board hangs over every shop along a front (the
// map often has a few shops, or a whole row of them, as one building).
// Looks only: colliders are made from the footprints elsewhere, and are the same
// whatever is drawn here.

/** What the photos show of each town. */
const STREETS: Record<string, Street> = { ss15: SS15, 'sri-petaling': SRI_PETALING, hartamas: HARTAMAS };

export interface Face { ex: number; ez: number; len: number; ox: number; oz: number; mx: number; mz: number }
/** The businesses of a building: over its first shop, upstairs, in the shops beside that one; or all along the walls of a mall. */
export interface LotSigns { main?: Poi; upper?: Poi; more?: Poi[]; tenants?: Poi[] }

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
  /** The map's businesses that got a board, at street level and upstairs. */
  signed: { street: Set<Poi>; upstairs: Set<Poi> };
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
  [/dobi|laundr|\bwash\b|dry.?clean/i, 'drop', 'dobi', 'KEDAI DOBI'],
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
  /** A front that is the long side of a corner lot: the shop on the corner has most of it. */
  along: boolean;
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

/** The middles of `n` shops along a wall, `d` out from it. */
const alongWall = (F: Frame, n: number, d = 0) => Array.from({ length: n }, (_, k): V2 => { const [x, , z] = F.p(((k + 0.5) * F.len) / n, 0, d); return [x, z]; });

/** How far from where a photo has it a shop may end up (m). */
const REACH = 9;
/** Those within `reach` of a point, the nearest first. */
const nearest = <T extends { x: number; z: number }>(list: T[], x: number, z: number, reach = Infinity) =>
  list.map((t) => ({ t, d: Math.hypot(t.x - x, t.z - z) })).filter((c) => c.d < reach).sort((a, b) => a.d - b.d).map((c) => c.t);

/** Do two walls meet at a corner, and not just at a bend in the row? */
const turns = (F: Frame, G: Frame) => F.ox * G.ox + F.oz * G.oz < 0.85;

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

/** What's known about a building before it's drawn. */
interface Lot { style?: LotStyle; wall?: string; trim?: string; floors?: number }

/** One shop along a front: who's in it, and who's upstairs. */
interface Unit {
  i: number;
  w: Wall;
  /** Its middle, on the building's own wall. */
  x: number;
  z: number;
  shop?: Dressed;
  /** The business on the map that it is, if it's one. */
  poi?: Poi;
  upper: { sign: SignSpec; poi?: Poi }[];
  blade?: { shape: 'round' | 'upright'; sign?: SignSpec };
  /** How many shops its board runs over; none if it's shut, or another's board runs over it. */
  board: number;
}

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

  const wallsOf: Wall[][] = B.map((b, i) => walls(b.pts, 0.02).map((F) => ({ F, next: F.len < 2.5 ? -1 : party(at, F, i), is: 'back', along: false, out: 0, back: 0 })));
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

  // ---- how each building is built: what the photos show, or a business known by its building; its row for the rest
  const lots = new Map<number, Lot>();
  const lot = (i: number) => {
    let l = lots.get(i);
    if (!l) lots.set(i, (l = {}));
    return l;
  };
  for (const [i, sl] of businesses) {
    if (!sl.main || sl.tenants || marks.has(i)) continue;
    const { style, wall } = dress(sl.main);
    Object.assign(lot(i), { style, wall });
  }
  const shopSpots = streetWalls.flatMap(({ i, w }) => alongWall(w.F, shopsAlong(w.F.len)).map(([x, z]) => ({ i, x, z })));
  for (const s of street.shops) {
    const [near] = nearest(shopSpots, s.x, s.z, REACH);
    if (!near) continue;
    const here = lot(near.i);
    here.style = s.style ?? here.style;
    here.wall = s.wall ?? here.wall;
    here.trim = s.trim ?? here.trim;
    here.floors ??= s.floors;
  }
  const looks = new Map<number, { look: Look; floors: number; H: number }>();
  B.forEach((b, i) => {
    if (!isShop[i]) return;
    const [x, z] = centres[i], l = lots.get(i), row = street.rows.find((r) => r.where(x, z));
    const wide = wallsOf[i].filter((w) => w.is === 'side').map((w) => w.F.len), narrow = wide.length > 0 && Math.max(...wide) < 4.2;
    const style = l?.style ?? (narrow ? 'plain' : pick(row?.styles ?? (['plain'] as const), hash(i, 3)));
    const floors = l?.floors ?? row?.floors ?? (b.levels > 0 ? b.levels : hash(i, 2) % 100 < 55 ? 3 : 4);
    looks.set(i, { look: lookFor(style, i, { wall: l?.wall, walls: row?.walls?.[style], trim: l?.trim ?? row?.trims?.[style] }), floors, H: lotHeight(style, floors) });
  });

  // ---- which of the walls are shop fronts, and how deep the walkway along them can be
  interface Front { i: number; w: Wall; room: number; busy: boolean }
  const rows = new Map<string, Front[]>();
  B.forEach((_, i) => {
    const list = wallsOf[i], street = list.map((w, j) => ({ w, j })).filter(({ w }) => w.is === 'side');
    if (!street.length) return;
    // beside a party wall; the other street wall of a corner lot is its long blank side, unless the front goes on round
    const attached = street.filter(({ j }) => leftOf(list, j).next >= 0 || rightOf(list, j).next >= 0);
    const all = !attached.length || wraps(looks.get(i)!.look.style);
    for (const f of all ? street : attached) { f.w.is = 'front'; f.w.along = attached.length > 0 && !attached.includes(f); }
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
  /**
   * A front's wall upstairs and the shops' wall behind it. Where two fronts meet at a corner, both
   * reach as far as they stand out; the shops behind reach the next wall, whatever the angle.
   */
  const planes = (list: Wall[], j: number) => {
    const w = list[j], L = leftOf(list, j), R = rightOf(list, j), W = w.F.len;
    const turnL = L.is === 'front' && L !== w, turnR = R.is === 'front' && R !== w;
    const out = (G: Wall, turn: boolean, right: boolean) => (turn ? corner(w.F, G.F, w.out, G.out, right) : 0);
    const back = (G: Wall, turn: boolean, right: boolean) => corner(w.F, G.F, -w.back, turn ? -G.back : 0, right);
    return {
      L, R, turnL, turnR,
      U: w.F.sub(-out(L, turnL, false), W + out(R, turnR, true), w.out),
      S: w.F.sub(-back(L, turnL, false), W + back(R, turnR, true), -w.back),
    };
  };

  // ---- the shops along the fronts, and who's in them: the map's businesses first, then what the photos show
  const units = new Map<Wall, Unit[]>(), unitsOf = new Map<number, Unit[]>(), corners = new Map<Unit, Unit[]>();
  wallsOf.forEach((list, i) => {
    list.forEach((w, j) => {
      if (w.is !== 'front') return;
      const { U } = planes(list, j);
      units.set(w, alongWall(U, shopsAlong(U.len), -w.out).map(([x, z]) => ({ i, w, x, z, upper: [], board: 1 })));
    });
    const mine = list.flatMap((w) => units.get(w) ?? []);
    if (mine.length) unitsOf.set(i, mine);
    // on both sides of a corner it's one and the same shop
    list.forEach((w, j) => {
      const R = rightOf(list, j);
      if (w.is !== 'front' || R.is !== 'front' || R === w || !turns(w.F, R.F)) return;
      const a = units.get(w)!.at(-1)!, b = units.get(R)![0], both = [...new Set([...(corners.get(a) ?? [a]), ...(corners.get(b) ?? [b])])];
      for (const u of both) corners.set(u, both);
    });
  });
  const everyUnit = [...unitsOf.values()].flat();
  /** Boards upstairs: one, or two where there are storeys enough. */
  const full = (u: Unit) => u.upper.length >= (looks.get(u.i)!.floors > 3 ? 2 : 1);
  const settle = (u: Unit, shop: Dressed, poi?: Poi, blade = shop.blade) => { u.shop = shop; u.poi = poi; if (blade) u.blade = { shape: blade }; };

  /** The shop on the corner that a wall without a front of its own belongs to: its board hangs on that side as well. */
  const cornerShop = (list: Wall[], j: number) => units.get(leftOf(list, j))?.at(-1) ?? units.get(rightOf(list, j))?.[0] ?? list.map((w) => units.get(w)?.[0]).find((u) => u);
  const places = everyUnit.map((u) => ({ u, x: u.x, z: u.z }));
  for (const list of wallsOf) list.forEach((w, j) => {
    const u = w.is === 'side' ? cornerShop(list, j) : undefined;
    if (u) for (const [x, z] of alongWall(w.F, shopsAlong(w.F.len))) places.push({ u, x, z });
  });
  /** The shops about where a photo has one, the nearest first. */
  const shopsAt = (s: SeenShop) => [...new Set(nearest(places, s.x, s.z, REACH).map((p) => p.u))];

  // The map's businesses first. The map knows what they're called; which shop it is, a photo knows better.
  const seen = new Map<Poi, SeenShop>(), known = new Set<SeenShop>();
  for (const s of street.shops) {
    const p = s.name ? onMap(s) : undefined;
    if (!p) continue;
    known.add(s);
    if (!seen.has(p)) seen.set(p, s);
  }
  const boardOf = (s: SeenShop): SignSpec => ({ name: s.name, zh: s.zh, bg: s.bg, fg: s.fg, accent: s.accent, design: s.design, emblem: s.emblem, tag: s.tag });
  /** A business on the map, painted as in the photo if there is one. */
  const paint = (p: Poi): Dressed => {
    const d = dress(p), s = seen.get(p);
    return s ? { ...d, sign: { ...boardOf(s), name: d.sign.name, zh: s.zh ?? d.sign.zh }, front: s.front ?? d.front, wide: s.wide, blade: s.blade ?? d.blade } : d;
  };
  const done = new Set<Poi>(), crowded: { p: Poi; near: Unit[] }[] = [];
  for (const [i, sl] of businesses) if (marks.has(i)) for (const p of [sl.main, sl.upper, ...(sl.more ?? []), ...(sl.tenants ?? [])]) if (p) done.add(p); // (a landmark has its own boards)
  /** Into the first of these shops that's free. */
  const move = (p: Poi, list: Unit[]) => {
    const u = list.find((c) => !c.shop);
    if (u) { settle(u, paint(p), p); done.add(p); }
    return u;
  };
  /** Upstairs from the first of these with room for another board. */
  const above = (list: Unit[], sign: SignSpec, poi?: Poi, blade?: 'round' | 'upright') => {
    const u = list.find((c) => !full(c));
    if (!u) return undefined;
    u.upper.push({ sign, poi });
    if (poi) done.add(poi);
    if (blade) u.blade = { shape: blade, sign };
    return u;
  };
  for (const [p, s] of seen) {
    if (done.has(p)) continue;
    if (s.upper) above(shopsAt(s), paint(p).sign, p, s.blade); else move(p, shopsAt(s));
  }
  const downstairs = new Set(street.shops.filter((s) => s.name && !s.upper && !known.has(s)).map((s) => shopsAt(s)[0])), offices: typeof crowded = [];
  for (const [i, sl] of businesses) {
    const mine = unitsOf.get(i);
    if (marks.has(i) || !mine) continue;
    const fronts = mine.filter((u) => !u.w.along);
    for (const p of [sl.main, ...(sl.more ?? []), ...(sl.tenants ?? [])]) {
      if (!p || done.has(p)) continue;
      const near = nearest(fronts, p.x, p.z);
      if (p.cat === 'office' && downstairs.has(near[0])) offices.push({ p, near }); else if (!move(p, near)) crowded.push({ p, near });
    }
    const { upper } = sl, near = upper ? nearest(fronts, upper.x, upper.z) : [];
    if (upper && !done.has(upper) && !above(near, paint(upper).sign, upper)) crowded.push({ p: upper, near });
  }
  // More of them than shops along the front: next door, or upstairs.
  const roundAbout = ({ p, near }: { p: Poi; near: Unit[] }) => [...near, ...nearest(everyUnit, p.x, p.z, 20)];
  for (const c of crowded) { const by = roundAbout(c); if (!move(c.p, by)) above(by, paint(c.p).sign, c.p); }

  // Then what else the photos show.
  const moved: { s: SeenShop; shop: Dressed }[] = [];
  for (const s of street.shops) {
    const near = shopsAt(s);
    if (known.has(s) || !near.length) continue;
    if (!s.name) {
      if (s.blade) near[0].blade = { shape: s.blade };
    } else if (s.upper) {
      above(near, boardOf(s), undefined, s.blade);
    } else {
      const shop: Dressed = { sign: boardOf(s), front: s.front ?? 'boutique', wide: s.wide, blade: s.blade };
      if (near[0].shop) moved.push({ s, shop }); else settle(near[0], shop);
    }
  }
  // Where someone else is by now, the shop in the photo goes next door if that's free.
  for (const { s, shop } of moved) {
    const free = shopsAt(s).find((u) => !u.shop);
    if (free) settle(free, shop);
  }
  // Where a photo shows a shop in the street, an office on the map is upstairs, or over one of the neighbours.
  for (const c of offices) { const by = roundAbout(c); if (!above(by, paint(c.p).sign, c.p)) move(c.p, by); }

  // ---- shops that take more than one shop's width, and the ones on a corner
  /** Runs `u`'s board over `n` shops from the `from`th of its front on. */
  const spread = (u: Unit, row: Unit[], from: number, n: number) => {
    for (let k = from; k < from + n; k++) Object.assign(row[k], { shop: u.shop, poi: u.poi, board: k === from ? n : 0, blade: undefined });
  };
  for (const u of everyUnit) {
    if (!u.shop?.wide || u.board === 0) continue;
    // all of the front, and of the others round the corner that nobody else is in
    for (const w of wallsOf[u.i]) { const row = units.get(w); if (row?.every((v) => !v.shop || v.shop === u.shop)) spread(u, row, 0, row.length); }
  }
  for (const u of everyUnit) {
    if (u.shop?.front !== 'bank' || u.shop.wide || u.board !== 1) continue;
    // a bank has two, where there are two
    const row = units.get(u.w)!, k = row.indexOf(u), from = row[k + 1] && !row[k + 1].shop ? k : k && !row[k - 1].shop ? k - 1 : -1;
    if (from >= 0) spread(u, row, from, 2);
  }
  for (const both of new Set(corners.values())) {
    const known = both.find((u) => u.shop);
    for (const u of both) {
      if (known && !u.shop) settle(u, known.shop!);
      if (!u.upper.length) u.upper = both.find((v) => v.upper.length)?.upper ?? u.upper;
    }
  }

  // ---- made-up shops for the rest, no name twice close together
  const names = new Map<string, Unit[]>();
  const fresh = <T>(pool: T[], nameOf: (t: T) => string, h: number, u: Unit) => {
    let k = h % pool.length;
    for (let n = 0; n < pool.length && names.get(nameOf(pool[k]))?.some((v) => Math.hypot(v.x - u.x, v.z - u.z) < 70); n++) k = (k + 1) % pool.length;
    const name = nameOf(pool[k]);
    names.set(name, [...(names.get(name) ?? []), u]);
    return pool[k];
  };
  for (const [i, mine] of unitsOf) mine.forEach((u, k) => {
    const row = units.get(u.w)!, j = row.indexOf(u), both = corners.get(u) ?? [u], { along } = u.w;
    const h = hash(i, 23 + k * 5), r = h % 100, tall = looks.get(i)!.floors > 2;
    if (!u.shop) {
      const beside = [row[j - 1], row[j + 1]].find((v) => v && corners.has(v) && v.shop);
      if (along && beside && both.length === 1 && h & 0x1000) Object.assign(u, { shop: beside.shop, board: 0 }); // the corner shop's own long side
      else if (both.length === 1 && mine.length > 1 && r < (along ? 40 : 9)) Object.assign(u, { shop: { ...TO_LET, front: pick<FrontKind>(['shutter', 'gate', 'shutterOld', 'office'], h >>> 9) }, board: 0 }); // shut
      else {
        const shop: Dressed = r >= 95 ? TO_LET : fresh(SHOPS, (t) => t.sign.name, h >>> 7, u);
        for (const v of both) if (!v.shop) settle(v, shop);
        if (tall && both.length === 1 && j + 1 < row.length && !row[j + 1].shop && !corners.has(row[j + 1]) && (h >>> 18) % 8 === 0) spread(u, row, j, 2); // twice as wide as most
      }
    }
    const g = hash(i, 41 + k * 5), often = along ? 30 : 52;
    if (!u.upper.length && tall && g % 100 < often) u.upper = [{ sign: fresh(OFFICES, (t) => t.name, g >>> 8, u) }];
    if (u.upper.length === 1 && !full(u) && (g >>> 13) % 100 < 26) u.upper = [...u.upper, { sign: fresh(OFFICES, (t) => t.name, g >>> 9, u) }];
    if (u.board === 1 && !u.blade && (g >>> 20) % 100 < 34) u.blade = { shape: g & 0x400 ? 'round' : 'upright' };
  });

  const tiled = (i: number) => { const l = looks.get(i)?.look; return !!l && isTiled(l.style); };

  // ---- signs
  const signed: Town['signed'] = { street: new Set(), upstairs: new Set() };
  /** A board on a wall, on its shallow box. */
  const hang = (c: Cell, b: Board, sign: SignSpec) => {
    const [x, y, z] = b.F.p(b.s, b.y, b.d + 0.012);
    c.solid.box(b.F, b.s - b.w / 2 - 0.04, b.s + b.w / 2 + 0.04, b.y - b.h / 2 - 0.04, b.y + b.h / 2 + 0.04, 0, b.d, shade(sign.bg, 0.55));
    signs.add(sign, x, y, z, b.w, b.h, b.F.ox, b.F.oz);
  };
  /** The boards of a shop and of who's upstairs. */
  const board = (c: Cell, u: Unit, spots: Spots, width: number, uppers = spots.upper.length) => {
    const { shop } = u;
    if (shop && u.board) {
      // (a wide one hangs in front of the pillars, from end to end)
      const wide = shop.wide || u.board > 1, { main } = spots;
      hang(c, wide ? { ...main, s: main.s + ((u.board - 1) / 2) * width, y: main.y + 0.3, w: u.board * width - 0.8, h: 1.5, d: main.d + 0.5 } : main, shop.sign);
      if (u.poi) signed.street.add(u.poi);
      if (u.blade && !u.blade.sign && !wide) stand(c, spots.blade[0], shop.sign, u.blade.shape);
    }
    u.upper.slice(0, uppers).forEach(({ sign, poi }, k) => { hang(c, spots.upper[k], sign); if (poi) signed.upstairs.add(poi); });
    if (u.blade?.sign && spots.blade.length) stand(c, spots.blade[1], u.blade.sign, u.blade.shape);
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

  // ---- drawing
  const shelter: V2[][] = [];
  const drawLot = (i: number) => {
    const b = B[i], list = wallsOf[i], { look, floors, H } = looks.get(i)!, seed = hash(i, 7);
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
    list.forEach((w, j) => {
      const { L, R, turnL, turnR, U, S } = planes(list, j), W = w.F.len;
      if (w.is === 'front') {
        const row = units.get(w)!;
        const spots = shopFront(c, {
          U, S, foot: w.F, way: w.out + w.back, out: w.out,
          endL: !turnL && !(L.next >= 0 && tiled(L.next)), endR: !turnR && !(R.next >= 0 && tiled(R.next)),
          capL: !turnL, capR: !turnR, roof,
        }, { floors, height: H, look, shops: row.map((u) => u.shop!.front) });
        row.forEach((u, k) => board(c, u, spots[k], U.len / row.length));
        shelter.push([[-0.35, -w.back], [U.len + 0.35, -w.back], [U.len + 0.35, w.out + 0.45], [-0.35, w.out + 0.45]].map(([s, d]) => { const [x, , z] = U.p(s, 0, d - w.out); return [x, z]; }));
        return;
      }
      // the walkway runs on through the ends of the walls beside it (in an inside corner it stops there: less than nothing is open)
      const openTo = (G: Wall, right: boolean) => (G.is === 'front' ? -corner(w.F, G.F, 0, -G.back, right) : 0);
      const open0 = openTo(L, false), open1 = openTo(R, true);
      if (w.next < 0 && (w.is === 'side' || (W >= 8 && (L.is === 'front' || R.is === 'front')))) {
        // the shop on the corner has its board on this side as well
        const u = cornerShop(list, j);
        const spots = sideWall(c, w.F, { floors, height: H, look, ground: u?.shop?.front ?? 'shutter', near: L.is === 'front', shop: w.is === 'side', open: L.is === 'front' ? open0 : open1, far: L.is === 'front' ? open1 : open0 });
        if (w.is === 'side' && u) board(c, { ...u, board: Math.min(1, u.board), blade: undefined, shop: u.shop && { ...u.shop, wide: false } }, spots, 0, 1);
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
    const tenants = biz?.tenants ?? [biz?.main, ...(biz?.more ?? []), biz?.upper].filter((p): p is Poi => !!p);
    o.sections(faces[i]).slice(0, tenants.length).forEach((sec, k) => {
      const F = new Frame(sec.mx, sec.mz, sec.ox, sec.oz, sec.len), w = Math.min(sec.len - 0.8, 7), s0 = (sec.len - w) / 2;
      const [x, , z] = F.p(sec.len / 2, 0, 0);
      const m = kit.at(x, z), d = dress(tenants[k]);
      signed.street.add(tenants[k]);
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
  return { signed, covered: (x, z) => !!under.get(`${Math.floor(x / 8)},${Math.floor(z / 8)}`)?.some((P) => inside(x, z, P)) };
}
