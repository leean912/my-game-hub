import * as THREE from 'three';

// What things are made of. Walls, roofs, floors and roads all share one material: each
// triangle says which stuff it is, and a small painted pattern (plaster, roof tiles,
// asphalt...) is laid over its colour in metres, wherever it stands. Rain stains come
// from the same material: `age` 0..1 per corner, dark streaks that fade from the top of
// a wall down, as on every shophouse here.

export const hasDOM = typeof document !== 'undefined';

/** Stuff, in the order of the pattern's layers. */
const NAMES = ['paint', 'plaster', 'tile', 'floor', 'concrete', 'metal', 'slats', 'streak', 'asphalt', 'paving', 'grass', 'dirt', 'blinds', 'panels', 'line'] as const;
export type Stuff = (typeof NAMES)[number];
/** Patterns are told apart by a number in the colour's fourth channel, counted in sixteenths. */
export const LAYERS = 16;
export const layerOf = (s: Stuff) => NAMES.indexOf(s);
/** How often each pattern repeats, per metre. */
const REPEAT: Record<Stuff, number> = { paint: 1, plaster: 1 / 6, tile: 1 / 2.4, floor: 1 / 2.4, concrete: 1 / 5, metal: 1 / 2.4, slats: 1 / 2.4, streak: 1, asphalt: 1 / 6, paving: 1 / 2, grass: 1 / 7, dirt: 1 / 7, blinds: 1 / 2.4, panels: 1 / 4.8, line: 1 / 3 };

/** A colour of some stuff: use it wherever a plain '#rrggbb' goes. */
export const of = (s: Stuff, color: string) => `${s}${color.slice(color.indexOf('#'))}`;

/** The layer and the plain colour of a colour made by `of` (plain colours are paint). */
export function stuff(color: string): [layer: number, hex: string] {
  const at = color.indexOf('#');
  return at <= 0 ? [0, color] : [layerOf(color.slice(0, at) as Stuff), color.slice(at)];
}

/** A colour made darker (k < 1) or lighter (k > 1), of the same stuff. */
export function shade(color: string, k: number) {
  const at = Math.max(0, color.indexOf('#'));
  const n = parseInt(color.slice(at + 1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(k < 1 ? v * k : v + (255 - v) * (k - 1))));
  return `${color.slice(0, at)}#${((f(n >> 16) << 16) | (f((n >> 8) & 255) << 8) | f(n & 255)).toString(16).padStart(6, '0')}`;
}

// ---------------------------------------------------------------- the patterns

const N = 512;

