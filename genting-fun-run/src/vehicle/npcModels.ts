import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SIMPLE_HEAD, SIMPLE_TAIL, buildRider, lightMat, type CarLights, type CarMesh, type LampSpots, type RiderLook } from './carMesh.ts';
import { BIKE, BUS, CAR_TYPES, LORRY, LORRY_BIG, PICKUP, TANKER, type CarType } from './carTypes.ts';

// The traffic's vehicles: low-poly models from Polyfork (https://polyfork.dev,
// CC BY 4.0, see the README's credits) in public/models/, loaded at the start
// (loadNpcModels). Any that aren't loaded (yet, or at all, or in the Node smoke
// test) get the old box vehicle instead, so nothing waits on them.
//
// Each model is one vertex-coloured mesh in named colour zones (their albedos,
// from the model's params file). Per vehicle:
// - the paint zone is repainted in the vehicle's colour (one body geometry per
//   colour, shared by every vehicle painted the same);
// - the head lamps, tail lamps and indicators are cut out into their own meshes
//   so they light up, brake and blink like the box cars'. A model without
//   indicator lenses gets small amber ones on the corners of its lamps;
// - it's scaled to its CarType's length (so the traffic's collision boxes and
//   spacing are as before), centred, and stood on the ground.
// Cars, lorries and buses are one mesh, wheels included (they don't spin, as
// before); a motorbike's two wheels are separate and spin.

interface NpcDef {
  type: CarType;
  file: string;
  /** Repainted in the vehicle's colour. */
  paint: string[];
  /** Repainted once for all (from, to). */
  fixed?: [string, number][];
  /** Repainted per vehicle in one of these colours (the moped's food box). */
  extra?: { albedo: string; colors: number[] };
  head: string;
  tail: string;
  /** Indicator lenses, if the model has its own (split by side; an end without any gets amber corners, see blinker). */
  ind?: string;
  /** Node subtrees left off, and one left off some of them (`optional`). */
  skip?: string[];
  optional?: string;
  /** Wheel nodes that spin (bikes). */
  spin?: string[];
  /** Where the rider sits, from where they'd sit on the old box kapcai (bikes). */
  riderAt?: [number, number, number];
}

const DEFS: NpcDef[] = [
  { type: CAR_TYPES.kompak, file: 'compact-hatchback', paint: ['#b58941'], head: '#edeae3', tail: '#b83833', ind: '#c25a3d' },
  { type: CAR_TYPES.hatch, file: 'small-hatchback', paint: ['#47729b'], head: '#f8f3ec', tail: '#9f553e' },
  { type: CAR_TYPES.sedan, file: 'saloon', paint: ['#ae714f'], head: '#f8f3ec', tail: '#9f553e', ind: '#e3c159' },
  { type: CAR_TYPES.mpv, file: 'minivan', paint: ['#c7a87c'], head: '#cfd6d6', tail: '#b9553f', ind: '#f0a03c' },
  { type: PICKUP, file: 'pickup', paint: ['#3d6b92'], head: '#f5f1e6', tail: '#b9553f' },
  // The cab in the lorry's colour, the box a clean aluminium white.
  { type: LORRY, file: 'lorry', paint: ['#ece5d3'], fixed: [['#b5aea0', 0xe2e0d9], ['#b7b0a2', 0xc9c6be]], head: '#e8a825', tail: '#a34a38', ind: '#e6a623' },
  { type: LORRY_BIG, file: 'box-lorry', paint: ['#e8e7e4'], head: '#f8f3ec', tail: '#9f553e' },
  { type: TANKER, file: 'tanker', paint: [], head: '#eeeded', tail: '#ae6051' },
  // The express bus: the livery band in the bus company's colour, the rest white.
  { type: BUS, file: 'bus', paint: ['#d3a543'], head: '#f8f3ec', tail: '#9f553e' },
  // The kapcai: a step-through moped, kickstand up, a food box on the back of some.
  {
    type: BIKE, file: 'moped', paint: ['#3f8a5e'], head: '#e3edf2', tail: '#d6452f', ind: '#f0c24b',
    extra: { albedo: '#b5462f', colors: [0xd70f64, 0x00a651, 0xee4d2d, 0xb5462f, 0x2b2e33, 0xf2f2f2] },
    skip: ['kickstand'], optional: 'cargo', spin: ['wheel-front', 'wheel-rear'], riderAt: [0, -0.08, -0.15],
  },
];

