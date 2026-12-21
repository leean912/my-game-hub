import * as THREE from 'three';
import type { Physics } from '../core/physics.ts';
import { chance, pick, rand } from '../core/math.ts';
import { buildCarMesh, disposeCarMesh, setLights, type CarMesh } from '../vehicle/carMesh.ts';
import { carHeight, colorFor, randomCarType, randomLorryType, randomTrafficType, type CarType } from '../vehicle/carTypes.ts';
import { EDGES, LEGAL_EDGES, isDeadEnd, lanePoint, type GEdge } from '../ai/roadGraph.ts';
import { MAP } from '../world/mapData.ts';
import { overlapDepth, type Obstacle, type Traffic } from '../ai/traffic.ts';
import type { Speaker } from './game.ts';
import { JAM_LINES as LINES, TALK } from './lines.ts';

// Random traffic jams. Every so often something stops dead in a lane near
// you: a lorry unloading, a broken-down car, or a small accident with the two
// drivers arguing. A queue of cars is already stuck behind it, more pile up
// (and honk), and after a while it clears: the blockers drive off and the
// queue gets moving again. Honking at the blocker hurries it up a little.

export type JamKind = 'lorry' | 'breakdown' | 'accident';
export const JAM_LABEL: Record<JamKind, string> = { lorry: 'lorry unloading', breakdown: 'broken-down car', accident: 'accident' };


/** How long each kind blocks the road (s). */
const DURATION: Record<JamKind, [number, number]> = { lorry: [35, 60], breakdown: [45, 75], accident: [40, 70] };

/** Blocker obstacle ids: AI treats them like double-parkers (honks, waits); kept clear of pedestrian ids. */
const ID_BASE = -5000;

interface Blocker {
  type: CarType;
  color: number;
  /** Along its lane. */
  s: number;
  obstacle: Obstacle;
  mesh: CarMesh;
  colliderHandle: number;
  lines: string[];
  /** Recorded voice (see Talker in game.ts). */
  voice: 'f1' | 'f2' | 'm1' | 'm2';
  bubble: string | null;
  bubbleT: number;
}

export interface Jam {
  id: number;
  kind: JamKind;
  lane: number;
  street: string;
  /** Where it is (for the minimap and announcements). */
  x: number;
  z: number;
  /** Seconds until it clears. */
  t: number;
  blockers: Blocker[];
  /** Cars that were already stuck behind it when it started. */
  queued: number;
  props: THREE.Object3D[];
  mats: THREE.Material[];
  talkT: number;
  turn: number;
}

export interface JamEvents {
  started(jam: Jam): void;
  cleared(jam: Jam): void;
  said(x: number, z: number, kind: 'angry' | 'sorry', text: string, voice: 'f1' | 'f2' | 'm1' | 'm2'): void;
}

const PROP_MATS = {
  red: new THREE.MeshStandardMaterial({ color: 0xd32f2f, emissive: 0x551010, roughness: 0.5, side: THREE.DoubleSide }),
  box: new THREE.MeshStandardMaterial({ color: 0xb08850, roughness: 0.9 }),
  debris: new THREE.MeshStandardMaterial({ color: 0xcfd3d6, roughness: 0.6 }),
};
const UNIT = new THREE.BoxGeometry(1, 1, 1);
const TRIANGLE = new THREE.CircleGeometry(0.34, 3);

export class Jams {
  active: Jam[] = [];
  /** Lane id -> when its last jam cleared (no new one there for a while), and the clock. */
  private clearedAt = new Map<number, number>();
  private time = 0;
  private nextId = 0;
  private group = new THREE.Group();
  private physics: Physics;
  private traffic: Traffic;
  private events: JamEvents;
  private obs: Obstacle[] = [];

  constructor(scene: THREE.Object3D, physics: Physics, traffic: Traffic, events: JamEvents) {
    this.physics = physics;
    this.traffic = traffic;
    this.events = events;
    scene.add(this.group);
  }

  /** The blockers, for AI cars and pedestrians to treat as stopped cars. */
  obstacles(): readonly Obstacle[] {
    return this.obs;
  }

