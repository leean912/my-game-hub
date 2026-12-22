// Packs the vehicle models into one small file the game loads at the start:
//
//   public/models/vehicles.bin        the geometry (positions to the millimetre, a colour per triangle)
//   src/vehicle/vehicles.json         what's where in it, and each model's colours, size and lamps
//
// Run from rempit-run/:  node scripts/pack-vehicles.ts
//
// They're the Polyfork models (https://polyfork.dev, CC BY 4.0, see the README's credits) the other
// two games already use, so everything it reads is in this repo:
// - Parking Rush's 19, from its own pack (sized, lamps cut out, wheels kept apart: see
//   ../sri-petaling-parking/scripts/pack-vehicles.ts);
// - the fuel tanker and the express coach, from Racing Fun Run's GLBs (GLBS below), given the
//   same treatment here.
//
// On top of that this one:
// - takes the side mirrors off the body into parts of their own, because in this game they get
//   knocked off (MIRRORS says where they are on each model), and notes where each one is;
// - makes every body exactly as wide as the game's collider for it (Parking Rush measures some lorries with
//   their mirrors, which leaves them narrower than what you'd bump into);
// - notes which colours are glass, so the windows can shine;
// - sets the indicators and reversing lamps that aren't the model's own into its lamp clusters, flush
//   with the lens (Parking Rush's are small boxes on the corners, which show from a bike this close),
//   and turns any headlights at the back (the small lorry's reversing lamps) into what they are;
// - notes what each model looks like from far off: a few boxes, each side in the colour the model shows
//   there and with as much glass, so nothing changes colour when a vehicle comes near enough for its model.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { ALL_TYPES, CLEARANCE, type CarType } from '../src/vehicle/carTypes.ts';
import { hex6, readGlb, type GlbTri } from './glb.ts';

type V3 = [number, number, number];
interface Tri { p: number[]; c: number }
interface Part { name: string; at?: V3; front?: boolean; tris: Tri[] }
interface Meta {
  name: string; slug: string;
  size: number[]; bodyW: number; wheelR: number;
  spots: { head: number[][]; tail: number[][] };
  /** sRGB hex colours repainted per vehicle; a second zone (`extra`) in one of extraColors. */
  paint: number[]; extra: number[]; extraColors?: number[];
}
interface Model extends Meta { key: string; parts: Part[] }

const PARKING = '../sri-petaling-parking/';
const RACING = '../racing-fun-run/public/models/';

// ---------------------------------------------------------------- where the mirrors are, and the glass

/** A box around the left mirror and its arm: [x from, y from, y to, z from, z to] (m). The right one is the same, mirrored, unless given. */
type Region = [number, number, number, number, number];
const MIRRORS: Record<string, { l: Region; r?: Region }> = {
  kompak: { l: [0.62, 0.9, 1.06, 0.38, 0.56] },
  hatch: { l: [0.78, 0.92, 1.06, 0.4, 0.57] },
  sedan: { l: [0.79, 0.84, 1.0, 0.61, 0.78] },
  mpv: { l: [0.76, 1.05, 1.28, 1.34, 1.47] },
  suv: { l: [0.8, 1.2, 1.47, 0.67, 0.91] },
  alphard: { l: [0.83, 1.04, 1.25, 0.91, 1.07] },
  taxi: { l: [0.76, 0.91, 1.04, 0.87, 1.09] },
  pickup: { l: [0.81, 1.07, 1.41, 1.08, 1.28] },
  keivan: { l: [0.67, 1.23, 1.5, 1.18, 1.38] },
  van: { l: [0.9, 1.2, 1.52, 1.6, 1.83] },
  lorry: { l: [0.83, 1.1, 1.98, 2.5, 2.76] },
  'lorry-alu': { l: [0.83, 1.33, 1.87, 2.75, 3.02] },
  garbage: { l: [0.88, 1.15, 2.13, 2.94, 3.25] },
  'lorry-big': { l: [0.94, 1.6, 2.5, 3.5, 3.7] },
  mixer: { l: [0.99, 2.1, 3.02, 3.76, 3.995] },
  container: { l: [1.05, 2.04, 2.8, 7.57, 7.8] },
  bus: { l: [0.98, 1.95, 2.46, 4.99, 5.53], r: [1.1, 1.95, 2.46, 4.92, 5.12] },
  tanker: { l: [1.16, 1.5, 3.1, 4.3, 5.3] },
  coach: { l: [1.1, 1.6, 3.0, 5.4, 6.2] },
};

