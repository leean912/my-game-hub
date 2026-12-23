import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildCarMesh, setLights, type CarMesh } from './carMesh.ts';
import { SPORTS } from './carTypes.ts';
import { GLASS, VehicleMaterial, isShiny, type LampSpots } from './vehicleGeo.ts';

// The racers' sports car (yours, the seven rivals' and the ones that come flashing up behind you): "GT3 Gymkhana
// Car" by Polyfork (https://polyfork.dev/asset/model-of-a-gt3-32b70d), free for games with no attribution
// required; the file itself is CC BY 4.0. It's public/models/gt3.glb, loaded once before the game starts
// (loadGt3). Until then, or if it can't be loaded, they get a box car instead.
//
// The model is one material with the colours in the vertices, in named zones (the albedos below, from the model's
// params file). It's turned into what every other vehicle here is (vehicleGeo.ts): one mesh whose shader makes the
// paint and glass shine, lights the lamps and turns the wheels. Each racer's paint is baked into the colours of
// the paint, accent and band zones. It's scaled down a touch (4.71 m to 4.5 m) to fit the sports car's collision
// box. Nose toward +Z, left side +X, like the rest of the vehicles here.

const SRC_LENGTH = 4.71;
const S = SPORTS.length / SRC_LENGTH;

/** The colour zones in the model's vertex colours (sRGB). */
const ZONE = { paint: '#e4e5e1', accent: '#2c2e33', band: '#33a3c8', glass: '#3a4247', headlight: '#3d454b', taillight: '#6b1d1f', rim: '#38393c' };
/** Alloy wheels (and the exhausts): brighter than the model's, which look like more tyre. */
const ALLOY = new THREE.Color('#9aa0a8');
const LENS = new THREE.Color('#aeb8bf');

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

interface Gt3 {
  /** The whole car, wheels and all, with the vehicle shader's attributes. */
  geo: THREE.BufferGeometry;
  /** Corners of the zones that are repainted per racer. */
  paint: number[];
  accent: number[];
  band: number[];
  spots: LampSpots;
}

let gt3: Gt3 | null = null;
const LIVERIES = new Map<number, THREE.BufferGeometry>();