/** A small repeatable random. */
function dice(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Adds soft noise that repeats seamlessly: `cx` by `cy` blobs across the picture, `k` strong. */
function clouds(out: Float32Array, cx: number, cy: number, k: number, seed: number) {
  const r = dice(seed), g = new Float32Array(cx * cy);
  for (let i = 0; i < g.length; i++) g[i] = r() * 2 - 1;
  const xi = new Int32Array(N), xj = new Int32Array(N), xf = new Float32Array(N);
  for (let x = 0; x < N; x++) {
    const u = (x / N) * cx, i = Math.floor(u), f = u - i;
    xi[x] = i % cx; xj[x] = (i + 1) % cx; xf[x] = f * f * (3 - 2 * f);
  }
  for (let y = 0; y < N; y++) {
    const v = (y / N) * cy, j = Math.floor(v), f0 = v - j, f = f0 * f0 * (3 - 2 * f0);
    const a = (j % cy) * cx, b = ((j + 1) % cy) * cx;
    for (let x = 0; x < N; x++) {
      const p = g[a + xi[x]] + (g[a + xj[x]] - g[a + xi[x]]) * xf[x], q = g[b + xi[x]] + (g[b + xj[x]] - g[b + xi[x]]) * xf[x];
      out[y * N + x] += (p + (q - p) * f) * k;
    }
  }
}

/** One pattern: 0.5 leaves a colour as it is, 0 makes it black, 1 twice as bright. */
function pattern(name: Stuff): Float32Array {
  const p = new Float32Array(N * N).fill(0.5);
  const seed = 100 + layerOf(name) * 37, r = dice(seed);
  const each = (f: (u: number, v: number, x: number, y: number) => number) => { for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) p[y * N + x] += f(x / N, y / N, x, y); };
  const speckle = (k: number) => { for (let i = 0; i < p.length; i++) p[i] += (r() - 0.5) * k; };
  /** A wandering dark line (a crack), wrapping round the edges. */
  const crack = (steps: number, k: number, wide = 1) => {
    let x = r() * N, y = r() * N, a = r() * Math.PI * 2;
    for (let i = 0; i < steps; i++) {
      a += (r() - 0.5) * 0.9; x += Math.cos(a) * 1.5; y += Math.sin(a) * 1.5;
      for (let w = 0; w < wide; w++) p[(((Math.floor(y) + w) % N + N) % N) * N + ((Math.floor(x) % N) + N) % N] -= k;
    }
  };
  /** A patch of another tone, with a hard edge. */
  const patch = (w: number, h: number, k: number, edge = 0) => {
    const x0 = Math.floor(r() * N), y0 = Math.floor(r() * N);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const rim = i < 2 || j < 2 || i >= w - 2 || j >= h - 2;
      p[((y0 + j) % N) * N + ((x0 + i) % N)] += rim ? edge : k;
    }
  };
  switch (name) {
    case 'plaster':
      clouds(p, 3, 4, 0.03, seed + 1); clouds(p, 9, 7, 0.026, seed + 2); clouds(p, 40, 34, 0.014, seed + 3);
      clouds(p, 60, 5, 0.018, seed + 4); // faint runs
      for (let i = 0; i < 5; i++) patch(40 + r() * 90, 30 + r() * 70, (r() - 0.45) * 0.035);
      for (let i = 0; i < 6; i++) crack(90 + r() * 160, 0.07);
      speckle(0.025);
      break;
    case 'tile': {
      // pan tiles: 8 across, 8 rows, each row's lip throwing a shadow on the next
      const tone = Array.from({ length: 64 }, () => (r() - 0.5) * 0.13);
      each((u, v) => {
        const i = Math.floor(u * 8), j = Math.floor(v * 8), a = u * 8 - i, b = v * 8 - j;
        const wave = Math.cos((a - 0.38) * Math.PI * 2) * 0.1 - (a > 0.86 ? 0.14 : 0);
        const lip = b < 0.1 ? 0.12 : b > 0.88 ? -0.24 : 0;
        return tone[j * 8 + i] + wave + lip;
      });
      clouds(p, 5, 6, 0.06, seed + 1); speckle(0.03);
      break;
    }
    case 'floor': {
      // cement tiles, two tones
      const tone = Array.from({ length: 64 }, (_, i) => ((i + (i >> 3)) & 1 ? 0.045 : -0.045) + (r() - 0.5) * 0.05);
      each((u, v) => {
        const i = Math.floor(u * 8), j = Math.floor(v * 8), a = u * 8 - i, b = v * 8 - j;
        return a < 0.04 || b < 0.04 ? -0.12 : tone[j * 8 + i];
      });
      clouds(p, 4, 4, 0.035, seed + 1); speckle(0.02);
      break;
    }
    case 'concrete':
      clouds(p, 4, 3, 0.05, seed + 1); clouds(p, 11, 9, 0.035, seed + 2); clouds(p, 36, 4, 0.045, seed + 3);
      each((_, v, x, y) => (Math.abs(v - 0.5) < 0.004 || v < 0.004 ? -0.1 : 0) + (x % 128 < 2 && y % 256 > 30 ? -0.035 : 0));
      for (let i = 0; i < 8; i++) { const cx = 64 + (i % 4) * 128, cy = 60 + (i >> 2) * 256; for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) if (a * a + b * b < 14) p[(cy + a) * N + cx + b] -= 0.16; }
      speckle(0.045);
      break;
    case 'metal':
      each((u) => { const a = (u * 12) % 1; return a < 0.12 ? 0.12 : a < 0.24 ? -0.17 : a > 0.9 ? -0.05 : 0.015; });
      clouds(p, 5, 5, 0.03, seed + 1);
      break;
    case 'slats':
      each((u) => { const a = (u * 14) % 1; return a < 0.34 ? -0.36 : a < 0.44 ? 0.1 : a > 0.9 ? -0.08 : 0; });
      clouds(p, 14, 3, 0.05, seed + 1);
      break;
    case 'blinds': // slats lying level: louvres, sun screens
      each((_, v) => { const a = (v * 16) % 1; return a < 0.36 ? -0.38 : a < 0.46 ? -0.12 : a > 0.88 ? 0.12 : 0.02; });
      clouds(p, 6, 12, 0.04, seed + 1);
      break;
    case 'panels': {
      // cladding, 1.2 x 0.8 m, in thin dark joints
      const tone = Array.from({ length: 24 }, () => (r() - 0.5) * 0.035);
      each((u, v, x) => (x % 128 < 2 || Math.floor((v * 6) % 1 * 85) < 2 ? -0.17 : tone[(Math.floor(v * 6) * 4 + Math.floor(u * 4)) % 24]));
      clouds(p, 5, 4, 0.02, seed + 1); clouds(p, 50, 4, 0.02, seed + 2);
      break;
    }
    case 'line': { // road paint, worn through to the asphalt here and there
      const bare = new Float32Array(N * N);
      clouds(bare, 5, 5, 0.3, seed + 1); clouds(bare, 22, 22, 0.35, seed + 2); clouds(bare, 90, 90, 0.5, seed + 3); clouds(bare, 200, 200, 0.4, seed + 4);
      each((_u, _v, x, y) => { const b = bare[y * N + x]; return b > 0.62 ? -0.4 : b > 0.45 ? -0.2 : -0.03; });
      speckle(0.05);
      break;
    }
    case 'streak':
      // vertical runs of dirt, thin and thick; read by the stains rather than laid on anything
      clouds(p, 7, 3, 0.2, seed + 1); clouds(p, 24, 4, 0.2, seed + 2); clouds(p, 90, 6, 0.16, seed + 3); clouds(p, 40, 40, 0.08, seed + 4);
      break;
    case 'asphalt':
      clouds(p, 3, 3, 0.035, seed + 1); clouds(p, 10, 10, 0.03, seed + 2); clouds(p, 60, 60, 0.03, seed + 3);
      speckle(0.2);
      for (let i = 0; i < 900; i++) p[Math.floor(r() * N * N)] += 0.16; // pale chippings
      for (let i = 0; i < 4; i++) crack(260 + r() * 260, 0.1, 2);
      break;
    case 'paving': {
      // interlocking blocks, 0.2 x 0.1 m, laid like bricks
      const tone = Array.from({ length: 200 }, () => (r() - 0.5) * 0.12);
      each((u, v) => {
        const row = Math.floor(v * 20), x = u * 10 + (row & 1) * 0.5, i = Math.floor(x) % 10, a = x - Math.floor(x), b = v * 20 - row;
        return a < 0.045 || b < 0.09 ? -0.13 : tone[row * 10 + i];
      });
      clouds(p, 5, 5, 0.05, seed + 1); speckle(0.05);
      break;
    }
    case 'grass':
      clouds(p, 4, 4, 0.07, seed + 1); clouds(p, 13, 13, 0.07, seed + 2); clouds(p, 60, 60, 0.07, seed + 3); clouds(p, 170, 170, 0.09, seed + 4);
      speckle(0.16);
      break;
    case 'dirt':
      clouds(p, 4, 4, 0.08, seed + 1); clouds(p, 15, 15, 0.06, seed + 2); clouds(p, 70, 70, 0.05, seed + 3);
      speckle(0.12);
      break;
    default:
  }
  return p;
}

