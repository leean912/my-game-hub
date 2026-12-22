import * as THREE from 'three';
import { Traffic } from '../ai/traffic.ts';
import type { PlayerBike } from '../vehicle/playerBike.ts';
import type { LampSpots } from '../vehicle/vehicleGeo.ts';
import { frameAt, worldAt } from '../route/route.ts';
import { AMBER_RGB, FLOOD_RGB, Glows, HEAD_POOL, HEAD_RGB, STREET_RGB, TAIL_RGB } from './glow.ts';
import { lampsIn } from './streetLights.ts';
import { Streaks } from './wetLights.ts';

// After dark (and in a storm) everything on the road drives with its lights on, as in Parking
// Rush. The lamps on the models are lit (setLights), but from a distance they're a pixel or two,
// so each lamp also gets a soft glow, seen only from the side it faces (headlights coming at
// you, tail lamps going away, brighter when braking, indicators blinking), and every vehicle's
// headlights throw a pool of light on the road ahead of it (yours are the longest, and there's a
// real light as well, main.ts). In the wet they all, and the street lights, shine back off the road
// too. Three draw calls in all, however much traffic there is.

const MAX_POOLS = 160;
/** Pools out to this far from the camera (a sliver on the road by then); the lamps' glow carries right down the highway. */
const POOL_FAR = 420;

const smooth = (a: number, b: number, t: number) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };

export interface LampVehicle {
  /** Where it is (its world matrix: origin on the ground under its middle, nose +Z), and how far along the road. */
  m: THREE.Matrix4;
  s: number;
  spots: LampSpots;
  /** Its size (the pool starts at its nose). */
  length: number;
  width: number;
  bike?: boolean;
  heavy?: boolean;
  braking?: boolean;
  /** Flashing its headlights right now. */
  flash?: boolean;
  /** Which indicator is lit right now: +1 left, -1 right. */
  signal?: number;
  /** A pool of light on the road ahead of it. */
  pool?: boolean;
  /** Your own beam: longer and wider (it comes on top of the real light that picks out what's ahead). */
  you?: boolean;
}

export class NightLights {
  readonly group = new THREE.Group();
  private glows = new Glows(1600, true);
  private streaks = new Streaks();
  private pools: THREE.InstancedMesh;
  private nPools = 0;
  private nHeads = 0;
  private nTails = 0;
  private cam = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private to = new THREE.Vector3();
  private p = new THREE.Vector3();
  private o = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private s = new THREE.Vector3();
  private mm = new THREE.Matrix4();
  on = false;

