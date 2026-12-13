import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BUILDINGS, DOWN, FINISH_S, HALF_W, LANDMARKS, START_S, UP, X_LEFT, X_RIGHT, hash01, worldAt } from '../route/route.ts';
import { buildStandingRider } from '../vehicle/bikeMesh.ts';
import { randomRider } from '../vehicle/carMesh.ts';
import { TERRAIN_BOUNDS, groundAt, lastEdge } from './terrain.ts';
import type { Culler } from './cull.ts';

// What's on the land: the rainforest (thick by the road, thinning out up the
// slopes), the buildings from OpenStreetMap (Gohtong Jaya's shops and flats,
// the hotels and towers at the top), the pagoda at Chin Swee, a ring of far
// hills on the horizon, and the crowd at the start and the finish.

const C = new THREE.Color();
const colored = (g: THREE.BufferGeometry, hex: number) => {
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  C.setHex(hex);
  for (let i = 0; i < n; i++) { arr[i * 3] = C.r; arr[i * 3 + 1] = C.g; arr[i * 3 + 2] = C.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (g.index) g = g.toNonIndexed();
  g.deleteAttribute('uv');
  return g;
};

/** A rainforest tree: a pale trunk and a broad, lumpy crown. */
const TREE_GEO = mergeGeometries([
  colored(new THREE.CylinderGeometry(0.3, 0.45, 9, 5, 1, true).translate(0, 4.5, 0), 0x8a8070),
  colored(new THREE.IcosahedronGeometry(3.6, 0).scale(1.2, 0.75, 1.2).translate(0, 10, 0), 0xffffff),
  colored(new THREE.IcosahedronGeometry(2.6, 0).scale(1, 0.8, 1).translate(1.8, 11.2, 0.8), 0xe8f0e0),
  colored(new THREE.IcosahedronGeometry(2.3, 0).translate(-1.6, 10.8, -1), 0xd8e4d0),
], false)!;
/** A tall emergent, sticking out over the canopy. */
const TALL_GEO = mergeGeometries([
  colored(new THREE.CylinderGeometry(0.35, 0.55, 18, 5, 1, true).translate(0, 9, 0), 0x9a9080),
  colored(new THREE.IcosahedronGeometry(4.4, 0).scale(1.3, 0.55, 1.3).translate(0, 18.5, 0), 0xffffff),
], false)!;
/** A tree fern (the mountain forest is full of them). */
const FERN_GEO = (() => {
  const parts = [colored(new THREE.CylinderGeometry(0.16, 0.22, 3.4, 5, 1, true).translate(0, 1.7, 0), 0x4a3a2a)];
  for (let i = 0; i < 7; i++) {
    const f = new THREE.PlaneGeometry(0.7, 2.6).translate(0, 1.3, 0).rotateX(-1.0).rotateY((i / 7) * Math.PI * 2).translate(0, 3.4, 0);
    parts.push(colored(f, 0xffffff));
  }
  return mergeGeometries(parts, false)!;
})();
const BUSH_GEO = colored(new THREE.IcosahedronGeometry(1.2, 0).scale(1.3, 0.8, 1.3).translate(0, 0.6, 0), 0xffffff);

const PLANT = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });
const GREENS = [0x2f6a2a, 0x3b7031, 0x285c2a, 0x4a7a33, 0x356b3c, 0x2a5530, 0x5a7d34];

// ---- buildings

