import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { lightMat, type CarLights, type CarMesh, type LampSpots } from './carMesh.ts';
import { SPORTS } from './carTypes.ts';

// The racers' sports car (yours and the seven rivals'): "GT3 Gymkhana Car" by
// Polyfork (https://polyfork.dev/asset/model-of-a-gt3-32b70d), free for games
// with no attribution required; the file itself is CC BY 4.0. It's
// public/models/gt3.glb, loaded once before the game starts (loadGt3). Until
// then, or if it can't be loaded, the racers get the box sports car instead.
//
// The model is one material with the colours in the vertices, in named zones
// (the albedos below, from the model's params file). Each racer gets their own
// paint by recolouring the paint, accent and band zones, and the head and tail
// lamps are cut out into their own meshes so they light up like every other
// car's. It's scaled down a touch (4.71 m to 4.5 m) to fit the sports car's
// collision box, so the handling and the bumps are as before. Nose toward +Z,
// left side +X, like the rest of the vehicles here.

const SRC_LENGTH = 4.71;
const S = SPORTS.length / SRC_LENGTH;

/** The colour zones in the model's vertex colours (sRGB). */
const ZONE = {
  paint: '#e4e5e1',
  accent: '#2c2e33',
  band: '#33a3c8',
  headlight: '#3d454b',
  taillight: '#6b1d1f',
};

/**
 * Each racer's livery band (the slash up each C-pillar and round the bonnet vents) for their paint colour (see RIVALS
 * in game.ts). The accent (the stripes, and the whole tail, which is what you see from the chase camera) is a darker
 * shade of the paint, so every car reads as its racer's colour from behind.
 */
const BANDS: Record<number, number> = {
  0xf2c400: 0x1d1f23, // you
  0xd81f26: 0xf2f2f2, // Mat Lajak
  0xf2f2f2: 0xff6aa8, // Minah Pecut
  0x1d1d1f: 0xe3c24c, // Abang Sado
  0x30b050: 0xf2f2f2, // Jet Lag
  0x2f7fd8: 0xf2f2f2, // Kak Long
  0xff6a00: 0x1d1f23, // Pak Cik Turbo
  0x6fae3a: 0xf2f2f2, // Budak Baru
};

interface Gt3Parts {
  /** Everything that doesn't move or light up (the rear calipers included), non-indexed. */
  body: THREE.BufferGeometry;
  /** Vertex indices of the zones that are repainted per racer. */
  paint: Uint32Array;
  accent: Uint32Array;
  band: Uint32Array;
  head: THREE.BufferGeometry;
  tail: THREE.BufferGeometry;
  /** FL, FR, RL, RR: each centred on its axle. */
  tyres: THREE.BufferGeometry[];
  /** FL, FR: in the steering pivot's frame (they steer, they don't spin). */
  calipers: THREE.BufferGeometry[];
  /** Where each wheel's pivot is (FL, FR, RL, RR). */
  wheelPos: THREE.Vector3[];
  spots: LampSpots;
}

let parts: Gt3Parts | null = null;

const MAT = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55, metalness: 0.15 });
const LIVERY_CACHE = new Map<number, THREE.BufferGeometry>();

