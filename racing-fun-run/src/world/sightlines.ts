import { UP } from '../route/route.ts';
import { TERRAIN_BOUNDS, groundAt } from './terrain.ts';

// Which buildings can't be seen from anywhere on the race road: the middle of the resort at the top (the theme
// park behind the hotels), the backs of the towns. Those are left out of the world.
//
// The camera is always on the race road (a few metres up, a little behind the car), so a building is seen if a
// straight line from some point over the road reaches it without passing under the land or through another
// building. Only the top of each wall needs trying: the land and the buildings in the way stand up from below, so
// a line to any lower point on a wall is blocked whenever the line to the top of the wall above it is.

export interface Solid {
  xs: number[];
  zs: number[];
  /** Bottom and top of the walls (m). */
  base: number;
  top: number;
  /** Always kept (and still blocks the view). */
  keep?: boolean;
}

/** Eye height over the road: the chase camera sits ~2–4 m up; a bit higher sees over more, so it's on the safe side. */
const EYE = 5;
/** Line steps (m), and the land's slack (the mesh and the height function differ a little). */
const STEP = 5, LAND_SLACK = 4;
/** Near the eye the land is cut for the road (it's there, not in the sampled heights): don't let it block. */
const EYE_CLEAR = 30;
const CELL = 25;

