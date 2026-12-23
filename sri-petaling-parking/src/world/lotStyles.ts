import { windowUv, type WindowKind } from './facadeArt.ts';
import { Frame, type Cell } from './facadeKit.ts';
import { barrel, condenser, condensers, dormer, glaze, hash, hood, parapet, pick, pierced, pipe, porthole, rail, roofFin, stain, tiledRoof, type Hole, type Rain } from './facadeParts.ts';
import { of, shade } from './surface.ts';

// How the storeys above the shops are built, one function to a kind of building, after
// street photos of SS15, Sri Petaling and Sri Hartamas. shoplots.ts puts the five-foot
// way under them and the signboards on them.

/**
 * SS15: `arch` round arches under steep tiled roofs; `bay` projecting bays under them; `box` a boxed-out
 * top floor; `gable` two storeys under a long tiled roof with a dormer; `deck` deep balconies; `crown`
 * arches along the top floor; `gabled` a corner house, its gable to the street; `flaps` folded metal all over.
 * Sri Petaling: `bagus` gridded windows in a taupe frame that rises past the roof; `grid` big panes in coloured
 * frames; `fin` white with upright fins, `slat` the same under a crown of dark slats, `beam` with maroon piers
 * and a beam along the top; `band` the old rows, solid balustrades and windows in the shade; `panel` metal
 * cladding; `frame` ribbon windows in white frames.
 * Sri Hartamas: `tint` long tinted windows under hoods; `eave` white plaster under deep eaves.
 * Anywhere: `dark`, `slits`, `louvre` and `modern` are renovated fronts, `plain` is plain.
 */
export type LotStyle = 'arch' | 'bay' | 'box' | 'gable' | 'deck' | 'crown' | 'gabled' | 'flaps'
  | 'bagus' | 'grid' | 'fin' | 'slat' | 'beam' | 'band' | 'panel' | 'frame'
  | 'tint' | 'eave'
  | 'dark' | 'slits' | 'louvre' | 'modern' | 'plain';

export interface Look {
  style: LotStyle;
  wall: string;
  trim: string;
  /** Was the trim asked for? (A plain lot then gets bands of it between its floors.) */
  banded: boolean;
  roof: string;
  /** Which way round the lot is built. */
  flip: boolean;
  /** How long since it was painted, 0..1. */
  worn: number;
  seed: number;
}

const WHITES = ['#ece9e0', '#e4e1d8', '#f0eee6', '#dedbd2'];
const CREAMS = ['#e9dfc6', '#e6d3a8', '#ddd0b4', '#efe4c4'];
const PAINTS = ['#c9d6dc', '#e7c36b', '#d9895a', '#bfa9c9', '#7fb3b8', '#a9c3d6', '#d9a7a0', '#b9b9b4'];
const DARKS = ['#33363b', '#3d4146', '#2a2d31', '#4a4d51'];
const WALLS: Record<LotStyle, string[]> = {
  arch: [...WHITES, ...WHITES, ...CREAMS, ...PAINTS],
  bay: [...WHITES, ...WHITES, '#d9d4c8', '#cfd2d0', '#c98a5a', '#e2ddd0'],
  box: [...WHITES, ...WHITES, ...WHITES, '#b9a877', '#e6cfc8', '#d9d6cc', '#c9c3a4', '#a9c6da'],
  gable: ['#f0ede4', '#f3f1ea', '#e8e4d8', '#efe8d6', '#e2d9e4', '#e9e6dd'],
  deck: ['#eeeeea', '#e6e6e1', '#f1f0ec'],
  crown: [...CREAMS, ...WHITES, '#d8cbb0', '#cfd3d2'],
  gabled: [...WHITES, ...CREAMS],
  flaps: ['#e3ecea'],
  bagus: ['#bdb1a0', '#b5a999', '#c4b9a8', '#b0a594'],
  grid: ['#e9e9e5', '#f0efeb', '#d9863a', '#e0b52f', '#a8322c', '#6e7276'],
  fin: ['#eceded', '#e4e6e6', '#f1f1ee', '#dadddd'],
  slat: ['#eceae5', '#f1f0ec', '#e6e5e0'],
  beam: ['#f0efeb', '#eae9e4', '#f3f2ef'],
  band: ['#e6e4dc', '#dedcd3', '#ebe9e1', '#d5d3c9', '#e9e2cf'],
  panel: ['#dfe3e6', '#d3d8dc', '#e6e8e8'],
  frame: ['#7f848a'],
  tint: ['#dedcd4', '#d3d1c9', '#e6e4dc', '#c9c8c2'],
  eave: ['#eeece4', '#e9e6dc', '#f1efe8', '#e4dfd0'],
  dark: DARKS,
  slits: DARKS,
  louvre: ['#7a4431', '#4a3b37', '#5b3a33', '#3d3a44', '#6a6f75'],
  modern: ['#dfe3e6', '#c9ced2', '#eef0f1', '#b7bdc2'],
  plain: [...WHITES, ...CREAMS, '#cfe1c3', '#bcd4e6', '#e6b8a2', '#d9d0e8'],
};
const TRIMS: Partial<Record<LotStyle, string[]>> = {
  bagus: ['#91867b', '#8a7f75', '#978c80', '#867b70'],
  fin: ['#e9e9e6', '#e9e9e6', '#5a5e63', '#c9cccd'],
  slat: ['#3f4547', '#474c4e'],
  beam: ['#7a2f2c', '#722b28'],
  frame: ['#4a2f26'],
  panel: ['#3f5f9a', '#33548f'],
};
const TILES = ['#8a4a38', '#7a4334', '#94503a', '#6d4a3d', '#5a4a44', '#8a4a38', '#74584a', '#59616a'];
const BROWNS = ['#5a473e', '#64493c', '#544640', '#6b5145'];

/** Renovated fronts are kept clean; the rest have stood in the rain since the eighties. */
const WORN: Partial<Record<LotStyle, number>> = { dark: 0.15, slits: 0.15, louvre: 0.15, modern: 0.1, flaps: 0.05, grid: 0.25, fin: 0.35, slat: 0.3, beam: 0.3, frame: 0.25, panel: 0.35, bagus: 0.5, gable: 0.4, deck: 0.45, band: 0.95 };

