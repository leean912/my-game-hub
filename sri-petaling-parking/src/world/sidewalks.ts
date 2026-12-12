import { BAY_WIDTH, MAP, bayDims, frameAt, onMapChange, type V2 } from './mapData.ts';

// Five-foot ways for pedestrians, worked out from the map data. Every row of
// shop-front bays has a raised walkway behind it (between the bays and the
// shops); a "run" is one unbroken stretch of it along one side of one street.
//
// Positions on a run use the street's own frame: distance `s` along the
// street's centreline, and `out` metres sideways from it toward the run's
// side. A negative `out` is across the street, so a crossing is just `out`
// going from + to -.

export interface Opposite {
  run: number;
  /** Stretch of street (in s) where both sides have walkway. */
  s0: number;
  s1: number;
}

export interface Run {
  id: number;
  seg: number;
  side: 1 | -1;
  s0: number;
  s1: number;
  len: number;
  /** Half the carriageway width (centreline to the bay mouths). */
  half: number;
  /** Centreline to the kerb edge of the walkway (half the road + one bay). */
  inner: number;
  /** Walkway width. */
  depth: number;
  /** A shop wall right behind the walkway: people can walk in and out of shops. */
  doors: boolean;
  /** `out` of the shop wall when there are doors. */
  wall: number;
  /** Bay boundaries: where people squeeze between the parked cars. */
  gaps: number[];
  opposite: Opposite[];
  /** Middle of the run, for distance checks. */
  mx: number;
  mz: number;
}

export interface RunPoint { x: number; z: number; nx: number; nz: number; tx: number; tz: number }

/** World position `out` metres from the street centreline, on this run's side (negative = across the street). */
export function runPoint(r: Run, s: number, out: number): RunPoint {
  const f = frameAt(MAP.segments[r.seg].pts, s);
  // Left of the street's direction is (tz, -tx); side +1 is the left.
  const nx = r.side * f.tz, nz = r.side * -f.tx;
  return { x: f.x + nx * out, z: f.z + nz * out, nx, nz, tx: f.tx, tz: f.tz };
}

// ---------------------------------------------------------------- building

const MIN_WALK = 1.4; // narrower walkways are skipped

function walkwayDepths(): Map<number, number> {
  // The converter wrote walkways in the same pass as the bays but without an
  // index, so match each one back to its bay by position.
  const cell = 3;
  const grid = new Map<string, number[]>();
  MAP.bays.forEach((b, i) => {
    const k = `${Math.floor(b.x / cell)},${Math.floor(b.z / cell)}`;
    let l = grid.get(k);
    if (!l) grid.set(k, (l = []));
    l.push(i);
  });
  const out = new Map<number, number>();
  for (const w of MAP.walkways) {
    const [c0, c1, , c3] = w;
    const ex = c3[0] - c0[0], ez = c3[1] - c0[1];
    const dep = Math.hypot(ex, ez);
    if (dep < 0.05) continue;
    // (Its bay is half a bay deep in front of it: try both depths, nose-in and parallel.)
    let best = -1, bestD = 0.4;
    for (const half of [bayDims({}).d / 2, bayDims({ p: 1 }).d / 2]) {
      const bx = (c0[0] + c1[0]) / 2 - (ex / dep) * half;
      const bz = (c0[1] + c1[1]) / 2 - (ez / dep) * half;
      const cx = Math.floor(bx / cell), cz = Math.floor(bz / cell);
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (const idx of grid.get(`${cx + i},${cz + j}`) ?? []) {
            if (bayDims(MAP.bays[idx]).d / 2 !== half) continue;
            const d = Math.hypot(MAP.bays[idx].x - bx, MAP.bays[idx].z - bz);
            if (d < bestD) { bestD = d; best = idx; }
          }
        }
      }
    }
    if (best >= 0) out.set(best, dep);
  }
  return out;
}

const buildingBoxes = () => MAP.buildings.map((b) => {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of b.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return { x0, x1, z0, z1 };
});
let BBOX = buildingBoxes();