let patterns: THREE.DataArrayTexture | null = null;

function patternTexture() {
  if (patterns) return patterns;
  const data = new Uint8Array(N * N * NAMES.length);
  NAMES.forEach((name, i) => {
    if (name === 'paint') { data.fill(128, 0, N * N); return; }
    const p = pattern(name), at = i * N * N;
    for (let k = 0; k < p.length; k++) data[at + k] = Math.max(0, Math.min(255, p[k] * 255 + 0.5));
  });
  patterns = new THREE.DataArrayTexture(data, N, N, NAMES.length);
  patterns.format = THREE.RedFormat;
  patterns.type = THREE.UnsignedByteType;
  patterns.wrapS = patterns.wrapT = THREE.RepeatWrapping;
  patterns.magFilter = THREE.LinearFilter;
  patterns.minFilter = THREE.LinearMipmapLinearFilter;
  patterns.generateMipmaps = true;
  patterns.anisotropy = 8;
  patterns.needsUpdate = true;
  return patterns;
}

/**
 * The material for everything a Mesher builds with `detail` on: colours in the vertices,
 * the pattern by layer, stains by age. With `ground`, for level ground: its age is oil and
 * rubber in blotches rather than rain down a wall, and a second, much larger copy of the
 * pattern hides that the first one repeats every few metres.
 */
