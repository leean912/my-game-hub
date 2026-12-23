import { frontUv, windowUv, type FrontKind, type WindowKind } from './facadeArt.ts';
import { Frame, type Cell, type FacadeKit } from './facadeKit.ts';
import { awning, condenser, condensers, hash, pick, pierced, pipe, porthole, stain, type Hole, type Rain } from './facadeParts.ts';
import { isNew, opening, parapetOf, setBack, SOFFIT, STYLES, UP, type Board, type Look, type Upstairs } from './lotStyles.ts';
import type { V2 } from './mapData.ts';
import { of, shade } from './surface.ts';

// Shoplots and terrace houses. A row of shoplots here has its upper floors standing out
// over a covered walkway on columns (the five-foot way), the shops in the shade behind it
// and the signboards along the outside; lotStyles.ts builds the storeys above. Everything
// is looks: nothing here touches the colliders.

// ---------------------------------------------------------------- a lot's front

/** A Malaysian shoplot is about 6.5 m across. */
const BAY = 6.6;
/** How many shops there are along a front: often the map has a few of them, or a whole row, as one building. */
export const shopsAlong = (length: number) => Math.max(1, Math.round(length / BAY));

/** Where a shop's signboards may go: over it, upstairs (best place first), and where a sign can stand out from the wall. */
export interface Spots { main: Board; upper: Board[]; blade: { F: Frame; s: number; y: number; d: number }[] }

export interface LotFront {
  /** The wall upstairs: nothing but signs and roofs comes further out. */
  U: Frame;
  /** The shop's wall downstairs, `way` metres behind it. */
  S: Frame;
  /** The building's own wall, between the two: the footprint. */
  foot: Frame;
  way: number;
  /** How far the wall upstairs stands out from the building's footprint. */
  out: number;
  /** Does this lot draw the last fin of its row, at the left or right? */
  endL: boolean;
  endR: boolean;
  /** Close the sides of the part that stands out? (Not where the front carries on round a corner.) */
  capL: boolean;
  capR: boolean;
  /** Colour of the flat roof over the part that stands out. */
  roof: string;
}

/**
 * The street front of a building, one shop after another from its left end: the five-foot
 * way and the shops behind it, the storeys above, the roof's edge. Returns where each
 * shop's signboards go.
 */
export function shopFront(c: Cell, f: LotFront, o: { floors: number; height: number; look: Look; shops: FrontKind[] }): Spots[] {
  const F = f.U, W = F.len, H = o.height, look = o.look;
  const bays = o.shops.length, bw = W / bays;
  const n = Math.max(1, o.floors - 1), zh = (H - UP) / n;
  const wall = of('plaster', look.wall), top = H + parapetOf(look.style);
  groundFloor(c, f, o.shops, look);
  // Behind the shop picture and behind the windows: never seen, but the sun mustn't shine through.
  c.bold.rect(f.S, 0, f.S.len, 0, SOFFIT, 0, '#77736b');
  c.bold.rect(F, 0, W, SOFFIT, H, -1.4, wall);
  // The sides and the roof of the part that stands out over the walkway.
  const set = setBack(look.style);
  if (f.out > 0.02) {
    c.bold.floor(F, 0, W, -f.out, set, H, f.roof);
    const cap = (s: number, right: boolean, y0: number, y1: number, d: number, age: number) => {
      const near = right ? d : -f.out, far = right ? -f.out : d;
      if (d > -f.out) c.bold.quad(F.p(s, y0, near), F.p(s, y0, far), F.p(s, y1, far), F.p(s, y1, near), wall, undefined, 0, age);
    };
    for (const [on, s, right] of [[f.capL, 0.01, false], [f.capR, W - 0.01, true]] as const) {
      if (!on) continue;
      cap(s, right, SOFFIT, UP, 0, 0);
      cap(s, right, UP, top, look.style === 'box' || look.style === 'band' ? set : 0, look.worn);
    }
  }
  const x: Upstairs = { c, F, W, bays, bw, n, y0: UP, zh, H, look: { ...look, wall }, rain: { top: H + parapetOf(look.style), age: look.worn, reach: 2.6 }, endL: f.endL, endR: f.endR };
  c.bold.rect(F, 0, W, SOFFIT, UP, 0, wall); // the beam the signboards hang on
  const upper = STYLES[look.style](x) ?? { F, s: bw / 2, y: UP + (n > 1 ? zh + 0.04 : 0.4), w: Math.min(bw * 0.82, 5.6), h: n > 1 ? 0.95 : 0.74, d: 0.24 };
  // On a tall building there's room for a second board, a storey further up (or down).
  const more = n < 3 ? [] : [upper.y + zh < H - 0.6 ? zh : -zh];
  const side = look.flip ? 0.3 : bw - 0.3;
  return o.shops.map((_, k) => {
    const at = k * bw;
    return {
      main: { F, s: at + bw / 2, y: 3.86, w: Math.min(bw - 0.36, 9), h: 1.14, d: 0.2 },
      upper: [0, ...more].map((up) => ({ ...upper, s: at + upper.s, y: upper.y + up })),
      blade: [{ F, s: at + side, y: 3.72, d: 0.12 }, { F, s: at + bw - side, y: UP + zh * 0.55, d: 0.12 }],
    };
  });
}

