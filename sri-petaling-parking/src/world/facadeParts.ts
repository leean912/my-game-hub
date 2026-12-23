import { windowUv, type WindowKind } from './facadeArt.ts';
import { Frame, type Cell } from './facadeKit.ts';
import { of, shade } from './surface.ts';

// The pieces a shoplot's front is put together from: walls with real openings in them,
// arches, balcony rails, tiled roofs, dormers, party-wall fins, air-conditioners.
// All looks: nothing here has a collider.

/** The same number for the same inputs, every time. */
export function hash(a: number, b = 0) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul((b | 0) + 0x165667b1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39);
  return (h ^ (h >>> 16)) >>> 0;
}

export const pick = <T>(a: readonly T[], n: number) => a[((n % a.length) + a.length) % a.length];

/** How stained a wall is at height y: black runs from its top edge (`top`, `age` there), gone after `reach` metres. */
export interface Rain { top: number; age: number; reach: number }
export const dry: Rain = { top: 0, age: 0, reach: 1 };
export const stain = (r: Rain, y: number) => r.age * Math.max(0, Math.min(1, 1 - (r.top - y) / r.reach));

/** An opening in a wall. */
export interface Hole {
  s0: number;
  s1: number;
  y0: number;
  y1: number;
  /** How far behind the wall its window is (a balcony: its back wall). */
  deep: number;
  /** What's in it; null leaves the back open for something else to be drawn there. */
  pic: WindowKind | null;
  /** Rounded at the top, by this much (half its width makes a half circle). */
  rise?: number;
  /** Colour of a moulding round it. */
  trim?: string;
  /** Colour of a sill under it. */
  sill?: string;
  /** Lit after dark? (By chance if left out.) */
  lit?: boolean;
  seed?: number;
}

type SY = [s: number, y: number];

/** The top of an opening from left to right: straight, or an arc of `n` pieces. */
function crown(h: Hole, grow = 0): SY[] {
  const rise = h.rise ?? 0;
  if (!rise) return [[h.s0 - grow, h.y1 + grow], [h.s1 + grow, h.y1 + grow]];
  const mid = (h.s0 + h.s1) / 2, half = (h.s1 - h.s0) / 2 + grow, n = half > 0.9 ? 12 : 8;
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = Math.PI * (1 - i / n);
    return [mid + Math.cos(a) * half, h.y1 - rise + Math.sin(a) * (rise + grow)] as SY;
  });
}

/** The picture in an opening, as many side by side as its shape asks for. */
export function glaze(c: Cell, F: Frame, h: Hole, d: number) {
  if (!h.pic) return;
  const seed = h.seed ?? 0;
  const lit = (i: number) => h.lit ?? (hash(seed, i + 3) & 15) < 5;
  if (h.rise) {
    c.win.poly(F, [[h.s0, h.y0], [h.s1, h.y0], ...crown(h).reverse()], d, '#ffffff', windowUv(h.pic, lit(0)));
    return;
  }
  const w = h.s1 - h.s0, n = Math.max(1, Math.round(w / ((h.y1 - h.y0) * 1.7)));
  for (let i = 0; i < n; i++) c.win.rect(F, h.s0 + (w * i) / n, h.s0 + (w * (i + 1)) / n, h.y0, h.y1, d, '#ffffff', windowUv(h.pic, lit(i)));
}

/**
 * A stretch of wall with openings cut in it (side by side, not above each other): the wall
 * round them, their sides, and the windows set back in them.
 */