  /**
   * Start a jam somewhere 45-170 m from the player (or on `opts.lane`).
   * Returns null if there's no clear spot right now.
   */
  start(px: number, pz: number, opts: { lane?: number; kind?: JamKind; queue?: number } = {}): Jam | null {
    const kind: JamKind = opts.kind ?? pick(['lorry', 'lorry', 'breakdown', 'accident'] as JamKind[]);
    // Not a lane that's just had one (its queue needs to get going: on a small map jam after jam on one street locks it up).
    const lanes = opts.lane !== undefined ? [EDGES[opts.lane]] : LEGAL_EDGES.filter((e) => e.len >= 45 && !isDeadEnd(e.id) && !MAP.segments[e.seg].noDP && !this.active.some((j) => j.lane === e.id) && !((this.clearedAt.get(e.id) ?? -Infinity) > this.time - 120));
    for (let attempt = 0; attempt < 40 && lanes.length; attempt++) {
      const e = pick(lanes);
      const s = opts.lane !== undefined ? e.len - 10 : e.len - rand(8, 14);
      const p = lanePoint(e, s);
      const d = Math.hypot(p.x - px, p.z - pz);
      if (opts.lane === undefined && (d < 45 || d > 170)) continue;
      // Straight there (blockers sit along the lane).
      const a = lanePoint(e, s - 8);
      if (a.tx * p.tx + a.tz * p.tz < 0.97) continue;
      const poses = this.blockerPoses(kind, e, s);
      if (!poses.every((q) => this.roomAt(q.x, q.z, q.h, q.type, px, pz, 10))) continue;
      return this.create(kind, e, poses, px, pz, opts.queue ?? Math.floor(rand(3, 7)));
    }
    return null;
  }

  private blockerPoses(kind: JamKind, e: GEdge, s: number) {
    const out: { type: CarType; color: number; s: number; x: number; z: number; h: number }[] = [];
    const put = (type: CarType, color: number, sAt: number, lat: number, twist: number) => {
      const q = lanePoint(e, sAt, lat);
      out.push({ type, color, s: sAt, x: q.x, z: q.z, h: Math.atan2(q.tx, q.tz) + twist });
    };
    if (kind === 'lorry') {
      const t = randomLorryType();
      put(t, colorFor(t), s, 0, 0);
    } else if (kind === 'breakdown') {
      const t = randomCarType();
      put(t, colorFor(t), s, 0, rand(-0.04, 0.04));
    }
    else {
      // Rear-ended: the second car stopped right up against the first, a bit skewed.
      const a = randomCarType(), b = randomCarType();
      put(a, colorFor(a), s, rand(-0.2, 0.2), rand(-0.08, 0.08));
      put(b, colorFor(b), s - a.length / 2 - b.length / 2 - 0.25, rand(-0.45, 0.45), rand(-0.22, 0.22));
    }
    return out;
  }

  /** Nothing (car, person, you) in the way of a car at this pose? */
  private roomAt(x: number, z: number, h: number, type: CarType, px: number, pz: number, playerGap: number, extra: Obstacle[] = []) {
    if (Math.hypot(x - px, z - pz) < playerGap) return false;
    for (const o of [...this.traffic.obstacles, ...extra]) {
      if (Math.abs(o.x - x) > 10 || Math.abs(o.z - z) > 10) continue;
      if (overlapDepth(x, z, h, type.width / 2 + 0.3, type.length / 2 + 0.5, o.x, o.z, o.heading, o.halfW, o.halfL) > 0) return false;
    }
    return true;
  }

