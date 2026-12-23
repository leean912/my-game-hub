import { windowUv, type WindowKind } from './facadeArt.ts';
import { FacadeKit, Frame, type Cell } from './facadeKit.ts';
import { condenser, hash, pick } from './facadeParts.ts';
import type { V2 } from './mapData.ts';
import type { SignSpec } from './shopSigns.ts';
import { of, shade } from './surface.ts';

// What the buildings that aren't rows of shop lots are put together from: walls by the
// footprint, towers set back in it, rows of windows, canopies, blades, big roofs.

/** A board the landmark wants on one of its walls. */
export interface LandmarkSign { at: [number, number, number]; w: number; h: number; face: [number, number]; sign: SignSpec }

/** A building to draw: its footprint and where to put what's drawn. */
export interface Site {
  kit: FacadeKit;
  pts: V2[];
  seed: number;
  /** Its walls, facing out. */
  faces: Frame[];
  /** Its own name boards, to be filled in. */
  signs: LandmarkSign[];
  /** The meshes to put a wall's details in. */
  cell(F: Frame): Cell;
  /** Walls from y0 to y1 round an outline, stained from the top by `age`, and a roof on them. */
  body(P: V2[], y0: number, y1: number, color: string, age?: number, roof?: string): void;
}
export type Landmarks = Record<string, (site: Site) => void>;

/** Twice the signed area: which way round the footprint goes. */
function turn(pts: V2[]) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a;
}

/** Every wall of a footprint, facing out. */
export function walls(pts: V2[], min = 1.5) {
  const k = turn(pts) > 0 ? 1 : -1;
  const out: Frame[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const ex = b[0] - a[0], ez = b[1] - a[1], len = Math.hypot(ex, ez);
    if (len >= min) out.push(new Frame((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (k * ez) / len, (-k * ex) / len, len));
  }
  return out;
}

/** The footprint's own axes: along its longest wall and across it, and how far it reaches both ways. */
export function axes(pts: V2[]) {
  let ux = 1, uz = 0, best = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > best) { best = l; ux = (b[0] - a[0]) / l; uz = (b[1] - a[1]) / l; }
  }
  const us = pts.map(([x, z]) => x * ux + z * uz), vs = pts.map(([x, z]) => -x * uz + z * ux);
  return { ux, uz, u0: Math.min(...us), u1: Math.max(...us), v0: Math.min(...vs), v1: Math.max(...vs) };
}

/** A rectangle `k` of the footprint's size, lined up with its longest wall. */
export function inset(pts: V2[], k: number, shift = 0): V2[] {
  const { ux, uz, u0, u1, v0, v1 } = axes(pts);
  const u = (u0 + u1) / 2 + shift * (u1 - u0), v = (v0 + v1) / 2, hu = ((u1 - u0) / 2) * k, hv = ((v1 - v0) / 2) * k;
  return ([[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]] as const).map(([a, b]) => [ux * (u + a) - uz * (v + b), uz * (u + a) + ux * (v + b)] as V2);
}

export const round = (cx: number, cz: number, r: number, n = 16) => Array.from({ length: n }, (_, i) => [cx + Math.cos((i / n) * Math.PI * 2) * r, cz + Math.sin((i / n) * Math.PI * 2) * r] as V2);

/** Rows of windows up a wall: one picture per bay per storey, a slab line between storeys. */
export function glazing(c: Cell, F: Frame, y0: number, y1: number, storey: number, bay: number, kind: WindowKind, slab: string | null, seed: number, gap = 0.12, sill = 0.55) {
  const n = Math.max(1, Math.round(F.len / bay)), w = F.len / n;
  const rows = Math.max(1, Math.round((y1 - y0) / storey)), h = (y1 - y0) / rows;
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < n; i++) {
      const lit = (hash(seed, r * 97 + i) & 15) < 5;
      c.win.rect(F, i * w + gap, (i + 1) * w - gap, y0 + r * h + sill, y0 + (r + 1) * h - 0.22, 0.05, '#ffffff', windowUv(kind, lit));
    }
    if (slab) c.solid.ledge(F, 0, F.len, y0 + r * h - 0.05, y0 + r * h + 0.2, 0, 0.18, slab, 0.4);
  }
}

/** A glass canopy on thin ties over the pavement, well above the cars. */
export function canopy(c: Cell, F: Frame, y: number, out = 1.15, kind: WindowKind = 'curtain') {
  const n = Math.max(1, Math.round(F.len / 2.2)), w = F.len / n;
  for (let i = 0; i < n; i++) {
    const a = F.p(i * w + 0.05, y, out), b = F.p((i + 1) * w - 0.05, y, out), e = F.p((i + 1) * w - 0.05, y + 0.35, 0.05), g = F.p(i * w + 0.05, y + 0.35, 0.05);
    c.win.quad(a, b, e, g, '#ffffff', windowUv(kind));
    c.win.quad(b, a, g, e, '#c4d2d0', windowUv(kind)); // and from below
    c.solid.box(F, i * w - 0.03, i * w + 0.03, y - 0.03, y + 0.05, 0, out + 0.03, '#4a4f55');
    if (i % 2 === 0) c.solid.quad(F.p(i * w - 0.02, y, out), F.p(i * w + 0.02, y, out), F.p(i * w + 0.02, y + 2, 0.02), F.p(i * w - 0.02, y + 2, 0.02), '#4a4f55'); // tie rod
  }
  c.solid.ledge(F, 0, F.len, y - 0.06, y + 0.02, out - 0.03, out + 0.03, '#4a4f55');
}

