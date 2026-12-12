import * as THREE from 'three';
import { chance, pick, rand } from '../core/math.ts';
import {
  EXITS, FINISH_S, FLYOVERS, LANE_W, START_PLAZA_S, X_EMERGENCY, X_IN, X_OUT, frameAt, laneX, worldAt, type Frame,
} from '../route/route.ts';
import { BIKE } from '../vehicle/carTypes.ts';
import { boxPart, buildBikeMesh, randomRider, riderMat } from '../vehicle/carMesh.ts';
import { buildStandingRider } from '../vehicle/bikeMesh.ts';
import type { LevelDef } from './levels.ts';

// Things on the road that aren't traffic:
// - tyre strips (a lorry's retread that came off), potholes and gravel spills;
// - road works: cones taper a lane shut for a few hundred metres (with an arrow
//   board trailer and a works lorry inside), so everyone in that lane has to
//   merge: lots of indicators, lots of chances to flash and honk;
// - in the rain, riders sheltering under the flyovers, their bikes parked in the
//   emergency lane and sticking out into the slow lane.
//
// Everything is in road coordinates (s along, x across). Meshes are only built
// for what's near you.

export type HazardKind = 'debris' | 'pothole' | 'gravel';

export interface Hazard {
  kind: HazardKind;
  s: number;
  x: number;
  /** Footprint: half length (along) and half width (across). */
  hl: number;
  hw: number;
  hit: boolean;
  mesh: THREE.Object3D | null;
}

export interface Cone { s: number; x: number; down: boolean; mesh: THREE.Object3D | null }

export interface RoadWorks {
  lane: number;
  /** Taper starts at s0, the lane is fully shut from s0 + 60 to s1. */
  s0: number;
  s1: number;
  cones: Cone[];
  /** Solid things inside the closed lane: the arrow board trailer and the works lorry. */
  blocks: { s: number; x: number; hl: number; hw: number }[];
  mesh: THREE.Group | null;
  arrow: THREE.MeshStandardMaterial | null;
}

export interface ShelterBike { s: number; x: number; r: number }

export interface Shelter {
  s: number;
  bikes: ShelterBike[];
  mesh: THREE.Group | null;
  bubble: { text: string; life: number } | null;
  talked: boolean;
  shouts: number;
}

const DEBRIS_MAT = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.95 });
const POTHOLE_MAT = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2 });
const GRAVEL_MAT = new THREE.MeshStandardMaterial({ color: 0x9c958a, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2 });
const CONE_MAT = new THREE.MeshStandardMaterial({ color: 0xff6a00, roughness: 0.6 });
const CONE_BAND = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.4, emissive: 0x555555 });
const BOARD_MAT = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.8 });
const YELLOW_MAT = new THREE.MeshStandardMaterial({ color: 0xf2c400, roughness: 0.6 });
export const CONE_GEO = new THREE.ConeGeometry(0.2, 0.72, 10).translate(0, 0.36, 0);
const BAND_GEO = new THREE.CylinderGeometry(0.115, 0.14, 0.12, 10).translate(0, 0.42, 0);
const DISC = new THREE.CircleGeometry(1, 16).rotateX(-Math.PI / 2);
const RAINCOATS = [0x2e6be6, 0xe6c22e, 0xd94848, 0x3a3a3a, 0x2e8b57, 0x7d3cc8];

export function buildCone(): THREE.Group {
  const g = new THREE.Group();
  const c = new THREE.Mesh(CONE_GEO, CONE_MAT);
  c.castShadow = true;
  g.add(c, new THREE.Mesh(BAND_GEO, CONE_BAND));
  return g;
}

export class Hazards {
  list: Hazard[] = [];
  works: RoadWorks[] = [];
  shelters: Shelter[] = [];
  private scene: THREE.Object3D | null;
  private f: Frame = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
  private p = { x: 0, y: 0, z: 0 };

  constructor(scene: THREE.Object3D | null) {
    this.scene = scene;
  }

  clear() {
    for (const h of this.list) h.mesh?.removeFromParent();
    for (const w of this.works) w.mesh?.removeFromParent();
    for (const s of this.shelters) s.mesh?.removeFromParent();
    this.list = [];
    this.works = [];
    this.shelters = [];
  }