/** A lot's colours: the style is the row's, the paint is its own. */
export function lookFor(style: LotStyle, lot: number, o: { wall?: string; walls?: string[]; trim?: string } = {}): Look {
  const h = hash(lot, 11);
  const paint = o.wall ?? pick(o.walls ?? WALLS[style], h), trims = TRIMS[style];
  const worn = (WORN[style] ?? 0.75) * (0.55 + ((h >>> 9) % 100) / 110);
  return { style, wall: paint, trim: o.trim ?? (trims ? pick(trims, h >>> 6) : shade(paint, 0.78)), banded: !!o.trim, roof: pick(style === 'gable' || style === 'bay' || style === 'eave' ? BROWNS : TILES, h >>> 5), flip: (h & 8) === 0, worn, seed: h };
}

/** Ground floor to roof, by style: some rows have taller storeys. */
export function lotHeight(style: LotStyle, floors: number) {
  return 3.6 + (floors - 1) * 3.2 + (style === 'gable' ? 0.55 : 0);
}

const PARAPET: Partial<Record<LotStyle, number>> = { arch: 0, bay: 0, gable: 0, gabled: 0, eave: 0, deck: 0.35, bagus: 0.5, flaps: 0.95, band: 0.9, tint: 0.55 };
/** How far the outer walls rise above a flat roof; tiled ones have no parapet. */
export const parapetOf = (style: LotStyle) => PARAPET[style] ?? 0.75;

/** Does the roof run on over the party walls, between fins? */
export const isTiled = (style: LotStyle) => style === 'arch' || style === 'bay' || style === 'gable';
/** Fronts put up in this century: metal, slats and glass. */
export const isNew = (style: LotStyle) => style === 'dark' || style === 'slits' || style === 'louvre' || style === 'modern' || style === 'flaps';
/** On a corner, does the front go on round it? (The others have a long blank side there.) */
export const wraps = (style: LotStyle) => isNew(style) || style === 'grid' || style === 'slat' || style === 'panel' || style === 'frame' || style === 'tint';
/** How far back the wall upstairs is set where nothing stands out of it. */
export const setBack = (style: LotStyle) => (style === 'box' ? -0.85 : style === 'bay' ? -0.55 : style === 'band' ? -0.75 : 0);

/** Under the upper floors: the ceiling of the five-foot way. */
export const SOFFIT = 3.26;
/** Top of the ground floor's signboard: the storeys above start here. */
export const UP = 4.46;

/** A place for a signboard on a wall: its middle, its size, and how far behind its face the wall is. */
export interface Board { F: Frame; s: number; y: number; w: number; h: number; d: number }

/** What there is to build on: the front wall above the shops, `bays` of them side by side. */
export interface Upstairs {
  c: Cell;
  F: Frame;
  W: number;
  bays: number;
  bw: number;
  /** Storeys above the shop, where they start, how high each is. */
  n: number;
  y0: number;
  zh: number;
  H: number;
  look: Look;
  rain: Rain;
  endL: boolean;
  endR: boolean;
}

/** A row of windows across part of a storey. */
export const opening = (s0: number, s1: number, y0: number, y1: number, pic: WindowKind, seed: number, more: Partial<Hole> = {}): Hole => ({ s0, s1, y0, y1, deep: 0.16, pic, seed, sill: '#cfccc3', ...more });
const bare = { sill: undefined };

/** Runs `f` for every storey of every bay: its left end, its number, its floor, its ceiling, a random number. */
function storeys(x: Upstairs, salt: number, f: (at: number, k: number, y: number, top: number, h: number, last: boolean) => void) {
  for (let b = 0; b < x.bays; b++) for (let k = 0; k < x.n; k++) f(b * x.bw, k, x.y0 + k * x.zh, x.y0 + (k + 1) * x.zh, hash(x.look.seed, b * 11 + k + salt), k === x.n - 1);
}

/** The fins between lots: this lot's left one, and its right one where the row ends. */
function fins(x: Upstairs, outline: [number, number][], color: string, thick = 0.24, top = x.H + 2.2, reach = 4) {
  const { c, F, bays, bw, W, look } = x;
  const age = (y: number) => stain({ top, age: look.worn, reach }, y);
  for (let b = 0; b < bays; b++) c.bold.fin(F, b * bw - (b || !x.endL ? thick / 2 : 0), b * bw + thick / 2, outline, color, age);
  if (x.endR) c.bold.fin(F, W - thick / 2, W, outline, color, age);
}

/** A flat roof's edge along the front. */
function edge(x: Upstairs, color = x.look.wall, more = 0) {
  const p = parapetOf(x.look.style) + more;
  x.c.bold.quad(x.F.p(0, x.H, 0), x.F.p(x.W, x.H, 0), x.F.p(x.W, x.H + p, 0), x.F.p(0, x.H + p, 0), color, undefined, stain(x.rain, x.H), x.rain.age);
  parapet(x.c, x.F, 0, x.W, x.H, x.H + p, color, x.rain.age);
}

/** A piece of wall standing on the roof's edge, `up` above the roof, `thick` deep, closed at the back. */
function crest(x: Upstairs, s0: number, s1: number, up: number, thick: number, color: string, d = 0) {
  x.c.bold.box(x.F, s0, s1, x.H, x.H + up, d - thick, d, color, x.rain.age);
  x.c.bold.quad(x.F.p(s1, x.H, d - thick), x.F.p(s0, x.H, d - thick), x.F.p(s0, x.H + up, d - thick), x.F.p(s1, x.H + up, d - thick), color, undefined, 0.2, x.rain.age);
}

/** The usual place for an upstairs business's board: across the wall `up` above the shop's own (the first shop's: the others follow). */
function upperAt(x: Upstairs, up: number, d: number, plane = 0): Board {
  return { F: plane ? x.F.sub(0, x.W, plane) : x.F, s: x.bw / 2, y: UP + up, w: Math.min(x.bw * 0.84, 5.7), h: 0.95, d };
}