/** Indices of the solids that can't be seen from the race road within `reach` m (the buildings' draw distance). */
export function unseen(solids: (Solid | null)[], reach: number): Set<number> {
  // Eyes every 10 m along the race road.
  const ex: number[] = [], ey: number[] = [], ez: number[] = [];
  const step = Math.max(1, Math.round(10 / UP.ds));
  for (let i = 0; i < UP.n; i += step) { ex.push(UP.x[i]); ey.push(UP.y[i] + EYE); ez.push(UP.z[i]); }

  // The solids on a grid, by their bounding boxes.
  const grid = new Map<number, number[]>();
  const key = (a: number, b: number) => a * 65536 + b;
  solids.forEach((s, i) => {
    if (!s) return;
    const a0 = Math.floor(Math.min(...s.xs) / CELL), a1 = Math.floor(Math.max(...s.xs) / CELL);
    const b0 = Math.floor(Math.min(...s.zs) / CELL), b1 = Math.floor(Math.max(...s.zs) / CELL);
    for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) {
      const k = key(a, b);
      const l = grid.get(k);
      if (l) l.push(i); else grid.set(k, [i]);
    }
  });

  // The land, from groundAt (the road cuttings included) sampled once per 10 m and interpolated.
  const LS = 10, lx0 = TERRAIN_BOUNDS.x0, lz0 = TERRAIN_BOUNDS.z0;
  const lnx = Math.ceil((TERRAIN_BOUNDS.x1 - lx0) / LS) + 1, lnz = Math.ceil((TERRAIN_BOUNDS.z1 - lz0) / LS) + 1;
  const land = new Float32Array(lnx * lnz).fill(NaN);
  const node = (a: number, b: number) => {
    a = Math.max(0, Math.min(lnx - 1, a)); b = Math.max(0, Math.min(lnz - 1, b));
    const i = b * lnx + a;
    let v = land[i];
    if (Number.isNaN(v)) v = land[i] = groundAt(lx0 + a * LS, lz0 + b * LS);
    return v;
  };
  const landAt = (x: number, z: number) => {
    const fx = (x - lx0) / LS, fz = (z - lz0) / LS, a = Math.floor(fx), b = Math.floor(fz), u = fx - a, v = fz - b;
    return (node(a, b) * (1 - u) + node(a + 1, b) * u) * (1 - v) + (node(a, b + 1) * (1 - u) + node(a + 1, b + 1) * u) * v;
  };

  /** Is the line from the target (tx, ty, tz) back to eye e clear? Walked from the target end: blockers are usually there. */
  const clear = (tx: number, ty: number, tz: number, e: number) => {
    const dx = ex[e] - tx, dy = ey[e] - ty, dz = ez[e] - tz, len = Math.hypot(dx, dy, dz);
    const n = Math.floor(len / STEP);
    for (let k = 1; k < n; k++) {
      const t = (k * STEP) / len, x = tx + dx * t, y = ty + dy * t, z = tz + dz * t;
      const l = grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
      if (l) for (const j of l) { const s = solids[j]!; if (y < s.top && y > s.base && inside(s.xs, s.zs, x, z)) return false; }
      if (k % 4 === 0 && len - k * STEP > EYE_CLEAR && landAt(x, z) > y + LAND_SLACK) return false;
    }
    return true;
  };

  const hidden = new Set<number>();
  const order: number[] = [];
  solids.forEach((s, i) => {
    if (!s || s.keep) return;
    const n = s.xs.length;
    let cx = 0, cz = 0;
    for (let k = 0; k < n; k++) { cx += s.xs[k] / n; cz += s.zs[k] / n; }
    // Which way is out: the footprint's winding.
    let area = 0;
    for (let k = 0; k < n; k++) { const j = (k + 1) % n; area += s.xs[k] * s.zs[j] - s.xs[j] * s.zs[k]; }
    const sign = area >= 0 ? 1 : -1;
    // What to look for (`seen`: 0 = a wall top, from in front of it; 1 = the roof, from above; 2 = from anywhere):
    const tx: number[] = [], ty: number[] = [], tz: number[] = [], nx: number[] = [], nz: number[] = [], seen: number[] = [];
    const target = (x: number, y: number, z: number, ox: number, oz: number, how: number) => {
      tx.push(x); ty.push(y); tz.push(z); nx.push(ox); nz.push(oz); seen.push(how);
    };
    // - the tops of the parapets (0.9 m over the roof), a little out from the walls, every <= 8 m, corners too;
    for (let k = 0; k < n; k++) {
      const j = (k + 1) % n, ax = s.xs[k], az = s.zs[k], bx = s.xs[j], bz = s.zs[j];
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 1) continue;
      const ox = (sign * (bz - az)) / L, oz = (sign * -(bx - ax)) / L;
      const m = Math.ceil(L / 8);
      for (let q = 0; q <= m; q++) target(ax + (bx - ax) * (q / m) + ox * 0.4, s.top + 0.9, az + (bz - az) * (q / m) + oz * 0.4, ox, oz, 0);
    }
    // - the roof (over a wall that's hidden): the corners pulled in towards the middle;
    for (let k = 0; k < n; k++) {
      const x = s.xs[k] + (cx - s.xs[k]) * 0.3, z = s.zs[k] + (cz - s.zs[k]) * 0.3;
      if (inside(s.xs, s.zs, x, z)) target(x, s.top + 1, z, 0, 0, 1);
    }
    // - what stands on the roof (the lift room and the water tanks, up to ~6 m), seen over the parapet.
    if (inside(s.xs, s.zs, cx, cz)) target(cx, s.top + 6, cz, 0, 0, 2);
    // Eyes from the nearest out: thinning with distance (every 10 m close by, 40 m within 1.5 km, 200 m beyond).
    order.length = 0;
    for (let e = 0; e < ex.length; e++) {
      const d = Math.hypot(ex[e] - cx, ez[e] - cz);
      if (d > reach) continue;
      if (d > 1500 ? e % 20 : d > 300 ? e % 4 : 0) continue;
      order.push(e);
    }
    order.sort((a, b) => Math.hypot(ex[a] - cx, ez[a] - cz) - Math.hypot(ex[b] - cx, ez[b] - cz));
    for (const e of order) {
      for (let q = 0; q < tx.length; q++) {
        // Only walls that face this eye; roofs only from above.
        if (seen[q] === 0 ? (ex[e] - tx[q]) * nx[q] + (ez[e] - tz[q]) * nz[q] <= 0 : seen[q] === 1 && ey[e] <= ty[q]) continue;
        if (clear(tx[q], ty[q], tz[q], e)) return;
      }
    }
    hidden.add(i);
  });
  return hidden;
}

function inside(xs: number[], zs: number[], x: number, z: number) {
  let c = false;
  for (let i = 0, j = xs.length - 1; i < xs.length; j = i++) {
    if ((zs[i] > z) !== (zs[j] > z) && x < ((xs[j] - xs[i]) * (z - zs[i])) / (zs[j] - zs[i]) + xs[i]) c = !c;
  }
  return c;
}
