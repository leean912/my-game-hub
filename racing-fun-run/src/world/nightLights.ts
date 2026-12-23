import * as THREE from 'three';
import type { LampSpots } from '../vehicle/vehicleGeo.ts';
import { AMBER_RGB, Glows, HEAD_POOL, HEAD_RGB, TAIL_RGB } from './glow.ts';
import { Streaks } from './wetLights.ts';

// In the mist (and in a storm) everything on the road drives with its lights on, as in Rempit
// Run after dark. The lamps on the models are lit (setLights), but from a distance they're a pixel or two,
// so each lamp also gets a soft glow, seen only from the side it faces (headlights coming at
// you, tail lamps going away, brighter when braking, indicators blinking), and every vehicle's
// headlights throw a pool of light on the road ahead of it (yours are the longest, and there's a
// real light as well, game/lights.ts). In the wet they all, and the street lights, shine back off the road
// too. Three draw calls in all, however much traffic there is.
//
// Each frame, once the camera and the vehicles are where they'll be drawn:
//   begin(camera, s, wet) · vehicle({...}) for every vehicle, you too · lamp(...) for street lights near you · end()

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
  /** How far ahead the road goes straight on (m): the pool stops there, or it would hang in the air off the side of a hairpin. */
  reach?: number;
}

export class NightLights {
  readonly group = new THREE.Group();
  private glows = new Glows(1600, true);
  private streaks: Streaks;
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

  /**
   * `roadY(s)`: how high the road is, s metres along it (leave it out on flat ground, and pass s = 0 everywhere).
   * `offRoad(s, x, z)`: how far x, z is off the side of it there (m; below 0: on it).
   */
  constructor(roadY?: (s: number) => number, offRoad?: (s: number, x: number, z: number) => number) {
    this.streaks = new Streaks(roadY, offRoad);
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

  /** Start a frame: the camera, how far along the road it is, and how wet the road is. */
  begin(cam: THREE.Vector3, s: number, wet: number) {
    this.cam.copy(cam);
    this.streaks.begin(cam, s, wet);
    this.glows.n = this.nPools = this.nHeads = this.nTails = 0;
  }

  /** A street light (at x, y, z, `s` along the road) shining back off a wet road. Its glow and the light it throws are the map's business. */
  lamp(x: number, y: number, z: number, s: number, rgb: readonly number[], k: number, size: number) {
    if (this.on) this.streaks.add(x, y, z, s, rgb, k, size);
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
    const lamps = (spots: THREE.Vector3[], rgb: readonly number[], k: number, size: number) => {
      for (const s of spots) {
        this.p.copy(s).applyMatrix4(m);
        this.glows.add(this.p.x, this.p.y, this.p.z, rgb, k, size);
        this.streaks.add(this.p.x, this.p.y, this.p.z, v.s, rgb, k, size);
      }
      return spots.length;
    };
    if (hk > 0.02) this.nHeads += lamps(v.spots.head, HEAD_RGB, hk * (v.flash ? 1.8 : 1), v.flash ? 2.4 : 1.7);
    if (tk > 0.02) this.nTails += lamps(v.spots.tail, TAIL_RGB, tk * (v.braking ? 1.6 : 0.85), v.braking ? 1.35 : 0.95);
    if (v.signal) {
      // At its corner, on whichever end you see.
      const spots = facing > 0 ? v.spots.head : v.spots.tail, s = spots[0];
      this.p.set(v.signal * v.width * 0.45, s.y, s.z).applyMatrix4(m);
      this.glows.add(this.p.x, this.p.y, this.p.z, AMBER_RGB, 1.1, 1.1);
      this.streaks.add(this.p.x, this.p.y, this.p.z, v.s, AMBER_RGB, 1.1, 1.1);
    }
    if (!v.pool || d > POOL_FAR || this.nPools >= MAX_POOLS) return;
    const full = v.you ? 46 : v.bike ? 11 : v.heavy ? 22 : 19, len = Math.min(full, Math.max(9, v.reach ?? full));
    const w = (v.you ? 7 : v.bike ? 2.6 : v.heavy ? 5.4 : 4.8) * (0.55 + 0.45 * (len / full));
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