/** Balconies and windows of a block of flats; older ones with hooded windows and a band of paint to each floor. */
export function flats(kit: FacadeKit, F: Frame, y0: number, y1: number, seed: number) {
  const [x, , z] = F.p(F.len / 2, 0, 0), m = kit.at(x, z);
  const n = Math.max(1, Math.round(F.len / 3.4)), w = F.len / n, old = y1 < 20;
  const rows = Math.max(1, Math.floor((y1 - y0) / 3.05));
  for (let r = 0; r < rows; r++) {
    const y = y0 + r * 3.05;
    if (old && r) m.solid.rect(F, 0, F.len, y - 0.42, y + 0.28, 0.015, 'plaster#c9b89a');
    for (let i = 0; i < n; i++) {
      const s = i * w;
      if (!old && (i + seed) % 2 === 0) {
        // a balcony: slab, solid upstand, the sliding door behind
        m.win.rect(F, s + 0.35, s + w - 0.35, y + 0.15, y + 2.45, 0.04, '#ffffff', windowUv('balcony', (hash(seed, r * 31 + i) & 7) < 2));
        m.bold.box(F, s + 0.18, s + w - 0.18, y + 0.02, y + 0.16, 0, 0.72, '#e9e7e1');
        m.solid.box(F, s + 0.18, s + w - 0.18, y + 0.16, y + 1.05, 0.64, 0.72, '#d6d3cb', 0.4);
      } else {
        const a = s + (old ? w / 2 - 0.75 : 0.7), b = s + (old ? w / 2 + 0.75 : w - 0.7);
        m.win.rect(F, a, b, y + 0.95, y + 2.25, 0.04, '#ffffff', windowUv(old ? 'grill' : 'casement', (hash(seed, r * 31 + i) & 15) < 5));
        if (old) m.bold.slope(F, a - 0.12, b + 0.12, y + 2.22, 0.5, y + 2.42, 0.02, '#8f8a80');
        if ((hash(seed, r + i * 13) & 7) === 1) condenser(m, F, s + 0.2, y + 0.3);
      }
    }
  }
}

/** Big signboard on the longest wall that looks roughly toward `toward`. */
export function boardOn(pts: V2[], toward: [number, number], y: number, w: number, h: number, sign: SignSpec, out = 0.35): LandmarkSign {
  const score = (F: Frame) => F.len * (0.2 + Math.max(0, F.ox * toward[0] + F.oz * toward[1]));
  const F = walls(pts, 6).sort((a, b) => score(b) - score(a))[0];
  return { at: F.p(F.len / 2, y, out), w: Math.min(w, F.len - 0.6), h, face: [F.ox, F.oz], sign };
}

/** Upright blades on a wall, their heights and colours mixed up. */
export function blades(c: Cell, F: Frame, step: number, y0: number, y1: number, d0: number, d1: number, colors: string[], seed: number, ragged = 0.5) {
  for (let s = step / 2, i = 0; s < F.len - 0.1; s += step, i++) {
    const h = hash(seed, i), span = y1 - y0, a = y0 + ((h % 5) / 5) * span * ragged * 0.5, b = y1 - (((h >>> 4) % 5) / 5) * span * ragged * 0.5;
    c.solid.box(F, s - 0.08, s + 0.08, a, b, d0, d1, pick(colors, h >>> 8));
  }
}

/** A big roof sloping up from every side of a footprint's rectangle to a ridge, with a vent along the ridge. */
export function hipped(kit: FacadeKit, pts: V2[], y0: number, slope: number, color: string) {
  const [a, b, c, d] = inset(pts, 1.02);
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]), across = Math.hypot(d[0] - a[0], d[1] - a[1]);
  const y1 = y0 + Math.min(8, across * slope), t = Math.min(0.42, across / 2 / long);
  const P = (p: V2, y: number): [number, number, number] => [p[0], y, p[1]];
  const between = (p: V2, q: V2, k: number): V2 => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k];
  const l = between(a, d, 0.5), r = between(b, c, 0.5), e0 = between(l, r, t), e1 = between(l, r, 1 - t);
  const m = kit.at((l[0] + r[0]) / 2, (l[1] + r[1]) / 2), tile = of('tile', color), under = shade(color, 0.45);
  const both = (p: V2, q: V2, s: V2, u: V2) => { m.bold.quad(P(p, y0), P(q, y0), P(s, y1), P(u, y1), tile); m.bold.quad(P(q, y0), P(p, y0), P(u, y1), P(s, y1), under); };
  both(b, a, e0, e1); both(d, c, e1, e0);
  for (const [p, q, e] of [[a, d, e0], [c, b, e1]] as const) { m.bold.tri(P(p, y0), P(q, y0), P(e, y1), tile); m.bold.tri(P(q, y0), P(p, y0), P(e, y1), under); }
  const yaw = Math.atan2(e1[0] - e0[0], e1[1] - e0[1]);
  m.bold.block((e0[0] + e1[0]) / 2, y1 + 0.3, (e0[1] + e1[1]) / 2, 2.2, 0.7, long * (1 - 2 * t) * 0.9, tile, yaw);
}