  /** Lay out a new run's hazards. rainAt(s) tells where it's raining (riders shelter there). */
  generate(level: LevelDef, rainAt: (s: number) => number) {
    this.clear();
    const free = (s: number, margin: number) =>
      s > START_PLAZA_S + 320 && s < FINISH_S - 420 && this.works.every((w) => s < w.s0 - margin || s > w.s1 + margin);
    // Road works first (they need long clear stretches), away from the interchanges.
    for (let n = 0, tries = 0; n < level.roadWorks && tries < 40; tries++) {
      const s0 = rand(700, FINISH_S - 900);
      const len = rand(220, 320);
      if (!free(s0, 300) || !free(s0 + len, 300) || EXITS.some((e) => Math.abs(e.s - s0 - len / 2) < len / 2 + 120)) continue;
      this.works.push(this.makeWorks(chance(0.6) ? 0 : 2, s0, s0 + len));
      n++;
    }
    for (let s = 450 + rand(0, level.hazardGap); s < FINISH_S - 450; s += level.hazardGap * rand(0.6, 1.4)) {
      if (!free(s, 40)) continue;
      const r = Math.random();
      const kind: HazardKind = r < 0.45 ? 'debris' : r < 0.85 ? 'pothole' : 'gravel';
      const lane = Math.floor(Math.random() * 3);
      const x = laneX(lane) + rand(-1.1, 1.1);
      if (kind === 'debris') this.list.push({ kind, s, x, hl: 0.8, hw: 0.45, hit: false, mesh: null });
      else if (kind === 'pothole') this.list.push({ kind, s, x, hl: 0.45, hw: 0.45, hit: false, mesh: null });
      else this.list.push({ kind, s, x: laneX(lane), hl: 4, hw: 1.3, hit: false, mesh: null });
    }
    // Shelters under the flyovers where it rains.
    for (const fs of FLYOVERS) {
      if (rainAt(fs) < 0.4 || fs < START_PLAZA_S + 300 || fs > FINISH_S - 350) continue;
      const n = 3 + Math.floor(Math.random() * 5);
      const bikes: ShelterBike[] = [];
      for (let i = 0; i < n; i++) {
        // Most in the emergency lane; one or two sticking out into the slow lane.
        const out = i < 2 && chance(0.6);
        bikes.push({ s: fs - 5 + (10 * i) / n + rand(-0.5, 0.5), x: out ? X_OUT - rand(0.2, 0.7) : rand(X_OUT + 0.8, X_EMERGENCY - 0.6), r: rand(-0.5, 0.5) });
      }
      this.shelters.push({ s: fs, bikes, mesh: null, bubble: null, talked: false, shouts: 0 });
    }
  }

  private makeWorks(lane: number, s0: number, s1: number): RoadWorks {
    // The cone line runs between the closed lane and the open one next to it, tapering in from the road edge.
    const edge = lane === 0 ? X_OUT : X_IN;
    const boundary = lane === 0 ? X_OUT - LANE_W : X_IN + LANE_W;
    const lineAt = (s: number) => {
      if (s < s0 + 60) return edge + (boundary - edge) * ((s - s0) / 60);
      if (s > s1 - 25) return boundary + (edge - boundary) * ((s - (s1 - 25)) / 25);
      return boundary;
    };
    const cones: Cone[] = [];
    for (let s = s0; s <= s1; s += s < s0 + 60 || s > s1 - 25 ? 5 : 10) cones.push({ s, x: lineAt(s), down: false, mesh: null });
    const mid = laneX(lane);
    return {
      lane, s0, s1, cones,
      blocks: [
        { s: s0 + 64, x: mid, hl: 1.4, hw: 1.0 },                     // arrow board trailer
        { s: s0 + (s1 - s0) * 0.55, x: mid, hl: 3.3, hw: 1.1 },       // works lorry
      ],
      mesh: null, arrow: null,
    };
  }

  /** The lane shut by road works at s, or -1. */
  closedLane(s: number): number {
    for (const w of this.works) if (s > w.s0 + 20 && s < w.s1 - 10) return w.lane;
    return -1;
  }

  /** Build meshes for what's near, drop what's behind. */
  update(playerS: number, time: number) {
    const near = (s: number) => s > playerS - 60 && s < playerS + 800;
    for (const h of this.list) {
      if (near(h.s) && !h.mesh) this.buildHazard(h);
      else if (!near(h.s) && h.mesh) { h.mesh.removeFromParent(); h.mesh = null; }
    }
    for (const w of this.works) {
      const isNear = w.s1 > playerS - 60 && w.s0 < playerS + 800;
      if (isNear && !w.mesh) this.buildWorks(w);
      else if (!isNear && w.mesh) { w.mesh.removeFromParent(); w.mesh = null; for (const c of w.cones) c.mesh = null; }
      if (w.arrow) w.arrow.emissiveIntensity = Math.floor(time * 2) % 2 ? 2.5 : 0.2;
    }
    for (const sh of this.shelters) {
      if (near(sh.s) && !sh.mesh) this.buildShelter(sh);
      else if (!near(sh.s) && sh.mesh) { sh.mesh.removeFromParent(); sh.mesh = null; }
    }
  }

  private place(o: THREE.Object3D, s: number, x: number, yaw = 0) {
    const f = frameAt(s, this.f);
    const p = worldAt(s, x, this.p);
    o.position.set(p.x, p.y, p.z);
    o.rotation.set(-Math.atan(f.grade), f.h + yaw, 0, 'YXZ');
  }