const FLOORS = ['#8f867a', '#7d6a5c', '#94908a', '#7a7f80', '#a08f78', '#6d5a50'];

/** The five-foot way: the shops in the shade at the back, columns along the outside, a tiled floor, lamps on the ceiling. */
function groundFloor(c: Cell, { U, S, foot, way, out: over }: LotFront, shops: FrontKind[], look: Look) {
  const W = U.len, bays = shops.length, bw = W / bays, sw = S.len / bays;
  const deep = way > 0.8;
  const dark = look.style === 'dark' || look.style === 'slits' || look.style === 'louvre';
  const col = dark ? '#33363a' : look.style === 'gable' || look.style === 'deck' ? 'plaster#eceae2' : of('plaster', look.style === 'panel' ? shade(look.wall, 0.9) : look.trim);
  for (let b = 0; b < bays; b++) {
    const h = hash(look.seed, b);
    if (sw > 1.2) {
      const a = b * sw + 0.14, e = (b + 1) * sw - 0.14;
      c.front.picture(S, a, e, 0.17, 3.0, 0.03, frontUv(shops[b]), deep ? '#b9b8b6' : '#ffffff', deep ? '#6d6e71' : '#ffffff');
      c.solid.box(S, a, e, 3.0, 3.24, 0, 0.1, deep ? '#24282c' : '#43484e'); // the shutter's box
    }
    if (deep) {
      const s = (b + 0.5) * bw, y = SOFFIT - 0.03, d = -way * 0.45;
      c.win.quad(U.p(s - 0.75, y, d - 0.28), U.p(s + 0.75, y, d - 0.28), U.p(s + 0.75, y, d + 0.28), U.p(s - 0.75, y, d + 0.28), '#ffffff', windowUv('tube', (h & 7) < 6));
    }
    // columns: half of one at each party wall, so two lots make a whole one
    const t = 0.18, out = deep ? 0 : 0.17, back = deep ? -0.34 : 0;
    for (const s of [b * bw, (b + 1) * bw - t]) {
      c.bold.box(U, s, s + t, 0, SOFFIT, back, out, col, 0.15);
      if ((look.seed & 0x300) === 0) c.solid.rect(U, s, s + t, 0.17, 1.05, out + 0.012, shade(look.trim, 0.55)); // tiled to waist height
    }
    if (deep && (h & 0xf0) === 0x20) {
      const tones = pick([['#b3262e', '#efe9dc'], ['#1f6b4a', '#efe9dc'], ['#27497a', '#27497a'], ['#3a3d42', '#3a3d42'], ['#7a4a34', '#7a4a34']] as const, h >>> 9);
      awning(c, U, b * bw + 0.2, (b + 1) * bw - 0.2, SOFFIT, 0.55, tones);
    }
  }
  if (deep) {
    // under the part that stands out, and on from there back to the shop
    const tiles = of('floor', pick(FLOORS, look.seed >>> 6));
    for (const [A, B, there] of [[U, foot, over > 0.02], [foot, S, way - over > 0.02]] as const) {
      if (!there) continue;
      const q = (y: number) => [A.p(0, y, 0), A.p(A.len, y, 0), B.p(B.len, y, 0), B.p(0, y, 0)] as const;
      const [a, b, e, g] = q(0.17), [h, i, j, k] = q(SOFFIT);
      c.solid.quad(a, b, e, g, tiles);
      c.bold.quad(i, h, k, j, 'plaster#a7a49c');
    }
  }
  c.solid.rect(U, 0, W, 0, 0.17, 0, 'concrete#a7a196'); // the step up
}