export function surfaceMaterial(options: THREE.MeshStandardMaterialParameters = {}, ground = false) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, ...options });
  if (!hasDOM) return m;
  const layer = (s: Stuff) => layerOf(s).toFixed(1);
  const worn = ground ? `
  float wide = texture(uPatterns, vec3(mat2(0.83, 0.56, -0.56, 0.83) * vSurf * 0.027, ${layer('dirt')})).r;
  diffuseColor.rgb *= 0.55 + 0.9 * wide;
  if (age > 0.004) {
    float blot = texture(uPatterns, vec3(vSurf * 0.23, ${layer('dirt')})).r;
    diffuseColor.rgb *= 1.0 - clamp(smoothstep(0.3, 1.05, age + (blot - 0.5) * 1.9) * 0.6 + age * 0.14, 0.0, 0.8);
  }` : `
  if (age > 0.004) {
    float run = texture(uPatterns, vec3(vSurf * vec2(0.21, 0.045), ${layer('streak')})).r;
    float grime = smoothstep(0.62, 1.12, age + (run - 0.5) * 1.5) + age * 0.18;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.27, 0.265, 0.24) + vec3(0.006), clamp(grime, 0.0, 0.92));
  }`;
  m.onBeforeCompile = (s) => {
    s.uniforms.uPatterns = { value: patternTexture() };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSurf;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = uv;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec2 vSurf;
uniform sampler2DArray uPatterns;
const float REPEAT[${LAYERS}] = float[${LAYERS}](${Array.from({ length: LAYERS }, (_, i) => (REPEAT[NAMES[i]] ?? 1).toFixed(5)).join(', ')});`)
      .replace('#include <color_fragment>', `
diffuseColor.rgb *= vColor.rgb;
{
  float code = vColor.a * ${LAYERS.toFixed(1)}, layer = floor(code), age = clamp((code - layer - 0.02) / 0.94, 0.0, 1.0);
  diffuseColor.rgb *= 2.0 * texture(uPatterns, vec3(vSurf * REPEAT[int(layer)], layer)).r;${worn}
}`);
  };
  m.customProgramCacheKey = () => (ground ? 'ground' : 'surface');
  return m;
}

/**
 * The same for level ground in layers millimetres apart, closer than a screen can tell far
 * away: `above` says how many others lie under this one.
 */
export const groundMaterial = (above: number, options: THREE.MeshStandardMaterialParameters = {}) =>
  surfaceMaterial({ roughness: 0.95, polygonOffset: above > 0, polygonOffsetFactor: -0.5 * above, polygonOffsetUnits: -4 * above, ...options }, true);
