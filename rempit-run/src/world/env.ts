import * as THREE from 'three';
import type { TimeOfDay } from '../game/levels.ts';

// Sky, sun, fog and rain. The sun (with its shadow box) follows you down the
// road; the rain is a cloud of streaks around the camera.

interface Look {
  top: number;
  horizon: number;
  fog: number;
  fogNear: number;
  fogFar: number;
  sun: number;
  sunI: number;
  /** Sun direction: east (+x), up, south (+z). */
  sunDir: [number, number, number];
  hemiSky: number;
  hemiGround: number;
  hemiI: number;
  exposure: number;
}

const LOOKS: Record<TimeOfDay, Look> = {
  morning: { top: 0x6fa6e0, horizon: 0xf2d6ae, fog: 0xe4d8c2, fogNear: 160, fogFar: 1150, sun: 0xffe0b0, sunI: 2.4, sunDir: [0.85, 0.42, 0.3], hemiSky: 0xcfe1ff, hemiGround: 0x59683a, hemiI: 1.05, exposure: 1.05 },
  noon: { top: 0x3f86d6, horizon: 0xcfe3f4, fog: 0xd2dee8, fogNear: 200, fogFar: 1300, sun: 0xffffff, sunI: 2.8, sunDir: [0.25, 1, 0.35], hemiSky: 0xdbe9ff, hemiGround: 0x5b6a3c, hemiI: 1.1, exposure: 1.0 },
  storm: { top: 0x48525c, horizon: 0x808a93, fog: 0x737d86, fogNear: 50, fogFar: 560, sun: 0xc9d2dc, sunI: 0.8, sunDir: [-0.3, 1, 0.4], hemiSky: 0xaeb8c2, hemiGround: 0x3b4430, hemiI: 1.15, exposure: 1.05 },
  night: { top: 0x04060c, horizon: 0x1b2233, fog: 0x0e131b, fogNear: 30, fogFar: 640, sun: 0x8ea6d8, sunI: 0.3, sunDir: [-0.4, 0.8, -0.3], hemiSky: 0x33405a, hemiGround: 0x10140c, hemiI: 0.45, exposure: 1.15 },
};

const RAIN_N = 2600;
const RAIN_BOX = { x: 70, y: 34, z: 70 };

export class Environment {
  readonly scene: THREE.Scene;
  private hemi: THREE.HemisphereLight;
  private sun: THREE.DirectionalLight;
  private sky: THREE.Mesh;
  private skyColors: THREE.BufferAttribute;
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
    c.left = -45; c.right = 45; c.top = 45; c.bottom = -45; c.near = 1; c.far = 260;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    scene.add(this.sun, this.sun.target);

    // Sky dome with a vertical gradient.
    const g = new THREE.SphereGeometry(3200, 24, 16);
    this.skyColors = new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3);
    g.setAttribute('color', this.skyColors);
    this.sky = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    this.sky.renderOrder = -10;
    scene.add(this.sky);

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
    this.sun.color.setHex(L.sun);
    this.fog.color.setHex(L.fog);
    if (this.renderer) this.renderer.toneMappingExposure = L.exposure;
    const pos = this.sky.geometry.attributes.position;
    const top = new THREE.Color(L.top), hor = new THREE.Color(L.horizon), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 3200;
      c.copy(hor).lerp(top, Math.min(1, Math.max(0, y * 2.2)));
      if (y < 0) c.copy(hor).multiplyScalar(0.85);
      this.skyColors.setXYZ(i, c.r, c.g, c.b);
    }
    this.skyColors.needsUpdate = true;
  }

  /** Follow the player; rain is 0..1. */
  update(dt: number, cam: THREE.Camera, px: number, py: number, pz: number, rain: number) {
    const L = this.look;
    this.sky.position.copy(cam.position);
    const [dx, dy, dz] = L.sunDir;
    const n = Math.hypot(dx, dy, dz);
    this.sun.position.set(px + (dx / n) * 120, py + (dy / n) * 120, pz + (dz / n) * 120);
    this.sun.target.position.set(px, py, pz);
    // Rain: thicker fog, dimmer sun, streaks.
    const storm = this.tod === 'storm';
    this.fog.near = L.fogNear * (1 - rain * 0.5);
    this.fog.far = L.fogFar * (1 - rain * (storm ? 0.1 : 0.45));
    this.sun.intensity = L.sunI * (1 - rain * 0.55);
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