  private create(kind: JamKind, e: GEdge, poses: ReturnType<Jams['blockerPoses']>, px: number, pz: number, queue: number): Jam {
    const id = this.nextId++;
    const jam: Jam = {
      id, kind, lane: e.id, street: e.name || 'a side street', x: poses[0].x, z: poses[0].z,
      t: rand(...DURATION[kind]), blockers: [], queued: 0, props: [], mats: [], talkT: rand(1, 2.5), turn: 0,
    };
    poses.forEach((q, k) => {
      const mesh = buildCarMesh(q.type, q.color);
      mesh.root.rotation.order = 'YXZ';
      mesh.root.position.set(q.x, 0, q.z);
      mesh.root.rotation.y = q.h;
      this.group.add(mesh.root);
      const h = carHeight(q.type);
      const col = this.physics.addStaticBox(q.x, 0.15 + (h - 0.15) / 2, q.z, q.type.width / 2, (h - 0.15) / 2, q.type.length / 2, 'car', q.h);
      const obstacle: Obstacle = {
        id: ID_BASE - ((id % 1000) * 4 + k), x: q.x, z: q.z, heading: q.h, halfW: q.type.width / 2, halfL: q.type.length / 2, isPlayer: false, vx: 0, vz: 0,
      };
      jam.blockers.push({ type: q.type, color: q.color, s: q.s, obstacle, mesh, colliderHandle: col.handle, lines: LINES[kind][k] ?? LINES[kind][0], voice: kind === 'lorry' ? 'm2' : kind === 'accident' ? (k === 0 ? 'm1' : 'f1') : chance(0.5) ? 'f2' : 'm1', bubble: null, bubbleT: 0 });
    });
    this.addProps(jam);
    this.active.push(jam);
    this.rebuildObstacles();

    // The queue that's already built up behind it.
    const last = jam.blockers[jam.blockers.length - 1];
    let sq = last.s - last.type.length / 2 - rand(1.0, 1.5);
    const placed: Obstacle[] = [];
    const sMin = Math.max(3, last.s - 45);
    for (let k = 0; k < queue && sq > sMin; ) {
      const type = randomTrafficType();
      const sc = sq - type.length / 2;
      if (sc < sMin) break;
      const q = lanePoint(e, sc);
      const h = Math.atan2(q.tx, q.tz);
      // A car already there (it'll join the queue by itself): look further back.
      if (!this.roomAt(q.x, q.z, h, type, px, pz, 8, placed)) { sq -= 2; continue; }
      k++;
      // Borrow the car from far-off traffic (out of sight), so jams don't keep adding cars to the streets.
      const spare = this.traffic.cars.find((c) => c.role === 'cruiser' && c.state === 'cruise' && c.respawn && c.path.currentTag !== e.id &&
        Math.hypot(c.x - px, c.z - pz) > 180 && Math.hypot(c.x - jam.x, c.z - jam.z) > 80);
      if (spare) this.traffic.remove(spare);
      const car = this.traffic.spawnOnLane(e.id, sc, 'cruiser', { type, color: colorFor(type) });
      car.speed = 0;
      car.respawn = !!spare; // it took a far-off car's place, so it gets replaced like that one would have been
      placed.push({ id: car.id, x: q.x, z: q.z, heading: h, halfW: type.width / 2, halfL: type.length / 2, isPlayer: false });
      jam.queued++;
      sq = sc - type.length / 2 - rand(1.0, 1.6);
    }
    this.events.started(jam);
    return jam;
  }

