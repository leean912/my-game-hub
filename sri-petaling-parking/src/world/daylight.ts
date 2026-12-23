import * as THREE from 'three';
import { skylight, Sky, type SkyLook } from './sky.ts';

// Morning, noon, dusk and night: the sky (sky.ts), the sun or the moon with its shadows, the
// light of the sky from every side, and the haze far things fade into. They belong together:
// the sun shines from where you see it, and the haze is the colour of the horizon.

export type TimeOfDay = 'morning' | 'noon' | 'dusk' | 'night';

interface Look extends SkyLook {
  /** The sun's own light: its colour and how strong. */
  light: number;
  lightI: number;
  /** How strongly the sky lights things (after dark more than it really does: your eyes get used to it). */
  ambient: number;
  /** Where the haze starts, and where there's nothing else (m). */
  fogNear: number;
  fogFar: number;
  /** How brightly signs and windows shine. */
  glow: number;
}

const LOOKS: Record<TimeOfDay, Look> = {
  // Eight o'clock, the sun still low in the east, a warm haze.
  morning: {
    top: 0x3f7cc4, mid: 0x9cc0dc, horizon: 0xf0d8b4, sunDir: [0.76, 0.48, 0.34], sun: 0xffd09a, haze: 0.8, disc: 0.03,
    clouds: 0.42, cloudLit: 0xfff3e2, cloudDark: 0xa4abbc, stars: 0, city: 0, ground: 0x8d8474,
    light: 0xffdcae, lightI: 3.1, ambient: 0.8, fogNear: 110, fogFar: 900, glow: 0.12,
  },
  // Noon: hard light, deep blue, big white clouds.
  noon: {
    top: 0x2766b4, mid: 0x7db0dc, horizon: 0xdbe7ee, sunDir: [0.25, 0.92, 0.3], sun: 0xffffff, haze: 0.6, disc: 0.024,
    clouds: 0.62, cloudLit: 0xffffff, cloudDark: 0xaab4c2, stars: 0, city: 0, ground: 0x969188,
    light: 0xfff8ec, lightI: 3.4, ambient: 0.75, fogNear: 160, fogFar: 1100, glow: 0.12,
  },
  // Dusk: the sun just off the horizon in the west, the lamps coming on.
  dusk: {
    top: 0x2d4684, mid: 0x7583b4, horizon: 0xf5a468, sunDir: [-0.9, 0.22, 0.24], sun: 0xff8f4a, haze: 0.85, disc: 0.034,
    clouds: 0.58, cloudLit: 0xeab09c, cloudDark: 0x55577e, stars: 0.15, city: 0x5a351c, ground: 0x4a4342,
    light: 0xff9a5e, lightI: 1.9, ambient: 1, fogNear: 90, fogFar: 850, glow: 0.9,
  },
  // Night: a moon, a navy sky, the city glowing over the horizon, every sign lit.
  night: {
    top: 0x060a1c, mid: 0x111a3a, horizon: 0x27305a, sunDir: [-0.35, 0.75, 0.4], sun: 0xa8b8ff, haze: 0.16, disc: 0.022,
    clouds: 0.4, cloudLit: 0x39426a, cloudDark: 0x0d1226, stars: 1, city: 0x96592c, ground: 0x2a2630,
    light: 0xa8b8ff, lightI: 1, ambient: 2.7, fogNear: 90, fogFar: 700, glow: 1.6,
  },
};

/** Half the size of the square around you that gets real shadows (m), and how many pixels they're drawn with. */
const SHADOW_BOX = 55;
const SHADOW_PX = 2048;
/** The renderer's exposure (main.ts). */
const EXPOSURE = 1.1;

/** A colour of the scene as three.js's filmic curve shows it. The haze needs that: it's mixed in after the curve. */
function shown(hex: number) {
  const c = new THREE.Color(hex).multiplyScalar(EXPOSURE / 0.6);
  const f = (v: number) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const r = f(0.59719 * c.r + 0.35458 * c.g + 0.04823 * c.b), g = f(0.076 * c.r + 0.90834 * c.g + 0.01566 * c.b), b = f(0.0284 * c.r + 0.13383 * c.g + 0.83777 * c.b);
  const k = (v: number) => Math.min(1, Math.max(0, v));
  return c.setRGB(k(1.60475 * r - 0.53108 * g - 0.07367 * b), k(-0.10208 * r + 1.10813 * g - 0.00605 * b), k(-0.00327 * r - 0.07276 * g + 1.07602 * b));
}

export class Daylight {
  readonly sun: THREE.DirectionalLight;
  readonly sky = new Sky();
  /** How brightly signs and windows shine now. */
  glow = 0.12;
  private probe = new THREE.LightProbe();
  private fog = new THREE.Fog(0xffffff, 160, 1000);
  private toSun = new THREE.Vector3(0, 1, 0);
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private at = new THREE.Vector3();
  private city: THREE.Vector3;

  /** `city`: which way the city centre is (it glows at night). */
  constructor(scene: THREE.Scene, city: THREE.Vector3) {
    this.city = city;
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_PX, SHADOW_PX);
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -SHADOW_BOX; c.right = c.top = SHADOW_BOX; c.near = 1; c.far = 260;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    scene.add(this.sun, this.sun.target, this.probe, this.sky.dome);
    scene.fog = this.fog;
    scene.onBeforeRender = (renderer) => this.sky.paint(renderer);
  }

  set(t: TimeOfDay) {
    const L = LOOKS[t];
    this.sky.set(L, this.city);
    skylight(L, this.probe.sh);
    this.probe.intensity = L.ambient;
    this.sun.color.setHex(L.light);
    this.sun.intensity = L.lightI;
    this.toSun.set(...L.sunDir).normalize();
    this.fog.color.copy(shown(L.horizon));
    this.fog.near = L.fogNear;
    this.fog.far = L.fogFar;
    this.glow = L.glow;
    this.right.set(0, 1, 0).cross(this.toSun).normalize();
    this.up.crossVectors(this.toSun, this.right);
    this.follow(this.at.x, this.at.z);
  }

  /** Keep the shadows around you. They move in whole pixels of the shadow map, or their edges would crawl as you drive. */
  follow(x: number, z: number) {
    const px = (2 * SHADOW_BOX) / SHADOW_PX, at = this.at.set(x, 0, z);
    for (const axis of [this.right, this.up]) {
      const k = at.dot(axis);
      at.addScaledVector(axis, Math.round(k / px) * px - k);
    }
    this.sun.target.position.copy(at);
    this.sun.position.copy(this.toSun).multiplyScalar(100).add(at);
    at.set(x, 0, z);
  }

  dispose() {
    this.sky.dispose();
  }
}