interface Body { geo: THREE.BufferGeometry; paint: Uint32Array; extra: Uint32Array }
interface NpcParts {
  def: NpcDef;
  /** [0] the whole vehicle; [1] without its optional part (if it has one). */
  bodies: Body[];
  head: THREE.BufferGeometry;
  tail: THREE.BufferGeometry;
  indL: THREE.BufferGeometry;
  indR: THREE.BufferGeometry;
  wheels: { geo: THREE.BufferGeometry; at: THREE.Vector3 }[];
  spots: LampSpots;
}

const PARTS = new Map<string, NpcParts>();
const MAT = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.6, metalness: 0.1 });
const BODY_CACHE = new Map<string, THREE.BufferGeometry>();
const hex = (s: string) => parseInt(s.slice(1), 16);
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

/** Load every model in public/models/ (`base` is that folder's URL). One that fails is just left out. */
export async function loadNpcModels(base: string) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  await Promise.all(DEFS.map(async (def) => {
    try {
      const gltf = await loader.loadAsync(`${base}${def.file}.glb`);
      PARTS.set(def.type.key, prepare(def, gltf.scene));
    } catch (err) {
      console.warn(`${def.file}.glb not loaded (the box one stands in):`, err);
    }
  }));
}

/** Where a model's lamps are (for the glow at night), or null if it has no model. */
export const npcLampSpots = (t: CarType): LampSpots | null => PARTS.get(t.key)?.spots ?? null;

/** A mesh's geometry, non-indexed, with float position, normal and colour (from the material if it has none). */
function clean(mesh: THREE.Mesh): THREE.BufferGeometry {
  const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
  if (!src.attributes.normal) src.computeVertexNormals();
  const n = src.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal']) {
    const a = src.attributes[name], f = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { f[i * 3] = a.getX(i); f[i * 3 + 1] = a.getY(i); f[i * 3 + 2] = a.getZ(i); }
    out.setAttribute(name, new THREE.BufferAttribute(f, 3));
  }
  const c = src.attributes.color, f = new Float32Array(n * 3);
  const matColor = (mesh.material as THREE.MeshStandardMaterial).color ?? new THREE.Color(0xffffff);
  for (let i = 0; i < n; i++) {
    f[i * 3] = c ? c.getX(i) : matColor.r;
    f[i * 3 + 1] = c ? c.getY(i) : matColor.g;
    f[i * 3 + 2] = c ? c.getZ(i) : matColor.b;
  }
  out.setAttribute('color', new THREE.BufferAttribute(f, 3));
  return out;
}

/** Is vertex i this colour? */
function near(col: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number, c: THREE.Color) {
  return Math.abs(col.getX(i) - c.r) < 0.004 && Math.abs(col.getY(i) - c.g) < 0.004 && Math.abs(col.getZ(i) - c.b) < 0.004;
}

/** Just these triangles of a non-indexed geometry (`keepColor` false: no colour attribute). */
function pickTris(g: THREE.BufferGeometry, tris: number[], keepColor = true) {
  const out = new THREE.BufferGeometry();
  for (const name of keepColor ? ['position', 'normal', 'color'] : ['position', 'normal']) {
    const src = g.attributes[name].array as Float32Array;
    const f = new Float32Array(tris.length * 9);
    tris.forEach((t, k) => f.set(src.subarray(t * 9, t * 9 + 9), k * 9));
    out.setAttribute(name, new THREE.BufferAttribute(f, 3));
  }
  return out;
}

function zoneVerts(g: THREE.BufferGeometry, albedos: string[]) {
  const cs = albedos.map((a) => new THREE.Color(a)), col = g.attributes.color, out: number[] = [];
  for (let i = 0; i < col.count; i++) if (cs.some((c) => near(col, i, c))) out.push(i);
  return new Uint32Array(out);
}

