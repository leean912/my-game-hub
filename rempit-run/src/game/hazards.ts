import * as THREE from 'three';
import { chance, pick, rand } from '../core/math.ts';
import {
  EXITS, FINISH_S, FLYOVERS, LANE_W, START_PLAZA_S, X_EMERGENCY, X_IN, X_OUT, frameAt, laneX, worldAt, type Frame,
} from '../route/route.ts';
import { LORRY, colorFor, randomBikeType } from '../vehicle/carTypes.ts';
import { buildBikeMesh, buildCarMesh, disposeCarMesh, setLights, type CarMesh } from '../vehicle/carMesh.ts';
import { buildStanding, randomRider } from '../vehicle/people.ts';
import { MATT, SHINY, Sculpt } from '../vehicle/sculpt.ts';
import { VehicleMaterial } from '../vehicle/vehicleGeo.ts';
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
  /** The arrow board's flashing amber lamps, and the works lorry's hazard lights. */
  arrow: VehicleMaterial | null;
  lorry: CarMesh | null;
}

export interface ShelterBike { s: number; x: number; r: number }

export interface Shelter {
  s: number;
  bikes: ShelterBike[];
  mesh: THREE.Group | null;
  parked?: CarMesh[];
  bubble: { text: string; life: number } | null;
  talked: boolean;
  shouts: number;
}

/** Everything here that isn't a vehicle: cones, tyre strips, the arrow board. White lamps (1) are the cones' reflective bands. */
const THINGS = new VehicleMaterial();
const POTHOLE_MAT = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
const RAINCOATS = [0x2e6be6, 0xe6c22e, 0xd94848, 0x3a3a3a, 0x2e8b57, 0x7d3cc8];

/** Reflective bands light up in the headlights after dark. */
export const setHazardNight = (night: boolean) => THINGS.lamps(night ? 0.55 : 0.05, 0, 0, 0, 0);

const CONE_GEO = (() => {
  const s = new Sculpt(), OR = 0xff5a00;
  s.box([0.38, 0.035, 0.38], [0, 0.018, 0], 0x1b1c1f);
  const r = (y: number) => 0.142 - (y - 0.035) * 0.165;
  const band = (y0: number, y1: number, col: number) => s.loft([[0, y0, 0, r(y0), r(y0)], [0, y1, 0, r(y1), r(y1)]], col, SHINY, 12);
  band(0.035, 0.28, OR);
  s.lamp = 1;
  band(0.28, 0.4, 0xf4f4f2);
  s.lamp = 0;
  band(0.4, 0.5, OR);
  s.lamp = 1;
  band(0.5, 0.58, 0xf4f4f2);
  s.lamp = 0;
  band(0.58, 0.75, OR);
  return s.build();
})();

export function buildCone(): THREE.Mesh {
  const c = new THREE.Mesh(CONE_GEO, THINGS);
  c.castShadow = true;
  return c;
}

/** A few strips of tread off a lorry's tyre, curled up on the road. */
const TYRE_GEO = (() => {
  const s = new Sculpt();
  const strip = (x: number, z: number, len: number, w: number, yaw: number, curl: number) => {
    const n = 7, c = Math.cos(yaw), k = Math.sin(yaw);
    const at = (i: number, side: number, up: number): [number, number, number] => {
      const t = i / n - 0.5, l = t * len, o = side * w * (0.5 - 0.12 * Math.abs(Math.sin(i * 2.3)));
      const y = 0.02 + up + Math.max(0, Math.abs(t) - 0.2) ** 1.6 * curl;
      return [x + o * c + l * k, y, z - o * k + l * c];
    };
    for (let i = 0; i < n; i++) {
      const col = i % 2 ? 0x141416 : 0x1f2023;
      s.quad(at(i, -1, 0.045), at(i + 1, -1, 0.045), at(i + 1, 1, 0.045), at(i, 1, 0.045), col);
      s.quad(at(i, 1, 0), at(i, 1, 0.045), at(i + 1, 1, 0.045), at(i + 1, 1, 0), 0x0e0e10).quad(at(i, -1, 0.045), at(i, -1, 0), at(i + 1, -1, 0), at(i + 1, -1, 0.045), 0x0e0e10);
      s.quad(at(i, 1, 0), at(i + 1, 1, 0), at(i + 1, -1, 0), at(i, -1, 0), 0x3a3a3c);
    }
  };
  strip(0, 0, 1.7, 0.34, 0.1, 1.5);
  strip(0.3, 0.55, 0.7, 0.26, -0.7, 2.2);
  strip(-0.28, -0.5, 0.55, 0.24, 1.0, 1.2);
  return s.build();
})();