// ---------------------------------------------------------------- the other walls

export interface SideOptions {
  floors: number;
  height: number;
  look: Look;
  ground: FrontKind;
  /** Is the corner it shares with the shop front at its left? */
  near: boolean;
  /** On a street: the shop opens on this side too, under its own board. */
  shop: boolean;
  /** How much of its foot is the end of the walkway, by that corner and at the other end. */
  open: number;
  far: number;
}

/** The long side of a corner lot: mostly blank, stained, with portholes or small windows, a vent, a few air-conditioners. */
export function sideWall(c: Cell, F: Frame, o: SideOptions): Spots {
  const { look, height: H } = o, W = F.len, modern = isNew(look.style);
  const wall = modern ? look.wall : of('plaster', look.wall), p = parapetOf(look.style), n = Math.max(1, o.floors - 1), zh = (H - UP) / n;
  const rain: Rain = { top: H + p, age: Math.min(1, look.worn * 1.15), reach: 3.4 };
  const foot = o.near ? [o.open, W - o.far] : [o.far, W - o.open];
  const a = Math.max(0, foot[0]), b = Math.min(W, foot[1]);
  const w = o.shop ? Math.min(5.4, b - a - 0.8) : 0, s0 = o.near ? a + 0.5 : b - w - 0.5;
  const rest = !o.shop ? [a + 0.4, b - 0.4] : o.near ? [s0 + w + 0.4, b - 0.4] : [a + 0.4, s0 - 0.4];
  c.bold.worn(F, foot[0], foot[1], 0, SOFFIT, 0, wall, 0);
  c.bold.rect(F, 0, W, SOFFIT, UP, 0, wall);
  c.bold.rect(F, 0, W, SOFFIT, H, -0.3, wall); // (stops the sun shining through the windows)
  if (w > 1) {
    c.front.picture(F, s0, s0 + w, 0.17, 3.0, 0.03, frontUv(o.ground), '#d9d8d6', '#a5a5a5');
    c.solid.box(F, s0 - 0.05, s0 + w + 0.05, 3.0, 3.26, 0, 0.14, '#3a3f44');
  }
  const round = look.style === 'arch' || look.style === 'bay' || look.style === 'crown';
  const gridded = look.style === 'bagus' || look.style === 'fin' || look.style === 'beam';
  const count = Math.max(1, Math.floor(W / (gridded ? 4.2 : 4.6)));
  for (let k = 0; k < n; k++) {
    const y = UP + k * zh, holes: Hole[] = [];
    for (let i = 0; i < count; i++) {
      const h = hash(look.seed, k * 17 + i + 130), m = ((i + 0.5) * W) / count;
      if (round && (i === 0 || i === count - 1 || h & 1)) { if ((h & 6) !== 0) porthole(c, F, m, y + zh * 0.5, 0.78, '#7a5140'); continue; }
      if (gridded) {
        if (h & 7) holes.push(opening(m - 0.95, m + 0.95, y + 0.75, y + zh - 0.5, look.seed & 32 ? 'green' : 'grid', h));
        else c.solid.rect(F, m - 0.8, m + 0.8, y + 0.3, y + zh - 0.3, 0.05, 'blinds#c9ccca');
        if ((h & 0x70) === 0x10) condenser(c, F, m + 1.05, y + 0.3);
        continue;
      }
      if ((h & 3) === 0 && !modern) continue;
      const half = modern ? Math.min(1.9, W / count / 2 - 0.2) : 0.62;
      holes.push(opening(m - half, m + half, y + 0.95, y + zh - 0.6, modern ? 'tinted' : h & 4 ? 'grill' : 'casement', h));
      if ((h & 0x70) === 0x10) condenser(c, F, m + half + 0.2, y + 0.4);
    }
    pierced(c, F, 0, W, y, y + zh, wall, holes, rain);
  }
  if (p) c.bold.quad(F.p(0, H, 0), F.p(W, H, 0), F.p(W, H + p, 0), F.p(0, H + p, 0), wall, undefined, stain(rain, H), rain.age);
  if (look.banded && look.style === 'plain') for (let k = 0; k <= n; k++) c.solid.ledge(F, 0, W, UP + k * zh - 0.22, UP + k * zh + 0.22, 0, 0.05, of('plaster', look.trim), 0.3);
  for (let s = rest[0], i = 0; s + 2 < rest[1]; s += 4.2, i++) {
    const h = hash(look.seed, i + 150);
    if (h & 1) c.win.rect(F, s, s + 1.1, 0.05, 2.35, 0.02, '#ffffff', windowUv(h & 2 ? 'shutters' : 'vent'));
    if ((h & 12) === 4) condensers(c, F, s, 2.7, 1 + (h >>> 5) % 2);
  }
  pipe(c, F, o.near ? W - 0.3 : 0.2, 0, H, '#9d998f');
  const wide = Math.max(1.5, w);
  return { main: { F, s: s0 + w / 2, y: 3.86, w: wide, h: 1.14, d: 0.2 }, upper: [{ F, s: s0 + w / 2, y: UP + (n > 1 ? zh : 0.5), w: Math.min(wide, 5), h: 0.95, d: 0.2 }], blade: [] };
}