function prepare(def: NpcDef, scene: THREE.Object3D): NpcParts {
  scene.updateMatrixWorld(true);
  const under = (o: THREE.Object3D, names: string[] | undefined) => {
    if (!names) return null;
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (names.includes(p.name)) return p;
    return null;
  };
  const main: THREE.BufferGeometry[] = [], opt: THREE.BufferGeometry[] = [];
  const wheelGeos = new Map<THREE.Object3D, THREE.BufferGeometry[]>();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || under(m, def.skip)) return;
    const g = clean(m).applyMatrix4(m.matrixWorld);
    const wheel = under(m, def.spin);
    if (wheel) {
      if (!wheelGeos.has(wheel)) wheelGeos.set(wheel, []);
      wheelGeos.get(wheel)!.push(g);
    } else (def.optional && under(m, [def.optional]) ? opt : main).push(g);
  });

  // Scale to the CarType's length, centred, standing on the ground.
  const box = new THREE.Box3();
  for (const g of [...main, ...opt, ...[...wheelGeos.values()].flat()]) {
    g.computeBoundingBox();
    box.union(g.boundingBox!);
  }
  const S = def.type.length / (box.max.z - box.min.z);
  const fit = new THREE.Matrix4().makeScale(S, S, S)
    .multiply(new THREE.Matrix4().makeTranslation(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2));
  for (const g of [...main, ...opt]) g.applyMatrix4(fit);

  const wheels = [...wheelGeos].map(([node, geos]) => {
    const at = node.getWorldPosition(new THREE.Vector3()).applyMatrix4(fit);
    const geo = mergeGeometries(geos, false)!.applyMatrix4(fit).translate(-at.x, -at.y, -at.z);
    return { geo, at };
  });

  // Cut the lamps out of the body (whole triangles, by their first corner's colour).
  const whole = mergeGeometries(main, false)!;
  const col = whole.attributes.color;
  const headC = new THREE.Color(def.head), tailC = new THREE.Color(def.tail), indC = def.ind ? new THREE.Color(def.ind) : null;
  const body: number[] = [], headT: number[] = [], tailT: number[] = [];
  /** Indicator triangles: [left front, left back, right front, right back]. */
  const ind: number[][] = [[], [], [], []];
  const pos = whole.attributes.position;
  for (let t = 0; t < col.count / 3; t++) {
    const i = t * 3;
    if (near(col, i, headC)) headT.push(t);
    else if (near(col, i, tailC)) tailT.push(t);
    else if (indC && near(col, i, indC)) {
      const x = pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2), z = pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2);
      ind[(x > 0 ? 0 : 2) + (z > 0 ? 0 : 1)].push(t);
    } else body.push(t);
  }
  const head = pickTris(whole, headT, false), tail = pickTris(whole, tailT, false);
  const [indL, indR] = [1, -1].map((side, k) => {
    const ends = [true, false].map((front, e) => {
      const tris = ind[k * 2 + e];
      return tris.length ? pickTris(whole, tris, false) : blinker(front ? head : tail, side, front);
    }).filter((g): g is THREE.BufferGeometry => !!g);
    return ends.length ? mergeGeometries(ends, false)! : new THREE.BufferGeometry();
  });

  const bodyMain = pickTris(whole, body);
  whole.dispose();
  for (const [from, to] of def.fixed ?? []) {
    const c = new THREE.Color(to), bc = bodyMain.attributes.color as THREE.BufferAttribute;
    for (const i of zoneVerts(bodyMain, [from])) bc.setXYZ(i, c.r, c.g, c.b);
  }
  const makeBody = (geo: THREE.BufferGeometry): Body => ({
    geo,
    paint: zoneVerts(geo, def.paint),
    extra: def.extra ? zoneVerts(geo, [def.extra.albedo]) : new Uint32Array(0),
  });
  const bodies = opt.length ? [makeBody(mergeGeometries([bodyMain, ...opt], false)!), makeBody(bodyMain)] : [makeBody(bodyMain)];

  return { def, bodies, head, tail, indL, indR, wheels, spots: { head: lampSpots(head, true), tail: lampSpots(tail, false) } };
}

/**
 * An amber indicator where a model has none: a small lens on the outer bottom corner of the lamp cluster (`lamp`) on
 * this side (+1 = left), on its very front (head lamps) or back (tail lamps) face. Null if there's no lamp on that side.
 */
function blinker(lamp: THREE.BufferGeometry, side: number, front: boolean): THREE.BufferGeometry | null {
  const p = lamp.attributes.position;
  if (!p) return null;
  let end = front ? -Infinity : Infinity;
  for (let i = 0; i < p.count; i++) if (p.getX(i) * side > 0.02) end = front ? Math.max(end, p.getZ(i)) : Math.min(end, p.getZ(i));
  if (!Number.isFinite(end)) return null;
  let outer = 0, low = Infinity;
  for (let i = 0; i < p.count; i++) {
    if (p.getX(i) * side <= 0.02 || Math.abs(p.getZ(i) - end) > 0.04) continue;
    outer = Math.max(outer, p.getX(i) * side);
    low = Math.min(low, p.getY(i));
  }
  const g = new THREE.BoxGeometry(0.12, 0.07, 0.05).translate(side * Math.max(0.05, outer - 0.07), low + 0.04, end).toNonIndexed();
  g.deleteAttribute('uv');
  return g;
}

