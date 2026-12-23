import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BUILDINGS, DOWN, FINISH_S, HALF_W, LANDMARKS, SIDE_ROADS, START_S, UP, X_LEFT, X_RIGHT, hash01, worldAt } from '../route/route.ts';
import { PEOPLE_MAT, buildStanding, randomRider } from '../vehicle/people.ts';
import { TERRAIN_BOUNDS, groundAt } from './terrain.ts';
import { Buildings } from './buildings.ts';
import { buildForest, type Clearing } from './plants.ts';
import { sceneryGeo } from './sceneryModels.ts';
import type { Culler } from './cull.ts';

// What's on the land: the rainforest (plants.ts), the buildings from OpenStreetMap (buildings.ts), the temple at
// Chin Swee (a pagoda, an archway over its road and pavilions), a ring of far hills on the horizon, and the crowd at
// the start and the finish.

/** Polyfork's models (and the pagoda's stand-in): vertex colours. */
const MODEL_MAT = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.75 });

export class Scenery {
  readonly group = new THREE.Group();

  private cull: Culler;

  constructor(cull: Culler) {
    this.cull = cull;
    const clearings = this.chinSwee();
    buildForest(this.group, clearings);
    this.group.add(new Buildings().group);
    this.horizon();
    this.crowds();
    this.group.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
    this.group.updateMatrixWorld(true);
    this.group.traverse((o) => {
      const d = o.userData.cull as number | undefined;
      if (d) this.cull.add(o, d, (o.userData.cullFrom as number | undefined) ?? 0);
    });
  }

  // -------------------------------------------------------------- Chin Swee

  /**
   * The Chin Swee temple on its hillside: the nine-storey pagoda, a paifang archway over the temple's road, and
   * pavilions at the lookout and by the holy water (Polyfork models, their roofs repainted in orange glazed tiles).
   * Returns the ground they stand on, kept clear of trees.
   */
  private chinSwee(): Clearing[] {
    const cs = LANDMARKS.find((l) => l.name === 'Chin Swee Caves Temple');
    if (!cs) return [];
    const clearings: Clearing[] = [];
    const place = (geo: THREE.BufferGeometry, x: number, z: number, y: number, scale: number, rotY: number, cull: number) => {
      const m = new THREE.Mesh(geo, MODEL_MAT);
      m.position.set(x, y, z);
      m.scale.setScalar(scale);
      m.rotation.y = rotY;
      m.castShadow = m.receiveShadow = true;
      m.userData.cull = cull;
      this.group.add(m);
    };

    // The pagoda, ~36 m tall, on clear ground near the temple.
    const pagoda = sceneryGeo('pagoda');
    const pScale = pagoda ? 36 / (pagoda.boundingBox!.max.y - pagoda.boundingBox!.min.y) : 1;
    const pR = pagoda ? pagoda.boundingSphere!.radius * 0.5 * pScale : 8;
    const spot = clearSpot(cs.x, cs.z, pR + 2);
    if (spot) {
      const y = groundAt(spot[0], spot[1]) - 0.6;
      if (pagoda) place(pagoda, spot[0], spot[1], y, pScale, 0.3, 3000);
      else this.pagodaStandIn(spot[0], spot[1], y);
      clearings.push({ x: spot[0], z: spot[1], r: pR + 4 });
    }

    // The archway, across the temple's road where it's nearest the temple.
    const arch = sceneryGeo('archway');
    if (arch) {
      let best: { x: number; z: number; y: number; dx: number; dz: number; d: number } | null = null;
      for (const r of SIDE_ROADS) {
        if (r.w < 5) continue;
        for (let i = 1; i < r.x.length - 1; i++) {
          const d = Math.hypot(r.x[i] - cs.x, r.z[i] - cs.z);
          if (d > 25 && d < 60 && (!best || d < best.d) && clearOfRace(r.x[i], r.z[i], 12)) {
            best = { x: r.x[i], z: r.z[i], y: r.y[i], dx: r.x[i + 1] - r.x[i - 1], dz: r.z[i + 1] - r.z[i - 1], d };
          }
        }
      }
      if (best) {
        place(arch, best.x, best.z, Math.max(best.y, groundAt(best.x, best.z)) - 0.1, 1.5, Math.atan2(-best.dx, -best.dz), 1200);
        clearings.push({ x: best.x, z: best.z, r: 9 });
      }
    }

    // Pavilions at the lookout and by the holy water.
    const pav = sceneryGeo('pavilion');
    if (pav) {
      for (const name of ['Lookout Point', 'Holy Water']) {
        const l = LANDMARKS.find((q) => q.name === name);
        const at = l && clearSpot(l.x, l.z, 5.5);
        if (!at) continue;
        place(pav, at[0], at[1], groundAt(at[0], at[1]) - 0.2, 1.4, hash01(at[0]) * Math.PI, 900);
        clearings.push({ x: at[0], z: at[1], r: 7 });
      }
    }
    return clearings;
  }

