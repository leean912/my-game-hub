import { FacadeKit, Frame, frontUv, type FrontKind } from './facadeKit.ts';
import { flats, landmark, slab, walls } from './landmarks.ts';
import { MAP, MAP_DEF, type V2 } from './mapData.ts';
import type { Poi, PoiCat } from './maps.ts';
import type { ShopAtlas } from './shopAtlas.ts';
import { backWall, hash, house, lookFor, roofClutter, shopWall, type LotStyle } from './shoplots.ts';
import type { Emblem, SignDesign, SignSpec } from './shopSigns.ts';
import { knownLook, LANDMARKS, ROW_STYLES, SEEN, type SeenShop } from './streetShops.ts';

// Dresses the map's footprints: which buildings are shop rows, houses, flats or
// landmarks, what each shop lot looks like and whose names go on its boards.
// Looks only: colliders are made from the footprints elsewhere, and are the same
// whatever is drawn here.

export interface Face { ex: number; ez: number; len: number; ox: number; oz: number; mx: number; mz: number }
export interface LotSigns { main?: Poi; upper?: Poi; tenants?: Poi[] }

export interface TownOptions {
  kit: FacadeKit;
  signs: ShopAtlas;
  /** Walls and roof of a footprint from y0 to y1 (these cast shadows). */
  prism(pts: V2[], y0: number, y1: number, color: string): void;
  /** Street-facing walls of each building (where its boards go). */
  faces: Face[][];
  businesses: Map<number, LotSigns>;
  /** A mall's walls cut into shop-wide sections. */
  sections(faces: Face[]): Face[];
  /** Buildings drawn by something else (the LRT station). */
  skip: Set<number>;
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

/** A lot's ground floor: the board over it, what's behind it, and how the building above it looks. */
interface Dressed { sign: SignSpec; front: FrontKind; style?: LotStyle; wall?: string }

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
    return { sign: { name, zh: look.zh ?? p.zh, bg: look.bg, fg: look.fg, accent: look.accent, design: look.design, emblem: look.emblem, tag: look.tag }, front, style: look.style, wall: look.wall };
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

/** Made-up names for lots that have no business on the map or in Street View. */
const MADE_UP: Dressed[] = [
  made('NASI KANDAR SELERA', '#c0392b', '#fff', 'eatery', { tag: 'RESTORAN' }),
  made('KEDAI KOPI SRI MAJU', '#2c1b12', '#f4e6c8', 'hawker', { zh: '茂记茶室', design: 'wood' }),
  made('BAK KUT TEH', '#7b1e1e', '#ffd45c', 'eatery', { zh: '肉骨茶', tag: 'RESTORAN' }),
  made('KLINIK BAHAGIA', '#ffffff', '#1d7a46', 'clinic', { emblem: 'cross' }),
  made('DOBI LAJU', '#2a9fd6', '#fff', 'mart', { design: 'band' }),
  made('GUNTING AH FATT', '#f6f1e1', '#b3202a', 'salon', { emblem: 'scissors', tag: 'KEDAI GUNTING RAMBUT' }),
  made('FARMASI SIHAT', '#2e8b57', '#fff', 'pharmacy', { emblem: 'cross' }),
  made('TELEFON 88', '#ffcc00', '#111', 'phones', { tag: 'KEDAI' }),
  made('OPTIK JELAS', '#ffffff', '#1f4e9c', 'boutique', { emblem: 'glasses' }),
  made('TUISYEN CEMERLANG', '#4b2c83', '#fff', 'office', { emblem: 'book' }),
  made('MEE UDANG PAK DIN', '#e67e22', '#fff', 'hawker', { zh: '虾面', tag: 'RESTORAN' }),
  made('RUNCIT MURAH', '#16a085', '#fff', 'mart', { tag: 'KEDAI' }),
  made('ROTI CANAI CORNER', '#f1c40f', '#7a1f00', 'hawker', { emblem: 'bowl' }),
  made('SALUN AYU', '#e91e63', '#fff', 'salon', { design: 'script' }),
  made('EMAS KILAU', '#8c1c1c', '#ffdc7a', 'boutique', { zh: '金铺', design: 'serif' }),
  made('PERABOT JAYA', '#34495e', '#fff', 'boutique', { design: 'band' }),
  made('DIM SUM PAGI', '#c0392b', '#ffe08a', 'eatery', { zh: '点心' }),
  made('CAT & HARDWARE', '#f39c12', '#222', 'workshop', { tag: 'KEDAI' }),
  made('NASI LEMAK WANJO', '#27ae60', '#fff', 'eatery', { tag: 'RESTORAN' }),
  made('BUBUR HANGAT', '#f4efe2', '#8a2016', 'hawker', { zh: '靓粥' }),
  made('NASI AYAM MELAKA', '#f6f3ec', '#b3202a', 'eatery', { zh: '鸡饭', emblem: 'bowl' }),
  made('TEH TARIK MASTER', '#5a3420', '#ffe9c2', 'cafe', { emblem: 'cup' }),
  made('YONG TAU FOO', '#1f6b50', '#fff', 'hawker', { zh: '酿豆腐', tag: 'RESTORAN' }),
  made('CETAK & ALAT TULIS', '#1d4fa3', '#fff', 'office', { emblem: 'book', tag: 'KEDAI' }),
  made('BOBA LAB', '#111111', '#7ee0c0', 'cafe', { design: 'script' }),
  made('AUTO SPARE PARTS', '#f4f4f2', '#c8232b', 'workshop', { emblem: 'wheel', design: 'band' }),
  made('BUNGA MELUR', '#f7e7ee', '#7a2a58', 'boutique', { design: 'script' }),
  made('PENGURUP WANG', '#f4c531', '#14213d', 'office', { tag: 'MONEY CHANGER' }),
  made('PELANCONGAN SERI', '#1c64b8', '#fff', 'office', { design: 'serif' }),
  made('PET WORLD', '#ffe2b0', '#5b3a1a', 'boutique'),
];
const TO_LET: Dressed = made('UNTUK DISEWA · TO LET', '#f4f1e8', '#c62828', 'shutterOld');

/** Now and then a business upstairs. */
const UPSTAIRS: SignSpec[] = [
  { name: 'PUSAT TUISYEN', zh: '补习中心', bg: '#f4f2ea', fg: '#1c3f8f' },
  { name: 'SPA & REFLEKSOLOGI', zh: '足疗', bg: '#1f4d3a', fg: '#f2e6b8' },
  { name: 'FIRMA GUAMAN LIM & RAHIM', bg: '#e9e4d6', fg: '#2a2118', design: 'serif' },
  { name: 'YOGA STUDIO', bg: '#f7f1ea', fg: '#6a4a8a', design: 'script' },
  { name: 'AKAUNTAN & SETIAUSAHA', bg: '#223a5e', fg: '#ffffff' },
  { name: 'STUDIO GAMBAR', bg: '#141414', fg: '#f4d03f' },
  { name: 'PUSAT KECANTIKAN', bg: '#fbe3ea', fg: '#a8265a', design: 'serif' },
  { name: 'SNOOKER & DART', bg: '#0f3d2a', fg: '#ffffff' },
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Is a shop seen on Street View one the map already has? */
function onMap(s: SeenShop) {
  const b = norm(s.name);
  return MAP_DEF.pois.some((p) => {
    const a = norm(p.name), k = Math.min(a.length, b.length, 8);
    return (k >= 5 && a.slice(0, k) === b.slice(0, k)) || (!!s.zh && p.zh === s.zh);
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

// ------------------------------------------------------------ the town

const SHOP_KINDS = new Set(['commercial', 'retail']);
const HOUSE_WALLS = ['#e8e2d6', '#f2efe8', '#d9d2c3', '#cfc9bd', '#e6ddc4', '#d8e0e2'];
const FLAT_WALLS = ['#e4e1da', '#d9d5cb', '#eceae4', '#cfd4d6', '#e3d8c4'];

export function dressTown(o: TownOptions) {
  const { kit, signs, faces, businesses } = o;
  const at = footprintIndex();
  const id = MAP_DEF.id;
  const shops = (i: number) => SHOP_KINDS.has(MAP.buildings[i].kind) || businesses.has(i);

  // Landmarks, found by a point inside them.
  const marks = new Map<number, (typeof LANDMARKS)[string][number]['kind']>();
  for (const l of LANDMARKS[id] ?? []) {
    const i = at(l.at[0], l.at[1], -1);
    if (i >= 0) marks.set(i, l.kind);
  }

  // Shop lots joined by party walls are one row, and a row is built alike.
  const root = MAP.buildings.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  const framesOf = MAP.buildings.map((b) => walls(b.pts, 2.5));
  const partyOf = framesOf.map((list, i) => list.map((F) => party(at, F, i)));
  MAP.buildings.forEach((_, i) => {
    if (!shops(i)) return;
    for (const j of partyOf[i]) if (j >= 0 && shops(j) && !marks.has(i) && !marks.has(j)) root[find(i)] = find(j);
  });
  const areaStyle = (i: number): LotStyle => {
    const row = find(i);
    const [x, z] = centroid(MAP.buildings[row].pts);
    const styles = ROW_STYLES[id]?.find((r) => x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1)?.styles ?? ['plain' as const];
    return styles[hash(row, 3) % styles.length];
  };

  // Who's on which lot: the map's businesses first, then what Street View shows.
  const lots = new Map<number, { main?: Dressed; upper?: SignSpec; style?: LotStyle; wall?: string }>();
  const lot = (i: number) => {
    let l = lots.get(i);
    if (!l) lots.set(i, (l = {}));
    return l;
  };
  for (const [i, sl] of businesses) {
    if (sl.tenants) continue;
    if (sl.main) {
      const d = dress(sl.main);
      Object.assign(lot(i), { main: d, style: d.style, wall: d.wall });
    }
    if (sl.upper) lot(i).upper = dress(sl.upper).sign;
  }
  const open = MAP.buildings.map((_, i) => i).filter((i) => MAP.buildings[i].play && faces[i].length && shops(i) && !marks.has(i) && !businesses.get(i)?.tenants);
  const centres = new Map(open.map((i) => [i, centroid(MAP.buildings[i].pts)]));
  for (const s of SEEN[id] ?? []) {
    if (onMap(s)) continue;
    const dist = (i: number) => (inside(s.x, s.z, MAP.buildings[i].pts) ? 0 : Math.hypot(centres.get(i)![0] - s.x, centres.get(i)![1] - s.z));
    const near = open.map((i) => ({ i, d: dist(i) })).filter((c) => c.d < 16).sort((a, b) => a.d - b.d);
    const free = near.find((c) => (s.upper ? !lots.get(c.i)?.upper : !lots.get(c.i)?.main));
    if (!free) continue;
    const l = lot(free.i);
    const sign: SignSpec = { name: s.name, zh: s.zh, bg: s.bg, fg: s.fg, accent: s.accent, design: s.design, emblem: s.emblem, tag: s.tag };
    if (s.upper) l.upper = sign;
    else l.main = { sign, front: s.front ?? 'boutique' };
    l.style ??= s.style;
    l.wall ??= s.wall;
  }

  /** A signboard on a wall, at the spot the wall builder left for it. */
  const hang = (F: Frame, b: { s: number; y: number; w: number; h: number; d: number }, sign: SignSpec) => {
    const [x, y, z] = F.p(b.s, b.y, b.d);
    signs.add(sign, x, y, z, b.w, b.h, F.ox, F.oz);
  };
  const frameOf = (f: Face) => new Frame(f.mx, f.mz, f.ox, f.oz, f.len);
  const madeUp = (i: number) => {
    const h = hash(i, 23);
    return h % 17 === 0 ? TO_LET : MADE_UP[(h >>> 4) % MADE_UP.length];
  };
  const roof = (pts: V2[], H: number, color: string) => slab(kit, pts, H + 0.06, color);

  MAP.buildings.forEach((b, i) => {
    if (o.skip.has(i)) return;
    const seed = hash(i, 7);
    const biz = businesses.get(i);
    const commercial = SHOP_KINDS.has(b.kind) || !!biz;
    const near = framesOf[i].filter((_, k) => partyOf[i][k] < 0);

    const mark = marks.get(i);
    if (mark) {
      for (const s of landmark({ kit, prism: o.prism }, mark, b.pts, seed)) signs.add(s.sign, ...s.at, s.w, s.h, ...s.face);
      // whoever trades there keeps their board along the street
      const tenants = biz?.tenants ?? [biz?.main, biz?.upper].filter((p): p is Poi => !!p);
      o.sections(faces[i]).slice(0, tenants.length).forEach((sec, k) => {
        const F = frameOf(sec), w = Math.min(sec.len - 0.8, 7);
        const [x, , z] = F.p(sec.len / 2, 0, 0);
        const m = kit.at(x, z), d = dress(tenants[k]);
        m.front.rect(F, (sec.len - w) / 2, (sec.len + w) / 2, 0.14, 2.75, 0.07, '#ffffff', frontUv(d.front));
        m.solid.box(F, (sec.len - w) / 2 - 0.06, (sec.len + w) / 2 + 0.06, 2.8, 3.85, 0, 0.2, '#dcdcd8');
        hang(F, { s: sec.len / 2, y: 3.33, w, h: 0.96, d: 0.23 }, d.sign);
      });
      return;
    }

    if (!commercial) {
      const levels = b.levels > 0 ? b.levels : 2;
      const H = levels * 3.2;
      const tall = levels >= 4;
      const color = tall ? FLAT_WALLS[seed % FLAT_WALLS.length] : HOUSE_WALLS[seed % HOUSE_WALLS.length];
      o.prism(b.pts, 0, H, color);
      roof(b.pts, H, '#8d8a84');
      if (tall) {
        for (const F of near) flats(kit, F, 0.2, H - 0.4, seed);
        for (let k = 0; k < 3; k++) roofClutter(kit, b.pts, H, hash(seed, k));
      } else if (b.kind === 'house' || b.kind === 'terrace' || b.kind === 'semidetached_house' || b.kind === 'detached' || b.kind === 'residential') {
        house(kit, b.pts, H, b.play ? faces[i] : [], color, seed);
        if (!b.play) for (const F of near) if (F.len >= 4) backWall(kit, F, levels, seed, true);
      } else if (b.kind === 'roof') {
        // a covered hall: metal roof oversailing posts and louvres
        for (const F of near) {
          const [x, , z] = F.p(F.len / 2, 0, 0), m = kit.at(x, z);
          for (let s = 0; s <= F.len - 0.2; s += 3.4) m.solid.box(F, s, s + 0.2, 0, H + 0.5, 0, 0.18, '#d5d3cc');
          for (let y = 3.4; y < H - 0.5; y += 0.45) m.solid.box(F, 0, F.len, y, y + 0.12, 0, 0.12, '#8f969b');
          m.solid.tiles(F, -0.3, F.len + 0.3, H - 0.1, 0.8, H + 0.9, -0.6, '#7f8890', 2);
        }
      } else {
        for (const F of near) if (F.len >= 3) backWall(kit, F, levels, seed, !b.play);
        if (b.play) roofClutter(kit, b.pts, H, seed);
      }
      return;
    }

    const style: LotStyle = lots.get(i)?.style ?? areaStyle(i);
    let floors = b.levels > 0 ? b.levels : hash(i, 2) % 100 < 55 ? 3 : 4;
    // SS15's rows are three storeys on Street View, though the map says two.
    if (id === 'ss15' && floors < 3) floors = 3;
    const H = 3.6 + (floors - 1) * 3.2;
    const look = lookFor(style, i, find(i), lots.get(i)?.wall);
    o.prism(b.pts, 0, H, look.wall);
    roof(b.pts, H, style === 'gable' ? ['#8a5a4a', '#7d5246', '#93665a'][seed % 3] : ['#8d8a84', '#99948c', '#7f7a76', '#8c817a', '#a2a5a7', '#85736a'][seed % 6]);

    if (!b.play) {
      for (const F of near) if (F.len >= 4) backWall(kit, F, floors, seed, true);
      return;
    }

    // The street walls, then every other wall that can be seen.
    const fronts = faces[i].map(frameOf).filter((F) => party(at, F, i) < 0);
    for (const F of near) {
      const [x, , z] = F.p(F.len / 2, 0, 0);
      if (F.len >= 4 && !faces[i].some((f) => Math.hypot(f.mx - x, f.mz - z) < 0.3)) backWall(kit, F, floors, seed);
    }
    if ((hash(i, 5) & 3) === 0 || style === 'modern' || style === 'clad') roofClutter(kit, b.pts, H, hash(i, 9));

    if (biz?.tenants) {
      // A mall: a shop front per tenant along every street wall (its own name first),
      // the rest upstairs, then made-up shops.
      const secs = o.sections(faces[i]);
      const t = biz.tenants;
      secs.forEach((sec, k) => {
        const F = frameOf(sec);
        if (party(at, F, i) >= 0) return;
        const d = t[k] ? dress(t[k]) : madeUp(i * 31 + k);
        const up = t[secs.length + k] ? dress(t[secs.length + k]).sign : null;
        const boards = shopWall(kit, F, { floors, height: H, look, ground: d.front, upper: !!up, bays: 1 });
        hang(F, boards.main, d.sign);
        if (up && boards.upper) hang(F, boards.upper, up);
      });
      return;
    }

    // One name per lot, on every street wall (a corner shop shows it on both streets).
    const l = lots.get(i);
    const main = l?.main ?? madeUp(i);
    const h = hash(i, 41);
    const upper = l?.upper ?? (floors >= 3 && h % 100 < 26 ? UPSTAIRS[(h >>> 8) % UPSTAIRS.length] : null);
    for (const F of fronts) {
      const boards = shopWall(kit, F, { floors, height: H, look, ground: main.front, upper: !!upper });
      hang(F, boards.main, main.sign);
      if (upper && boards.upper) hang(F, boards.upper, upper);
    }
  });
}
