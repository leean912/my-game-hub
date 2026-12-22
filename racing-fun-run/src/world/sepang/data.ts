import data from '../../route/sepang.json' with { type: 'json' };
import terrain from '../../route/sepang-terrain.json' with { type: 'json' };
import { CIRCUIT, LAP, UP, frameAt, worldAt } from '../../route/route.ts';
import type { V3 } from './mesh.ts';

// What scripts/build-sepang.ts made of the real place, unpacked: the ground's heights, the land features,
// buildings, barriers and trees round the circuit, and helpers for putting things on it.

type P2 = [number, number];

/** [x, z, x, z, ...] in decimetres → points in metres. */
export const pts = (p: number[]) => {
  const out: P2[] = [];
  for (let i = 0; i < p.length; i += 2) out.push([p[i] / 10, p[i + 1] / 10]);
  return out;
};

export const AREAS = data.areas.map((a) => ({ k: a.k, name: 'name' in a ? (a.name as string) : '', o: a.o.map(pts), i: 'i' in a ? (a.i as number[][]).map(pts) : [] }));
export const BANK_AREAS = data.banks.map(pts);
export const WAYS = data.ways.map((w) => ({ k: w.k, w: w.w, p: pts(w.p) }));
export const BUILDINGS = data.buildings.map((b) => ({ p: pts(b.p), h: b.h, k: 'k' in b ? (b.k as string) : '', name: 'name' in b ? (b.name as string) : '' }));
export const TREES = pts(data.trees);
export const PIT = pts(data.pit);
export const RINGS = data.rings.map(([x, z, r]) => ({ x, z, r }));
export const PAINT = data.paint.map((p) => ({ c: p.c, p: pts(p.p) }));
export const FLAG = data.flag;
export const GANTRIES = data.gantries;

// ---- the ground

interface Grid { x0: number; z0: number; cell: number; nx: number; nz: number; h: Float32Array }

function grid(g: typeof terrain.fine): Grid {
  const bytes = Uint8Array.from(atob(g.data), (c) => c.charCodeAt(0));
  return { x0: g.x0, z0: g.z0, cell: g.cell, nx: g.nx, nz: g.nz, h: Float32Array.from(new Int16Array(bytes.buffer), (v) => v / 10) };
}

/** Fine cells (5 m) over the circuit, coarse ones (40 m) out to the horizon. */
export const FINE = grid(terrain.fine), COARSE = grid(terrain.coarse);
export const FINE_X1 = FINE.x0 + (FINE.nx - 1) * FINE.cell, FINE_Z1 = FINE.z0 + (FINE.nz - 1) * FINE.cell;

/** A grid's height at (x, z), on the same triangles as its mesh (split from top-right to bottom-left). */
export function sample(g: Grid, x: number, z: number) {
  const fx = (x - g.x0) / g.cell, fz = (z - g.z0) / g.cell;
  const c = Math.max(0, Math.min(g.nx - 2, Math.floor(fx))), r = Math.max(0, Math.min(g.nz - 2, Math.floor(fz)));
  const u = Math.max(0, Math.min(1, fx - c)), v = Math.max(0, Math.min(1, fz - r));
  const i = r * g.nx + c;
  const a = g.h[i], b = g.h[i + 1], d = g.h[i + g.nx], e = g.h[i + g.nx + 1];
  return u + v <= 1 ? a + (b - a) * u + (d - a) * v : e + (d - e) * (1 - u) + (b - e) * (1 - v);
}

export const inFine = (x: number, z: number) => x >= FINE.x0 && z >= FINE.z0 && x <= FINE_X1 && z <= FINE_Z1;
export const groundAt = (x: number, z: number) => sample(inFine(x, z) ? FINE : COARSE, x, z);

// ---- the lap

export { CIRCUIT, LAP, UP, frameAt };

/** The point x across the track at lap distance s, `lift` above the road. */
export function onRoad(s: number, x: number, lift = 0): V3 {
  const p = worldAt(s, x);
  return [p.x, p.y + lift, p.z];
}

/** The number of samples round the lap (the arrays have one more, the first again). */
export const SAMPLES = UP.n - 1;
/** A per-sample array at sample i (wrapped). */
export const at = (a: ArrayLike<number>, i: number) => a[((i % SAMPLES) + SAMPLES) % SAMPLES];

const CELL = 40;
const near = new Map<string, number[]>();
for (let i = 0; i < SAMPLES; i += 2) {
  const key = `${Math.floor(UP.x[i] / CELL)},${Math.floor(UP.z[i] / CELL)}`;
  let l = near.get(key);
  if (!l) near.set(key, (l = []));
  l.push(i);
}

/**
 * How far (x, z) is from the track's centre line (up to `r` m, else Infinity), and where: the lap distance of the
 * nearest sample and which side (x across, + = left).
 */
export function nearTrack(x: number, z: number, r = 60) {
  let best = r * r, at = -1;
  const n = Math.ceil(r / CELL), cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  for (let a = -n; a <= n; a++) {
    for (let b = -n; b <= n; b++) {
      for (const i of near.get(`${cx + a},${cz + b}`) ?? []) {
        const d = (x - UP.x[i]) ** 2 + (z - UP.z[i]) ** 2;
        if (d < best) { best = d; at = i; }
      }
    }
  }
  if (at < 0) return { d: Infinity, s: 0, x: 0, i: -1 };
  const h = UP.h[at];
  const across = (x - UP.x[at]) * Math.cos(h) - (z - UP.z[at]) * Math.sin(h);
  return { d: Math.sqrt(best), s: at * UP.ds, x: across, i: at };
}

/** Is (x, z) clear of the track and everything inside its walls (by `margin` m)? */
export function clearOfTrack(x: number, z: number, margin = 2) {
  const c = CIRCUIT!;
  const n = nearTrack(x, z, 80);
  if (n.i < 0) return true;
  const left = n.x > 0;
  const wall = (left ? c.widthL[n.i] + c.left.wall[n.i] : c.widthR[n.i] + c.right.wall[n.i]) + margin;
  return n.d > wall;
}

/** Point-in-polygon, with a box test first. */
export function inside(ring: P2[], x: number, z: number) {
  let yes = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) yes = !yes;
  }
  return yes;
}

export function boxOf(ring: P2[]) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return { x0, x1, z0, z1, w: x1 - x0, l: z1 - z0 };
}

/** A repeatable random number 0..1 for a place (so the world looks the same every time). */
export const hash = (a: number, b = 0) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
