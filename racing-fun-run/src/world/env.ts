import * as THREE from 'three';
import { MIST } from './lit.ts';
import { Sky, type SkyLook } from './sky.ts';

// Sky (sky.ts), sun, haze, mist, rain and lightning, for both maps (from Rempit Run's env.ts). What each kind of
// sky looks like is in skies.ts. The sun, with its shadow box, follows you; the rain is a cloud of streaks round
// the camera.

export type SkyKind = 'morning' | 'noon' | 'afternoon' | 'mist' | 'storm';

export interface Look extends SkyLook {
  /** Haze: its colour, where it starts and where it has swallowed everything (m). */
  fog: number; fogNear: number; fogFar: number;
  /** Sunlight. */
  light: number; lightI: number;
  /** Light from the sky and off the ground. */
  hemiSky: number; hemiGround: number; hemiI: number;
  /** How strongly the sky itself lights things, and reflects in them. */
  envI: number;
  exposure: number;
  /** How hard it's blowing (0.5: a breeze, 3: a storm). */
  wind: number;
  /** What the sky and the haze go when it rains (none: it's a rainy sky already). */
  rain?: number;
  /** In the thick of the clouds: their colour, and how far you see (m). */
  cloud?: number; cloudFar?: number;
}

/** Half the size of the square that gets real shadows (m); it reaches further ahead of you than behind. */
const SHADOW_BOX = 55, SHADOW_AHEAD = 26;
const RAIN_N = 2600, RAIN_BOX = { x: 70, y: 34, z: 70 };
/** How much of the painted sky a full downpour hides (its clouds still show through a little). */
const RAIN_VEIL = 0.86;

