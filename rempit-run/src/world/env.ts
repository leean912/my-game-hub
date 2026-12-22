import * as THREE from 'three';
import type { TimeOfDay } from '../game/levels.ts';
import { FINISH_S, frameAt } from '../route/route.ts';
import { Sky, type SkyLook } from './sky.ts';

// Sky (sky.ts), sun, fog and rain. The sun (with its shadow box) follows you down the
// road; the rain is a cloud of streaks around the camera.

interface Look extends SkyLook {
  fog: number;
  fogNear: number;
  fogFar: number;
  light: number;
  lightI: number;
  hemiSky: number;
  hemiGround: number;
  hemiI: number;
  /** How strongly the sky itself lights things and reflects in them. */
  envI: number;
  exposure: number;
  /** How far the towers on the horizon fade into the haze (0..1), and how windy it is. */
  hazeK: number;
  wind: number;
}

const LOOKS: Record<TimeOfDay, Look> = {
  // Just after seven, the sun low over the estates, mist still lying about.
  morning: {
    top: 0x3f7cc4, mid: 0x9cc0dc, horizon: 0xf3d3a4, sunDir: [0.82, 0.36, 0.44], sun: 0xffc98a, haze: 1, disc: 0.03,
    clouds: 0.42, cloudLit: 0xfff1dc, cloudDark: 0x9fa6b8, stars: 0, city: 0, ground: 0x4a4b40,
    fog: 0xe6d3b4, fogNear: 110, fogFar: 1250, light: 0xffd9a6, lightI: 3.1, hemiSky: 0xcfe1ff, hemiGround: 0x6d6f45, hemiI: 0.55, envI: 0.75, exposure: 0.95, hazeK: 0.62, wind: 0.5,
  },
  // Noon: hard light, deep blue, big white clouds.
  noon: {
    top: 0x1f63b8, mid: 0x6fa9dd, horizon: 0xd3e5f2, sunDir: [0.3, 1, 0.42], sun: 0xffffff, haze: 0.6, disc: 0.024,
    clouds: 0.5, cloudLit: 0xffffff, cloudDark: 0xa9b7c9, stars: 0, city: 0, ground: 0x54574a,
    fog: 0xcfdfec, fogNear: 220, fogFar: 1500, light: 0xfff8ec, lightI: 3.4, hemiSky: 0xdbe9ff, hemiGround: 0x6d7748, hemiI: 0.5, envI: 0.75, exposure: 0.92, hazeK: 0.5, wind: 0.8,
  },
  // The afternoon storm: nearly dark, slate clouds right down to the hills.
  storm: {
    top: 0x3b444e, mid: 0x5b6670, horizon: 0x87919a, sunDir: [-0.3, 1, 0.4], sun: 0x9fabb8, haze: 0.12, disc: 0,
    clouds: 0.92, cloudLit: 0x7b8690, cloudDark: 0x2c343c, stars: 0, city: 0, ground: 0x2e3334,
    fog: 0x6f7a83, fogNear: 40, fogFar: 600, light: 0xc9d2dc, lightI: 0.7, hemiSky: 0xaeb8c2, hemiGround: 0x3b4430, hemiI: 0.75, envI: 0.9, exposure: 0.95, hazeK: 0.8, wind: 3,
  },
  // Friday night: a moon, navy sky, and KL glowing over the horizon (as in Parking Rush: dark, but you can see).
  night: {
    top: 0x060a1c, mid: 0x111a3a, horizon: 0x27305a, sunDir: [-0.42, 0.5, 0.62], sun: 0xa8b8ff, haze: 0.16, disc: 0.022,
    clouds: 0.4, cloudLit: 0x39426a, cloudDark: 0x0d1226, stars: 1, city: 0x96592c, ground: 0x0e1016,
    fog: 0x1d2446, fogNear: 60, fogFar: 1000, light: 0xa8b8ff, lightI: 1.0, hemiSky: 0x7080c0, hemiGround: 0x403848, hemiI: 0.75, envI: 0.9, exposure: 1.1, hazeK: 0.3, wind: 0.6,
  },
};

/** Half the size of the square that gets real shadows (m); it reaches further ahead of you than behind. */
const SHADOW_BOX = 52;
const SHADOW_AHEAD = 24;

const RAIN_N = 2600;
const RAIN_BOX = { x: 70, y: 34, z: 70 };