/** Distance along a ray to the nearest building wall (Infinity if none within maxD). */
function rayToBuilding(ox: number, oz: number, dx: number, dz: number, maxD: number) {
  const ex = ox + dx * maxD, ez = oz + dz * maxD;
  const rx0 = Math.min(ox, ex), rx1 = Math.max(ox, ex), rz0 = Math.min(oz, ez), rz1 = Math.max(oz, ez);
  let best = Infinity;
  MAP.buildings.forEach((b, i) => {
    const bb = BBOX[i];
    if (bb.x1 < rx0 || bb.x0 > rx1 || bb.z1 < rz0 || bb.z0 > rz1) return;
    const P: V2[] = b.pts;
    for (let k = 0; k < P.length; k++) {
      const a = P[k], c = P[(k + 1) % P.length];
      const sx = c[0] - a[0], sz = c[1] - a[1];
      const den = dx * sz - dz * sx;
      if (Math.abs(den) < 1e-9) continue;
      const qx = a[0] - ox, qz = a[1] - oz;
      const t = (qx * sz - qz * sx) / den;
      const u = (qx * dz - qz * dx) / den;
      if (t >= 0 && t <= maxD && u >= 0 && u <= 1 && t < best) best = t;
    }
  });
  return best;
}

function buildRuns(): Run[] {
  const depth = walkwayDepths();
  const groups = new Map<string, number[]>();
  MAP.bays.forEach((b, i) => {
    if ((depth.get(i) ?? 0) < MIN_WALK) return;
    const k = `${b.seg}:${b.side}`;
    let l = groups.get(k);
    if (!l) groups.set(k, (l = []));
    l.push(i);
  });

  const runs: Run[] = [];
  for (const idxs of groups.values()) {
    idxs.sort((a, b) => MAP.bays[a].s - MAP.bays[b].s);
    let cur: number[] = [];
    const flush = () => {
      if (cur.length >= 2) {
        const first = MAP.bays[cur[0]], last = MAP.bays[cur[cur.length - 1]];
        const seg = MAP.segments[first.seg];
        const { w, d } = bayDims(first);
        const s0 = first.s - w / 2, s1 = last.s + w / 2;
        const half = seg.width / 2;
        const r: Run = {
          id: runs.length, seg: first.seg, side: first.side, s0, s1, len: s1 - s0, half, inner: half + d,
          depth: Math.min(...cur.map((i) => depth.get(i)!)), doors: false, wall: 0,
          gaps: [], opposite: [], mx: 0, mz: 0,
        };
        for (let k = 0; k <= cur.length; k++) r.gaps.push(s0 + k * w);
        const m = runPoint(r, (s0 + s1) / 2, r.inner);
        r.mx = m.x;
        r.mz = m.z;
        // Shops right behind the walkway? Look at a few spots along it.
        let hits = 0, far = 0;
        for (const f of [0.2, 0.5, 0.8]) {
          const p = runPoint(r, s0 + (s1 - s0) * f, r.inner + 0.1);
          const d = rayToBuilding(p.x, p.z, p.nx, p.nz, r.depth + 2);
          if (d <= r.depth + 1.2) { hits++; far = Math.max(far, d); }
        }
        if (hits >= 2) {
          r.doors = true;
          r.wall = r.inner + 0.1 + far;
        }
        runs.push(r);
      }
      cur = [];
    };
    for (const i of idxs) {
      if (cur.length && MAP.bays[i].s - MAP.bays[cur[cur.length - 1]].s > bayDims(MAP.bays[i]).w + 0.1) flush();
      cur.push(i);
    }
    flush();
  }

  // Walkway directly across the street: people cross to the shops opposite.
  for (const a of runs) {
    for (const b of runs) {
      if (b.seg !== a.seg || b.side === a.side) continue;
      const s0 = Math.max(a.s0, b.s0), s1 = Math.min(a.s1, b.s1);
      if (s1 - s0 >= BAY_WIDTH) a.opposite.push({ run: b.id, s0, s1 });
    }
  }
  return runs;
}

/** The current map's five-foot ways (rebuilt when the map changes). */
export let RUNS: Run[] = buildRuns();
onMapChange(() => {
  BBOX = buildingBoxes();
  RUNS = buildRuns();
});