/** Which of each model's colours are its windows. */
const GLASS: Record<string, string[]> = {
  kompak: ['#2f3f52'], hatch: ['#524f4c'], sedan: ['#524f4c'], mpv: ['#2e3338'], suv: ['#8fbfd9'], alphard: ['#555f64'],
  taxi: ['#4e5459'], pickup: ['#8fbfd9'], keivan: ['#2e3134'], van: ['#788c8e'], lorry: ['#6f8fa0'], 'lorry-alu': ['#555f64'],
  garbage: ['#3c4854'], 'lorry-big': ['#788c8e'], mixer: ['#262b2f'], container: ['#788c8e'], bus: ['#555f64'],
  tanker: ['#3a4d6b'], coach: ['#788c8e'],
};

// ---------------------------------------------------------------- Parking Rush's pack

function parkingModels(): Model[] {
  const json = JSON.parse(readFileSync(PARKING + 'src/vehicle/vehicles.json', 'utf8'));
  const f = readFileSync(PARKING + 'public/models/vehicles.bin');
  if (f.byteLength !== json.bytes) throw new Error('Parking Rush\'s vehicles.bin and vehicles.json don\'t match');
  const buf = f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer;
  const hex = (s: string) => parseInt(s.slice(1), 16);
  return Object.entries(json.models as Record<string, any>).map(([key, m]) => {
    const palette = (m.palette as string[]).map(hex);
    const parts: Part[] = m.parts.map((p: any) => {
      const v = new Int16Array(buf, p.v, p.nv * 3), idx = new Uint16Array(buf, p.i, p.ni);
      const c = p.c === undefined ? null : new Uint8Array(buf, p.c, p.ni / 3);
      const tris: Tri[] = [];
      for (let t = 0; t < p.ni; t += 3) {
        const q: number[] = [];
        for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) q.push(v[idx[t + k] * 3 + a] / 1000);
        tris.push({ p: q, c: c ? palette[c[t / 3]] : -1 });
      }
      return { name: p.name, at: p.at, front: p.front, tris };
    });
    const pick = (list?: number[]) => (list ?? []).map((i) => palette[i]);
    return { key, name: m.name, slug: m.slug, size: m.size, bodyW: m.bodyW, wheelR: m.wheelR, spots: m.spots, paint: pick(m.paint), extra: pick(m.extra), extraColors: m.extraColors, parts };
  });
}

// ---------------------------------------------------------------- the GLBs from Racing Fun Run

interface GlbDef {
  key: string;
  file: string;
  slug: string;
  name: string;
  /** Size in the game (m): scaled to the length, then squeezed or widened to the width (without the mirrors). */
  length: number;
  width: number;
  paint: string[];
  head: string[];
  tail: string[];
}

const GLBS: GlbDef[] = [
  { key: 'tanker', file: 'tanker', slug: 'aviation-fuel-tanker-truck-37ed29', name: 'Aviation Fuel Tanker Truck', length: 10.5, width: 2.45, paint: [], head: ['#eeeded'], tail: ['#ae6051'] },
  // The express coach: the livery band in the bus company's colour, the rest white.
  { key: 'coach', file: 'bus', slug: 'single-deck-city-bus-397d79', name: 'Single-Deck City Bus', length: 12, width: 2.5, paint: ['#d3a543'], head: ['#f8f3ec'], tail: ['#9f553e'] },
];

/** Close enough to one of these colours (the GLBs store them in linear float, so allow a little). */
const isOne = (c: number, list: string[]) => list.some((h) => {
  const x = parseInt(h.slice(1), 16);
  return Math.abs(((c >> 16) & 255) - ((x >> 16) & 255)) <= 2 && Math.abs(((c >> 8) & 255) - ((x >> 8) & 255)) <= 2 && Math.abs((c & 255) - (x & 255)) <= 2;
});

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const cx = (t: Tri) => (t.p[0] + t.p[3] + t.p[6]) / 3;
function bounds(tris: Tri[]) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const t of tris) for (let k = 0; k < 9; k++) { b[k % 3] = Math.min(b[k % 3], t.p[k]); b[3 + (k % 3)] = Math.max(b[3 + (k % 3)], t.p[k]); }
  return b;
}

