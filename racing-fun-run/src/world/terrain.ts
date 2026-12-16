import * as THREE from 'three';
import tdata from '../route/genting-terrain.json' with { type: 'json' };
import { DOWN, HALF_W, ROUNDABOUT, SIDE_ROADS, UP, hash01 } from '../route/route.ts';

// The mountains: the real elevation around the road (SRTM, ~31 m cells, see
// scripts/build-map.ts), with the roads cut into them. Near a road the ground
// is pulled to the road's level (a verge, then a cut slope up the hill or an
// embankment down into the valley); where two stretches of road pass close
// (the hairpins stacked up the hillside) it slopes between them.
//
// The land is built in 480 m blocks: the elevation grid as it is, and finer
// (~5 m) along the race road and the way down, so the cuttings and verges
// follow the road.

const T = tdata as { x0: number; z0: number; dx: number; dz: number; nx: number; nz: number; data: string };
const H = (() => {
  const bin = Uint8Array.from(atob(T.data), (c) => c.charCodeAt(0));
  const d = new Int16Array(bin.buffer, bin.byteOffset, bin.byteLength / 2);
  const out = new Float32Array(d.length);
  for (let i = 0; i < d.length; i++) out[i] = d[i] / 10;
  return out;
})();

/** The bare land (no roads cut in) at x, z. */
export function demAt(x: number, z: number) {
  const fc = Math.min(T.nx - 1.001, Math.max(0, (x - T.x0) / T.dx));
  const fr = Math.min(T.nz - 1.001, Math.max(0, (z - T.z0) / T.dz));
  const c = Math.floor(fc), r = Math.floor(fr), tc = fc - c, tr = fr - r;
  const i = r * T.nx + c;
  const a = H[i] + (H[i + 1] - H[i]) * tc;
  const b = H[i + T.nx] + (H[i + T.nx + 1] - H[i + T.nx]) * tc;
  return a + (b - a) * tr;
}

export const TERRAIN_BOUNDS = { x0: T.x0, z0: T.z0, x1: T.x0 + (T.nx - 1) * T.dx, z1: T.z0 + (T.nz - 1) * T.dz };

// ---- the roads, as samples the land shapes itself to

/** How far beyond a road's edge the land is level with it, and over how much more it blends back into the hillside. */
const FLAT = 3.5;
const FALL = 24;
const CELL = 24;

interface Samples { x: Float32Array; z: Float32Array; y: Float32Array; hw: Float32Array; leg: Int32Array; n: number }
const RS: Samples = (() => {
  const xs: number[] = [], zs: number[] = [], ys: number[] = [], hws: number[] = [], legs: number[] = [];
  const add = (x: number, z: number, y: number, hw: number, leg: number) => { xs.push(x); zs.push(z); ys.push(y); hws.push(hw); legs.push(leg); };
  for (let i = 0; i < UP.n; i++) add(UP.x[i], UP.z[i], UP.y[i], HALF_W + 0.5, Math.floor(i / 30));
  const upGrid = new Map<number, number[]>();
  const key = (x: number, z: number) => Math.floor(x / CELL) * 100003 + Math.floor(z / CELL);
  for (let i = 0; i < UP.n; i += 2) { const k = key(UP.x[i], UP.z[i]); let l = upGrid.get(k); if (!l) upGrid.set(k, (l = [])); l.push(i); }
  const nearUp = (x: number, z: number, r: number) => {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      for (const i of upGrid.get((Math.floor(x / CELL) + a) * 100003 + Math.floor(z / CELL) + b) ?? []) if (Math.hypot(UP.x[i] - x, UP.z[i] - z) < r) return true;
    }
    return false;
  };
  for (let i = 0; i < DOWN.n; i++) if (!nearUp(DOWN.x[i], DOWN.z[i], 5)) add(DOWN.x[i], DOWN.z[i], DOWN.y[i], 4.8, 100000 + Math.floor(i / 30));
  if (ROUNDABOUT) {
    // The ring sits on a slope (Gohtong Jaya's climbs ~9 m round the race road's side), so it isn't level:
    // where the race road or the way down runs on it, it's at their height, and between them it ramps round.
    // (Cut flat at one height, it left a 5 m bank over the race road where it comes onto the ring.)
    const { x: rx, z: rz, r: rr } = ROUNDABOUT;
    const n = Math.ceil((2 * Math.PI * rr) / 3);
    const ry = new Float32Array(n).fill(NaN);
    const nearest = (L: typeof UP, px: number, pz: number) => {
      let bd = 1e9, bi = 0;
      for (let i = 0; i < L.n; i++) { const d = (L.x[i] - px) ** 2 + (L.z[i] - pz) ** 2; if (d < bd) { bd = d; bi = i; } }
      return { d: Math.sqrt(bd), y: L.y[bi] };
    };
    const ringX = (k: number) => rx + Math.cos((k / n) * Math.PI * 2) * rr;
    const ringZ = (k: number) => rz + Math.sin((k / n) * Math.PI * 2) * rr;
    for (let k = 0; k < n; k++) {
      const u = nearest(UP, ringX(k), ringZ(k));
      if (u.d < 8) { ry[k] = u.y; continue; }
      const d = nearest(DOWN, ringX(k), ringZ(k));
      if (d.d < 8) ry[k] = d.y;
    }
    const known: number[] = [];
    for (let k = 0; k < n; k++) if (!Number.isNaN(ry[k])) known.push(k);
    if (!known.length) ry.fill(nearest(UP, rx, rz).y);
    else for (let q = 0; q < known.length; q++) {
      // Ramp from each stretch that touches a road to the next one round the ring.
      const k0 = known[q], k1 = known[(q + 1) % known.length], gap = (k1 - k0 + n) % n || n;
      for (let j = 1; j < gap; j++) ry[(k0 + j) % n] = ry[k0] + (ry[k1] - ry[k0]) * (j / gap);
    }
    for (let k = 0; k < n; k++) add(ringX(k), ringZ(k), ry[k], 5.8, 300000 + Math.floor(k / 8));
  }
  SIDE_ROADS.forEach((r, ri) => {
    let leg = 200000 + ri * 1000;
    for (let j = 0; j + 1 < r.x.length; j++) {
      const L = Math.hypot(r.x[j + 1] - r.x[j], r.z[j + 1] - r.z[j]);
      const n = Math.max(1, Math.ceil(L / 3));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        add(r.x[j] + (r.x[j + 1] - r.x[j]) * t, r.z[j] + (r.z[j + 1] - r.z[j]) * t, r.y[j] + (r.y[j + 1] - r.y[j]) * t, r.w / 2 + 0.3, leg + Math.floor(j / 8));
      }
    }
    leg++;
    void leg;
  });
  return { x: Float32Array.from(xs), z: Float32Array.from(zs), y: Float32Array.from(ys), hw: Float32Array.from(hws), leg: Int32Array.from(legs), n: xs.length };
})();