export function pierced(c: Cell, F: Frame, s0: number, s1: number, y0: number, y1: number, color: string, holes: Hole[], rain: Rain = dry, d = 0) {
  const age = (y: number) => stain(rain, y);
  const wall = (a: number, b: number, lo: number, hi: number, more = 0) => {
    if (b - a > 0.005 && hi - lo > 0.005) c.bold.quad(F.p(a, lo, d), F.p(b, lo, d), F.p(b, hi, d), F.p(a, hi, d), color, undefined, age(lo), Math.min(1, age(hi) + more));
  };
  const side = shade(color, 0.84), under = shade(color, 0.7);
  let at = s0;
  for (const h of holes.slice().sort((a, b) => a.s0 - b.s0)) {
    wall(at, h.s0, y0, y1);
    at = h.s1;
    wall(h.s0, h.s1, y0, h.y0, h.y0 - y0 > 0.3 ? 0.3 : 0); // dirt runs down from the sill
    const top = crown(h), back = d - h.deep;
    for (let i = 0; i + 1 < top.length; i++) {
      const [sa, ya] = top[i], [sb, yb] = top[i + 1];
      if (h.rise || y1 - ya > 0.005) c.bold.quad(F.p(sa, ya, d), F.p(sb, yb, d), F.p(sb, y1, d), F.p(sa, y1, d), color, undefined, age(ya), age(y1));
      c.bold.quad(F.p(sa, ya, back), F.p(sb, yb, back), F.p(sb, yb, d), F.p(sa, ya, d), under); // its underside
    }
    const yl = top[0][1];
    if (yl - h.y0 > 0.005) {
      c.bold.quad(F.p(h.s0, h.y0, d), F.p(h.s0, h.y0, back), F.p(h.s0, yl, back), F.p(h.s0, yl, d), side);
      c.bold.quad(F.p(h.s1, h.y0, back), F.p(h.s1, h.y0, d), F.p(h.s1, yl, d), F.p(h.s1, yl, back), side);
    }
    if (h.y0 - y0 > 0.005) c.solid.quad(F.p(h.s0, h.y0, d), F.p(h.s1, h.y0, d), F.p(h.s1, h.y0, back), F.p(h.s0, h.y0, back), side, undefined, 0.5, 0.2);
    glaze(c, F, h, back);
    if (h.trim) moulding(c, F, h, d + 0.05, h.trim);
    if (h.sill) c.solid.ledge(F, h.s0 - 0.12, h.s1 + 0.12, h.y0 - 0.09, h.y0, d, d + 0.14, h.sill, 0.3);
  }
  wall(at, s1, y0, y1);
}

/** A raised band round an opening. */
export function moulding(c: Cell, F: Frame, h: Hole, d: number, color: string, w = 0.15) {
  const inner: SY[] = [[h.s0, h.y0], ...crown(h), [h.s1, h.y0]];
  const outer: SY[] = [[h.s0 - w, h.y0], ...crown(h, w), [h.s1 + w, h.y0]];
  c.solid.ring(F, inner, outer, d, color); // the band's face...
  c.solid.ring(F, outer, outer, d, shade(color, 0.7), d - 0.05); // ...and its edge
}

/** A porthole: a deep round opening with a lattice in it, as on SS15's end walls. */
export function porthole(c: Cell, F: Frame, s: number, y: number, r: number, color: string, d = 0) {
  const n = 18;
  const ring = (k: number): SY[] => Array.from({ length: n + 1 }, (_, i) => [s + Math.cos((i / n) * Math.PI * 2) * k, y + Math.sin((i / n) * Math.PI * 2) * k]);
  c.bold.ring(F, ring(r * 1.16), ring(r), d + 0.14, color);
  c.solid.ring(F, ring(r * 1.16).reverse(), ring(r * 1.16).reverse(), d + 0.14, shade(color, 0.7), d);
  c.solid.ring(F, ring(r), ring(r), d + 0.14, shade(color, 0.6), d + 0.02);
  c.win.poly(F, ring(r).slice(0, n), d + 0.025, '#ffffff', windowUv('porthole'));
}

/** A steep strip of tiled roof along the front, down again behind its ridge. */
export function tiledRoof(c: Cell, F: Frame, s0: number, s1: number, y: number, d: number, rise: number, run: number, color: string, back = run) {
  const t = of('tile', color);
  c.bold.slope(F, s0, s1, y, d, y + rise, d - run, t);
  c.bold.quad(F.p(s0, y - 0.1, d - 0.02), F.p(s1, y - 0.1, d - 0.02), F.p(s1, y, d), F.p(s0, y, d), shade(color, 0.5)); // the eaves' edge
  c.bold.quad(F.p(s0, y - 0.1, d - 0.5), F.p(s1, y - 0.1, d - 0.5), F.p(s1, y - 0.1, d - 0.02), F.p(s0, y - 0.1, d - 0.02), '#8d8880');
  if (back) c.bold.quad(F.p(s1, y + 0.1, d - run - back), F.p(s0, y + 0.1, d - run - back), F.p(s0, y + rise, d - run), F.p(s1, y + rise, d - run), t);
  c.solid.box(F, s0, s1, y + rise - 0.05, y + rise + 0.09, d - run - 0.13, d - run + 0.13, shade(color, 0.72)); // ridge tiles
}