/** A flat patch with a ragged edge, `rings`: how far out (0..1) and the colour there. Lies just above the road. */
function patchGeo(rx: number, rz: number, rings: [number, number][], seed: number) {
  const n = 18, pos: number[] = [], col: number[] = [], idx: number[] = [], c = new THREE.Color();
  rings.forEach(([r, hex], k) => {
    c.setHex(hex);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, q = r * (k ? 1 + 0.22 * Math.sin(i * 2.7 + seed) + 0.12 * Math.sin(i * 5.1 + seed * 3) : 1);
      pos.push(Math.cos(a) * rx * q, 0.012, Math.sin(a) * rz * q);
      col.push(c.r, c.g, c.b);
      if (!k) continue;
      const j = (i + 1) % n, o = (k - 1) * n, p = k * n;
      idx.push(o + i, p + j, p + i, o + i, o + j, p + j);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const POTHOLE_GEO = patchGeo(0.52, 0.46, [[0, 0x18130f], [0.62, 0x1d1814], [0.85, 0x2e2a26], [1, 0x6c6a66]], 1.3);
const GRAVEL_GEO = patchGeo(1.5, 4.4, [[0, 0x8f877a], [0.45, 0x8a8377], [0.8, 0x77736b], [1.05, 0x5c5c5c]], 4.1);
/** Loose stones over a gravel spill. */
const STONES_GEO = (() => {
  const s = new Sculpt();
  for (let i = 0; i < 90; i++) {
    const a = i * 2.4, r = Math.sqrt((i + 0.5) / 90), q = 0.025 + ((i * 7) % 5) * 0.011;
    s.ball([Math.cos(a) * r * 1.5, q * 0.6, Math.sin(a) * r * 4.5], [q * 1.2, q, q], [0xa9a196, 0x8d867b, 0xbfb8ac][i % 3], MATT, 0, i);
  }
  return s.build();
})();

/** The arrow board: a two-wheeled trailer with a black board of amber lamps, the arrow pointing to `side` (+1 = left). It faces -Z. */
function arrowBoard(side: number) {
  const s = new Sculpt(), Y = 0xf2b400, D = 0x1d1f23;
  s.box([1.7, 0.5, 1.9], [0, 0.72, 0.1], Y, SHINY).box([1.74, 0.08, 1.95], [0, 0.45, 0.1], D);
  s.limb([0, 0.45, 1.0], [0, 0.42, 1.9], 0.05, 0.04, D).limb([0, 0.42, 1.85], [0, 0.02, 1.85], 0.03, 0.03, D);
  for (const k of [1, -1]) {
    s.ring([0.92 * k, 0.32, 0], [[-0.09, 0.18], [-0.09, 0.3], [0, 0.32], [0.09, 0.3], [0.09, 0.18]], 0x17181b, MATT, 14).ring([0.92 * k, 0.32, 0], [[-0.05, 0.18], [0.05, 0.18], [0.05, 0.03], [-0.05, 0.03]], 0x9aa0a6, SHINY, 10);
    s.limb([0.7 * k, 0.9, -0.75], [0.7 * k, 2.5, -0.75], 0.035, 0.035, 0x8a8f96);
  }
  s.box([2.1, 1.35, 0.1], [0, 1.95, -0.8], D).box([2.18, 0.06, 0.13], [0, 2.63, -0.8], Y, SHINY).box([2.18, 0.06, 0.13], [0, 1.27, -0.8], Y, SHINY);
  // Red and white chevrons along the bottom.
  for (let i = 0; i < 6; i++) s.box([0.28, 0.22, 0.02], [-0.76 + i * 0.305, 0.72, -0.86], i % 2 ? 0xf4f4f0 : 0xd0202a, SHINY);
  s.lamp = 4;
  const lamp = (x: number, y: number) => s.box([0.13, 0.13, 0.05], [x * side, 1.95 + y, -0.86], 0x8a5a10, SHINY, 0, 0, Math.PI / 4);
  for (const x of [-0.72, -0.48, -0.24, 0, 0.24, 0.48]) lamp(x, 0);
  for (const [x, y] of [[0.74, 0], [0.55, 0.2], [0.55, -0.2], [0.36, 0.4], [0.36, -0.4]]) lamp(x, y);
  s.lamp = 0;
  return s.build();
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
    for (const w of this.works) this.dropWorks(w);
    for (const s of this.shelters) this.dropShelter(s);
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
        { s: s0 + (s1 - s0) * 0.55, x: mid, hl: LORRY.length / 2 + 0.1, hw: LORRY.width / 2 }, // works lorry
      ],
      mesh: null, arrow: null, lorry: null,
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
      else if (!isNear && w.mesh) this.dropWorks(w);
      const lit = Math.floor(time * 2) % 2 === 1;
      w.arrow?.lamps(0, 0, 0, lit ? 2.6 : 0.05, lit ? 2.6 : 0.05);
      if (w.lorry) setLights(w.lorry, { left: lit, right: lit });
    }
    for (const sh of this.shelters) {
      if (near(sh.s) && !sh.mesh) this.buildShelter(sh);
      else if (!near(sh.s) && sh.mesh) this.dropShelter(sh);
    }
  }

  private place(o: THREE.Object3D, s: number, x: number, yaw = 0) {
    const f = frameAt(s, this.f);
    const p = worldAt(s, x, this.p);
    o.position.set(p.x, p.y, p.z);
    o.rotation.set(-Math.atan(f.grade), f.h + yaw, 0, 'YXZ');
  }

  private buildHazard(h: Hazard) {
    const m = new THREE.Group();
    const add = (g: THREE.BufferGeometry, mat: THREE.Material, shadow: boolean) => {
      const o = new THREE.Mesh(g, mat);
      o.castShadow = shadow;
      o.receiveShadow = true;
      m.add(o);
    };
    if (h.kind === 'debris') add(TYRE_GEO, THINGS, true);
    else if (h.kind === 'pothole') add(POTHOLE_GEO, POTHOLE_MAT, false);
    else {
      add(GRAVEL_GEO, POTHOLE_MAT, false);
      add(STONES_GEO, THINGS, false);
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
    // Arrow board trailer: a yellow trailer with an arrow of flashing amber lamps pointing to the open lane.
    const [b0, b1] = w.blocks;
    w.arrow = new VehicleMaterial();
    const trailer = new THREE.Mesh(arrowBoard(w.lane === 0 ? -1 : 1), w.arrow);
    trailer.castShadow = trailer.receiveShadow = true;
    const holder = new THREE.Group().add(trailer);
    this.place(holder, b0.s, b0.x);
    g.add(holder);
    // The works lorry, hazards on, and its crew.
    w.lorry = buildCarMesh(LORRY, 0xf2b400);
    const holder2 = new THREE.Group().add(w.lorry.root);
    for (let i = 0; i < 3; i++) {
      const worker = buildStanding(randomRider(), 0xff6a00, i === 1 ? 0xf4f4f0 : 0xf2c400);
      worker.position.set([-1.45, 1.6, 0.3][i], 0, [4.0, -3.6, 5.2][i]);
      worker.rotation.y = [2.6, 0.4, -2.2][i];
      holder2.add(worker);
    }
    this.place(holder2, b1.s, b1.x);
    g.add(holder2);
    w.mesh = g;
    this.scene?.add(g);
  }

  private dropWorks(w: RoadWorks) {
    if (w.lorry) disposeCarMesh(w.lorry);
    w.arrow?.dispose();
    w.mesh?.removeFromParent();
    w.mesh = w.arrow = w.lorry = null;
    for (const c of w.cones) c.mesh = null;
  }

  private buildShelter(sh: Shelter) {
    const g = new THREE.Group();
    for (const b of sh.bikes) {
      const t = randomBikeType();
      const bike = buildBikeMesh(t, colorFor(t), null);
      bike.mat.lamps(0, 0, 0, 0, 0); // engine off
      const rider = buildStanding(randomRider(), pick(RAINCOATS));
      rider.position.set(rand(0.6, 0.9), 0, rand(-0.4, 0.4));
      rider.rotation.y = rand(-2, 2);
      const holder = new THREE.Group().add(bike.root, rider);
      this.place(holder, b.s, b.x, b.r + 0.3);
      g.add(holder);
      (sh.parked ??= []).push(bike);
    }
    sh.mesh = g;
    this.scene?.add(g);
  }

  private dropShelter(sh: Shelter) {
    for (const b of sh.parked ?? []) disposeCarMesh(b);
    sh.parked = [];
    sh.mesh?.removeFromParent();
    sh.mesh = null;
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
