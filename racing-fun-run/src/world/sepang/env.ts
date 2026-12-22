import * as THREE from 'three';
import { Sky, type SkyLook } from './sky.ts';

// Sepang's sky and weather (from the graphics kit's env.ts): a hard tropical noon, a hazy gold afternoon, and the
// afternoon storm with its rain and lightning. The sun, with its shadow box, follows you round.

export type SkyKind = 'noon' | 'afternoon' | 'storm';

interface Look extends SkyLook {
  fog: number; fogNear: number; fogFar: number;
  light: number; lightI: number;
  hemiSky: number; hemiGround: number; hemiI: number;
  envI: number; exposure: number;
}

const LOOKS: Record<SkyKind, Look> = {
  noon: {
    top: 0x1f63b8, mid: 0x6fa9dd, horizon: 0xd3e5f2, sunDir: [0.3, 1, 0.42], sun: 0xffffff, haze: 0.6, disc: 0.024,
    clouds: 0.5, cloudLit: 0xffffff, cloudDark: 0xa9b7c9, stars: 0, city: 0, ground: 0x54574a,
    fog: 0xcfdfec, fogNear: 420, fogFar: 4200, light: 0xfff8ec, lightI: 3.0, hemiSky: 0xe6ecf4, hemiGround: 0x8d8a72, hemiI: 1.4, envI: 0.55, exposure: 0.98,
  },
  afternoon: {
    top: 0x3a70b0, mid: 0x92b6d4, horizon: 0xf0dcb8, sunDir: [-0.72, 0.52, 0.34], sun: 0xffdca6, haze: 1, disc: 0.028,
    clouds: 0.62, cloudLit: 0xfff0d6, cloudDark: 0x8f98ab, stars: 0, city: 0, ground: 0x52513f,
    fog: 0xded3bd, fogNear: 320, fogFar: 3600, light: 0xffe2b4, lightI: 2.9, hemiSky: 0xe0e4ee, hemiGround: 0x8a7f60, hemiI: 1.25, envI: 0.6, exposure: 0.98,
  },
  storm: {
    top: 0x3b444e, mid: 0x5b6670, horizon: 0x87919a, sunDir: [-0.3, 1, 0.4], sun: 0x9fabb8, haze: 0.12, disc: 0,
    clouds: 0.92, cloudLit: 0x7b8690, cloudDark: 0x2c343c, stars: 0, city: 0, ground: 0x2e3334,
    fog: 0x737e87, fogNear: 60, fogFar: 1100, light: 0xc9d2dc, lightI: 0.8, hemiSky: 0xaeb8c2, hemiGround: 0x3b4430, hemiI: 0.9, envI: 0.95, exposure: 1.0,
  },
};

const SHADOW_BOX = 55, SHADOW_AHEAD = 26;
const RAIN_N = 2600, RAIN_BOX = { x: 70, y: 34, z: 70 };

export class Environment {
  private scene: THREE.Scene;
  private renderer: THREE.WebGLRenderer;
  private hemi = new THREE.HemisphereLight(0xffffff, 0x445533, 1);
  private sun = new THREE.DirectionalLight(0xffffff, 2);
  private sky: Sky;
  private fog = new THREE.Fog(0xffffff, 100, 1000);
  private rain: THREE.LineSegments;
  private rainPos = new Float32Array(RAIN_N * 6);
  private rainMat = new THREE.LineBasicMaterial({ color: 0xc8d2dc, transparent: true, opacity: 0, fog: false });
  private look = LOOKS.noon;
  private kind: SkyKind | null = null;
  private flash = 0;
  private nextFlash = 6;
  private ahead = new THREE.Vector3();
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private at = new THREE.Vector3();

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;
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
    this.setSky('noon');
  }

  private resetDrop(i: number, y: number) {
    const x = (Math.random() - 0.5) * RAIN_BOX.x, z = (Math.random() - 0.5) * RAIN_BOX.z, o = i * 6;
    this.rainPos[o] = x; this.rainPos[o + 1] = y; this.rainPos[o + 2] = z;
    this.rainPos[o + 3] = x + 0.05; this.rainPos[o + 4] = y + 0.9; this.rainPos[o + 5] = z;
  }

  setSky(kind: SkyKind) {
    if (kind === this.kind) return;
    this.kind = kind;
    const L = (this.look = LOOKS[kind]);
    this.hemi.color.setHex(L.hemiSky);
    this.hemi.groundColor.setHex(L.hemiGround);
    this.sun.color.setHex(L.light);
    this.fog.color.setHex(L.fog);
    this.renderer.toneMappingExposure = L.exposure;
    this.sky.set(L, new THREE.Vector3(0, 0, -1));
    this.scene.environment = this.sky.environment;
    this.scene.environmentIntensity = L.envI;
  }

  /** Follow the player; rain is 0..1. */
  update(dt: number, cam: THREE.Camera, px: number, py: number, pz: number, rain: number) {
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
    const storm = this.kind === 'storm';
    this.fog.near = L.fogNear * (1 - rain * 0.6);
    this.fog.far = L.fogFar * (1 - rain * (storm ? 0.25 : 0.55));
    this.sun.intensity = L.lightI * (1 - rain * 0.55);
    let hemi = L.hemiI * (1 - rain * 0.2);
    if (rain > 0.6 && storm) {
      this.nextFlash -= dt;
      if (this.nextFlash <= 0) { this.flash = 1; this.nextFlash = 5 + Math.random() * 12; }
    }
    if (this.flash > 0) {
      hemi += this.flash * 3 * (Math.random() > 0.3 ? 1 : 0.3);
      this.flash = Math.max(0, this.flash - dt * 3);
    }
    this.hemi.intensity = hemi;
    this.scene.environmentIntensity = L.envI * (1 - rain * (storm ? 0 : 0.3)) + this.flash * 2;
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
