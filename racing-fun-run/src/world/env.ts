import * as THREE from 'three';
import { SHADOW_LAYER } from './plants.ts';

// Sky, sun, haze, the mist and the rain (from Rempit Run, for a day in the
// hills). The sun (with its shadow box) follows you up the road. In the Evil
// race the clouds come down: the haze closes in to a few dozen metres and the
// sky goes white; the rain is a cloud of streaks around the camera.

const RAIN_N = 2600;
const RAIN_BOX = { x: 70, y: 34, z: 70 };

const SKY_TOP = new THREE.Color(0x4f93dc), SKY_HOR = new THREE.Color(0xdce7ef);
const MIST = new THREE.Color(0xc9ced2), MIST_TOP = new THREE.Color(0xdfe3e6);
const HAZE = new THREE.Color(0xc6d3dc);
const RAIN_SKY = new THREE.Color(0x7f8a94);

export class Environment {
  readonly scene: THREE.Scene;
  private hemi: THREE.HemisphereLight;
  private sun: THREE.DirectionalLight;
  private sky: THREE.Mesh;
  private skyColors: THREE.BufferAttribute;
  private fogObj: THREE.Fog;
  private rain: THREE.LineSegments;
  private rainPos: Float32Array;
  private rainMat: THREE.LineBasicMaterial;
  private skyKey = -1;
  readonly renderer: THREE.WebGLRenderer | null;
  private c = new THREE.Color();
  private c2 = new THREE.Color();

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer | null) {
    this.scene = scene;
    this.renderer = renderer;
    this.hemi = new THREE.HemisphereLight(0xdbe9ff, 0x4d5a36, 1.1);
    scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff4e0, 2.7);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const c = this.sun.shadow.camera;
    // The trees' shadow-only copies are on their own layer (plants.ts).
    c.layers.enable(SHADOW_LAYER);
    c.left = -50; c.right = 50; c.top = 50; c.bottom = -50; c.near = 1; c.far = 300;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.05;
    scene.add(this.sun, this.sun.target);

    const g = new THREE.SphereGeometry(8000, 24, 16);
    this.skyColors = new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3);
    g.setAttribute('color', this.skyColors);
    this.sky = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    this.sky.renderOrder = -10;
    scene.add(this.sky);

    this.fogObj = new THREE.Fog(HAZE.getHex(), 400, 4200);
    scene.fog = this.fogObj;

    this.rainPos = new Float32Array(RAIN_N * 6);
    for (let i = 0; i < RAIN_N; i++) this.resetDrop(i, Math.random() * RAIN_BOX.y);
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
    this.rainMat = new THREE.LineBasicMaterial({ color: 0xc8d2dc, transparent: true, opacity: 0, fog: false });
    this.rain = new THREE.LineSegments(rg, this.rainMat);
    this.rain.frustumCulled = false;
    scene.add(this.rain);
    if (renderer) renderer.toneMappingExposure = 1.0;
    this.paintSky(0, 0);
  }

  private resetDrop(i: number, y: number) {
    const x = (Math.random() - 0.5) * RAIN_BOX.x, z = (Math.random() - 0.5) * RAIN_BOX.z;
    const o = i * 6;
    this.rainPos[o] = x; this.rainPos[o + 1] = y; this.rainPos[o + 2] = z;
    this.rainPos[o + 3] = x + 0.05; this.rainPos[o + 4] = y + 0.9; this.rainPos[o + 5] = z;
  }

  /** The sky dome: blue to a pale horizon, greyer in the rain, white in the mist. */
  private paintSky(mist: number, rain: number) {
    const key = Math.round(mist * 20) * 100 + Math.round(rain * 20);
    if (key === this.skyKey) return;
    this.skyKey = key;
    const pos = this.sky.geometry.attributes.position;
    const top = this.c.copy(SKY_TOP).lerp(RAIN_SKY, rain * 0.6).lerp(MIST_TOP, mist);
    const hor = this.c2.copy(SKY_HOR).lerp(RAIN_SKY, rain * 0.4).lerp(MIST, mist);
    const col = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 8000;
      col.copy(hor).lerp(top, Math.min(1, Math.max(0, y * 2.4)));
      if (y < 0) col.copy(hor).multiplyScalar(0.9);
      this.skyColors.setXYZ(i, col.r, col.g, col.b);
    }
    this.skyColors.needsUpdate = true;
  }

  /** Follow the camera; rain and mist 0..1. */
  update(dt: number, cam: THREE.Camera, px: number, py: number, pz: number, rain: number, mist: number) {
    void dt;
    this.sky.position.copy(cam.position);
    const d = new THREE.Vector3(0.35, 1, 0.45).normalize();
    this.sun.position.set(px + d.x * 140, py + d.y * 140, pz + d.z * 140);
    this.sun.target.position.set(px, py, pz);
    // Haze over the hills; the rain and the mist close it in.
    // How far you can see: ~4 km of haze on a clear day; in the mist ~500 m at the bottom, ~80 m in the clouds.
    const m = mist;
    const vis = 4200 * (1 - rain * 0.55) * Math.exp(-m * 3.95);
    this.fogObj.near = vis * 0.06;
    this.fogObj.far = vis;
    this.fogObj.color.copy(HAZE).lerp(RAIN_SKY, rain * 0.5).lerp(MIST, m);
    this.sun.intensity = 2.7 * (1 - rain * 0.55) * (1 - m * 0.7);
    this.hemi.intensity = 1.1 * (1 - rain * 0.2) * (1 - m * 0.15) + m * 0.25;
    this.paintSky(m, rain);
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