  /** The pagoda without its model: nine octagonal storeys, white walls, orange eaves, a gold spire. */
  private pagodaStandIn(x: number, z: number, y0: number) {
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
    g.position.set(x, y0, z);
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

  /** Friends come to watch the start and the finish (each group is one mesh). */
  private crowds() {
    const P = { x: 0, y: 0, z: 0 };
    const place = (s: number, side: number, n: number) => {
      const road = worldAt(s, 0), parts: THREE.BufferGeometry[] = [];
      for (let k = 0; k < n; k++) {
        const m = buildStanding(randomRider(), [0x222222, 0x8a1c1c, 0x1f4e9c, 0x2e6b46, 0xd8d8d8][k % 5]);
        const ds = (k - n / 2) * 1.6 + (hash01(s + k) - 0.5);
        const x = side > 0 ? X_LEFT + 0.8 + hash01(k * 3.7 + s) * 1.6 : X_RIGHT - 0.8 - hash01(k * 3.7 + s) * 1.6;
        worldAt(s + ds, x, P);
        m.position.set(P.x - road.x, Math.max(P.y, groundAt(P.x, P.z)) - road.y, P.z - road.z);
        m.rotation.y = Math.atan2(road.x - P.x, road.z - P.z) + (hash01(k + s) - 0.5);
        m.updateMatrix();
        parts.push(m.geometry.applyMatrix4(m.matrix));
      }
      const crowd = new THREE.Mesh(mergeGeometries(parts, false)!, PEOPLE_MAT);
      for (const g of parts) g.dispose();
      crowd.castShadow = crowd.receiveShadow = true;
      crowd.position.set(road.x, road.y, road.z);
      crowd.userData.cull = 300;
      this.group.add(crowd);
    };
    place(START_S + 6, 1, 7);
    place(START_S + 4, -1, 4);
    place(FINISH_S + 4, 1, 9);
    place(FINISH_S + 2, -1, 6);
  }
}

/** Far enough from the race road and the way down (m beyond their edges)? */
function clearOfRace(x: number, z: number, gap: number) {
  for (const line of [UP, DOWN]) {
    for (let i = 0; i < line.x.length; i += 2) {
      if ((line.x[i] - x) ** 2 + (line.z[i] - z) ** 2 < (HALF_W + gap) ** 2) return false;
    }
  }
  return true;
}

/** The nearest spot to (x, z) with `r` m of room: off every road and out of every footprint. */
function clearSpot(x: number, z: number, r: number): [number, number] | null {
  const ok = (px: number, pz: number) => {
    if (!clearOfRace(px, pz, r + 2)) return false;
    for (const sr of SIDE_ROADS) {
      for (let i = 0; i < sr.x.length; i++) if ((sr.x[i] - px) ** 2 + (sr.z[i] - pz) ** 2 < (sr.w / 2 + r + 1.5) ** 2) return false;
    }
    for (const b of BUILDINGS) {
      for (let i = 0; i < b.pts.length; i += 2) if ((b.pts[i] - px) ** 2 + (b.pts[i + 1] - pz) ** 2 < (r + 1) ** 2) return false;
      if (insideFootprint(b.pts, px, pz)) return false;
    }
    return true;
  };
  for (let d = 0; d <= 60; d += 3) {
    const steps = Math.max(1, Math.round((2 * Math.PI * d) / 4));
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2;
      const px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d;
      if (ok(px, pz)) return [px, pz];
    }
  }
  return null;
}

function insideFootprint(pts: number[], x: number, z: number) {
  let c = false;
  const n = pts.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i * 2], zi = pts[i * 2 + 1], xj = pts[j * 2], zj = pts[j * 2 + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