  private buildHazard(h: Hazard) {
    let m: THREE.Object3D;
    if (h.kind === 'debris') {
      // A strip of tyre tread, curled.
      const g = new THREE.Group();
      g.add(boxPart(DEBRIS_MAT, 0.32, 0.12, 1.5, 0, 0.06, 0, 0), boxPart(DEBRIS_MAT, 0.3, 0.1, 0.6, 0.18, 0.14, 0.5, 0.5), boxPart(DEBRIS_MAT, 0.28, 0.1, 0.5, -0.15, 0.1, -0.6, -0.4));
      g.children.forEach((c) => (c.rotation.y = rand(-0.4, 0.4)));
      m = g;
    } else if (h.kind === 'pothole') {
      const d = new THREE.Mesh(DISC, POTHOLE_MAT);
      d.scale.set(0.5, 1, 0.42);
      d.position.y = 0.015;
      m = new THREE.Group().add(d);
    } else {
      const d = new THREE.Mesh(DISC, GRAVEL_MAT);
      d.scale.set(1.4, 1, 4.2);
      d.position.y = 0.015;
      m = new THREE.Group().add(d);
    }
    this.place(m, h.s, h.x, rand(-0.3, 0.3));
    h.mesh = m;
    this.scene?.add(m);
  }

  private buildWorks(w: RoadWorks) {
    const g = new THREE.Group();
    for (const c of w.cones) {
      if (c.down) continue;
      const cone = buildCone();
      this.place(cone, c.s, c.x);
      c.mesh = cone;
      g.add(cone);
    }
    // Arrow board trailer: a yellow trailer with a flashing amber arrow pointing to the open lane.
    const [b0, b1] = w.blocks;
    const arrow = new THREE.MeshStandardMaterial({ color: 0x664400, emissive: 0xffa000, emissiveIntensity: 2 });
    const trailer = new THREE.Group();
    trailer.add(
      boxPart(YELLOW_MAT, 1.8, 0.6, 2.4, 0, 0.6, 0),
      boxPart(BOARD_MAT, 2.0, 1.3, 0.12, 0, 1.75, -0.9),
      boxPart(arrow, 1.1, 0.22, 0.04, 0, 1.75, -0.98),
    );
    // The arrow's point, toward the open lane (the board faces the traffic coming up behind it).
    const tip = boxPart(arrow, 0.4, 0.4, 0.04, (w.lane === 0 ? -1 : 1) * 0.55, 1.75, -0.98);
    tip.rotation.z = Math.PI / 4;
    trailer.add(tip);
    const holder = new THREE.Group().add(trailer);
    this.place(holder, b0.s, b0.x);
    g.add(holder);
    const lorry = new THREE.Group();
    lorry.add(boxPart(YELLOW_MAT, 2.2, 1.6, 2.0, 0, 1.3, 2.2), boxPart(riderMat(0x6b6b6b), 2.3, 1.0, 4.4, 0, 1.0, -1.0), boxPart(BOARD_MAT, 2.2, 0.5, 6.6, 0, 0.45, 0));
    for (let i = 0; i < 2; i++) {
      const worker = buildStandingRider(randomRider(), 0xff7a00);
      worker.position.set(i ? 1.6 : -1.5, 0, i ? -3 : 3.8);
      lorry.add(worker);
    }
    const holder2 = new THREE.Group().add(lorry);
    this.place(holder2, b1.s, b1.x);
    g.add(holder2);
    w.mesh = g;
    w.arrow = arrow;
    this.scene?.add(g);
  }

  private buildShelter(sh: Shelter) {
    const g = new THREE.Group();
    for (const b of sh.bikes) {
      const bike = buildBikeMesh(BIKE, pick([0x1f4e9c, 0xb3202a, 0x161616, 0xf2f2f2, 0x2e6b46]), null);
      const look = randomRider();
      const rider = buildStandingRider(look, pick(RAINCOATS));
      rider.position.set(rand(0.6, 0.9), 0, rand(-0.4, 0.4));
      rider.rotation.y = rand(-2, 2);
      const holder = new THREE.Group().add(bike.root, rider);
      this.place(holder, b.s, b.x, b.r + 0.3);
      g.add(holder);
    }
    sh.mesh = g;
    this.scene?.add(g);
  }

  /** Knock a cone flying: returns its mesh (now the caller's to animate) or null. */
  knockCone(c: Cone): THREE.Object3D | null {
    c.down = true;
    const m = c.mesh;
    c.mesh = null;
    if (m) {
      m.updateWorldMatrix(true, false);
      const world = m.matrixWorld.clone();
      m.removeFromParent();
      world.decompose(m.position, m.quaternion, m.scale);
    }
    return m;
  }

  /** Where a shelter's riders are (for their speech bubble). */
  shelterHead(sh: Shelter, out: { x: number; y: number; z: number }) {
    const b = sh.bikes[Math.floor(sh.bikes.length / 2)];
    const p = worldAt(b.s, b.x + 0.8, out);
    out.y = p.y + 2.3;
    return out;
  }
}