  constructor() {
    this.pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), HEAD_POOL, MAX_POOLS);
    this.pools.count = 0;
    this.pools.frustumCulled = false;
    this.pools.renderOrder = 2;
    this.group.add(this.pools, this.streaks.mesh, this.glows.points);
    this.group.visible = false;
  }

  setOn(on: boolean) {
    this.on = on;
    this.group.visible = on;
  }

  /** How many lamps are glowing, pools are lit and streaks shine on the road right now (tests). */
  get counts() { return { heads: this.nHeads, tails: this.nTails, pools: this.nPools, streaks: this.streaks.n }; }

  /** After the vehicles have been placed for this frame, and the camera has moved. `wet`: how wet the road is, `street`: how brightly the street lights burn (0..1). */
  update(cam: THREE.Vector3, traffic: Traffic, player: PlayerBike, playerBraking: boolean, wet = 0, street = 0) {
    const f = frameAt(player.s), camS = player.s + (cam.x - f.x) * Math.sin(f.h) + (cam.z - f.z) * Math.cos(f.h);
    this.begin(cam, camS, wet);
    if (this.on && wet > 0.03 && street > 0) {
      for (const l of lampsIn(camS - 60, camS + 240)) {
        if (l.kind === 'canopy' || l.kind === 'lot') continue;
        const p = worldAt(l.s, l.x, this.p), mast = l.kind === 'mast';
        this.streaks.add(p.x, p.y + l.h, p.z, l.s, mast ? FLOOD_RGB : STREET_RGB, (mast ? 1.6 : 1.3) * street, mast ? 5 : 3);
      }
    }
    if (this.on) {
      for (const c of traffic.cars) {
        const t = c.type;
        this.vehicle({
          m: c.mesh.root.matrix, s: c.s, spots: c.mesh.spots, length: t.length, width: t.width, bike: t.bike, heavy: t.heavy,
          braking: Traffic.braking(c), flash: c.flashT > 0, signal: traffic.blink ? c.signal : 0, pool: true,
        });
      }
      for (const o of traffic.oncoming) this.vehicle({ m: o.m, s: o.s, spots: o.spots, length: o.type.length, width: o.type.width, heavy: o.type.heavy, pool: true });
      const r = player.rig;
      if (player.state === 'riding' && r.root.visible) {
        r.root.updateMatrixWorld(true);
        this.vehicle({ m: r.lean.matrixWorld, s: player.s, spots: r.spots, length: player.spec.length, width: 0.6, bike: true, braking: playerBraking, pool: true, you: true });
      }
    }
    this.end();
  }

  /** Start a frame: the camera, how far along the road it is, and how wet the road is. */
  begin(cam: THREE.Vector3, s: number, wet: number) {
    this.cam.copy(cam);
    this.streaks.begin(cam, s, wet);
    this.glows.n = this.nPools = this.nHeads = this.nTails = 0;
  }

  /** One vehicle with its lights on: its lamps' glow (from the side each faces) and the pool ahead of it. */
  vehicle(v: LampVehicle) {
    if (!this.on) return;
    const m = v.m;
    this.o.setFromMatrixPosition(m);
    const d = this.o.distanceTo(this.cam);
    this.fwd.setFromMatrixColumn(m, 2).normalize();
    this.to.subVectors(this.cam, this.o).normalize();
    const facing = this.fwd.dot(this.to);
    const hk = smooth(-0.1, 0.4, facing), tk = smooth(-0.1, 0.4, -facing);
    const lamps = (spots: THREE.Vector3[], dz: number, rgb: readonly number[], k: number, size: number) => {
      for (const s of spots) {
        this.p.set(s.x, s.y, s.z + dz).applyMatrix4(m);
        this.glows.add(this.p.x, this.p.y, this.p.z, rgb, k, size);
        this.streaks.add(this.p.x, this.p.y, this.p.z, v.s, rgb, k, size);
      }
      return spots.length;
    };
    if (hk > 0.02) this.nHeads += lamps(v.spots.head, 0.1, HEAD_RGB, hk * (v.flash ? 1.8 : 1), v.flash ? 2.4 : 1.7);
    if (tk > 0.02) this.nTails += lamps(v.spots.tail, -0.1, TAIL_RGB, tk * (v.braking ? 1.6 : 0.85), v.braking ? 1.35 : 0.95);
    if (v.signal) {
      // At its corner, on whichever end you see.
      const spots = facing > 0 ? v.spots.head : v.spots.tail, s = spots[0];
      this.p.set(v.signal * v.width * 0.45, s.y, s.z + (facing > 0 ? 0.1 : -0.1)).applyMatrix4(m);
      this.glows.add(this.p.x, this.p.y, this.p.z, AMBER_RGB, 1.1, 1.1);
      this.streaks.add(this.p.x, this.p.y, this.p.z, v.s, AMBER_RGB, 1.1, 1.1);
    }
    if (!v.pool || d > POOL_FAR || this.nPools >= MAX_POOLS) return;
    const len = v.you ? 46 : v.bike ? 11 : v.heavy ? 22 : 19, w = v.you ? 7 : v.bike ? 2.6 : v.heavy ? 5.4 : 4.8;
    this.p.copy(this.o).addScaledVector(this.fwd, v.length / 2 - 0.3 + len / 2);
    this.p.y += 0.05;
    // Along the road (up a hill too), not leaning with a bike.
    this.q.setFromEuler(this.e.set(-Math.asin(Math.max(-1, Math.min(1, this.fwd.y))), Math.atan2(this.fwd.x, this.fwd.z), 0));
    this.pools.setMatrixAt(this.nPools++, this.mm.compose(this.p, this.q, this.s.set(w, 1, len)));
  }

  /** Finish the frame: upload what's lit. */
  end() {
    this.glows.commit();
    this.streaks.end();
    this.pools.count = this.nPools;
    this.pools.instanceMatrix.needsUpdate = true;
  }
}