  /** Warning triangle, the lorry's cargo on the road, crash debris. */
  private addProps(jam: Jam) {
    const e = EDGES[jam.lane];
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, ry = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      m.rotation.y = ry;
      m.castShadow = true;
      this.group.add(m);
      jam.props.push(m);
      return m;
    };
    const last = jam.blockers[jam.blockers.length - 1];
    if (jam.kind === 'breakdown') {
      // Bonnet up, and a warning triangle on the road behind.
      const b = jam.blockers[0];
      const paint = new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.45, metalness: 0.25 });
      jam.mats.push(paint);
      const bonnet = new THREE.Mesh(UNIT, paint);
      bonnet.scale.set(b.type.width * 0.84, 0.04, 1.05);
      bonnet.position.set(0, 0.26 + b.type.bodyH + 0.42, b.type.length / 2 - 0.85);
      bonnet.rotation.x = -0.95;
      b.mesh.root.add(bonnet);
      const q = lanePoint(e, b.s - b.type.length / 2 - 6);
      const tri = add(TRIANGLE, PROP_MATS.red, q.x, 0.33, q.z, 1, 1, 1, Math.atan2(-q.tx, -q.tz));
      tri.rotation.z = Math.PI / 2; // point up
    } else if (jam.kind === 'lorry') {
      // Cartons stacked by the back door.
      const q = lanePoint(e, last.s - last.type.length / 2 - 0.7, 0.6);
      add(UNIT, PROP_MATS.box, q.x, 0.25, q.z, 0.55, 0.5, 0.55, rand(0, 1));
      add(UNIT, PROP_MATS.box, q.x, 0.72, q.z, 0.5, 0.44, 0.5, rand(0, 1));
      const r = lanePoint(e, last.s - last.type.length / 2 - 0.9, -0.3);
      add(UNIT, PROP_MATS.box, r.x, 0.22, r.z, 0.6, 0.44, 0.45, rand(0, 1));
    } else {
      // Bits of bumper and glass between the two cars.
      const a = jam.blockers[0];
      for (let k = 0; k < 7; k++) {
        const q = lanePoint(e, a.s - a.type.length / 2 - rand(-0.3, 1.2), rand(-1, 1));
        add(UNIT, k % 3 ? PROP_MATS.debris : PROP_MATS.red, q.x, 0.03, q.z, rand(0.08, 0.25), 0.04, rand(0.06, 0.2), rand(0, 3));
      }
    }
  }

  private rebuildObstacles() {
    this.obs = this.active.flatMap((j) => j.blockers.map((b) => b.obstacle));
  }

  update(dt: number, px: number, pz: number) {
    this.time += dt;
    for (const jam of this.active.slice()) {
      jam.t -= dt;
      for (const b of jam.blockers) {
        if (b.bubbleT > 0) {
          b.bubbleT -= dt;
          if (b.bubbleT <= 0) b.bubble = null;
        }
      }
      // The drivers carry on: an accident's two argue, the others grumble now and then.
      jam.talkT -= dt;
      if (jam.talkT <= 0 && Math.hypot(jam.x - px, jam.z - pz) < 60) {
        const b = jam.blockers[jam.turn % jam.blockers.length];
        this.say(b, pick(b.lines), 'angry', 2.2);
        jam.turn++;
        jam.talkT = jam.kind === 'accident' ? rand(2.2, 3) : rand(7, 11);
      }
      if (jam.t <= 0) this.end(jam, true);
    }
  }

  private say(b: Blocker, text: string, kind: 'angry' | 'sorry', secs: number) {
    b.bubble = text;
    b.bubbleT = secs;
    this.events.said(b.obstacle.x, b.obstacle.z, kind, text, b.voice);
  }

  /** The jam clears: blockers drive off as normal traffic (or just vanish when the round is reset). */
  private end(jam: Jam, driveOff: boolean) {
    for (const b of jam.blockers) {
      this.physics.removeCollider(b.colliderHandle);
      disposeCarMesh(b.mesh);
      if (driveOff) {
        const car = this.traffic.spawnOnLane(jam.lane, b.s, 'cruiser', { type: b.type, color: b.color });
        car.speed = 0;
        car.respawn = false;
      }
    }
    for (const p of jam.props) p.removeFromParent();
    for (const m of jam.mats) m.dispose();
    this.active = this.active.filter((j) => j !== jam);
    this.clearedAt.set(jam.lane, this.time);
    this.rebuildObstacles();
    if (driveOff) this.events.cleared(jam);
  }

  /** A driver stuck behind blocker `id` honked at it: its jam hurries up a little (much less than for your honk). */
  hurry(id: number) {
    const jam = this.active.find((j) => j.blockers.some((b) => b.obstacle.id === id));
    if (jam && jam.t > 8) jam.t = Math.max(8, jam.t - 0.6);
  }

  /** The player honked: a jam in front of them within 30 m hurries up a bit (and answers back). */
  honk(px: number, pz: number, heading: number) {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    let n = 0;
    for (const jam of this.active) {
      const b = jam.blockers.find((q) => {
        const rx = q.obstacle.x - px, rz = q.obstacle.z - pz, d = Math.hypot(rx, rz);
        return d < 30 && rx * fx + rz * fz > d * 0.5;
      });
      if (!b) continue;
      jam.t = Math.max(5, jam.t - 4);
      if ((!b.bubble || b.bubbleT < 0.6) && Math.random() < TALK.honked) this.say(b, pick(b.lines), 'angry', 2.2);
      n++;
    }
    return n;
  }

  speakers(out: Speaker[]) {
    for (const jam of this.active) {
      jam.blockers.forEach((b, k) => {
        if (!b.bubble) return;
        out.push({ key: `j${jam.id}-${k}`, x: b.obstacle.x, y: carHeight(b.type) + 0.3, z: b.obstacle.z, text: b.bubble, kind: 'angry', life: b.bubbleT, pin: true });
      });
    }
  }

  syncVisuals(time: number) {
    const blink = Math.floor(time * 2.6) % 2 === 0;
    for (const jam of this.active) for (const b of jam.blockers) setLights(b.mesh, { head: 0, left: blink, right: blink });
  }

  clear() {
    for (const jam of this.active.slice()) this.end(jam, false);
    this.clearedAt.clear();
  }
}