/**
 * A wall that isn't a shop front (the back lane, the side of a house): small windows,
 * a grille or vent at ground level, air-conditioners and a drain pipe. `plain` for
 * walls too far off to matter: windows only.
 */
export function backWall(kit: FacadeKit, F: Frame, floors: number, seed: number, plain = false) {
  const [x, , z] = F.p(F.len / 2, 0, 0);
  const c = kit.at(x, z);
  const n = Math.max(1, Math.floor(F.len / 3.8)), w = F.len / n;
  for (let i = 0; i < n; i++) {
    const h = hash(seed, i * 31 + 5);
    for (let r = 0; r < floors; r++) {
      const y = r === 0 ? 0 : 3.6 + (r - 1) * 3.2;
      if (r === 0) {
        if (!plain && (h & 3) !== 0) c.win.rect(F, i * w + 0.9, i * w + Math.min(w - 0.4, 2.3), y + 0.05, y + 2.35, 0.02, '#ffffff', windowUv(h & 4 ? 'vent' : 'shutters'));
        continue;
      }
      const kind: WindowKind = (h >>> r) & 1 ? 'grill' : (h >>> r) & 2 ? 'louvre' : 'casement';
      c.win.rect(F, i * w + 0.85, i * w + w - 0.85, y + 1.05, y + 2.3, 0.02, '#ffffff', windowUv(kind, ((h >>> (r * 3)) & 7) < 2));
      if (plain) continue;
      c.solid.ledge(F, i * w + 0.8, i * w + w - 0.8, y + 0.96, y + 1.05, 0, 0.1, '#bdb9ae', 0.5);
      if (((h >>> (r + 6)) & 7) === 1) condenser(c, F, i * w + 0.9, y + 0.28);
    }
    if (!plain && (h & 0x70) === 0x10) pipe(c, F, i * w + 0.25, 0, 3.6 + (floors - 1) * 3.2, '#8f8b83');
  }
}

/** Water tanks and plant on a flat roof. */
export function roofClutter(kit: FacadeKit, pts: V2[], H: number, seed: number) {
  let x = 0, z = 0;
  for (const p of pts) { x += p[0] / pts.length; z += p[1] / pts.length; }
  const m = kit.at(x, z).bold;
  const corner = pick(pts, seed >>> 2), back = pick(pts, (seed >>> 2) + 2);
  const at = (p: V2, t: number): [number, number] => [x + (p[0] - x) * t, z + (p[1] - z) * t];
  if (seed & 1) {
    const [tx, tz] = at(corner, 0.55);
    m.block(tx, H + 0.75, tz, 1.3, 1.3, 1.3, seed & 2 ? '#c9ccce' : '#6b7f95', 0, 0.3);
    m.block(tx, H + 1.46, tz, 1.45, 0.12, 1.45, '#9aa0a5');
  }
  if (seed & 4) {
    const [ax, az] = at(back, 0.4);
    m.block(ax, H + 0.35, az, 1.6, 0.6, 0.9, '#b9bcba', (seed >>> 6) % 3);
  }
}

// ---------------------------------------------------------------- terrace houses

const HOUSE_TILES = ['#8c3d31', '#7a372c', '#96503a', '#5b5f66', '#6e4a3a', '#8c3d31'];

/**
 * A terrace house: a pitched tile roof over its footprint (walls are drawn by the
 * caller), windows and a tiled porch on the street side.
 */