/** The outline (d, y) of a fin that follows a roof like that, `over` above it. */
export function roofFin(y: number, d: number, rise: number, run: number, over: number, foot: number, out: number, back = run): [number, number][] {
  return [[d - 0.6, foot], [d + out, foot], [d + out, y + over], [d - run, y + rise + over], [d - run - back, y + 0.1 + over]];
}

/** A little gable standing on a tiled slope: a picture in front, its own roof running back into the slope. */
export function dormer(c: Cell, F: Frame, mid: number, half: number, slope: { y: number; d: number; rise: number; run: number }, up: number, height: number, color: string) {
  const at = (y: number) => slope.d - ((y - slope.y) / slope.rise) * slope.run; // where the slope is, at height y
  const y0 = slope.y + up, y1 = y0 + height, d = at(y0) + 0.05, out = d + 0.28;
  c.win.poly(F, [[mid - half, y0], [mid + half, y0], [mid, y1]], d, '#ffffff', windowUv('dormer'));
  const t = of('tile', color), e = 0.24, back = at(y1 + 0.12);
  const top = F.p(mid, y1 + 0.12, out), ridge = F.p(mid, y1 + 0.12, back);
  const l = F.p(mid - half - e, y0 - 0.08, out), lb = F.p(mid - half - e, y0 - 0.08, at(y0 - 0.08)), r = F.p(mid + half + e, y0 - 0.08, out), rb = F.p(mid + half + e, y0 - 0.08, at(y0 - 0.08));
  c.bold.quad(lb, l, top, ridge, t);
  c.bold.quad(r, rb, ridge, top, t);
  // barge boards along its two edges
  const w = 0.15, dark = shade(color, 0.5);
  c.solid.quad(F.p(mid - half - e, y0 - 0.08 - w, out), F.p(mid, y1 + 0.12 - w, out), top, l, dark);
  c.solid.quad(F.p(mid, y1 + 0.12 - w, out), F.p(mid + half + e, y0 - 0.08 - w, out), r, top, dark);
}

/** The low wall round a flat roof: its top and its inner side (the outer side is the front wall itself). */
export function parapet(c: Cell, F: Frame, s0: number, s1: number, H: number, y: number, color: string, age = 0.8, d = 0, thick = 0.2) {
  c.bold.quad(F.p(s0, y, d), F.p(s1, y, d), F.p(s1, y, d - thick), F.p(s0, y, d - thick), color, undefined, age, age);
  c.bold.quad(F.p(s1, H, d - thick), F.p(s0, H, d - thick), F.p(s0, y, d - thick), F.p(s1, y, d - thick), shade(color, 0.92), undefined, 0.3, age);
}

/** A pipe balustrade: three rails and their posts. */
export function rail(c: Cell, F: Frame, s0: number, s1: number, y: number, h: number, d: number, color: string) {
  for (let i = 0; i < 3; i++) c.solid.ledge(F, s0, s1, y + (h * (i + 1)) / 3 - 0.045, y + (h * (i + 1)) / 3, d - 0.045, d, color);
  const n = Math.max(1, Math.round((s1 - s0) / 1.5));
  for (let i = 0; i <= n; i++) { const s = s0 + ((s1 - s0 - 0.05) * i) / n; c.solid.rect(F, s, s + 0.05, y, y + h, d, color); }
}

/** An air-conditioner's condenser on its bracket. */
export function condenser(c: Cell, F: Frame, s: number, y: number, d = 0) {
  c.solid.box(F, s, s + 0.8, y, y + 0.55, d, d + 0.32, '#cfcec7', 0.25);
  c.win.rect(F, s + 0.02, s + 0.78, y + 0.02, y + 0.53, d + 0.325, '#ffffff', windowUv('ac'));
  c.solid.ledge(F, s + 0.05, s + 0.75, y - 0.07, y - 0.01, d, d + 0.36, '#4b4e52');
}