/** Load the model (once). Resolves when the racers can be built with it. */
export async function loadGt3(url: string) {
  if (gt3) return;
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const node = (name: string) => {
    const o = gltf.scene.getObjectByName(name);
    if (!o) throw new Error(`gt3.glb: no ${name}`);
    return o;
  };
  /** A mesh in the car's frame, at the game's size; `wheel`: its axle's node, and whether it steers. */
  const geo = (name: string, wheel?: { axle: string; steers: boolean }) => {
    const m = node(name) as THREE.Mesh;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    g.applyMatrix4(m.matrixWorld).scale(S, S, S);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
    const hub = new Float32Array(g.attributes.position.count * 4);
    if (wheel) {
      const at = node(wheel.axle).getWorldPosition(new THREE.Vector3()).multiplyScalar(S);
      for (let i = 0; i < hub.length; i += 4) hub.set([at.x, at.y, at.z, wheel.steers ? -1 : 1], i);
    }
    return g.setAttribute('hub', new THREE.BufferAttribute(hub, 4));
  };
  // (The brake calipers don't steer: nobody can see that behind the spokes.)
  const parts = [
    geo('body'), ...['fl', 'fr', 'rl', 'rr'].map((w) => geo(`caliper-${w}`)),
    ...['fl', 'fr'].map((w) => geo(`tyre-${w}`, { axle: `steer-${w}`, steers: true })), ...['rl', 'rr'].map((w) => geo(`tyre-${w}`, { axle: `wheel-${w}`, steers: false })),
  ];
  const whole = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();

  // What each triangle is made of, by its first corner's colour. (Its colours become plain floats, to repaint.)
  const src = whole.attributes.color, n = src.count;
  const col = new Float32Array(n * 3), paint = new Float32Array(n), lamp = new Float32Array(n);
  const zones = Object.fromEntries(Object.entries(ZONE).map(([k, hex]) => [k, new THREE.Color(hex)])) as Record<keyof typeof ZONE, THREE.Color>;
  const is = (c: THREE.Color, z: THREE.Color) => Math.abs(c.r - z.r) < 0.004 && Math.abs(c.g - z.g) < 0.004 && Math.abs(c.b - z.b) < 0.004;
  const found: Record<'paint' | 'accent' | 'band', number[]> = { paint: [], accent: [], band: [] };
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const t = i - (i % 3);
    c.setRGB(src.getX(t), src.getY(t), src.getZ(t));
    const zone = (Object.keys(zones) as (keyof typeof ZONE)[]).find((k) => is(c, zones[k]));
    let shine = isShiny(c) ? 4 : 0;
    if (zone === 'paint' || zone === 'accent' || zone === 'band') { found[zone].push(i); shine = 4; }
    else if (zone === 'glass') { c.copy(GLASS); shine = 3; }
    else if (zone === 'rim') { c.copy(ALLOY); shine = 4; }
    else if (zone === 'headlight') { c.copy(LENS); shine = 4; lamp[i] = 1; }
    else if (zone === 'taillight') { shine = 4; lamp[i] = 2; }
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    paint[i] = shine;
  }
  whole.setAttribute('color', new THREE.BufferAttribute(col, 3));
  whole.setAttribute('paint', new THREE.BufferAttribute(paint, 1));
  whole.setAttribute('lamp', new THREE.BufferAttribute(lamp, 1));
  whole.computeBoundingBox();
  whole.computeBoundingSphere();

  /** The two lamps on one end: each side's middle, at the very front (or back) of the lens. */
  const pos = whole.attributes.position;
  const lampPair = (id: number) => [1, -1].map((side) => {
    let k = 0, x = 0, y = 0, z = id === 1 ? -Infinity : Infinity;
    for (let i = 0; i < n; i++) {
      if (lamp[i] !== id || Math.sign(pos.getX(i)) !== side) continue;
      k++;
      x += pos.getX(i);
      y += pos.getY(i);
      z = id === 1 ? Math.max(z, pos.getZ(i)) : Math.min(z, pos.getZ(i));
    }
    return new THREE.Vector3(x / Math.max(k, 1), y / Math.max(k, 1), z);
  });
  gt3 = { geo: whole, ...found, spots: { head: lampPair(1), tail: lampPair(2) } };
}

/** The car in this paint colour (shared by every car painted the same). */
function liveryGeo(car: Gt3, paint: number) {
  const hit = LIVERIES.get(paint);
  if (hit) return hit;
  const c = new THREE.Color(paint);
  const hsl = c.getHSL({ h: 0, s: 0, l: 0 });
  const accent = new THREE.Color().setHSL(hsl.h, hsl.s, hsl.l < 0.2 ? hsl.l + 0.1 : hsl.l * 0.7);
  const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  const band = new THREE.Color(BANDS[paint] ?? (lum > 0.4 ? 0x1d1f23 : 0xf2f2f2));
  const col = (car.geo.attributes.color as THREE.BufferAttribute).clone();
  for (const [corners, to] of [[car.paint, c], [car.accent, accent], [car.band, band]] as const) for (const i of corners) col.setXYZ(i, to.r, to.g, to.b);
  // (Everything but the colours is shared between the liveries.)
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(car.geo.attributes)) g.setAttribute(name, name === 'color' ? col : a);
  g.boundingBox = car.geo.boundingBox;
  g.boundingSphere = car.geo.boundingSphere;
  LIVERIES.set(paint, g);
  return g;
}

/** A sports car painted `paint`: the model, or a box car if it isn't loaded. */
export function buildSportsCar(paint: number): CarMesh {
  if (!gt3) return buildCarMesh(SPORTS, paint);
  const geo = liveryGeo(gt3, paint), mat = new VehicleMaterial(paint);
  const body = new THREE.Mesh(geo, mat), root = new THREE.Group();
  body.castShadow = body.receiveShadow = true;
  root.add(body);
  const m: CarMesh = { root, body, mat, spots: gt3.spots, type: SPORTS, tier: 0, modelGeo: geo, mirrors: [false, false] };
  setLights(m, {});
  return m;
}