const grid = new Map<number, number[]>();
for (let i = 0; i < RS.n; i++) {
  const k = Math.floor(RS.x[i] / CELL) * 100003 + Math.floor(RS.z[i] / CELL);
  let l = grid.get(k);
  if (!l) grid.set(k, (l = []));
  l.push(i);
}

const MAX_LEGS = 64;
const legId = new Int32Array(MAX_LEGS), legD = new Float32Array(MAX_LEGS), legY = new Float32Array(MAX_LEGS);
/** Distance from the last groundAt() point to the nearest road edge (m; < 0 = on the road). */
export let lastEdge = 99;

/** The land at x, z, with the roads cut in. */
export function groundAt(x: number, z: number): number {
  const base = demAt(x, z);
  const reach = FLAT + FALL + 6;
  const r = Math.ceil(reach / CELL);
  const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
  let nl = 0;
  for (let a = cx - r; a <= cx + r; a++) for (let b = cz - r; b <= cz + r; b++) {
    const l = grid.get(a * 100003 + b);
    if (!l) continue;
    for (const i of l) {
      const d = Math.hypot(RS.x[i] - x, RS.z[i] - z) - RS.hw[i];
      if (d > FLAT + FALL) continue;
      const leg = RS.leg[i];
      let k = 0;
      while (k < nl && legId[k] !== leg) k++;
      if (k === nl) {
        if (nl < MAX_LEGS) { legId[k] = leg; legD[k] = d; legY[k] = RS.y[i]; nl++; continue; }
        // Full: this one replaces the furthest, if it's nearer.
        let far = 0;
        for (let q = 1; q < nl; q++) if (legD[q] > legD[far]) far = q;
        if (d < legD[far]) { legId[far] = leg; legD[far] = d; legY[far] = RS.y[i]; }
      }
      else if (d < legD[k]) { legD[k] = d; legY[k] = RS.y[i]; }
    }
  }
  if (!nl) { lastEdge = 99; return base; }
  // The nearest road sets how much the land is pulled to road level; the roads nearby (weighted by closeness,
  // and the race road first) set the level. On the race road itself it's just the race road.
  let dMin = 99, sw = 0, sy = 0, upD = 99, upY = 0;
  for (let k = 0; k < nl; k++) {
    const d = Math.max(0, legD[k]);
    dMin = Math.min(dMin, legD[k]);
    const leg = legId[k];
    if (leg < 100000 && legD[k] < upD) { upD = legD[k]; upY = legY[k]; }
    const prio = leg < 100000 ? 1 : leg < 200000 ? 0.6 : leg >= 300000 ? 0.4 : 0.15;
    const w = prio / (d + 1) ** 3;
    sw += w;
    sy += w * legY[k];
  }
  if (upD < 0.6) { lastEdge = dMin; return upY - 0.3; }
  lastEdge = dMin;
  const t = Math.min(1, Math.max(0, (dMin - FLAT) / FALL));
  const W = 1 - t * t * (3 - 2 * t);
  return base + (sy / sw - 0.3 - base) * W;
}