/** Where the lamps are: each side's middle at the very front (back) of the lens, or one in the middle (a bike). */
function lampSpots(g: THREE.BufferGeometry, front: boolean): THREE.Vector3[] {
  const p = g.attributes.position;
  if (!p) return [];
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < p.count; i++) { minX = Math.min(minX, p.getX(i)); maxX = Math.max(maxX, p.getX(i)); }
  const sides = maxX - minX < 0.35 ? [0] : [1, -1];
  return sides.map((side) => {
    let n = 0, x = 0, y = 0, z = front ? -Infinity : Infinity;
    for (let i = 0; i < p.count; i++) {
      if (side && Math.sign(p.getX(i)) !== side) continue;
      n++;
      x += p.getX(i);
      y += p.getY(i);
      z = front ? Math.max(z, p.getZ(i)) : Math.min(z, p.getZ(i));
    }
    return new THREE.Vector3(x / Math.max(n, 1), y / Math.max(n, 1), z);
  });
}

/** The body painted `paint` (and its extra zone `extra`), shared by every vehicle painted the same. */
function painted(p: NpcParts, variant: number, paint: number, extra: number) {
  const key = `${p.def.type.key}:${variant}:${paint}:${extra}`;
  let g = BODY_CACHE.get(key);
  if (g) return g;
  const b = p.bodies[variant];
  const col = (b.geo.attributes.color as THREE.BufferAttribute).clone();
  const c = new THREE.Color(paint);
  for (const i of b.paint) col.setXYZ(i, c.r, c.g, c.b);
  if (p.def.extra) {
    c.setHex(extra);
    for (const i of b.extra) col.setXYZ(i, c.r, c.g, c.b);
  }
  g = new THREE.BufferGeometry();
  g.setAttribute('position', b.geo.attributes.position);
  g.setAttribute('normal', b.geo.attributes.normal);
  g.setAttribute('color', col);
  BODY_CACHE.set(key, g);
  return g;
}

/** Which body and extra colour this vehicle gets (the moped: a food box on 60% of them, in one of the colours). */
function looks(p: NpcParts) {
  return { variant: p.bodies.length > 1 && Math.random() < 0.4 ? 1 : 0, extra: p.def.extra ? pick(p.def.extra.colors) : 0 };
}

/**
 * A traffic vehicle from its model, painted `color` (a bike with `rider` on it), or null if there's no model for it.
 * The same CarMesh as the box ones; `wheels` are only the bike's (each a pivot whose first child spins around X).
 */
export function npcCarMesh(t: CarType, color: number, rider: RiderLook | null = null): CarMesh | null {
  const p = PARTS.get(t.key);
  if (!p) return null;
  const { variant, extra } = looks(p);
  const root = new THREE.Group();
  const lights: CarLights = {
    head: lightMat(hex(p.def.head), 0xfff4d0),
    tail: lightMat(hex(p.def.tail), 0xff1a1a),
    indL: lightMat(p.def.ind ? hex(p.def.ind) : 0xb87a1c, 0xffa000),
    indR: lightMat(p.def.ind ? hex(p.def.ind) : 0xb87a1c, 0xffa000),
    rev: lightMat(0xbbbbbb, 0xffffff),
  };
  const body = new THREE.Mesh(painted(p, variant, color, extra), MAT);
  body.castShadow = true;
  body.receiveShadow = true;
  root.add(body, new THREE.Mesh(p.head, lights.head), new THREE.Mesh(p.tail, lights.tail), new THREE.Mesh(p.indL, lights.indL), new THREE.Mesh(p.indR, lights.indR));
  const wheels = p.wheels.map((w) => {
    const pivot = new THREE.Group();
    pivot.position.copy(w.at);
    const m = new THREE.Mesh(w.geo, MAT);
    m.castShadow = true;
    pivot.add(m);
    root.add(pivot);
    return pivot;
  });
  let riderGroup: THREE.Group | undefined;
  if (rider) {
    riderGroup = buildRider(rider);
    if (p.def.riderAt) riderGroup.position.set(...p.def.riderAt);
    root.add(riderGroup);
  }
  return { root, wheels, lights, bodyMat: lights.rev, rider: riderGroup, mirrors: [] };
}

/** A cheap one for the other carriageway (shared lamp materials, no indicators), or null if there's no model for it. */
export function npcSimpleMesh(t: CarType, color: number): THREE.Group | null {
  const p = PARTS.get(t.key);
  if (!p) return null;
  const { variant, extra } = looks(p);
  const root = new THREE.Group();
  root.add(new THREE.Mesh(painted(p, variant, color, extra), MAT), new THREE.Mesh(p.head, SIMPLE_HEAD), new THREE.Mesh(p.tail, SIMPLE_TAIL));
  for (const w of p.wheels) root.add(new THREE.Mesh(w.geo, MAT).translateX(w.at.x).translateY(w.at.y).translateZ(w.at.z));
  return root;
}
