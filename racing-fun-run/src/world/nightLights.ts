import * as THREE from 'three';
import { Traffic } from '../ai/traffic.ts';
import { lampSpots, type LampSpots } from '../vehicle/carMesh.ts';
import type { CarType } from '../vehicle/carTypes.ts';
import { SPORTS } from '../vehicle/carTypes.ts';
import { gt3LampSpots } from '../vehicle/gt3.ts';
import { npcLampSpots } from '../vehicle/npcModels.ts';
import type { Racer } from '../vehicle/racer.ts';

// (From Rempit Run's night.) In the thick mist every vehicle drives with its lights on. The lamp boxes on the models
// are lit (setLights), but from a distance they're a pixel or two, so each lamp
// also gets a soft glow, seen only from the side it faces (headlights coming at
// you, tail lights going away, brighter when braking), and every vehicle's
// headlights throw a pool of light on the road ahead of it. You have a real
// headlight (main.ts), so for you there's just the glow. Three draw calls in all,
// however much traffic there is.

const MAX_LAMPS = 512;
/** The rivals' big bikes, for the size of their headlight pools. */
const BIKE_TYPE: CarType = { key: 'rival-bike', length: 2.1, width: 0.86, bodyH: 0.5, cabinH: 1, cabinLen: 0.6, cabinZ: 0, wheelR: 0.33, bike: true };
const MAX_POOLS = 192;
const HEAD_RGB = [1, 0.93, 0.78];
const TAIL_RGB = [1, 0.1, 0.06];

const smooth = (a: number, b: number, t: number) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };

/** A soft radial gradient on a canvas; `sides` also fades it out towards the left and right edges. */
function gradientTexture(w: number, h: number, cx: number, cy: number, r: number, stops: [number, string][], sides = false): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  if (sides) {
    g.globalCompositeOperation = 'destination-in';
    const across = g.createLinearGradient(0, 0, w, 0);
    across.addColorStop(0, 'rgba(0,0,0,0)');
    across.addColorStop(0.32, 'rgba(0,0,0,1)');
    across.addColorStop(0.68, 'rgba(0,0,0,1)');
    across.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = across;
    g.fillRect(0, 0, w, h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

class LampLayer {
  readonly points: THREE.Points;
  readonly pos = new Float32Array(MAX_LAMPS * 3);
  readonly col = new Float32Array(MAX_LAMPS * 3);
  n = 0;
  constructor(size: number, map: THREE.Texture | null) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);
    const mat = new THREE.PointsMaterial({
      size, map, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }
  add(p: THREE.Vector3, rgb: number[], k: number) {
    if (this.n >= MAX_LAMPS) return;
    const i = this.n++ * 3;
    this.pos[i] = p.x; this.pos[i + 1] = p.y; this.pos[i + 2] = p.z;
    this.col[i] = rgb[0] * k; this.col[i + 1] = rgb[1] * k; this.col[i + 2] = rgb[2] * k;
  }
  commit() {
    const g = this.points.geometry;
    g.setDrawRange(0, this.n);
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
  }
}

export class NightLights {
  readonly group = new THREE.Group();
  private heads: LampLayer;
  private tails: LampLayer;
  private pools: THREE.InstancedMesh;
  private nPools = 0;
  private bikeSpots: LampSpots = { head: [new THREE.Vector3()], tail: [new THREE.Vector3()] };
  private fwd = new THREE.Vector3();
  private to = new THREE.Vector3();
  private p = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private sc = new THREE.Vector3();
  on = false;

  constructor() {
    const glow = gradientTexture(64, 64, 32, 32, 32, [[0, 'rgba(255,255,255,1)'], [0.18, 'rgba(255,255,255,0.75)'], [0.45, 'rgba(255,255,255,0.18)'], [1, 'rgba(255,255,255,0)']]);
    this.heads = new LampLayer(1.5, glow);
    this.tails = new LampLayer(1.0, glow);
    // The pool: bright just in front of the lamps, fading out down the road (the near end is the top of the canvas).
    const pool = gradientTexture(64, 128, 32, 6, 124, [[0, 'rgba(255,240,215,0.85)'], [0.35, 'rgba(255,236,205,0.4)'], [0.75, 'rgba(255,230,200,0.1)'], [1, 'rgba(255,230,200,0)']], true);
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: pool, color: 0xb0a690, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    this.pools = new THREE.InstancedMesh(geo, mat, MAX_POOLS);
    this.pools.count = 0;
    this.pools.frustumCulled = false;
    this.group.add(this.pools, this.heads.points, this.tails.points);
    this.group.visible = false;
  }

  setOn(on: boolean) {
    this.on = on;
    this.group.visible = on;
  }

  /** How many lamps are glowing and pools are lit right now (tests). */
  get counts() { return { heads: this.heads.n, tails: this.tails.n, pools: this.nPools }; }

  /** After the vehicles have been placed for this frame, and the camera has moved. You have a real headlight, so no pool for you. */
  update(cam: THREE.Vector3, traffic: Traffic, racers: Racer[]) {
    this.heads.n = this.tails.n = this.nPools = 0;
    if (this.on) {
      for (const c of traffic.cars) this.vehicle(cam, c.mesh.root, this.spots(c.type), Traffic.braking(c), c.type);
      for (const o of traffic.oncoming) if (o.mesh.visible) this.vehicle(cam, o.mesh, this.spots(o.type), false, o.type);
      racers.forEach((r, i) => {
        if (r.state !== 'riding' || !r.root.visible) return;
        if (r.rig) {
          const wb = r.rig.fork.position.z;
          this.bikeSpots.head[0].set(0, 0.88, wb + 0.12);
          this.bikeSpots.tail[0].set(0, 0.78, -wb - 0.26);
          this.vehicle(cam, r.root, this.bikeSpots, r.braking, i === 0 ? null : BIKE_TYPE);
        } else this.vehicle(cam, r.root, gt3LampSpots() ?? lampSpots(SPORTS), r.braking, i === 0 ? null : SPORTS);
      });
    }
    this.heads.commit();
    this.tails.commit();
    this.pools.count = this.nPools;
    this.pools.instanceMatrix.needsUpdate = true;
  }

  /** One vehicle: its lamps' glow (from the side each one faces) and, unless it's you, the pool ahead of it. */
  /** Where a traffic vehicle's lamps are: on its model if it has one (the sports cars are the racers' GT3), else the box one's. */
  private spots(t: CarType): LampSpots {
    return (t.sports ? gt3LampSpots() : npcLampSpots(t)) ?? lampSpots(t);
  }

  private vehicle(cam: THREE.Vector3, root: THREE.Object3D, spots: LampSpots, braking: boolean, type: CarType | null) {
    root.updateMatrix();
    const m = root.matrix;
    this.fwd.setFromMatrixColumn(m, 2).normalize();
    this.to.subVectors(cam, root.position).normalize();
    const facing = this.fwd.dot(this.to);
    const hk = smooth(-0.1, 0.35, facing), tk = smooth(-0.1, 0.35, -facing) * (braking ? 1.6 : 0.8);
    if (hk > 0.02) for (const s of spots.head) this.heads.add(this.p.copy(s).setZ(s.z + 0.1).applyMatrix4(m), HEAD_RGB, hk);
    if (tk > 0.02) for (const s of spots.tail) this.tails.add(this.p.copy(s).setZ(s.z - 0.1).applyMatrix4(m), TAIL_RGB, tk);
    if (!type || this.nPools >= MAX_POOLS) return;
    const bike = !!type.bike, heavy = !!type.heavy;
    const len = bike ? 9 : heavy ? 17 : 14, w = bike ? 1.9 : heavy ? 3.8 : 3.3;
    this.p.copy(root.position).addScaledVector(this.fwd, type.length / 2 + 0.4 + len / 2);
    this.p.y += 0.06;
    this.m.compose(this.p, root.quaternion, this.sc.set(w, 1, len));
    this.pools.setMatrixAt(this.nPools++, this.m);
  }
}