// ---- building the land

const BLOCK = 24; // grid cells per block side (~740 m)
const SUB = 6; // fine subdivisions per grid cell

/** A soft speckle to break up the flat vertex colours (world-space, tiled). */
let detailTex: THREE.CanvasTexture | null = null;
function detailTexture() {
  if (detailTex || typeof document === 'undefined') return detailTex;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    const n = 200 + (Math.random() - 0.5) * 70 + (Math.random() < 0.06 ? -60 : 0);
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = n;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  for (let k = 0; k < 220; k++) {
    g.fillStyle = `rgba(${Math.random() < 0.5 ? '40,60,30' : '255,255,230'},${0.05 + Math.random() * 0.08})`;
    g.beginPath();
    g.arc(Math.random() * 256, Math.random() * 256, 3 + Math.random() * 14, 0, Math.PI * 2);
    g.fill();
  }
  detailTex = new THREE.CanvasTexture(cv);
  detailTex.wrapS = detailTex.wrapT = THREE.RepeatWrapping;
  detailTex.colorSpace = THREE.SRGBColorSpace;
  return detailTex;
}

export const GROUND_MAT = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 1 });

const C = new THREE.Color(), C2 = new THREE.Color();
const FOREST = new THREE.Color(0x2f5a2a), FOREST_HIGH = new THREE.Color(0x355b3a), VERGE = new THREE.Color(0x6f9a45);
const CUT = new THREE.Color(0x8d7b62), CUT_RED = new THREE.Color(0xa0603c), ROCK = new THREE.Color(0x7d7f78);

/** Colour of the land: forest, montane forest higher up, grass verges, bare cuttings on steep slopes by the road. */
function landColor(x: number, z: number, y: number, ny: number, edge: number, out: THREE.Color) {
  const n = hash01(Math.round(x / 9) * 31.7 + Math.round(z / 9) * 7.3);
  out.copy(FOREST).lerp(FOREST_HIGH, Math.min(1, Math.max(0, (y - 1100) / 500)));
  out.multiplyScalar(0.85 + n * 0.3);
  if (edge < FLAT + 2) out.lerp(VERGE, 0.85);
  else if (edge < FLAT + FALL + 4 && ny < 0.82) {
    // A cutting: bare earth (red laterite low down, greyer rock higher up), greening at the gentler parts.
    C2.copy(y < 1000 ? CUT_RED : CUT).lerp(ROCK, n * 0.5);
    out.lerp(C2, Math.min(1, (0.82 - ny) * 3.5) * (n < 0.75 ? 1 : 0.4));
  } else if (ny < 0.6) out.lerp(ROCK, (0.6 - ny) * 1.2);
  return out;
}