/** Condensers side by side on one long bracket. */
export function condensers(c: Cell, F: Frame, s: number, y: number, n: number, d = 0) {
  for (let i = 0; i < n; i++) condenser(c, F, s + i * 0.9, y, d);
}

/** A rainwater pipe down the wall. */
export function pipe(c: Cell, F: Frame, s: number, y0: number, y1: number, color: string, d = 0) {
  c.solid.quad(F.p(s, y0, d + 0.12), F.p(s + 0.11, y0, d + 0.12), F.p(s + 0.11, y1, d + 0.12), F.p(s, y1, d + 0.12), color);
  c.solid.quad(F.p(s, y0, d), F.p(s, y0, d + 0.12), F.p(s, y1, d + 0.12), F.p(s, y1, d), shade(color, 0.7));
  c.solid.quad(F.p(s + 0.11, y0, d + 0.12), F.p(s + 0.11, y0, d), F.p(s + 0.11, y1, d), F.p(s + 0.11, y1, d + 0.12), shade(color, 0.7));
}

/** A sloping hood over a window: seen from above and from below. */
export function hood(c: Cell, F: Frame, s0: number, s1: number, ya: number, out: number, yb: number, color: string, d = 0) {
  c.bold.slope(F, s0, s1, ya, d + out, yb, d + 0.02, color);
  c.bold.quad(F.p(s1, ya - 0.05, d + out), F.p(s0, ya - 0.05, d + out), F.p(s0, yb - 0.05, d + 0.02), F.p(s1, yb - 0.05, d + 0.02), shade(color, 0.6));
  c.solid.rect(F, s0, s1, ya - 0.05, ya, d + out, shade(color, 0.8));
}

/** A barrel roof across a stretch of wall, its curve to the street, from depth d0 to d1; `face` fills the arch under it. */
export function barrel(c: Cell, F: Frame, s0: number, s1: number, y: number, rise: number, d0: number, d1: number, color: string, face?: string) {
  const n = 8, m = (s0 + s1) / 2, r = (s1 - s0) / 2, metal = of('metal', color), under = shade(color, 0.6);
  for (let k = 0; k < n; k++) {
    const a = Math.PI * (1 - k / n), b = Math.PI * (1 - (k + 1) / n);
    const sa = m + Math.cos(a) * r, sb = m + Math.cos(b) * r, ya = y + Math.sin(a) * rise, yb = y + Math.sin(b) * rise;
    c.bold.quad(F.p(sa, ya, d1), F.p(sb, yb, d1), F.p(sb, yb, d0), F.p(sa, ya, d0), metal);
    c.bold.quad(F.p(sa, ya - 0.16, d0), F.p(sb, yb - 0.16, d0), F.p(sb, yb - 0.16, d1), F.p(sa, ya - 0.16, d1), under);
    c.bold.quad(F.p(sa, ya - 0.16, d1), F.p(sb, yb - 0.16, d1), F.p(sb, yb, d1), F.p(sa, ya, d1), shade(color, 0.75));
    if (face) c.bold.quad(F.p(sa, y - 0.02, d1 - 0.5), F.p(sb, y - 0.02, d1 - 0.5), F.p(sb, yb - 0.1, d1 - 0.5), F.p(sa, ya - 0.1, d1 - 0.5), face);
  }
}

/** A canvas awning in two colours of stripe. */
export function awning(c: Cell, F: Frame, s0: number, s1: number, y: number, out: number, tones: readonly [string, string], d = 0) {
  const n = Math.max(2, Math.round((s1 - s0) / 0.6));
  for (let i = 0; i < n; i++) {
    const a = s0 + ((s1 - s0) * i) / n, b = s0 + ((s1 - s0) * (i + 1)) / n, t = tones[i % 2];
    c.bold.slope(F, a, b, y - 0.5, d + out, y, d + 0.03, t);
    c.solid.rect(F, a, b, y - 0.68, y - 0.5, d + out, t);
  }
}