export class Environment {
  /** (Its shadow camera decides which layers cast: Genting's trees have shadow-only copies.) */
  readonly sun = new THREE.DirectionalLight(0xffffff, 2);
  private scene: THREE.Scene;
  private renderer: THREE.WebGLRenderer;
  private looks: Partial<Record<SkyKind, Look>>;
  private hemi = new THREE.HemisphereLight(0xffffff, 0x445533, 1);
  private sky: Sky;
  private fog = new THREE.Fog(0xffffff, 100, 1000);
  private rain: THREE.LineSegments;
  private rainPos = new Float32Array(RAIN_N * 6);
  private rainMat = new THREE.LineBasicMaterial({ color: 0xc8d2dc, transparent: true, opacity: 0, fog: false });
  private look!: Look;
  private kind: SkyKind | null = null;
  private flash = 0;
  private nextFlash = 6;
  private ahead = new THREE.Vector3();
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private at = new THREE.Vector3();
  private c = new THREE.Color();

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, looks: Partial<Record<SkyKind, Look>>) {
    this.scene = scene;
    this.renderer = renderer;
    this.looks = looks;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -SHADOW_BOX; c.right = c.top = SHADOW_BOX; c.near = 1; c.far = 320;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.05;
    this.sky = new Sky(renderer);
    // (A Vector4 starts with w = 1: that would be a black mist over the whole sky.)
    this.sky.mist.value.set(0, 0, 0, 0);
    scene.add(this.hemi, this.sun, this.sun.target, this.sky.dome);
    scene.fog = this.fog;
    for (let i = 0; i < RAIN_N; i++) this.resetDrop(i, Math.random() * RAIN_BOX.y);
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rain = new THREE.LineSegments(rg, this.rainMat);
    this.rain.frustumCulled = false;
    scene.add(this.rain);
    this.setSky(Object.keys(looks)[0] as SkyKind);
  }

  private resetDrop(i: number, y: number) {
    const x = (Math.random() - 0.5) * RAIN_BOX.x, z = (Math.random() - 0.5) * RAIN_BOX.z, o = i * 6;
    this.rainPos[o] = x; this.rainPos[o + 1] = y; this.rainPos[o + 2] = z;
    this.rainPos[o + 3] = x + 0.05; this.rainPos[o + 4] = y + 0.9; this.rainPos[o + 5] = z;
  }

  /** The race's sky (it's painted anew only when it changes). */
  setSky(kind: SkyKind) {
    if (kind === this.kind || !this.looks[kind]) return;
    this.kind = kind;
    const L = (this.look = this.looks[kind]!);
    this.hemi.color.setHex(L.hemiSky);
    this.hemi.groundColor.setHex(L.hemiGround);
    this.sun.color.setHex(L.light);
    this.renderer.toneMappingExposure = L.exposure;
    this.sky.set(L, this.at.set(0, 0, -1));
    this.scene.environment = this.sky.environment;
  }

  /** How hard it's blowing. */
  get wind() { return this.look.wind; }

  /** Follow the player; rain and mist are 0..1. */
  update(dt: number, cam: THREE.Camera, px: number, py: number, pz: number, rain: number, mist = 0) {
    const L = this.look;
    this.sky.dome.position.copy(cam.position);
    // The shadow box sits a bit ahead of you, moved in whole shadow-map pixels so the edges don't crawl.
    const dir = this.sun.position.set(...L.sunDir).normalize();
    cam.getWorldDirection(this.ahead).setY(0).normalize();
    this.at.set(px, py, pz).addScaledVector(this.ahead, SHADOW_AHEAD);
    this.right.set(0, 1, 0).cross(dir).normalize();
    this.up.crossVectors(dir, this.right);
    const texel = (2 * SHADOW_BOX) / this.sun.shadow.mapSize.x;
    for (const axis of [this.right, this.up]) {
      const k = this.at.dot(axis);
      this.at.addScaledVector(axis, Math.round(k / texel) * texel - k);
    }
    this.sun.target.position.copy(this.at);
    this.sun.position.multiplyScalar(140).add(this.at);

    // A shower under a blue sky: the clouds come over, grey, and the haze closes in. (A storm's sky is dark as it is.)
    const shower = L.rain === undefined ? 0 : rain;
    const c = this.fog.color.setHex(L.fog);
    if (shower) c.lerp(this.c.setHex(L.rain!), Math.min(1, shower * 1.4));
    let near = L.fogNear * (1 - rain * 0.6), far = L.fogFar * (1 - rain * (shower ? 0.55 : 0.25));
    let sun = L.lightI * (1 - rain * (shower ? 0.88 : 0.55));
    let veil = Math.min(1, shower * 1.4) * RAIN_VEIL;
    // Up in the clouds sky and land are the same white, and you see a few dozen metres.
    if (mist > 0 && L.cloud !== undefined) {
      c.lerp(this.c.setHex(L.cloud), Math.min(1, mist * 1.5));
      far *= (L.cloudFar! / far) ** mist;
      near += (far * 0.06 - near) * Math.min(1, mist * 2);
      sun *= 1 - 0.8 * mist;
      veil = Math.max(veil, Math.min(1, mist * 1.8));
    }
    this.fog.near = near;
    this.fog.far = far;
    this.sun.intensity = sun;
    c.getRGB(this.c, THREE.SRGBColorSpace);
    this.sky.mist.value.set(this.c.r, this.c.g, this.c.b, veil);
    MIST.uMist.value = L.cloud === undefined ? 0 : mist * 0.018;

    let hemi = L.hemiI * (1 + (shower ? 0.4 : -0.2) * rain);
    if (rain > 0.6 && this.kind === 'storm') {
      this.nextFlash -= dt;
      if (this.nextFlash <= 0) { this.flash = 1; this.nextFlash = 5 + Math.random() * 12; }
    }
    if (this.flash > 0) {
      hemi += this.flash * 3 * (Math.random() > 0.3 ? 1 : 0.3);
      this.flash = Math.max(0, this.flash - dt * 3);
    }
    this.hemi.intensity = hemi;
    this.scene.environmentIntensity = L.envI * (1 - shower * 0.3) + this.flash * 2;
    this.rainMat.opacity = Math.min(0.55, rain * 0.6);
    this.rain.visible = rain > 0.02;
    if (this.rain.visible) {
      this.rain.position.set(cam.position.x, cam.position.y - RAIN_BOX.y * 0.4, cam.position.z);
      const fall = 22 * dt;
      for (let i = 0; i < RAIN_N; i++) {
        const o = i * 6;
        this.rainPos[o + 1] -= fall;
        this.rainPos[o + 4] -= fall;
        if (this.rainPos[o + 1] < 0) this.resetDrop(i, RAIN_BOX.y);
      }
      (this.rain.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }
}
