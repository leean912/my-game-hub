import * as THREE from 'three';
import type { LampSpots } from '../vehicle/vehicleGeo.ts';

// After dark (dusk and night) the street lights come on and everything on the road drives
// with its lights on. The lamps on the vehicles are lit by their material (setLights), but
// from a distance they're a pixel or two, so here each lamp also gets a soft glow, seen only
// from the side it faces (headlights coming at you, tail lamps going away, brighter when
// braking), and every vehicle's headlights throw a pool of light on the road ahead of it.
// Each street light has a glowing head and a pool of light under it. You have real headlights
// (playerCar.ts), so for you there's just the glow.
//
// The pools are "screened" onto what's there (they light the dark up most and never blow it
// out: road markings and kerbs still show through). Six draw calls in all, however much
// traffic there is.

const MAX_LAMPS = 2048;
const MAX_POOLS = 96;
/** Vehicles further off than this from the camera get no glow (the fog has them). */
const FAR = 230;
const HEAD_RGB = [1, 0.92, 0.76];
const TAIL_RGB = [1, 0.04, 0.02];
const STREET_RGB = [1, 0.86, 0.62];

const smooth = (a: number, b: number, t: number) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };

/**
 * A soft radial gradient on a canvas: white in the middle fading out (`stops`: offset, how bright 0..1).
 * `alpha`: in the alpha channel (for glows); otherwise from white to black (for the pools, whose blending
 * ignores alpha). `sides` also fades it out towards the left and right edges.
 */