export function house(kit: FacadeKit, pts: V2[], H: number, faces: { mx: number; mz: number; ox: number; oz: number; len: number }[], wall: string, seed: number) {
  // The footprint's own axes: along its longest wall and across it.
  let ux = 1, uz = 0, best = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > best) { best = l; ux = (b[0] - a[0]) / l; uz = (b[1] - a[1]) / l; }
  }
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity, area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i], [nx, nz] = pts[(i + 1) % pts.length];
    const u = x * ux + z * uz, v = -x * uz + z * ux;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u);
    v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    area += x * nz - nx * z;
  }
  const w = v1 - v0, len = u1 - u0;
  const cx = ux * ((u0 + u1) / 2) - uz * ((v0 + v1) / 2), cz = uz * ((u0 + u1) / 2) + ux * ((v0 + v1) / 2);
  const c = kit.at(cx, cz);
  const tile = of('tile', pick(HOUSE_TILES, hash(Math.round(cx / 30), Math.round(cz / 30))));
  const P = (u: number, y: number, v: number): [number, number, number] => [ux * u - uz * v, y, uz * u + ux * v];
  // Only footprints close to a rectangle get a pitched roof.
  if (Math.abs(area / 2) > len * w * 0.8 && w < 22) {
    const rise = Math.min(2.6, w * 0.24), mid = (v0 + v1) / 2, e = 0.32, thick = 0.1, board = '#ded9cd';
    const ya = H - 0.06, yb = H + rise;
    // Both slopes: the tiles, the underside, and the boards along the eaves and up the gables (it stands out past the walls, so you see under it).
    for (const [a, b, v] of [[u1 + e, u0 - e, v0 - e], [u0 - e, u1 + e, v1 + e]]) {
      const la = ya - thick, lb = yb - thick;
      c.bold.quad(P(a, ya, v), P(b, ya, v), P(b, yb, mid), P(a, yb, mid), tile);
      c.bold.quad(P(b, la, v), P(a, la, v), P(a, lb, mid), P(b, lb, mid), board);
      c.bold.quad(P(a, la, v), P(b, la, v), P(b, ya, v), P(a, ya, v), board);
      c.bold.quad(P(a, la, v), P(a, ya, v), P(a, yb, mid), P(a, lb, mid), board);
      c.bold.quad(P(b, lb, mid), P(b, yb, mid), P(b, ya, v), P(b, la, v), board);
    }
    c.bold.tri(P(u0, H, v0), P(u0, H, v1), P(u0, yb - 0.1, mid), wall);
    c.bold.tri(P(u1, H, v1), P(u1, H, v0), P(u1, yb - 0.1, mid), wall);
    // ridge tiles
    const [rx, , rz] = P((u0 + u1) / 2, 0, mid);
    c.solid.block(rx, yb + 0.04, rz, 0.28, 0.14, len + 2 * e, shade(tile, 0.7), Math.atan2(ux, uz));
  }
  faces.forEach((f, i) => {
    const F = new Frame(f.mx, f.mz, f.ox, f.oz, f.len);
    const n = Math.max(1, Math.round(F.len / 3.6)), s = F.len / n;
    const frame = (s0: number, s1: number, y0: number, y1: number, pic: WindowKind, h: number) => {
      c.solid.rect(F, s0 - 0.08, s1 + 0.08, y0 - 0.08, y1 + 0.08, 0.03, '#f1efe7');
      c.win.rect(F, s0, s1, y0, y1, 0.05, '#ffffff', windowUv(pic, (h & 15) < 6));
      c.solid.ledge(F, s0 - 0.1, s1 + 0.1, y0 - 0.14, y0 - 0.06, 0, 0.14, '#d5d1c6', 0.3);
    };
    for (let k = 0; k < n; k++) {
      const h = hash(seed, i * 17 + k);
      if (H > 4.5) frame(k * s + 0.55, (k + 1) * s - 0.55, 3.8, 5.2, h & 1 ? 'cloth' : 'grill', h >>> 2);
      if (k === h % n) c.solid.box(F, k * s + s * 0.28, k * s + s * 0.72, 0, 2.3, 0, 0.06, '#5f4334'); // door
      else frame(k * s + 0.45, (k + 1) * s - 0.45, 1.0, 2.3, 'grill', h >>> 6);
    }
    if (i === 0 && H > 4.5) c.bold.tiles(F, 0.1, F.len - 0.1, 2.72, 0.85, 3.25, 0.02, tile);
  });
}
