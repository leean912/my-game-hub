import * as THREE from 'three';
import { MIST, pixelTexture } from './lit.ts';

// Lights after dark, the cheap way (no real light sources): a soft glow drawn over every lamp,
// pools of light laid on the road ahead of headlights, and the studs and reflectors that shine
// back at yours. nightLights.ts does the vehicles', roads.ts the studs and reflectors, genting.ts the street
// lights, sepang/barriers.ts the floodlights.

/** Glow colours: headlights, tail lamps, street lights (sodium orange out here), white floodlights. */
export const HEAD_RGB = [1, 0.92, 0.76];
export const TAIL_RGB = [1, 0.04, 0.02];
export const AMBER_RGB = [1, 0.45, 0.04];
export const STREET_RGB = [1, 0.72, 0.38];
export const FLOOD_RGB = [0.9, 0.96, 1];

/** Shared by every glow: how strong they are, how far you see them, and the size of the picture (px). */
const GLOW_U = { uStrength: { value: 1 }, uFar: { value: 900 }, uH: { value: 720 }, uMinPx: { value: 3 }, ...MIST };

/**
 * A point of light: its glow's size in metres, but never under a few pixels (it gets dimmer instead), so
 * lamps strung out down the highway are points of light rather than a flicker.
 */
const GLOW_MAT = new THREE.ShaderMaterial({
  uniforms: GLOW_U,
  vertexShader: /* glsl */ `
    attribute vec3 color;
    attribute float size;
    uniform float uStrength, uFar, uH, uMinPx, uMist;
    varying vec3 vCol;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      // What could hide it is measured from a little nearer to you, so the bodywork around a lamp doesn't cut into its glow.
      vec2 zw = projectionMatrix[2].zw * min(mv.z + 0.35, mv.z * 0.5) + projectionMatrix[3].zw;
      gl_Position.z = zw.x / zw.y * gl_Position.w;
      float d = max(0.1, -mv.z);
      float px = size * uH * 0.5 * projectionMatrix[1][1] / d;
      gl_PointSize = min(max(px, uMinPx), 512.0);
      vCol = color * uStrength * mix(0.45, 1.0, min(1.0, px / uMinPx)) * (1.0 - 0.85 * smoothstep(0.25, 1.0, d / uFar)) * exp(-d * uMist);
    }`,
  fragmentShader: /* glsl */ `
    varying vec3 vCol;
    void main() {
      float r = length(gl_PointCoord - 0.5) * 2.0;
      if (r > 1.0) discard;
      float a = 1.0 - r;
      gl_FragColor = vec4(vCol * (0.55 * a * a * a + 0.12 * a * a + 0.6 * smoothstep(0.34, 0.0, r)), 1.0);
    }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
});

const V2 = new THREE.Vector2();

/** A bunch of glows drawn together. */
export class Glows {
  readonly points: THREE.Points;
  n = 0;
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private max: number;

  constructor(max: number, moving: boolean) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    const use = moving ? THREE.DynamicDrawUsage : THREE.StaticDrawUsage;
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(use));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(use));
    geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(use));
    geo.setDrawRange(0, 0);
    this.points = new THREE.Points(geo, GLOW_MAT);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    this.points.onBeforeRender = (r) => {
      GLOW_U.uH.value = r.getDrawingBufferSize(V2).y;
      GLOW_U.uMinPx.value = 3 * Math.max(1, V2.y / 900);
    };
  }

  /** `k`: how bright; `size`: across, in metres. */
  add(x: number, y: number, z: number, rgb: readonly number[], k: number, size: number) {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.col[i * 3] = rgb[0] * k; this.col[i * 3 + 1] = rgb[1] * k; this.col[i * 3 + 2] = rgb[2] * k;
    this.size[i] = size;
  }

  commit() {
    const g = this.points.geometry;
    g.setDrawRange(0, this.n);
    for (const a of ['position', 'color', 'size']) g.attributes[a].needsUpdate = true;
  }
}

const smooth = (a: number, b: number, t: number) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };

/**
 * Light on the ground, "screened" onto what's there (pool + ground x (1 - pool)): it lights the dark up
 * most and never blows it out, so the road markings still show through.
 */
function poolMaterial(map: THREE.Texture | null, color: number) {
  const m = new THREE.MeshBasicMaterial({
    map, color, transparent: true, depthWrite: false, toneMapped: false, fog: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneMinusDstColorFactor, blendDst: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  });
  m.userData.color = color;
  return m;
}

/**
 * A headlight pool: it starts softly just ahead of the lamps, widens, and fades out down the road (v = 1 is
 * the near end).
 */
const BEAM_SHAPE = pixelTexture(64, 128, (u, v) => {
  const far = 1 - v, wide = 0.4 + 0.6 * smooth(0, 0.7, far), side = Math.abs(u * 2 - 1) / wide;
  const k = (1 - smooth(0.12, 1, side)) * smooth(0, 0.13, far - 0.05 * side * side) * (1 - far) ** 1.7 * 1.02;
  return [255 * k, 255 * k, 255 * k];
});
if (BEAM_SHAPE) BEAM_SHAPE.wrapS = BEAM_SHAPE.wrapT = THREE.ClampToEdgeWrapping;
export const HEAD_POOL = poolMaterial(BEAM_SHAPE, 0xa8956f);
/** The grain of the road under it, so it looks like light on asphalt rather than mist (it stays put while the pool moves over it). */
const GRAIN = { uGrain: { value: null as THREE.Texture | null } };
export const setGrain = (t: THREE.Texture | null) => { GRAIN.uGrain.value = t; };
function grainy(m: THREE.MeshBasicMaterial) {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, GRAIN, MIST);
    sh.vertexShader = 'uniform float uMist;\nvarying vec2 vGround;\nvarying float vClear;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xz;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvClear = exp(mvPosition.z * uMist);');
    sh.fragmentShader = 'uniform sampler2D uGrain;\nvarying vec2 vGround;\nvarying float vClear;\n' + sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= clamp(texture2D(uGrain, vGround * vec2(0.28, 0.14)).r * 7.0, 0.35, 2.0) * vClear;');
  };
}
grainy(HEAD_POOL);

/** A lamp's reflection smeared along a wet road (wetLights.ts): soft at the sides, brightest two thirds of the way out. */
const STREAK_SHAPE = pixelTexture(32, 64, (u, v) => {
  const far = 1 - v, k = Math.exp(-(((u - 0.5) / 0.2) ** 2)) * smooth(0, 0.62, far) * (1 - smooth(0.78, 1, far));
  return [255 * k, 255 * k, 255 * k];
});
if (STREAK_SHAPE) STREAK_SHAPE.wrapS = STREAK_SHAPE.wrapT = THREE.ClampToEdgeWrapping;
export const STREAK = new THREE.MeshBasicMaterial({
  map: STREAK_SHAPE, transparent: true, depthWrite: false, toneMapped: false, fog: false, blending: THREE.AdditiveBlending,
  polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12,
});
grainy(STREAK);

/** After dark: `strength` 1 at night, less in a dark storm, 0 by day (reflections on a wet road go by it too). `far`: how far lamps carry (m). `pools`: the light they throw on the road. */
export function setGlow(strength: number, far: number, pools = strength) {
  GLOW_MAT.visible = strength > 0;
  GLOW_U.uStrength.value = strength * (1.9 - 0.9 * strength);
  GLOW_U.uFar.value = far;
  STREAK.color.setScalar(strength);
  HEAD_POOL.visible = pools > 0;
  HEAD_POOL.color.setHex(HEAD_POOL.userData.color as number).multiplyScalar(pools);
}
setGlow(0, 900);

// ---------------------------------------------------------------- studs and reflectors

/** Your headlight: where it is, which way it points, how strong (0 = off). */
const BEAM_U = { uEye: { value: new THREE.Vector3() }, uAim: { value: new THREE.Vector3(0, 0, 1) }, uBeam: { value: 0 }, uH: GLOW_U.uH, ...MIST };

/** Glass that throws your own light back at you: bright inside your headlight's beam, dark outside it. */
const STUD_MAT = new THREE.ShaderMaterial({
  uniforms: BEAM_U,
  vertexShader: /* glsl */ `
    attribute vec3 color;
    attribute float size;
    uniform vec3 uEye, uAim;
    uniform float uBeam, uH, uMist;
    varying vec3 vCol;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      vec3 d = position - uEye;
      float r = length(d), c = dot(d, uAim) / max(r, 0.1);
      float k = uBeam * smoothstep(0.82, 0.975, c) * (1.0 - smoothstep(70.0, 240.0, r)) * smoothstep(1.0, 9.0, r) * exp(-2.0 * r * uMist);
      float px = size * uH * 0.5 * projectionMatrix[1][1] / max(0.1, -mv.z);
      gl_PointSize = k > 0.01 ? clamp(px, 2.2 * uH / 720.0, 16.0) : 0.0;
      vCol = color * k;
      if (k <= 0.01) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    varying vec3 vCol;
    void main() {
      float r = length(gl_PointCoord - 0.5) * 2.0;
      if (r > 1.0) discard;
      gl_FragColor = vec4(vCol * (1.0 - r * r) * 1.15, 1.0);
    }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
});

/** Aim your headlight at the studs (`k`: 0 = off). */
export function setBeam(eye: THREE.Vector3, aim: THREE.Vector3, k: number) {
  BEAM_U.uEye.value.copy(eye);
  BEAM_U.uAim.value.copy(aim).normalize();
  BEAM_U.uBeam.value = k;
  STUD_MAT.visible = k > 0;
}
STUD_MAT.visible = false;

/** Studs and reflectors, drawn together. */
export class Reflectors {
  private pos: number[] = [];
  private col: number[] = [];
  private size: number[] = [];
  private geo = new THREE.BufferGeometry();

  add(x: number, y: number, z: number, rgb: readonly number[], size: number) {
    this.pos.push(x, y, z);
    this.col.push(rgb[0], rgb[1], rgb[2]);
    this.size.push(size);
  }

  build() {
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    this.geo.setAttribute('size', new THREE.Float32BufferAttribute(this.size, 1));
    const p = new THREE.Points(this.geo, STUD_MAT);
    p.renderOrder = 3;
    return p;
  }

  dispose() { this.geo.dispose(); }
}