function gradientTexture(w: number, h: number, cx: number, cy: number, r: number, stops: [number, number][], alpha: boolean, sides = false): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const col = (k: number) => (alpha ? `rgba(255,255,255,${k})` : `rgb(${Math.round(255 * k)},${Math.round(255 * k)},${Math.round(255 * k)})`);
  if (!alpha) {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
  }
  const grad = g.createRadialGradient(cx, cy, 0, cx, cy, r);
  for (const [o, k] of stops) grad.addColorStop(o, col(k));
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  if (sides) {
    g.globalCompositeOperation = 'multiply';
    const across = g.createLinearGradient(0, 0, w, 0);
    across.addColorStop(0, '#000');
    across.addColorStop(0.3, '#fff');
    across.addColorStop(0.7, '#fff');
    across.addColorStop(1, '#000');
    g.fillStyle = across;
    g.fillRect(0, 0, w, h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Light on the ground, screened onto what's there: result = pool + ground x (1 - pool). */
function poolMaterial(map: THREE.Texture | null, color: number) {
  return new THREE.MeshBasicMaterial({
    map, color, transparent: true, depthWrite: false, toneMapped: false, fog: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneMinusDstColorFactor, blendDst: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  });
}
const HEAD_POOL = 0x9a8a6c, STREET_POOL = 0xa8865a;

class GlowLayer {
  readonly points: THREE.Points;
  readonly pos: Float32Array;
  readonly col: Float32Array;
  readonly max: number;
  n = 0;
  constructor(max: number, size: number, map: THREE.Texture | null, dynamic = true) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(dynamic ? THREE.DynamicDrawUsage : THREE.StaticDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(dynamic ? THREE.DynamicDrawUsage : THREE.StaticDrawUsage));
    geo.setDrawRange(0, 0);
    const mat = new THREE.PointsMaterial({
      size, map, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }
  add(x: number, y: number, z: number, rgb: number[], k: number) {
    if (this.n >= this.max) return;
    const i = this.n++ * 3;
    this.pos[i] = x; this.pos[i + 1] = y; this.pos[i + 2] = z;
    this.col[i] = rgb[0] * k; this.col[i + 1] = rgb[1] * k; this.col[i + 2] = rgb[2] * k;
  }
  commit() {
    const g = this.points.geometry;
    g.setDrawRange(0, this.n);
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
  }
}

export interface LampVehicle {
  /** Where it is (its world matrix: origin on the ground under its middle, nose +Z). */
  m: THREE.Matrix4;
  spots: LampSpots;
  /** Its length (the pool starts at its nose), and whether it's a motorbike (a narrower pool). */
  length: number;
  bike?: boolean;
  braking?: boolean;
  /** Headlights on (false: parked with just its tail lamps / hazards on), or how bright (1 = dipped, more when flashed). */
  head?: boolean | number;
  /** A pool of light ahead of it (not for you: you have real headlights). */
  pool?: boolean;
}

export class NightLights {
  readonly group = new THREE.Group();
  private heads: GlowLayer;
  private tails: GlowLayer;
  private streetHeads: GlowLayer;
  private pools: THREE.InstancedMesh;
  private nPools = 0;
  private streetPools: THREE.Mesh | null = null;
  private streetPoolMat: THREE.MeshBasicMaterial;
  private poolMat: THREE.MeshBasicMaterial;
  private cam = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private to = new THREE.Vector3();
  private p = new THREE.Vector3();
  private o = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private s = new THREE.Vector3();
  private mm = new THREE.Matrix4();
  /** Candidate pools this frame (the nearest to the camera win); kept between frames, `nCands` in use. */
  private poolCands: { d: number; x: number; y: number; z: number; yaw: number; pitch: number; w: number; l: number }[] = [];
  private nCands = 0;
  on = false;
  /** 0..1: how strong (dusk is still light, so the pools are fainter). */
  strength = 1;

  constructor() {
    const glow = gradientTexture(64, 64, 32, 32, 32, [[0, 1], [0.18, 0.75], [0.45, 0.18], [1, 0]], true);
    this.heads = new GlowLayer(MAX_LAMPS, 1.4, glow);
    this.tails = new GlowLayer(MAX_LAMPS, 0.9, glow);
    this.streetHeads = new GlowLayer(2048, 3.2, glow, false);
    // A headlight pool: bright just in front of the lamps, fading out down the road (the near end is the top of the canvas).
    const pool = gradientTexture(64, 128, 32, 4, 126, [[0, 1], [0.3, 0.55], [0.7, 0.14], [1, 0]], false, true);
    this.poolMat = poolMaterial(pool, HEAD_POOL);
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.pools = new THREE.InstancedMesh(geo, this.poolMat, MAX_POOLS);
    this.pools.count = 0;
    this.pools.frustumCulled = false;
    this.pools.renderOrder = 1;
    const disc = gradientTexture(128, 128, 64, 64, 64, [[0, 1], [0.35, 0.62], [0.7, 0.2], [1, 0]], false);
    this.streetPoolMat = poolMaterial(disc, STREET_POOL);
    this.group.add(this.pools, this.heads.points, this.tails.points, this.streetHeads.points);
    this.group.visible = false;
  }

  /** Lights on (`strength`: 1 at night, less at dusk) or off (daytime). */
  set(on: boolean, strength = 1) {
    this.on = on;
    this.strength = strength;
    this.group.visible = on;
    this.poolMat.color.setHex(HEAD_POOL).multiplyScalar(strength);
    this.streetPoolMat.color.setHex(STREET_POOL).multiplyScalar(strength);
    (this.streetHeads.points.material as THREE.PointsMaterial).opacity = 0.6 + 0.4 * strength;
  }

  /** The street lights: where each head is. A pool of light on the ground under each one. */
  setStreetLamps(heads: THREE.Vector3[]) {
    this.streetHeads.n = 0;
    for (const h of heads) this.streetHeads.add(h.x, h.y - 0.2, h.z, STREET_RGB, 1);
    this.streetHeads.commit();
    if (this.streetPools) {
      this.streetPools.geometry.dispose();
      this.streetPools.removeFromParent();
      this.streetPools = null;
    }
    if (!heads.length) return;
    // One quad per lamp, all in one mesh. A bit bigger the higher the lamp.
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    heads.forEach((h, k) => {
      const r = Math.max(5, h.y * 1.05);
      const y = 0.05;
      pos.push(h.x - r, y, h.z - r, h.x + r, y, h.z - r, h.x + r, y, h.z + r, h.x - r, y, h.z + r);
      uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      idx.push(k * 4, k * 4 + 2, k * 4 + 1, k * 4, k * 4 + 3, k * 4 + 2);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.streetPools = new THREE.Mesh(g, this.streetPoolMat);
    this.streetPools.renderOrder = 1;
    this.group.add(this.streetPools);
  }

  /** Start a frame (after the vehicles have been placed and the camera has moved). */
  begin(cam: THREE.Vector3) {
    this.cam.copy(cam);
    this.heads.n = this.tails.n = this.nPools = 0;
    this.nCands = 0;
  }

  /** One vehicle with its lights on: its lamps' glow (from the side each faces) and the pool ahead of it. */
  vehicle(v: LampVehicle) {
    if (!this.on) return;
    const m = v.m;
    this.o.setFromMatrixPosition(m);
    const d = this.o.distanceTo(this.cam);
    if (d > FAR) return;
    this.fwd.setFromMatrixColumn(m, 2).normalize();
    this.to.subVectors(this.cam, this.o).normalize();
    const facing = this.fwd.dot(this.to);
    const hk = v.head === false ? 0 : smooth(-0.1, 0.4, facing) * (typeof v.head === 'number' ? Math.min(2, v.head) : 1);
    const tk = smooth(-0.1, 0.4, -facing) * (v.braking ? 1.6 : 0.75);
    if (hk > 0.02) for (const s of v.spots.head) { this.p.set(s.x, s.y, s.z + 0.1).applyMatrix4(m); this.heads.add(this.p.x, this.p.y, this.p.z, HEAD_RGB, hk); }
    if (tk > 0.02) for (const s of v.spots.tail) { this.p.set(s.x, s.y, s.z - 0.1).applyMatrix4(m); this.tails.add(this.p.x, this.p.y, this.p.z, TAIL_RGB, tk); }
    if (!v.pool || v.head === false || (typeof v.head === 'number' && v.head < 0.5)) return;
    const len = v.bike ? 7 : 11, w = v.bike ? 1.8 : 3.2;
    this.p.copy(this.o).addScaledVector(this.fwd, v.length / 2 + 0.3 + len / 2);
    if (this.nCands === this.poolCands.length) this.poolCands.push({ d: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, w: 0, l: 0 });
    const k = this.poolCands[this.nCands++];
    k.d = d; k.x = this.p.x; k.y = this.p.y + 0.05; k.z = this.p.z; k.w = w; k.l = len;
    // Along the road (up a ramp too), not rocking with the car.
    k.yaw = Math.atan2(this.fwd.x, this.fwd.z);
    k.pitch = -Math.asin(Math.max(-1, Math.min(1, this.fwd.y)));
  }

  /** Finish the frame: upload what's lit. */
  end() {
    this.heads.commit();
    this.tails.commit();
    const c = this.poolCands;
    if (this.nCands > MAX_POOLS) {
      const live = c.slice(0, this.nCands).sort((a, b) => a.d - b.d);
      for (let i = 0; i < live.length; i++) c[i] = live[i];
    }
    this.nPools = Math.min(MAX_POOLS, this.nCands);
    for (let i = 0; i < this.nPools; i++) {
      const k = c[i];
      this.q.setFromEuler(this.e.set(k.pitch, k.yaw, 0, 'YXZ'));
      this.mm.compose(this.p.set(k.x, k.y, k.z), this.q, this.s.set(k.w, 1, k.l));
      this.pools.setMatrixAt(i, this.mm);
    }
    this.pools.count = this.nPools;
    this.pools.instanceMatrix.needsUpdate = true;
  }

  /** How many glows and pools are lit right now (tests). */
  get counts() { return { heads: this.heads.n, tails: this.tails.n, pools: this.nPools, street: this.streetHeads.n }; }
}