/**
 * White, an upright fin at each party wall and another across the lot, louvres on one side of it
 * and tall windows on the other. `crown`: what the fins carry above the roof.
 */
function finned(x: Upstairs, crown: 'plain' | 'slats' | 'beam') {
  const { c, F, W, bays, bw, H, look, rain } = x, p = parapetOf(look.style), trim = of('plaster', look.trim);
  const cut = look.flip ? 0.32 : 0.68, thick = crown === 'plain' ? 0.26 : 0.4, up = crown === 'slats' ? 1.75 : 0.9;
  storeys(x, 220, (at, _k, y, top, h) => {
    const m = at + bw * cut, [a, e] = look.flip ? [m + 0.25, at + bw - 0.3] : [at + 0.3, m - 0.25], [l, r] = look.flip ? [at + 0.2, m - 0.12] : [m + 0.12, at + bw - 0.2];
    pierced(c, F, at, at + bw, y, top, look.wall, [opening(a, e, y + 0.4, top - 0.28, h & 6 ? 'green' : 'grid', h)], rain);
    if (h & 0x18) c.solid.rect(F, l, r, y + 0.12, top - 0.12, 0.04, `blinds${pick(['#9ea3a6', '#b9bdbe', '#8a8f93'], look.seed >>> 4)}`);
    else condensers(c, F, l + 0.05, y + 0.25, r - l > 1.75 ? 2 : 1);
  });
  const outline = (d: number, y: number): [number, number][] => (crown === 'plain' ? [[-0.3, UP], [d, UP], [d, y - 0.5], [-0.3, y]] : [[-0.3, UP], [d, UP], [d, y], [-0.3, y]]);
  fins(x, outline(0.55, H + p + up), trim, thick, H + p + up);
  for (let b = 0; b < bays; b++) c.bold.fin(F, (b + cut) * bw - thick / 3, (b + cut) * bw + thick / 3, outline(0.34, H + p + (crown === 'plain' ? 0.3 : up)), crown === 'plain' ? look.wall : trim, (y) => stain(rain, y));
  if (crown !== 'plain') c.bold.box(F, 0, W, H + p + up - 0.32, H + p + up, 0.1, 0.5, trim);
  if (crown === 'slats') {
    const n = Math.max(2, Math.round(W / 0.62));
    for (let i = 0; i < n; i++) { const s = ((i + 0.5) * W) / n; c.solid.box(F, s - 0.06, s + 0.06, H - 0.35, H + p + up - 0.3, 0.18, 0.36, trim); }
  }
  edge(x);
}

const hexOf = (color: string) => color.slice(color.indexOf('#'));