/** One block of land: the grid, and finer where the main roads run. */
function buildBlock(bi: number, bj: number): THREE.BufferGeometry | null {
  const c0 = bi * BLOCK, r0 = bj * BLOCK;
  const c1 = Math.min(T.nx - 1, c0 + BLOCK), r1 = Math.min(T.nz - 1, r0 + BLOCK);
  if (c1 <= c0 || r1 <= r0) return null;
  const ncx = c1 - c0, ncz = r1 - r0;
  // Which grid cells are near the race road or the way down (those get the fine mesh).
  const fine = new Uint8Array(ncx * ncz);
  const reachSq = (FLAT + FALL + HALF_W + T.dx * 0.75) ** 2;
  let anyFine = false;
  for (let j = 0; j < ncz; j++) for (let i = 0; i < ncx; i++) {
    const cx = T.x0 + (c0 + i + 0.5) * T.dx, cz = T.z0 + (r0 + j + 0.5) * T.dz;
    const gx = Math.floor(cx / CELL), gz = Math.floor(cz / CELL);
    let near = false;
    for (let a = gx - 3; a <= gx + 3 && !near; a++) for (let b = gz - 3; b <= gz + 3 && !near; b++) {
      for (const k of grid.get(a * 100003 + b) ?? []) {
        if (RS.leg[k] >= 200000) continue; // side roads ride on the plain grid
        if ((RS.x[k] - cx) ** 2 + (RS.z[k] - cz) ** 2 < reachSq) { near = true; break; }
      }
    }
    if (near) { fine[j * ncx + i] = 1; anyFine = true; }
  }

  const pos: number[] = [], col: number[] = [], uv: number[] = [], idx: number[] = [];
  const edges: number[] = [];
  const skirtVerts: number[] = [];
  // Coarse grid vertices.
  const cIndex = new Int32Array((ncx + 1) * (ncz + 1)).fill(-1);
  const vert = (x: number, z: number) => {
    const y = groundAt(x, z);
    edges.push(lastEdge);
    pos.push(x, y, z);
    uv.push(x / 23, z / 23);
    return pos.length / 3 - 1;
  };
  const cv = (i: number, j: number) => {
    const k = j * (ncx + 1) + i;
    if (cIndex[k] < 0) cIndex[k] = vert(T.x0 + (c0 + i) * T.dx, T.z0 + (r0 + j) * T.dz);
    return cIndex[k];
  };
  for (let j = 0; j < ncz; j++) for (let i = 0; i < ncx; i++) {
    if (fine[j * ncx + i]) continue;
    const a = cv(i, j), b = cv(i + 1, j), c = cv(i, j + 1), d = cv(i + 1, j + 1);
    idx.push(a, c, b, b, c, d);
  }
  // The fine mesh over the cells near the roads (shared vertices, so it shades smoothly), with skirts where
  // it meets the coarse grid so no gaps show.
  if (anyFine) {
    const nfx = ncx * SUB, nfz = ncz * SUB;
    const fIndex = new Int32Array((nfx + 1) * (nfz + 1)).fill(-1);
    const fx = T.dx / SUB, fz = T.dz / SUB;
    const fv = (i: number, j: number) => {
      const k = j * (nfx + 1) + i;
      if (fIndex[k] < 0) fIndex[k] = vert(T.x0 + c0 * T.dx + i * fx, T.z0 + r0 * T.dz + j * fz);
      return fIndex[k];
    };
    const isFine = (i: number, j: number) => i >= 0 && j >= 0 && i < ncx && j < ncz && fine[j * ncx + i] === 1;
    for (let j = 0; j < ncz; j++) for (let i = 0; i < ncx; i++) {
      if (!fine[j * ncx + i]) continue;
      for (let b = 0; b < SUB; b++) for (let a = 0; a < SUB; a++) {
        const I = i * SUB + a, J = j * SUB + b;
        const v00 = fv(I, J), v10 = fv(I + 1, J), v01 = fv(I, J + 1), v11 = fv(I + 1, J + 1);
        idx.push(v00, v01, v10, v10, v01, v11);
      }
      // Skirts on the sides facing coarse cells (or the block's edge).
      const skirt = (ia: number, ja: number, ib: number, jb: number) => {
        for (let s = 0; s < SUB; s++) {
          const pa = fv(ia + (ib - ia) * s / SUB, ja + (jb - ja) * s / SUB), pb = fv(ia + (ib - ia) * (s + 1) / SUB, ja + (jb - ja) * (s + 1) / SUB);
          const qa = pos.length / 3;
          skirtVerts.push(qa, qa + 1);
          pos.push(pos[pa * 3], pos[pa * 3 + 1] - 6, pos[pa * 3 + 2], pos[pb * 3], pos[pb * 3 + 1] - 6, pos[pb * 3 + 2]);
          uv.push(uv[pa * 2], uv[pa * 2 + 1], uv[pb * 2], uv[pb * 2 + 1]);
          edges.push(edges[pa], edges[pb]);
          idx.push(pa, qa, pb, pb, qa, qa + 1, pa, pb, qa, pb, qa + 1, qa);
        }
      };
      if (!isFine(i, j - 1)) skirt(i * SUB, j * SUB, (i + 1) * SUB, j * SUB);
      if (!isFine(i, j + 1)) skirt(i * SUB, (j + 1) * SUB, (i + 1) * SUB, (j + 1) * SUB);
      if (!isFine(i - 1, j)) skirt(i * SUB, j * SUB, i * SUB, (j + 1) * SUB);
      if (!isFine(i + 1, j)) skirt((i + 1) * SUB, j * SUB, (i + 1) * SUB, (j + 1) * SUB);
    }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const nrm = g.attributes.normal;
  for (const v of skirtVerts) nrm.setXYZ(v, 0, 1, 0);
  for (let v = 0; v < pos.length / 3; v++) {
    landColor(pos[v * 3], pos[v * 3 + 2], pos[v * 3 + 1], nrm.getY(v), edges[v], C);
    col.push(C.r, C.g, C.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}

export class Terrain {
  readonly group = new THREE.Group();
  constructor() {
    GROUND_MAT.map = detailTexture();
    const nbx = Math.ceil((T.nx - 1) / BLOCK), nbz = Math.ceil((T.nz - 1) / BLOCK);
    for (let bj = 0; bj < nbz; bj++) for (let bi = 0; bi < nbx; bi++) {
      const g = buildBlock(bi, bj);
      if (!g) continue;
      const m = new THREE.Mesh(g, GROUND_MAT);
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      this.group.add(m);
    }
  }
}