export class Environment {
  readonly scene: THREE.Scene;
  private hemi: THREE.HemisphereLight;
  private sun: THREE.DirectionalLight;
  private sky: Sky;
  private ahead = new THREE.Vector3();
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private at = new THREE.Vector3();
  private fog: THREE.Fog;
  private rain: THREE.LineSegments;
  private rainPos: Float32Array;
  private rainMat: THREE.LineBasicMaterial;
  private look: Look = LOOKS.morning;
  private flash = 0;
  private nextFlash = 8;
  tod: TimeOfDay = 'morning';
  /** Set when lightning strikes (main plays the thunder). */
  onLightning: ((delay: number) => void) | null = null;
  readonly renderer: THREE.WebGLRenderer | null;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer | null) {
    this.scene = scene;
    this.renderer = renderer;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x445533, 1);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -SHADOW_BOX; c.right = c.top = SHADOW_BOX; c.near = 1; c.far = 260;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target);

    this.sky = new Sky(renderer);
    scene.add(this.sky.dome);

    this.fog = new THREE.Fog(0xffffff, 100, 1000);
    scene.fog = this.fog;

    this.rainPos = new Float32Array(RAIN_N * 6);
    for (let i = 0; i < RAIN_N; i++) this.resetDrop(i, Math.random() * RAIN_BOX.y);
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rainMat = new THREE.LineBasicMaterial({ color: 0xc8d2dc, transparent: true, opacity: 0, fog: false });
    this.rain = new THREE.LineSegments(rg, this.rainMat);
    this.rain.frustumCulled = false;
    scene.add(this.rain);
    this.setTimeOfDay('morning');
  }

  private resetDrop(i: number, y: number) {
    const x = (Math.random() - 0.5) * RAIN_BOX.x, z = (Math.random() - 0.5) * RAIN_BOX.z;
    const o = i * 6;
    this.rainPos[o] = x; this.rainPos[o + 1] = y; this.rainPos[o + 2] = z;
    this.rainPos[o + 3] = x + 0.05; this.rainPos[o + 4] = y + 0.9; this.rainPos[o + 5] = z;
  }

  setTimeOfDay(tod: TimeOfDay) {
    this.tod = tod;
    this.look = LOOKS[tod];
    const L = this.look;
    this.hemi.color.setHex(L.hemiSky);
    this.hemi.groundColor.setHex(L.hemiGround);
    this.sun.color.setHex(L.light);
    this.fog.color.setHex(L.fog);
    if (this.renderer) this.renderer.toneMappingExposure = L.exposure;
    const f = frameAt(FINISH_S);
    this.sky.set(L, this.at.set(f.x, 0, f.z));
    this.scene.environment = this.sky.environment;
    this.scene.environmentIntensity = L.envI;
  }

  /** The colour far things fade into, and how much of it the towers on the horizon get. */
  get haze() { return { color: this.look.fog, k: this.look.hazeK }; }
  /** How hard it's blowing (0.5: a breeze, 3: a storm). */
  get wind() { return this.look.wind; }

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
    const px1 = (2 * SHADOW_BOX) / this.sun.shadow.mapSize.x;
    for (const axis of [this.right, this.up]) {
      const k = this.at.dot(axis);
      this.at.addScaledVector(axis, Math.round(k / px1) * px1 - k);
    }
    this.sun.target.position.copy(this.at);
    this.sun.position.multiplyScalar(120).add(this.at);
    // Rain: thicker fog, dimmer sun, streaks.
    const storm = this.tod === 'storm';
    this.fog.near = L.fogNear * (1 - rain * 0.5);
    this.fog.far = L.fogFar * (1 - rain * (storm ? 0.1 : 0.45));
    this.sun.intensity = L.lightI * (1 - rain * 0.55);
    let hemi = L.hemiI * (1 - rain * 0.2);
    // Lightning in a storm.
    if (rain > 0.6 && storm) {
      this.nextFlash -= dt;
      if (this.nextFlash <= 0) {
        this.flash = 1;
        this.nextFlash = 6 + Math.random() * 12;
        this.onLightning?.(0.4 + Math.random() * 1.6);
      }
    }
    if (this.flash > 0) {
      hemi += this.flash * 3 * (Math.random() > 0.3 ? 1 : 0.3);
      this.flash = Math.max(0, this.flash - dt * 3);
    }
    this.hemi.intensity = hemi;
    this.scene.environmentIntensity = L.envI * (1 - rain * (storm ? 0 : 0.35)) + this.flash * 2;
    this.rainMat.opacity = Math.min(0.55, rain * 0.6);
    this.rain.visible = rain > 0.02;
    if (this.rain.visible) {
      const cx = cam.position.x, cy = cam.position.y - RAIN_BOX.y * 0.4, cz = cam.position.z;
      this.rain.position.set(cx, cy, cz);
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