/** Builds the storeys above the shops; returns where the business over the first of them hangs its board, if not in the usual place. */
export const STYLES: Record<LotStyle, (x: Upstairs) => Board | void> = {
  // ------------------------------------------------------------ SS15

  // One half of each storey a deep round arch, the other a wide window; steep tiles between tall fins.
  arch(x) {
    const { c, F, bays, bw, n, y0, zh, H, look, rain } = x, half = bw / 2;
    for (let b = 0; b < bays; b++) {
      const at = b * bw, seed = hash(look.seed, b + 40);
      for (let k = 0; k < n; k++) {
        const y = y0 + k * zh, top = y + zh, h = hash(seed, k + 1), left = look.flip === (k % 2 === 0);
        const A = at + (left ? 0 : half), B = at + (left ? half : 0), r = Math.min(half / 2 - 0.16, 1.36);
        const kind: WindowKind = h & 16 ? 'grill' : h & 32 ? 'cloth' : 'casement';
        pierced(c, F, at, at + bw, y, top, look.wall, [
          { s0: A + half / 2 - r, s1: A + half / 2 + r, y0: y + 0.72, y1: top - 0.1, rise: Math.min(r, zh - 1), deep: 0.8, pic: 'arch', seed: h },
          opening(B + 0.26, B + half - 0.3, y + 0.92, top - 0.5, kind, h >>> 4),
        ], rain);
        if (k < n - 1) c.bold.tiles(F, B + 0.1, B + half - 0.12, top - 0.36, 0.42, top + 0.1, 0.02, look.roof);
        if (h & 0x600) condenser(c, F, A + half / 2 - 0.4, y + 0.74, -0.5);
        if (!(h & 0x1800)) condenser(c, F, B + 0.5, y + 0.16);
      }
      if (look.seed & 64) pipe(c, F, at + 0.2, SOFFIT, H, '#a9a59b');
    }
    tiledRoof(c, F, 0, x.W, H - 0.1, 0.2, 1.8, 1.7, look.roof);
    fins(x, roofFin(H - 0.1, 0.2, 1.8, 1.7, 0.42, SOFFIT, 0.18), look.wall);
  },

  // A white bay standing out on one side through both floors, big windows in it; brown tiles above.
  bay(x) {
    const { c, F, bays, bw, n, y0, zh, H, look, rain } = x, back = -0.5;
    c.bold.floor(F, 0, x.W, back, 0, UP, look.wall);
    for (let b = 0; b < bays; b++) {
      const at = b * bw, seed = hash(look.seed, b + 50), wide = bw * 0.56;
      const a0 = look.flip ? at + 0.14 : at + bw - wide - 0.14, a1 = a0 + wide, roof = H - 0.05;
      for (let k = 0; k < n; k++) {
        const y = y0 + k * zh, top = k < n - 1 ? y + zh : roof, h = hash(seed, k + 1);
        pierced(c, F, a0, a1, y, top, look.wall, [opening(a0 + 0.18, a1 - 0.18, y + 0.82, y + zh - 0.42, 'wide', h)], rain);
        const [s0, s1] = look.flip ? [a1, at + bw] : [at, a0];
        pierced(c, F, s0, s1, y, y + zh, look.wall, [opening(s0 + 0.3, s1 - 0.3, y + 0.85, y + zh - 0.5, h & 8 ? 'grill' : 'casement', h >>> 5)], { ...rain, age: rain.age * 0.6 }, back);
        if (h & 0x300) condenser(c, F, (s0 + s1) / 2 - 0.4, y + 0.1, back);
      }
      for (const [s, dir] of [[a0, 0], [a1, 1]] as const) {
        const p = [F.p(s, y0, back), F.p(s, y0, 0), F.p(s, roof, 0), F.p(s, roof, back)] as const;
        if (dir) c.bold.quad(p[1], p[0], p[3], p[2], look.wall, undefined, 0, rain.age); else c.bold.quad(p[0], p[1], p[2], p[3], look.wall, undefined, 0, rain.age);
      }
      c.bold.floor(F, a0, a1, -1.4, 0, roof, look.wall);
      c.bold.ledge(F, a0 - 0.05, a1 + 0.05, roof - 0.02, roof + 0.12, -0.2, 0.06, look.wall, rain.age);
    }
    tiledRoof(c, F, 0, x.W, H - 0.32, back + 0.22, 2.3, 1.9, look.roof);
    fins(x, roofFin(H - 0.32, back + 0.22, 2.3, 1.9, 0.3, SOFFIT, 0.3), look.wall);
    return upperAt(x, zh + 0.02, 0.2);
  },

  // The top floor is a thick frame boxed out over the ones below, with a gap to the next lot's.
  box(x) {
    const { c, F, bays, bw, n, y0, zh, H, look, rain } = x, back = -0.85, p = parapetOf('box');
    const lower = shade(look.wall, 1.06);
    c.bold.floor(F, 0, x.W, back, 0, UP, look.wall);
    for (let b = 0; b < bays; b++) {
      const at = b * bw, seed = hash(look.seed, b + 60);
      for (let k = 0; k < n; k++) {
        const y = y0 + k * zh, top = y + zh, h = hash(seed, k + 1), last = k === n - 1;
        if (!last) {
          const big = bw * 0.52, s0 = look.flip ? at + 0.35 : at + bw - big - 0.35, o0 = look.flip ? s0 + big + 0.5 : at + 0.35, o1 = look.flip ? at + bw - 0.35 : s0 - 0.5;
          pierced(c, F, at, at + bw, y, top, lower, [opening(s0, s0 + big, y + (h & 4 ? 0.2 : 0.75), top - 0.4, 'wide', h), opening(o0, o1, y + 0.9, top - 0.55, h & 8 ? 'casement' : 'grill', h >>> 5)], { top: top + zh, age: rain.age * 0.7, reach: 5 }, back);
          if (h & 4) rail(c, F, s0 - 0.1, s0 + big + 0.1, y + 0.1, 0.95, back + 0.45, h & 64 ? '#2b2e32' : '#c9cccd');
          const count = (h >>> 8) % 4;
          if (count) condensers(c, F, o0 - 0.1, y + 0.08, Math.min(count, 1 + ((o1 - o0) > 1.7 ? 1 : 0)), back);
          continue;
        }
        const s0 = at + 0.14, s1 = at + bw - 0.14, foot = y - 0.12, head = H + p;
        const split = (h & 3) === 0;
        const mid = split ? s0 + (s1 - s0) * 0.46 : s1 - 0.32;
        const holes: Hole[] = [{ s0: s0 + 0.32, s1: mid, y0: y + 0.42, y1: top - 0.28, deep: 0.72, pic: 'wide', seed: h }];
        if (split) for (const t of [0.6, 0.82]) holes.push(opening(s0 + (s1 - s0) * t - 0.36, s0 + (s1 - s0) * t + 0.36, y + 0.7, top - 0.5, 'casement', h >>> 6));
        pierced(c, F, s0, s1, foot, head, look.wall, holes, rain);
        c.bold.quad(F.p(s0, foot, back), F.p(s0, foot, 0), F.p(s0, head, 0), F.p(s0, head, back), look.wall, undefined, 0.1, rain.age);
        c.bold.quad(F.p(s1, foot, 0), F.p(s1, foot, back), F.p(s1, head, back), F.p(s1, head, 0), look.wall, undefined, 0.1, rain.age);
        c.bold.floor(F, s0, s1, back, 0, foot, shade(look.wall, 0.8), true);
        c.bold.floor(F, s0, s1, back - 1.2, 0, head, look.wall);
        c.bold.rect(F, at, at + bw, top, head, back, look.wall);
      }
    }
    if (n > 1) return upperAt(x, zh * (n - 1) - 0.06, 0.2, back); // right under the top floor
  },

  // Two storeys: arched windows in brown surrounds, a board's width of wall under the eaves, a long tiled roof with a dormer.
  gable(x) {
    const { c, F, bays, bw, H, zh, look, rain } = x;
    const roof = { y: H + 0.02, d: 0.42, rise: 2.35, run: 4.1 };
    storeys(x, 70, (at, _k, y, _top, h) => {
      const wide = (h & 3) === 0, top = y + zh * 0.68;
      const holes = wide ? [opening(at + 0.7, at + bw - 0.7, y + 0.35, top, 'wide', h)]
        : [0.29, 0.71].map((t, i) => opening(at + bw * t - 0.62, at + bw * t + 0.62, y + 0.32, top, 'arch', hash(h, i), { rise: 0.55, trim: '#6b5142', deep: 0.2 }));
      pierced(c, F, at, at + bw, y, y + zh, look.wall, holes, rain);
      if (h & 0x100) condenser(c, F, at + bw / 2 - 0.4, y + 0.1);
    });
    for (let b = 0; b < bays; b++) dormer(c, F, (b + 0.5) * bw, 1.35, roof, 0.5, 1.2, look.roof);
    c.solid.ledge(F, 0, x.W, H - 0.2, H - 0.04, 0, 0.16, '#e9e5da', 0.3);
    tiledRoof(c, F, 0, x.W, roof.y, roof.d, roof.rise, roof.run, look.roof);
    fins(x, [[roof.d, H - 0.1], [roof.d, H + 0.3], [roof.d - roof.run, H + roof.rise + 0.26], [roof.d - roof.run * 2, H + 0.4], [roof.d - roof.run * 2, H - 0.1]], '#8a4a3a', 0.3);
    return { F, s: bw / 2, y: H - 0.68, w: Math.min(bw - 0.3, 6.4), h: 0.98, d: 0.22 };
  },

  // A white frame with a deep balcony on every floor, their fronts slanting; metal sheets leaning back over the roof.
  deck(x) {
    const { c, F, bays, bw, H, look, rain } = x;
    storeys(x, 80, (at, k, y, top, h) => {
      pierced(c, F, at, at + bw, y, top, look.wall, [{ s0: at + 0.3, s1: at + bw - 0.3, y0: y + 0.1, y1: top - 0.28, deep: 1.25, pic: 'balcony', seed: h }], rain);
      const [l, r] = look.flip === (k % 2 === 0) ? [1.3, 0.7] : [0.7, 1.3];
      c.bold.poly(F, [[at + 0.3, y + 0.1], [at + bw - 0.3, y + 0.1], [at + bw - 0.3, y + r], [at + 0.3, y + l]], -0.04, look.wall);
      c.bold.quad(F.p(at + 0.3, y + l, -0.04), F.p(at + bw - 0.3, y + r, -0.04), F.p(at + bw - 0.3, y + r, -0.2), F.p(at + 0.3, y + l, -0.2), look.wall, undefined, 0.5, 0.5);
    });
    for (let b = 0; b < bays; b++) {
      const at = b * bw, s0 = at + (look.flip ? 0.1 : bw * 0.3), s1 = s0 + bw * 0.64;
      c.bold.slope(F, s0, s1, H + 0.1, 0.24, H + 2.3, -2.6, 'metal#dfe2e2');
      c.bold.quad(F.p(s1, H, -2.62), F.p(s0, H, -2.62), F.p(s0, H + 2.3, -2.62), F.p(s1, H + 2.3, -2.62), 'metal#c9cccc');
      for (const s of [s0, s1 - 0.12]) c.bold.fin(F, s, s + 0.12, [[0.2, H], [-2.6, H], [-2.6, H + 2.24]], look.wall, () => 0.3);
      pipe(c, F, at + 0.1, SOFFIT, H, '#e9e9e4');
    }
    edge(x);
  },

  // Two round arches to a lot along the top floor, plain windows below.
  crown(x) {
    const { c, F, bays, bw, zh, look, rain } = x;
    storeys(x, 90, (at, _k, y, top, h, last) => {
      const holes = [0.26, 0.74].map((t, i): Hole => {
        const m = at + bw * t, r = Math.min(bw * 0.2, 1.3), g = hash(h, i);
        return last ? { s0: m - r, s1: m + r, y0: y + 0.72, y1: top - 0.12, rise: Math.min(r, zh - 1.05), deep: 0.55, pic: 'arch', seed: g }
          : opening(m - r, m + r, y + 0.86, top - 0.52, pick(['casement', 'grill', 'cloth', 'wide'], g >>> 3), g);
      });
      pierced(c, F, at, at + bw, y, top, look.wall, holes, rain);
      if (last || h & 32) c.solid.ledge(F, at, at + bw, y - 0.06, y + 0.1, 0, 0.14, look.trim, 0.6);
      if (h & 0x300) condenser(c, F, at + bw / 2 - 0.4 + ((h >>> 12) % 3 - 1), y + 0.16);
    });
    if (look.seed & 32) for (let b = 0; b < bays; b++) pipe(c, F, (b + 1) * bw - 0.4, SOFFIT, x.H, '#8f8b82');
    edge(x);
  },

  // The end of a row, its gable to the street: a porthole under the point, the roof running back from it.
  gabled(x) {
    const { c, F, W, H, look, rain } = x, rise = Math.min(4.4, W * 0.36), mid = W / 2, back = -9, e = 0.3;
    storeys(x, 95, (at, _k, y, top, h) => pierced(c, F, at, at + x.bw, y, top, look.wall, [0.27, 0.73].map((t, i) => opening(at + x.bw * t - 0.8, at + x.bw * t + 0.8, y + 0.9, top - 0.6, h & 4 ? 'grill' : 'casement', hash(h, i))), { ...rain, top: H + rise * 0.5 }));
    const ages: [number, number, number] = [rain.age * 0.5, rain.age * 0.5, rain.age];
    c.bold.tri(F.p(0, H, 0), F.p(W, H, 0), F.p(mid, H + rise, 0), look.wall, undefined, undefined, undefined, ages);
    c.bold.tri(F.p(W, H, back), F.p(0, H, back), F.p(mid, H + rise, back), look.wall, undefined, undefined, undefined, ages);
    porthole(c, F, mid, H + rise * 0.34, Math.min(1.1, rise * 0.24), '#7a5140');
    const t = of('tile', look.roof), dark = shade(look.roof, 0.55), ya = H - 0.12, yb = H + rise + 0.14;
    c.bold.quad(F.p(-e, ya, back), F.p(-e, ya, e), F.p(mid, yb, e), F.p(mid, yb, back), t);
    c.bold.quad(F.p(W + e, ya, e), F.p(W + e, ya, back), F.p(mid, yb, back), F.p(mid, yb, e), t);
    c.solid.quad(F.p(-e, ya - 0.24, e), F.p(mid, yb - 0.24, e), F.p(mid, yb, e), F.p(-e, ya, e), dark);
    c.solid.quad(F.p(mid, yb - 0.24, e), F.p(W + e, ya - 0.24, e), F.p(W + e, ya, e), F.p(mid, yb, e), dark);
  },

  // Metal flaps folded in and out by turns, white and pale green, over dark glass.
  flaps(x) {
    const { c, F, W, n, y0, zh, H, look } = x, top = H + parapetOf('flaps'), rows = Math.round((top - y0) / 1.15), h = (top - y0) / rows, cols = Math.max(2, Math.round(W / 0.95)), w = W / cols;
    for (let k = 0; k < n; k++) glaze(c, F, { s0: 0, s1: W, y0: y0 + k * zh, y1: y0 + (k + 1) * zh, deep: 0, pic: 'tinted', seed: hash(look.seed, k) }, -0.32);
    const white = hexOf(look.wall), green = '#a9c6c0';
    for (let r = 0; r < rows; r++) for (let i = 0; i < cols; i++) {
      const s = i * w, y = y0 + r * h, up = (r + i) & 1, d0 = up ? 0.3 : 0, d1 = up ? 0 : 0.3;
      c.solid.quad(F.p(s + 0.03, y + 0.05, d0), F.p(s + w - 0.03, y + 0.05, d1), F.p(s + w - 0.03, y + h - 0.05, d1), F.p(s + 0.03, y + h - 0.05, d0), up ? white : hash(r, i) & 1 ? green : shade(green, 1.35));
    }
    parapet(c, F, 0, W, H, top, white, 0, -0.32);
  },

  // ------------------------------------------------------------ Sri Petaling

  // A frame round each lot's windows that rises past the roof, white slatted vents beside it; the top floor's window is a balcony on many. (The taller lots have only its piers coloured.)
  bagus(x) {
    const { c, F, bays, bw, n, y0, H, look, rain } = x, trim = of('plaster', look.trim), pier = bw * 0.12, up = 1.35, infill = n > 2 ? look.wall : trim;
    const wide = (b: number): [number, number] => (hash(look.seed, b) & 2 ? [b * bw + bw * 0.24, b * bw + bw * 0.88] : [b * bw + bw * 0.12, b * bw + bw * 0.76]);
    storeys(x, 200, (at, _k, y, top, h, last) => {
      const [m0, m1] = wide(Math.round(at / bw)), a = m0 + pier, e = m1 - pier, open = last && h % 5 > 1;
      pierced(c, F, at, m0, y, top, look.wall, [], rain);
      pierced(c, F, m0, m1, y, top, infill, [open ? { s0: a, s1: e, y0: y + 0.1, y1: top - 0.2, deep: 1.15, pic: 'balcony', seed: h } : opening(a + 0.12, e - 0.12, y + 0.42, top - 0.3, 'grid', h)], rain);
      pierced(c, F, m1, at + bw, y, top, look.wall, [], rain);
      if (open) rail(c, F, a, e, y + 0.1, 0.95, -0.04, '#eceae4');
      const [s0, s1] = m0 - at > at + bw - m1 ? [at + 0.22, m0 - 0.1] : [m1 + 0.1, at + bw - 0.22];
      if (h & 4) condensers(c, F, s0, y + 0.3, s1 - s0 > 1.8 ? 2 : 1); else c.solid.rect(F, s0 + 0.1, s1 - 0.1, y + 0.5, top - 0.5, 0.05, 'blinds#f0eee8');
    });
    for (let b = 0; b < bays; b++) {
      const [m0, m1] = wide(b);
      for (const s of [m0, m1 - pier]) c.bold.box(F, s, s + pier, y0, H + up, 0, 0.18, trim, look.worn);
      crest(x, m0 + pier, m1 - pier, up - 0.04, 0.5, infill, 0.06);
    }
    edge(x);
  },

  // Big panes in a grid, coloured piers round them, sun louvres between the floors.
  grid(x) {
    const { c, F, W, bays, bw, y0, H, look } = x, p = parapetOf('grid'), glass: WindowKind = look.seed & 0x300 ? 'green' : 'curtain';
    storeys(x, 210, (at, _k, y, top, h) => {
      pierced(c, F, at, at + bw, y, top, look.wall, [{ s0: at + 0.42, s1: at + bw - 0.42, y0: y + 0.62, y1: top - 0.12, deep: 0.28, pic: glass, seed: h }], x.rain);
      c.solid.ledge(F, at + 0.42, at + bw - 0.42, y + 0.06, y + 0.56, 0, 0.12, 'blinds#e9ebea');
    });
    for (let b = 0; b <= bays; b++) {
      const s = Math.min(W - 0.4, Math.max(0, b * bw - 0.2));
      c.bold.box(F, s, s + 0.4, y0, H + p + 0.35, 0, 0.3, look.wall, look.worn);
    }
    edge(x);
  },

  fin: (x) => finned(x, 'plain'),
  slat: (x) => finned(x, 'slats'),
  beam: (x) => finned(x, 'beam'),

  // The old rows: a solid white balustrade standing out on every floor, its top edge black with age, the windows in the shade behind.
  band(x) {
    const { c, F, W, n, y0, zh, H, look } = x, back = -0.75, age = look.worn;
    c.bold.floor(F, 0, W, back, 0, UP, 'plaster#c9c6bc');
    storeys(x, 230, (at, _k, y, top, h) => {
      const kind = pick<WindowKind>(['ribbon', 'casement', 'louvre', 'grill', 'ribbon', 'cloth'], h);
      pierced(c, F, at, at + x.bw, y, top, shade(look.wall, 0.93), [opening(at + 0.25, at + x.bw - 0.25, y + 1.0, top - 0.42, kind, h >>> 4)], undefined, back);
      if ((h & 0x700) === 0x100) condenser(c, F, at + 0.8 + ((h >>> 12) % 3), y + 0.98, back);
      if ((h & 0x3800) === 0x800) c.bold.slope(F, at + 0.3, at + x.bw - 0.3, top - 0.75, 0.55, top - 0.2, back + 0.05, `metal${pick(['#5f8f86', '#8f3f38', '#8d9499', '#4a6a9a'], h >>> 15)}`);
    });
    for (let k = 0; k < n; k++) {
      const y = y0 + k * zh;
      c.bold.quad(F.p(0, y - 0.02, 0), F.p(W, y - 0.02, 0), F.p(W, y + 1.08, 0), F.p(0, y + 1.08, 0), look.wall, undefined, age * 0.15, age);
      c.bold.floor(F, 0, W, -0.16, 0, y + 1.08, shade(look.wall, 0.7));
      if (k) c.bold.floor(F, 0, W, back, 0, y - 0.02, 'plaster#a9a69e', true);
    }
    c.bold.floor(F, 0, W, back, 0, H - 0.02, 'plaster#a9a69e', true);
    fins(x, [[back - 0.2, SOFFIT], [0.05, SOFFIT], [0.05, H + 1.05], [back - 0.2, H + 1.05]], look.wall, 0.2, H + 1.05, 2.4);
    c.bold.floor(F, 0, W, back, 0, H, 'concrete#8d8a84');
    edge(x);
    return { F, s: x.bw / 2, y: UP + (n > 1 ? zh + 0.52 : 0.55), w: Math.min(x.bw * 0.86, 5.9), h: 0.98, d: 0.1 };
  },

  // Pale metal panels, dark windows with blue ones above and below some of them, a curved canopy on the roof.
  panel(x) {
    const { c, F, bays, bw, H, look, rain } = x, skin = of('panels', look.wall), blue = hexOf(look.trim);
    storeys(x, 240, (at, k, y, top, h) => {
      const two = (look.seed & 12) !== 0, shift = (k + (look.flip ? 0 : 1)) & 1 ? 0.08 : -0.08;
      const spans = two ? [0.27, 0.74].map((t) => [at + bw * (t + shift) - 0.95, at + bw * (t + shift) + 0.95]) : [[at + 0.6, at + bw - 0.6]];
      pierced(c, F, at, at + bw, y, top, skin, spans.map(([a, b], i) => opening(a, b, y + 1.05, top - 0.35, 'tinted', hash(h, i), bare)), rain);
      spans.forEach(([a, b], i) => { if ((h >>> i) & 1) c.solid.rect(F, a, b, y + 0.2, y + 1.05, 0.02, blue); });
      if ((h & 0x700) === 0) condenser(c, F, at + bw / 2 - 0.4, y + 0.2);
    });
    for (let b = 0; b < bays; b++) if (hash(look.seed, b + 9) & 3) barrel(c, F, (b + 0.12) * bw, (b + 0.88) * bw, H + 1.5, 0.75, -4, 0.7, '#8f979d');
    edge(x, skin);
  },

  // Grey, a long window in a thick white frame to every bay, slatted brown walls between them.
  frame(x) {
    const { c, F, W, bays, bw, y0, H, look, rain } = x, p = parapetOf('frame'), white = '#f1f1ee';
    storeys(x, 250, (at, _k, y, top, h) => {
      const a = at + 0.8, e = at + bw - 0.8, lo = y + 0.7, hi = top - 0.6;
      pierced(c, F, at, at + bw, y, top, look.wall, [{ s0: a, s1: e, y0: lo, y1: hi, deep: 0.2, pic: 'ribbon', seed: h, trim: white }], rain);
      c.solid.ledge(F, a - 0.15, e + 0.15, lo - 0.16, lo, 0, 0.1, white, 0.3);
    });
    for (let b = 0; b <= bays; b++) {
      const s = Math.min(W - 0.7, Math.max(0, b * bw - 0.35));
      c.bold.box(F, s, s + 0.7, y0, H + p + 0.9, 0, 0.5, of('slats', look.trim));
    }
    edge(x);
  },

  // ------------------------------------------------------------ Sri Hartamas

  // Long bands of tinted glass under dark sloping hoods, pale concrete between them, party walls that stand up past the roof.
  tint(x) {
    const { c, F, W, n, y0, zh, H, look, rain } = x;
    storeys(x, 260, (at, _k, y, top, h) => {
      const kind: WindowKind = h & 7 ? 'ribbon' : 'tinted';
      pierced(c, F, at, at + x.bw, y, top, look.wall, [opening(at + 0.16, at + x.bw - 0.16, y + 0.86, top - 0.42, kind, h, bare)], rain);
      if (look.banded) for (const line of [y + 0.74, top - 0.42]) c.solid.ledge(F, at, at + x.bw, line, line + 0.12, 0, 0.08, look.trim);
      else if (h & 0x30) hood(c, F, at + 0.14, at + x.bw - 0.14, top - 0.72, 0.55, top - 0.3, '#33383d');
      if ((h & 0x600) === 0x200) condensers(c, F, at + 0.5 + ((h >>> 12) % 3), y + 0.16, 1 + ((h >>> 14) & 1));
    });
    for (let k = 1; k < n; k++) c.bold.ledge(F, 0, W, y0 + k * zh - 0.12, y0 + k * zh + 0.62, 0, 0.2, look.wall, look.worn);
    fins(x, [[-1.8, SOFFIT], [0.45, SOFFIT], [0.45, H - 0.7], [-1.8, H + 1.35]], look.banded ? of('plaster', look.trim) : look.wall, look.banded ? 0.5 : 0.26, H + 1.3);
    if ((look.seed >>> 12) % (n > 2 ? 6 : 4) >= (n > 2 ? 5 : 1)) {
      // a white steel frame standing on the roof
      const post = (s: number, d: number) => c.solid.box(F, s, s + 0.09, H, H + 2.3, d - 0.09, d, '#eef0ef');
      for (const s of [0.5, W / 2, W - 0.6]) { post(s, -0.7); post(s, -3.4); c.solid.box(F, s, s + 0.09, H + 2.2, H + 2.3, -4, 0.3, '#eef0ef'); }
      for (const d of [0, -1.4, -2.8]) c.solid.box(F, 0.3, W - 0.3, H + 2.3, H + 2.38, d - 0.08, d, '#eef0ef');
    }
    edge(x);
    return upperAt(x, zh - 0.02 + (n > 1 ? 0.28 : 0), 0.42);
  },

  // White plaster, small windows, air-conditioners everywhere, a pitched roof with deep eaves and a raised vent on it.
  eave(x) {
    const { c, F, W, bays, bw, H, look, rain } = x, roof = { y: H - 0.22, d: 0.95, rise: 2.1, run: 5 };
    storeys(x, 270, (at, _k, y, top, h) => {
      const kind = pick<WindowKind>(['casement', 'casement', 'grill', 'blue'], look.seed >>> 7), three = bw > 6 && (look.seed & 48) === 0;
      pierced(c, F, at, at + bw, y, top, look.wall, (three ? [0.19, 0.5, 0.81] : [0.27, 0.73]).map((t, i) => opening(at + bw * t - 0.7, at + bw * t + 0.7, y + 0.95, top - 0.75, kind, hash(h, i))), { ...rain, age: rain.age * 0.7 });
      const count = (h >>> 8) % 3;
      if (count) condensers(c, F, at + 0.4 + ((h >>> 11) % 4) * 0.7, y + 0.2, count);
    });
    tiledRoof(c, F, -0.1, W + 0.1, roof.y, roof.d, roof.rise, roof.run, look.roof);
    c.bold.floor(F, 0, W, 0, roof.d - 0.5, roof.y - 0.1, '#a9a49a', true);
    for (let b = 0; b < bays; b++) {
      const s0 = (b + 0.32) * bw, s1 = (b + 0.68) * bw;
      c.bold.box(F, s0, s1, H + 0.9, H + 2.7, -4.6, -2.6, look.wall, 0.6);
      c.win.rect(F, s0 + 0.4, s1 - 0.4, H + 1.5, H + 2.2, -2.58, '#ffffff', windowUv('louvre'));
      c.bold.box(F, s0 - 0.25, s1 + 0.25, H + 2.7, H + 2.85, -4.9, -2.25, shade(look.roof, 0.9));
    }
    fins(x, [[roof.d - 0.1, H - 0.3], [roof.d - 0.1, H + 0.05], [roof.d - roof.run, H + roof.rise + 0.02], [roof.d - roof.run, H - 0.3]], look.wall, 0.2);
  },

  // ------------------------------------------------------------ anywhere

  // Black fronts: ribbon windows in panels, or slats with a slot cut in them.
  dark(x) {
    const { c, F, bw, look } = x, slats = (look.seed & 128) !== 0, wall = hexOf(look.wall), skin = slats ? of('slats', shade(wall, 1.25)) : wall;
    storeys(x, 100, (at, k, y, top, h) => {
      const holes = slats && k % 2 ? [opening(at + 0.9, at + bw - 0.9, y + 1.1, top - 0.7, 'ribbon', h, bare)] : [opening(at + 0.35, at + bw - 0.35, y + 0.75, top - 0.4, 'tinted', h, bare)];
      pierced(c, F, at, at + bw, y, top, skin, holes);
      if (!slats) c.solid.ledge(F, at, at + bw, top - 0.1, top, 0, 0.1, shade(wall, 0.6));
    });
    edge(x, skin);
  },

  // Dark glass behind thin pale uprights, a black band at every floor.
  slits(x) {
    const { c, F, W, n, y0, zh, H, look } = x, wall = hexOf(look.wall);
    for (let k = 0; k < n; k++) glaze(c, F, { s0: 0, s1: W, y0: y0 + k * zh, y1: y0 + (k + 1) * zh, deep: 0, pic: 'tinted', seed: hash(look.seed, k) }, -0.1);
    const count = Math.max(2, Math.round(W / 0.62));
    for (let i = 0; i < count; i++) { const s = ((i + 0.5) * W) / count; c.solid.rect(F, s - 0.08, s + 0.08, y0, H, 0.06, '#d9dbdc'); }
    for (let k = 0; k <= n; k++) c.bold.ledge(F, 0, W, y0 + k * zh - 0.16, y0 + k * zh + 0.16, -0.1, 0.08, wall);
    edge(x, wall, 0.5);
  },

  // A screen of upright slats over the whole front.
  louvre(x) {
    const { c, F, W, n, y0, zh, H, look } = x, wall = hexOf(look.wall), slats = of('slats', shade(wall, 1.12));
    for (let k = 0; k < n; k++) {
      const h = hash(look.seed, k + 110), y = y0 + k * zh;
      pierced(c, F, 0, W, y, y + zh, slats, (h & 7) < 2 ? [opening(W * 0.2, W * 0.8, y + 0.8, y + zh - 0.6, 'ribbon', h, bare)] : []);
    }
    for (const s of [0, W - 0.16]) c.solid.box(F, s, s + 0.16, y0, H + 0.75, 0, 0.1, shade(wall, 0.6));
    edge(x, slats);
  },

  // Blue glass in a grid, framed in grey metal panels.
  modern(x) {
    const { c, F, W, n, y0, zh, look } = x, metal = of('panels', look.wall), a = Math.min(0.55, W * 0.1);
    for (let k = 0; k < n; k++) {
      const y = y0 + k * zh;
      pierced(c, F, 0, W, y, y + zh, metal, [{ s0: a, s1: W - a, y0: y + (k ? 0 : 0.25), y1: y + zh, deep: 0.1, pic: 'curtain', seed: hash(look.seed, k) }]);
      if (k) c.solid.ledge(F, a, W - a, y - 0.05, y + 0.05, -0.1, 0.02, '#c9d0d4');
    }
    edge(x, metal, 0.2);
  },

  // Plastered wall, a window or two to a floor; bands of another colour between the floors if one's given.
  plain(x) {
    const { c, F, W, bays, bw, n, y0, zh, H, look, rain } = x, two = (look.seed & 6) !== 0, pic = pick<WindowKind>(['casement', 'cloth', 'grill', 'wide'], look.seed >>> 9);
    storeys(x, 120, (at, _k, y, top, h) => {
      const holes = two ? [0.27, 0.73].map((t, i) => opening(at + bw * t - bw * 0.17, at + bw * t + bw * 0.17, y + 0.85, top - 0.5, pic, hash(h, i))) : [opening(at + 0.6, at + bw - 0.6, y + 0.8, top - 0.48, pic, h)];
      pierced(c, F, at, at + bw, y, top, look.wall, holes, rain);
      if ((h & 0x700) === 0x100) condenser(c, F, at + bw / 2 - 0.4, y + 0.14);
    });
    if (look.seed & 128) for (let b = 0; b < bays; b++) pipe(c, F, b * bw + 0.12, SOFFIT, H, '#b9b5ab');
    if (look.banded) for (let k = 0; k <= n; k++) c.solid.ledge(F, 0, W, y0 + k * zh - 0.22, y0 + k * zh + 0.22, 0, 0.05, of('plaster', look.trim), 0.3);
    edge(x);
  },
};