/** A box (centre, size) as 12 triangles of one colour. */
function box(x: number, y: number, z: number, sx: number, sy: number, sz: number, c: number): Tri[] {
  const x0 = x - sx / 2, x1 = x + sx / 2, y0 = y - sy / 2, y1 = y + sy / 2, z0 = z - sz / 2, z1 = z + sz / 2;
  const q = (a: V3, b: V3, d: V3, e: V3): Tri[] => [{ p: [...a, ...b, ...d], c }, { p: [...a, ...d, ...e], c }];
  return [
    ...q([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]),
    ...q([x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0]),
    ...q([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]),
    ...q([x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]),
    ...q([x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [x0, y0, z1]),
    ...q([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]),
  ];
}

/** A stand-in for a lamp the model hasn't got (12 triangles in one little box): setLamps puts a proper one there. */
const standIn = (side: number, front: boolean) => box(side, 0.8, front ? 1 : -1, 0.1, 0.08, 0.04, 0xc98a1c);

function fromGlb(def: GlbDef): Model {
  const { tris: raw, nodes } = readGlb(`${RACING}${def.file}.glb`);
  const wheelOf = (t: GlbTri) => t.path.filter((p) => /^wheel-/.test(p)).at(-1) ?? null;
  // Fit: scaled to the game's length, centred, on the ground; then the body to its width (measured below the mirrors).
  const all = bounds(raw.map((t) => ({ p: t.p, c: 0 })));
  const S = def.length / (all[5] - all[2]);
  const ox = (all[0] + all[3]) / 2, oy = all[1], oz = (all[2] + all[5]) / 2;
  let w = 0;
  for (const t of raw) if (!wheelOf(t) && [1, 4, 7].every((k) => t.p[k] - oy < 0.45 * (all[4] - oy))) for (let k = 0; k < 9; k += 3) w = Math.max(w, Math.abs(t.p[k] - ox));
  const SX = def.width / (2 * w);
  const fit = (v: number, k: number) => (k % 3 === 0 ? (v - ox) * SX : k % 3 === 1 ? (v - oy) * S : (v - oz) * S);

  const wheels = new Map<string, Tri[]>();
  const body: Tri[] = [], head: Tri[] = [], tail: Tri[] = [], rev: Tri[] = [];
  for (const t of raw) {
    const tri: Tri = { p: t.p.map(fit), c: t.color };
    const wheel = wheelOf(t);
    if (wheel) { if (!wheels.has(wheel)) wheels.set(wheel, []); wheels.get(wheel)!.push(tri); }
    else (isOne(tri.c, def.head) ? head : isOne(tri.c, def.tail) ? tail : body).push(tri);
  }
  const ind = (side: number) => [...standIn(side, true), ...standIn(side, false)];
  for (const side of [1, -1]) rev.push(...standIn(side, false));
  const parts: Part[] = [
    { name: 'body', tris: body }, { name: 'head', tris: head }, { name: 'tail', tris: tail },
    { name: 'rev', tris: rev }, { name: 'indL', tris: ind(1) }, { name: 'indR', tris: ind(-1) },
  ];
  for (const [name, tris] of wheels) {
    const n = nodes.find((x) => x.name === name)!.at;
    const at: V3 = [fit(n.x, 0), fit(n.y, 1), fit(n.z, 2)];
    parts.push({ name: 'wheel', at, front: at[2] > 0, tris: tris.map((t) => ({ p: t.p.map((v, k) => v - at[k % 3]), c: t.c })) });
  }
  const b = bounds(body), zs = bounds(raw.map((t) => ({ p: t.p.map(fit), c: 0 })));
  return {
    key: def.key, name: def.name, slug: def.slug, parts,
    size: [r3(b[3] - b[0]), r3(zs[4] - zs[1]), r3(zs[5] - zs[2])],
    bodyW: r3(2 * Math.min(b[3], -b[0])),
    wheelR: r3(Math.max(...parts.filter((p) => p.name === 'wheel').map((p) => p.at![1]))),
    spots: { head: [], tail: [] }, // (below)
    paint: [...new Set(body.map((t) => t.c))].filter((c) => isOne(c, def.paint)), extra: [],
  };
}

// ---------------------------------------------------------------- taking the mirrors off

/** The body's connected pieces (by shared corners, to the millimetre). */
function pieces(tris: Tri[]): Tri[][] {
  const ids = new Map<string, number>(), par: number[] = [];
  const find = (i: number) => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  const corner = (t: Tri, k: number) => {
    const s = `${Math.round(t.p[k * 3] * 1000)},${Math.round(t.p[k * 3 + 1] * 1000)},${Math.round(t.p[k * 3 + 2] * 1000)}`;
    let i = ids.get(s);
    if (i === undefined) { i = par.length; ids.set(s, i); par.push(i); }
    return i;
  };
  const first = tris.map((t) => {
    const a = corner(t, 0), b = corner(t, 1), c = corner(t, 2);
    par[find(a)] = find(b);
    par[find(b)] = find(c);
    return a;
  });
  const out = new Map<number, Tri[]>();
  tris.forEach((t, i) => { const r = find(first[i]); if (!out.has(r)) out.set(r, []); out.get(r)!.push(t); });
  return [...out.values()];
}

const area = (t: Tri) => {
  const [ux, uy, uz, vx, vy, vz] = [3, 4, 5, 6, 7, 8].map((k) => t.p[k] - t.p[k % 3]);
  return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
};
const areaOf = (tris: Tri[]) => tris.reduce((a, t) => a + area(t), 0);
/** The biggest lens on one side: a van's tall cluster, not the brake light up on its roof. */
const mainLens = (lamps: Tri[], side: number) =>
  pieces(lamps).map((p) => p.filter((t) => cx(t) * side > 0)).reduce((a, b) => (areaOf(b) > areaOf(a) ? b : a));

/** How far along the car a lens is at (x, y), looking straight at that end of it; null if it isn't there. */
function lensZ(lens: Tri[], x: number, y: number, front: boolean): number | null {
  let z: number | null = null;
  for (const { p: [ax, ay, az, bx, by, bz, qx, qy, qz] } of lens) {
    const d = (by - qy) * (ax - qx) + (qx - bx) * (ay - qy);
    if (Math.abs(d) < 1e-9) continue;
    const a = ((by - qy) * (x - qx) + (qx - bx) * (y - qy)) / d, b = ((qy - ay) * (x - qx) + (ax - qx) * (y - qy)) / d, c = 1 - a - b;
    if (Math.min(a, b, c) < -1e-6) continue;
    const at = a * az + b * bz + c * qz;
    if (z === null || (front ? at > z : at < z)) z = at;
  }
  return z;
}

/** Where the lamps glow from: the middle of the main lens on each side, on its surface (many wrap round the corner). A motorbike's are in the middle. */
function lampSpots(m: Model): Model['spots'] {
  const spots = (name: string, front: boolean, was: number[][]) => (was.length === 1 ? was : [1, -1].map((side) => {
    const lens = mainLens(m.parts.find((p) => p.name === name)!.tris, side), all = areaOf(lens);
    const [x, y, z] = [0, 1, 2].map((k) => lens.reduce((a, t) => a + (area(t) * (t.p[k] + t.p[k + 3] + t.p[k + 6])) / 3, 0) / all);
    return [r3(x), r3(y), r3(lensZ(lens, x, y, front) ?? z)];
  }));
  return { head: spots('head', true, m.spots.head), tail: spots('tail', false, m.spots.tail) };
}

/**
 * A lamp set into another's lens: a patch at its outer or inner end, low down, that follows the lens's
 * surface a few millimetres proud of it. `w`, `h`: how much of the lens it takes (less if it doesn't fit).
 */
function inset(lens: Tri[], side: number, front: boolean, outer: boolean, w: number, h: number): Tri[] {
  const b = bounds(lens), W = b[3] - b[0], H = b[4] - b[1], N = 36, face = front ? 1 : -1;
  /** How far out the lens's surface is at x, y (null: not on it). */
  const surface = (x: number, y: number) => {
    let z: number | null = null;
    for (const { p } of lens) {
      const d = (p[4] - p[7]) * (p[0] - p[6]) + (p[6] - p[3]) * (p[1] - p[7]);
      if (Math.abs(d) < 1e-9) continue;
      const i = ((p[4] - p[7]) * (x - p[6]) + (p[6] - p[3]) * (y - p[7])) / d, j = ((p[7] - p[1]) * (x - p[6]) + (p[0] - p[6]) * (y - p[7])) / d;
      if (i < -1e-6 || j < -1e-6 || i + j > 1 + 1e-6) continue;
      const q = i * p[2] + j * p[5] + (1 - i - j) * p[8];
      if (z === null || q * face > z * face) z = q;
    }
    return z;
  };
  const grid = Array.from({ length: N + 1 }, (_, j) => Array.from({ length: N + 1 }, (_, i) => surface(b[0] + (W * i) / N, b[1] + (H * j) / N)));
  const fromLeft = (side > 0) !== outer; // (which end of the lens to start looking from)
  for (const k of [1, 0.85, 0.7, 0.55, 0.42, 0.3]) {
    const nw = Math.max(2, Math.round(N * w * k)), nh = Math.max(2, Math.round(N * h * k));
    for (let a = 0; a <= N - nw; a++) {
      const i0 = fromLeft ? a : N - nw - a;
      for (let j0 = 1; j0 <= (N - nh) * 0.7; j0++) {
        const cells: number[] = [];
        let ok = true;
        for (let j = j0; ok && j <= j0 + nh; j++) for (let i = i0; ok && i <= i0 + nw; i++) { const z = grid[j][i]; if (z === null) ok = false; else cells.push(z); }
        // (On the part that faces you, not where the lens wraps round the corner.)
        if (!ok || Math.max(...cells) - Math.min(...cells) > 0.7 * ((W * nw) / N)) continue;
        const nx = 3, ny = 2, out: Tri[] = [];
        const at = (u: number, v: number) => { const x = b[0] + (W * (i0 + (nw * u) / nx)) / N, y = b[1] + (H * (j0 + (nh * v) / ny)) / N; return [x, y, surface(x, y)! + face * 0.006]; };
        for (let u = 0; u < nx; u++) for (let v = 0; v < ny; v++) {
          const q = [at(u, v), at(u + 1, v), at(u + 1, v + 1), at(u, v + 1)];
          if (!front) q.reverse();
          out.push({ p: [...q[0], ...q[1], ...q[2]], c: -1 }, { p: [...q[0], ...q[2], ...q[3]], c: -1 });
        }
        return out;
      }
    }
  }
  throw new Error('no room for a lamp in this lens');
}

/** Swap every made-up indicator and reversing lamp (one little box each) for one set into the main lens at that corner. */
function setLamps(m: Model) {
  const lamps = (name: string) => m.parts.find((p) => p.name === name)!.tris;
  for (const [name, w, h, outer] of [['indL', 0.34, 0.36, true], ['indR', 0.34, 0.36, true], ['rev', 0.26, 0.3, false]] as const) {
    const part = m.parts.find((p) => p.name === name);
    if (!part || m.spots.head.length === 1) continue;
    const keep: Tri[] = [];
    for (const front of [true, false]) for (const side of [1, -1]) {
      const mine = part.tris.filter((t) => cx(t) * side > 0 && t.p[2] > 0 === front), b = bounds(mine);
      if (!mine.length) continue;
      const boxy = mine.length === 12 && b[3] - b[0] < 0.13 && b[5] - b[2] < 0.05;
      keep.push(...(boxy ? inset(mainLens(lamps(front ? 'head' : 'tail'), side), side, front, outer, w, h) : mine));
    }
    part.tris = keep;
  }
}

/** White lenses at the back are reversing lamps, even if the model gives them the headlights' colour. */
function sortLamps(m: Model) {
  const head = m.parts.find((p) => p.name === 'head')!, back = head.tris.filter((t) => t.p[2] < 0);
  if (!back.length) return;
  head.tris = head.tris.filter((t) => t.p[2] >= 0);
  let rev = m.parts.find((p) => p.name === 'rev');
  if (!rev) m.parts.push(rev = { name: 'rev', tris: [] });
  rev.tris.push(...back);
}

/** Move the pieces inside each mirror's region out of the body into parts mirL and mirR; returns where they are. */
function splitMirrors(m: Model): V3[] | null {
  const def = MIRRORS[m.key];
  if (!def) return null;
  const body = m.parts.find((p) => p.name === 'body')!;
  const inside = (b: number[], [x0, y0, y1, z0, z1]: Region, side: number) =>
    (side > 0 ? b[0] >= x0 : -b[3] >= x0) && b[1] >= y0 && b[4] <= y1 && b[2] >= z0 && b[5] <= z1;
  const mir: Tri[][] = [[], []], rest: Tri[] = [];
  for (const piece of pieces(body.tris)) {
    const b = bounds(piece);
    const i = inside(b, def.l, 1) ? 0 : inside(b, def.r ?? def.l, -1) ? 1 : -1;
    (i < 0 ? rest : mir[i]).push(...piece);
  }
  body.tris = rest;
  return mir.map((tris, i) => {
    if (!tris.length) throw new Error(`${m.key}: no ${i ? 'right' : 'left'} mirror in its region`);
    m.parts.push({ name: i ? 'mirR' : 'mirL', tris });
    const b = bounds(tris);
    return [r3((b[0] + b[3]) / 2), r3((b[1] + b[4]) / 2), r3((b[2] + b[5]) / 2)];
  });
}

/** Squeeze or widen it so that its body (without the mirrors) is as wide as its collider. */
function fitWidth(m: Model, mirrors: V3[] | null) {
  const type = ALL_TYPES.find((t) => t.key === m.key);
  if (!type) throw new Error(`${m.key}: not in carTypes.ts`);
  if (type.bike) return; // (its handlebars stick out past its collider)
  const b = bounds(m.parts.find((p) => p.name === 'body')!.tris), k = type.width / (2 * Math.max(b[3], -b[0]));
  for (const p of m.parts) {
    for (const t of p.tris) for (const i of [0, 3, 6]) t.p[i] *= k;
    if (p.at) p.at[0] *= k;
  }
  for (const at of mirrors ?? []) at[0] = r3(at[0] * k);
  m.bodyW = type.width;
}

/** How big it is, all told. */
function sizeOf(m: Model) {
  const all = bounds(m.parts.flatMap((p) => p.tris.map((t) => ({ p: t.p.map((v, i) => v + (p.at?.[i % 3] ?? 0)), c: 0 }))));
  return [0, 1, 2].map((a) => r3(all[a + 3] - all[a]));
}

// ---------------------------------------------------------------- from far off

/** One box of a vehicle's far-off version: width, y from, to, z from, to; its front, back, sides and top as [colour ('' = its paint), then where its glass is: u0, v0, u1, v1]. */
interface FarBox { b: number[]; round?: true; s: (string | number)[][] }
/** A bit of the model you can see from one side. */
interface Seen { x: number; y: number; z: number; what: 'paint' | 'plain' | 'glass' | 'lamp'; c: number }

/** Everything of a model that's visible from one side (`axis` 0-2 = x, y, z, looking against it if `sign` is 1), a point every 4 cm. */
function visible(m: Model, axis: number, sign: number): Seen[] {
  const A = (axis + 1) % 3, B = (axis + 2) % 3, step = 0.04, best = new Map<number, { d: number; s: Seen }>();
  for (const part of m.parts) {
    if (part.name.startsWith('mir') || part.name === 'optional') continue;
    const at = part.at ?? [0, 0, 0], lamp = ['head', 'tail', 'rev', 'indL', 'indR', 'wheel'].includes(part.name);
    for (const t of part.tris) {
      const p = t.p.map((v, i) => v + at[i % 3]), q = [0, 3, 6].map((i) => [p[i + A], p[i + B], p[i + axis]]);
      const area = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (q[1][1] - q[0][1]); // (> 0: it faces along +axis)
      if (area * sign < 1e-9) continue;
      const lo = [0, 1].map((k) => Math.ceil(Math.min(q[0][k], q[1][k], q[2][k]) / step)), hi = [0, 1].map((k) => Math.floor(Math.max(q[0][k], q[1][k], q[2][k]) / step));
      for (let i = lo[0]; i <= hi[0]; i++) for (let j = lo[1]; j <= hi[1]; j++) {
        const a = i * step, b = j * step;
        const w1 = ((a - q[0][0]) * (q[2][1] - q[0][1]) - (q[2][0] - q[0][0]) * (b - q[0][1])) / area, w2 = ((q[1][0] - q[0][0]) * (b - q[0][1]) - (a - q[0][0]) * (q[1][1] - q[0][1])) / area;
        if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
        const d = q[0][2] + w1 * (q[1][2] - q[0][2]) + w2 * (q[2][2] - q[0][2]), key = (i + 1000) * 4000 + j + 1000, was = best.get(key);
        if (was && was.d * sign >= d * sign) continue;
        const o = [0, 0, 0];
        o[axis] = d; o[A] = a; o[B] = b;
        best.set(key, { d, s: { x: o[0], y: o[1], z: o[2], c: t.c, what: lamp ? 'lamp' : m.paint.includes(t.c) ? 'paint' : isOne(t.c, GLASS[m.key] ?? []) ? 'glass' : 'plain' } });
      }
    }
  }
  return [...best.values()].map((v) => v.s);
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** The model as a few boxes (body, cabin, load) that look like it from far off. */
function farBoxes(m: Model, t: CarType): FarBox[] {
  const views = [visible(m, 2, 1), visible(m, 2, -1), visible(m, 0, 1), visible(m, 1, 1)]; // front, back, left side, top
  const mean = (seen: Seen[]) => hex6([16, 8, 0].reduce((h, sh) => h | (Math.round(255 * toSrgb(seen.reduce((a, s) => a + toLinear(((s.c >> sh) & 255) / 255), 0) / seen.length)) << sh), 0));
  const box = (w: number, y0: number, y1: number, z0: number, z1: number, up = y1, round = false): FarBox => {
    // (What you see of a car from the front or the back is all car, but a lorry's cab hides its load.)
    const inside = views.map((v, k) => v.filter((s) => s.y > y0 && s.y <= up && s.what !== 'lamp' && ((k < 2 && !q) || (s.z > z0 - 0.2 && s.z < z1 + 0.2))));
    const sides = inside.map((seen, k) => {
      // (A side nothing can be seen of, like the back of a lorry's cab, takes after its flanks.)
      const all = seen.length > 12 ? seen : inside[2], solid = all.filter((s) => s.what !== 'glass'), glass = all.filter((s) => s.what === 'glass');
      const plain = solid.filter((s) => s.what === 'plain'), side: (string | number)[] = [plain.length * 2 > solid.length ? mean(plain) : ''];
      const share = glass.length / Math.max(1, all.length);
      if (share < 0.08 || all !== seen) return side;
      // One pane where its windows are, as big as all of them together.
      const uv = glass.map((s) => [k < 2 ? 0.5 + ((k ? -1 : 1) * s.x) / w : k === 2 ? (z1 - s.z) / (z1 - z0) : 0.5 + s.x / w, k < 3 ? (s.y - y0) / (y1 - y0) : (z1 - s.z) / (z1 - z0)]);
      const span = [0, 1].map((a) => { const l = uv.map((q) => Math.min(1, Math.max(0, q[a]))).sort((x, y) => x - y); return [l[Math.floor(l.length * 0.03)], l[Math.floor(l.length * 0.97)]]; });
      const big = (span[0][1] - span[0][0]) * (span[1][1] - span[1][0]), f = Math.sqrt(Math.min(1, share / Math.max(0.01, big)));
      const pane = span.map(([a, b]) => { const mid = (a + b) / 2, half = Math.min(0.48, ((b - a) / 2) * f), c = Math.min(0.98 - half, Math.max(0.02 + half, mid)); return [r3(c - half), r3(c + half)]; });
      return [...side, pane[0][0], pane[1][0], pane[0][1], pane[1][1]];
    });
    return { b: [w, y0, y1, z0, z1].map(r3), ...(round ? { round } : {}), s: sides };
  };
  const L = t.length / 2, W = t.width, top = CLEARANCE + t.bodyH, cab0 = t.cabinZ - t.cabinLen / 2, cab1 = t.cabinZ + t.cabinLen / 2, q = t.cargo;
  if (!t.cabinH) return [box(W, CLEARANCE, top - 1.5, -L, L), box(W, top - 1.5, top, -L, L, Infinity)]; // a bus
  if (!q) {
    // The cabin as long as the model's is, a third of the way up its windows.
    const y = top + t.cabinH * 0.35, z = views[2].filter((s) => s.y > y).map((s) => s.z);
    return [box(W, CLEARANCE, top, -L, L), box(W * 0.86, top, Math.max(...views[2].map((s) => s.y)) - 0.04, Math.min(...z), Math.max(...z), Infinity)];
  }
  return [
    box(W, CLEARANCE, top, cab0, L), box(W * 0.94, top, top + t.cabinH, cab0, cab1, Infinity), box(W * 0.9, CLEARANCE + 0.2, top, -L, cab0),
    box(W, top, top + q.h, q.z - q.len / 2, q.z + q.len / 2, Infinity, !!t.tank || t.key === 'mixer'),
  ];
}

// ---------------------------------------------------------------- writing it out

const chunks: Buffer[] = [];
let offset = 0;
const push = (b: Buffer) => {
  const pad = (4 - (b.length % 4)) % 4, at = offset;
  chunks.push(b, Buffer.alloc(pad));
  offset += b.length + pad;
  return at;
};

const models: Record<string, unknown> = {};
let total = 0;
for (const m of [...parkingModels(), ...GLBS.map(fromGlb)]) {
  const mir = splitMirrors(m);
  fitWidth(m, mir);
  sortLamps(m);
  setLamps(m);
  m.spots = lampSpots(m);
  m.size = sizeOf(m);
  const type = ALL_TYPES.find((t) => t.key === m.key)!;
  const palette: number[] = [];
  const idx = (c: number) => {
    let i = palette.indexOf(c);
    if (i < 0) { i = palette.length; palette.push(c); }
    return i;
  };
  const parts = m.parts.filter((p) => p.tris.length).map((p) => {
    // Shared corners once (to the millimetre), then three of them per triangle, and its colour.
    const key = new Map<string, number>(), verts: number[] = [], index: number[] = [];
    for (const t of p.tris) {
      for (let k = 0; k < 3; k++) {
        const q = [0, 1, 2].map((a) => Math.round(t.p[k * 3 + a] * 1000));
        const s = q.join(',');
        let i = key.get(s);
        if (i === undefined) { i = verts.length / 3; key.set(s, i); verts.push(...q); }
        index.push(i);
      }
    }
    if (verts.some((v) => Math.abs(v) > 32767)) throw new Error(`${m.key}: too big for 16-bit millimetres`);
    if (verts.length / 3 > 65535) throw new Error(`${m.key}: too many corners`);
    const v = push(Buffer.from(new Int16Array(verts).buffer));
    const i = push(Buffer.from(new Uint16Array(index).buffer));
    const lamp = ['head', 'tail', 'rev', 'indL', 'indR'].includes(p.name);
    const c = lamp ? -1 : push(Buffer.from(new Uint8Array(p.tris.map((t) => idx(t.c))).buffer));
    total += p.tris.length;
    return { name: p.name, ...(p.at ? { at: p.at.map(r3) } : {}), ...(p.front !== undefined ? { front: p.front } : {}), v, nv: verts.length / 3, i, ni: index.length, ...(c >= 0 ? { c } : {}) };
  });
  if (palette.length > 256) throw new Error(`${m.key}: more than 256 colours`);
  const which = (colors: number[]) => colors.map((c) => palette.indexOf(c)).filter((i) => i >= 0);
  const glass = palette.map((c, i) => (isOne(c, GLASS[m.key] ?? []) ? i : -1)).filter((i) => i >= 0);
  if (GLASS[m.key] && !glass.length) throw new Error(`${m.key}: glass colour not found`);
  models[m.key] = {
    name: m.name, slug: m.slug, size: m.size, bodyW: m.bodyW, wheelR: m.wheelR, spots: m.spots, ...(mir ? { mir } : {}),
    palette: palette.map(hex6), paint: which(m.paint), glass, ...(m.extra.length ? { extra: which(m.extra), extraColors: m.extraColors } : {}),
    parts, ...(type.bike ? {} : { far: farBoxes(m, type) }),
  };
  console.log(`${m.key.padEnd(10)} ${m.size.join(' x ')} m, body ${m.bodyW} m wide, wheels r ${m.wheelR}: ${parts.map((q) => `${q.name} ${q.ni / 3}`).join(', ')}${mir ? `; mirrors at ${mir.map((p) => p.join(', ')).join(' and ')}` : ''}`);
}

mkdirSync('public/models', { recursive: true });
const bin = Buffer.concat(chunks);
writeFileSync('public/models/vehicles.bin', bin);
writeFileSync('src/vehicle/vehicles.json', JSON.stringify({
  note: 'Made by scripts/pack-vehicles.ts from Polyfork models (CC BY 4.0): geometry in public/models/vehicles.bin (int16 mm corners, uint16 indices, a uint8 palette colour per triangle).',
  bytes: bin.length,
  models,
}));
console.log(`${Object.keys(models).length} models, ${total} triangles, ${(bin.length / 1024).toFixed(0)} KB`);