const WALL = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.85 });
const ROOF = new THREE.MeshStandardMaterial({ color: 0x8b8b88, roughness: 0.9 });
function windowTexture() {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 64;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#5d6b78';
  g.fillRect(10, 16, 44, 30);
  g.fillStyle = '#8fa0ae';
  g.fillRect(12, 18, 19, 13);
  g.fillStyle = '#d0d0cc';
  g.fillRect(0, 52, 64, 6);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const FACADES = [0xf2efe6, 0xe9e3d3, 0xdcd6c8, 0xf4f1ea, 0xd9e2e8, 0xf0dcc0, 0xc9d8c4, 0xe8c9c0, 0xb8c8d8];

export class Scenery {
  readonly group = new THREE.Group();

  private cull: Culler;

  constructor(cull: Culler) {
    this.cull = cull;
    WALL.map = windowTexture();
    this.plants();
    this.buildings();
    this.pagoda();
    this.horizon();
    this.crowds();
    this.group.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
    this.group.updateMatrixWorld(true);
    for (const o of this.group.children) {
      const d = o.userData.cull as number | undefined;
      if (d) this.cull.add(o, d);
    }
  }

  // -------------------------------------------------------------- the forest

  private plants() {
    const REGION = 500;
    const buckets = new Map<string, { kind: number; m: THREE.Matrix4; c: number }[]>();
    const q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const bGrid = this.buildingGrid();
    const put = (x: number, z: number, seed: number, near: boolean) => {
      if (x < TERRAIN_BOUNDS.x0 || x > TERRAIN_BOUNDS.x1 || z < TERRAIN_BOUNDS.z0 || z > TERRAIN_BOUNDS.z1) return;
      const y = groundAt(x, z);
      // Not on a road or its verge, and not in a town.
      if (lastEdge < 3.2 + hash01(seed * 3.1) * 2) return;
      if (bGrid(x, z)) return;
      const r = hash01(seed * 1.7);
      const kind = near && r < 0.18 ? 2 : r < 0.1 ? 1 : near && r < 0.32 ? 3 : 0;
      const size = kind === 3 ? 0.8 + hash01(seed * 2.3) * 0.9 : 0.7 + hash01(seed * 2.3) * 0.7;
      pos.set(x, y - 0.3, z);
      q.setFromAxisAngle(up, hash01(seed * 5.9) * Math.PI * 2);
      sc.set(size, size * (0.85 + hash01(seed * 7.1) * 0.4), size);
      const key = `${Math.floor(x / REGION)},${Math.floor(z / REGION)}`;
      let l = buckets.get(key);
      if (!l) buckets.set(key, (l = []));
      l.push({ kind, m: new THREE.Matrix4().compose(pos, q, sc), c: GREENS[Math.floor(hash01(seed * 11.3) * GREENS.length)] });
    };
    // Along both roads: thick by the road, thinner further up the slope.
    let seed = 1;
    for (const line of [UP, DOWN]) {
      for (let s = 0; s < line.len; s += 6) {
        const i = Math.round(s / line.ds);
        const h = line.h[i];
        const cx = Math.cos(h), cz = -Math.sin(h);
        for (const side of [1, -1]) {
          for (let k = 0; k < 5; k++) {
            seed++;
            const d = HALF_W + 3 + Math.pow(hash01(seed * 0.37), 1.8) * 110;
            if (k > 2 && hash01(seed * 0.91) < d / 140) continue;
            const along = (hash01(seed * 0.13) - 0.5) * 6;
            put(line.x[i] + cx * d * side + Math.sin(h) * along, line.z[i] + cz * d * side + Math.cos(h) * along, seed, d < 40);
          }
        }
      }
    }
    const geos = [TREE_GEO, TALL_GEO, FERN_GEO, BUSH_GEO];
    for (const list of buckets.values()) {
      for (let kind = 0; kind < 4; kind++) {
        const items = list.filter((t) => t.kind === kind);
        if (!items.length) continue;
        const im = new THREE.InstancedMesh(geos[kind], PLANT, items.length);
        items.forEach((t, j) => { im.setMatrixAt(j, t.m); im.setColorAt(j, C.setHex(t.c)); });
        im.castShadow = kind < 2;
        im.receiveShadow = true;
        im.computeBoundingSphere();
        im.userData.cull = kind === 3 || kind === 2 ? 500 : 1300;
        this.group.add(im);
      }
    }
  }

  /** Is (x, z) in a built-up area (so no forest there)? */
  private buildingGrid() {
    const cells = new Set<string>();
    for (const b of BUILDINGS) {
      for (let i = 0; i < b.pts.length; i += 2) {
        for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) cells.add(`${Math.floor(b.pts[i] / 20) + a},${Math.floor(b.pts[i + 1] / 20) + c}`);
      }
    }
    return (x: number, z: number) => cells.has(`${Math.floor(x / 20)},${Math.floor(z / 20)}`);
  }

  // -------------------------------------------------------------- buildings

  private buildings() {
    const groups = new Map<string, { wall: THREE.BufferGeometry[]; roof: THREE.BufferGeometry[] }>();
    BUILDINGS.forEach((b, bi) => {
      const n = b.pts.length / 2;
      const xs: number[] = [], zs: number[] = [];
      for (let i = 0; i < n; i++) { xs.push(b.pts[i * 2]); zs.push(b.pts[i * 2 + 1]); }
      let lo = 1e9, hi = -1e9;
      for (let i = 0; i < n; i++) { const y = groundAt(xs[i], zs[i]); lo = Math.min(lo, y); hi = Math.max(hi, y); }
      const base = lo - 1.5, top = hi + b.h;
      // Walls, with the window pattern every 3.3 m up and ~3.5 m along.
      const pos: number[] = [], uv: number[] = [], col: number[] = [];
      C.setHex(FACADES[bi % FACADES.length]);
      let along = 0;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const L = Math.hypot(xs[j] - xs[i], zs[j] - zs[i]);
        const u0 = along / 3.5, u1 = (along + L) / 3.5;
        along += L;
        pos.push(xs[i], base, zs[i], xs[j], base, zs[j], xs[j], top, zs[j], xs[i], base, zs[i], xs[j], top, zs[j], xs[i], top, zs[i]);
        const v0 = 0, v1 = (top - base) / 3.3;
        uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
        for (let k = 0; k < 6; k++) col.push(C.r, C.g, C.b);
      }
      const wg = new THREE.BufferGeometry();
      wg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      wg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      wg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      wg.computeVertexNormals();
      // Flat roof (the footprint, triangulated).
      const shape = new THREE.Shape(xs.map((x, i) => new THREE.Vector2(x, -zs[i])));
      const rg = new THREE.ShapeGeometry(shape);
      rg.rotateX(-Math.PI / 2);
      rg.translate(0, top, 0);
      rg.deleteAttribute('uv');
      const key = `${Math.floor(xs[0] / 600)},${Math.floor(zs[0] / 600)}`;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { wall: [], roof: [] }));
      g.wall.push(wg.index ? wg.toNonIndexed() : wg);
      g.roof.push(rg.index ? rg.toNonIndexed() : rg);
    });
    for (const g of groups.values()) {
      const walls = new THREE.Mesh(mergeGeometries(g.wall, false)!, WALL);
      walls.castShadow = walls.receiveShadow = true;
      const roofs = new THREE.Mesh(mergeGeometries(g.roof, false)!, ROOF);
      roofs.receiveShadow = true;
      walls.userData.cull = roofs.userData.cull = 4500;
      this.group.add(walls, roofs);
      for (const x of [...g.wall, ...g.roof]) x.dispose();
    }
  }

  /** The nine-storey pagoda at Chin Swee, on its hillside. */
  private pagoda() {
    const cs = LANDMARKS.find((l) => l.name === 'Chin Swee Caves Temple');
    if (!cs) return;
    const g = new THREE.Group();
    const wall = new THREE.MeshStandardMaterial({ color: 0xf4efe4, roughness: 0.7 });
    const roof = new THREE.MeshStandardMaterial({ color: 0xd8862a, roughness: 0.6 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x2f7a4a, roughness: 0.6 });
    let y = 0, r = 6.5;
    for (let k = 0; k < 9; k++) {
      const h = k === 0 ? 6 : 4.2;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.78, r * 0.82, h, 8), wall);
      body.position.y = y + h / 2;
      const eave = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.55, r * 1.18, 1.1, 8), roof);
      eave.position.y = y + h + 0.4;
      const band = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.8, r * 0.8, 0.3, 8), trim);
      band.position.y = y + h - 0.2;
      g.add(body, eave, band);
      y += h + 0.9;
      r *= 0.9;
    }
    const spire = new THREE.Mesh(new THREE.ConeGeometry(1, 6, 8), new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.7, roughness: 0.3 }));
    spire.position.y = y + 3;
    g.add(spire);
    g.traverse((o) => { o.castShadow = true; });
    g.position.set(cs.x, groundAt(cs.x, cs.z) - 1, cs.z);
    this.group.add(g);
  }

  /** Far hills all round, beyond the elevation data, so the world doesn't end at an edge. */
  private horizon() {
    const cx = (TERRAIN_BOUNDS.x0 + TERRAIN_BOUNDS.x1) / 2, cz = (TERRAIN_BOUNDS.z0 + TERRAIN_BOUNDS.z1) / 2;
    const R = Math.max(TERRAIN_BOUNDS.x1 - TERRAIN_BOUNDS.x0, TERRAIN_BOUNDS.z1 - TERRAIN_BOUNDS.z0) * 0.62;
    const seg = 96, pos: number[] = [], idx: number[] = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const h = 700 + 650 * (0.5 + 0.5 * Math.sin(a * 5 + 1)) * (0.6 + 0.4 * hash01(i * 3.3)) + 250 * Math.sin(a * 13);
      for (const [rr, y] of [[R * 0.75, 150], [R, h], [R * 1.25, 300]]) pos.push(cx + Math.cos(a) * rr, y, cz + Math.sin(a) * rr);
    }
    for (let i = 0; i < seg; i++) for (let k = 0; k < 2; k++) {
      const a = i * 3 + k, b = a + 3;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.group.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x3c5a40, roughness: 1, side: THREE.DoubleSide })));
  }

  /** Friends with phones at the start and the finish, and a starter with a shirt for a flag. */
  private crowds() {
    const P = { x: 0, y: 0, z: 0 };
    const place = (s: number, side: number, n: number) => {
      for (let k = 0; k < n; k++) {
        const look = randomRider();
        const m = buildStandingRider(look, [0x222222, 0x8a1c1c, 0x1f4e9c, 0x2e6b46, 0xd8d8d8][k % 5]);
        const ds = (k - n / 2) * 1.6 + (hash01(s + k) - 0.5);
        const x = side > 0 ? X_LEFT + 0.8 + hash01(k * 3.7 + s) * 1.6 : X_RIGHT - 0.8 - hash01(k * 3.7 + s) * 1.6;
        worldAt(s + ds, x, P);
        m.position.set(P.x, Math.max(P.y, groundAt(P.x, P.z)) , P.z);
        m.rotation.y = Math.atan2(UP.x[Math.round(s / UP.ds)] - P.x, UP.z[Math.round(s / UP.ds)] - P.z) + (hash01(k + s) - 0.5);
        m.userData.cull = 300;
        this.group.add(m);
      }
    };
    place(START_S + 6, 1, 7);
    place(START_S + 4, -1, 4);
    place(FINISH_S + 4, 1, 9);
    place(FINISH_S + 2, -1, 6);
  }
}