/** Load the model (once). Resolves when the racers can be built with it. */
export async function loadGt3(url: string) {
  if (parts) return;
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const node = (name: string) => {
    const o = gltf.scene.getObjectByName(name);
    if (!o) throw new Error(`gt3.glb: no ${name}`);
    return o;
  };
  /** A mesh's geometry in the car's frame (world = true) or its own, scaled to size, non-indexed. */
  const geo = (name: string, world: boolean) => {
    const m = node(name) as THREE.Mesh;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    if (world) g.applyMatrix4(m.matrixWorld);
    g.scale(S, S, S);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
    return g;
  };

  const whole = mergeGeometries([geo('body', true), geo('caliper-rl', true), geo('caliper-rr', true)], false)!;
  const zone = (hex: string) => new THREE.Color(hex);
  const near = (col: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number, c: THREE.Color) =>
    Math.abs(col.getX(i) - c.r) < 0.004 && Math.abs(col.getY(i) - c.g) < 0.004 && Math.abs(col.getZ(i) - c.b) < 0.004;

  // Cut the lamps out (whole triangles, by their first corner's colour).
  const col = whole.attributes.color;
  const headC = zone(ZONE.headlight), tailC = zone(ZONE.taillight);
  const tris: Record<'body' | 'head' | 'tail', number[]> = { body: [], head: [], tail: [] };
  for (let t = 0; t < col.count / 3; t++) {
    const i = t * 3;
    tris[near(col, i, headC) ? 'head' : near(col, i, tailC) ? 'tail' : 'body'].push(t);
  }
  const pick = (list: number[]) => {
    const g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) {
      const src = whole.attributes[name];
      const out = new Float32Array(list.length * 9);
      list.forEach((t, k) => {
        for (let v = 0; v < 3; v++) {
          out[k * 9 + v * 3] = src.getX(t * 3 + v);
          out[k * 9 + v * 3 + 1] = src.getY(t * 3 + v);
          out[k * 9 + v * 3 + 2] = src.getZ(t * 3 + v);
        }
      });
      g.setAttribute(name, new THREE.BufferAttribute(out, 3));
    }
    return g;
  };
  const body = pick(tris.body), head = pick(tris.head), tail = pick(tris.tail);
  head.deleteAttribute('color');
  tail.deleteAttribute('color');
  whole.dispose();

  const zoneVerts = (hex: string) => {
    const c = zone(hex), bc = body.attributes.color, out: number[] = [];
    for (let i = 0; i < bc.count; i++) if (near(bc, i, c)) out.push(i);
    return new Uint32Array(out);
  };

  /** The two lamps on one end: each side's middle, at the very front (or back) of the lens. */
  const lampPair = (g: THREE.BufferGeometry, front: boolean) => {
    const p = g.attributes.position;
    return [1, -1].map((side) => {
      let n = 0, x = 0, y = 0, z = front ? -Infinity : Infinity;
      for (let i = 0; i < p.count; i++) {
        if (Math.sign(p.getX(i)) !== side) continue;
        n++;
        x += p.getX(i);
        y += p.getY(i);
        z = front ? Math.max(z, p.getZ(i)) : Math.min(z, p.getZ(i));
      }
      return new THREE.Vector3(x / Math.max(n, 1), y / Math.max(n, 1), z);
    });
  };

  const pos = (name: string) => node(name).position.clone().multiplyScalar(S);
  parts = {
    body,
    paint: zoneVerts(ZONE.paint),
    accent: zoneVerts(ZONE.accent),
    band: zoneVerts(ZONE.band),
    head,
    tail,
    tyres: ['tyre-fl', 'tyre-fr', 'tyre-rl', 'tyre-rr'].map((n) => geo(n, false)),
    calipers: ['caliper-fl', 'caliper-fr'].map((n) => geo(n, false)),
    wheelPos: ['steer-fl', 'steer-fr', 'wheel-rl', 'wheel-rr'].map(pos),
    spots: { head: lampPair(head, true), tail: lampPair(tail, false) },
  };
}

export const gt3Loaded = () => parts !== null;

/** Where the model's lamps are (for the glow at night), or null before it's loaded. */
export const gt3LampSpots = (): LampSpots | null => parts?.spots ?? null;

/** The body in this paint colour (shared by every car painted the same). */
function liveryGeo(paint: number) {
  let g = LIVERY_CACHE.get(paint);
  if (g) return g;
  const p = parts!;
  const c = new THREE.Color(paint);
  const hsl = c.getHSL({ h: 0, s: 0, l: 0 });
  const accent = new THREE.Color().setHSL(hsl.h, hsl.s, hsl.l < 0.2 ? hsl.l + 0.1 : hsl.l * 0.7);
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const band = new THREE.Color(BANDS[paint] ?? (lum > 0.4 ? 0x1d1f23 : 0xf2f2f2));
  const col = (p.body.attributes.color as THREE.BufferAttribute).clone();
  const fill = (idx: Uint32Array, to: THREE.Color) => {
    for (const i of idx) col.setXYZ(i, to.r, to.g, to.b);
  };
  fill(p.paint, c);
  fill(p.accent, accent);
  fill(p.band, band);
  g = new THREE.BufferGeometry();
  g.setAttribute('position', p.body.attributes.position);
  g.setAttribute('normal', p.body.attributes.normal);
  g.setAttribute('color', col);
  LIVERY_CACHE.set(paint, g);
  return g;
}

/**
 * A racer's car from the model, painted `paint`, or null if it isn't loaded. Same shape of CarMesh as the box
 * cars: wheels are FL, FR, RL, RR pivots (the front ones steer around Y) whose first child is the tyre (spins around X).
 */
export function buildGt3Mesh(paint: number): CarMesh | null {
  if (!parts) return null;
  const p = parts;
  const root = new THREE.Group();
  const lights: CarLights = {
    head: lightMat(0x3d454b, 0xfff4d0),
    tail: lightMat(0x6b1d1f, 0xff1a1a),
    indL: lightMat(0x8a5a00, 0xffa000),
    indR: lightMat(0x8a5a00, 0xffa000),
    rev: lightMat(0xbbbbbb, 0xffffff),
  };
  const body = new THREE.Mesh(liveryGeo(paint), MAT);
  body.castShadow = true;
  body.receiveShadow = true;
  root.add(body, new THREE.Mesh(p.head, lights.head), new THREE.Mesh(p.tail, lights.tail));
  const wheels = p.wheelPos.map((at, i) => {
    const pivot = new THREE.Group();
    pivot.position.copy(at);
    const tyre = new THREE.Mesh(p.tyres[i], MAT);
    tyre.castShadow = true;
    pivot.add(tyre);
    if (i < 2) pivot.add(new THREE.Mesh(p.calipers[i], MAT));
    root.add(pivot);
    return pivot;
  });
  return { root, wheels, lights, bodyMat: lights.rev, mirrors: [] };
}
