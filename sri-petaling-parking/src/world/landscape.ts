import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Physics } from '../core/physics.ts';
import { ParkedInstances, VEHICLE_NIGHT } from '../vehicle/carMesh.ts';
import { CAR_TYPES, colorFor, randomHighwayType, type CarType } from '../vehicle/carTypes.ts';
import { vehicleGeo } from '../vehicle/vehicleGeo.ts';
import type { NightLights } from './nightLights.ts';
import type { Rect } from './mapData.ts';
import { sceneryGeo, type SceneryModel } from './sceneryModels.ts';

// The land between the streets, for maps that have a <map>-land.json (made by
// scripts/landscape.ts from the map and OpenStreetMap): grass, car parks,
// courts, building sites and paving, kerbs along every road edge, trees and
// street lights, the cars filling the open-air car parks, fences, the motorway
// with its traffic and the LRT viaduct with its trains, as scenery.
//
// The kerb is also a wall: you can only drive where the drivable outline
// (`drive`) says, so verges, car parks and pavements are no shortcut. The wall
// is tagged 'kerb' (scraping it costs nothing).

/** A map's land cover. Rings are flat [x, z, x, z, ...]. */
export interface MapLand {
  /** The drivable area: polygons, each [outer ring, ...holes]. Outer rings go anticlockwise seen from above (north up). */
  drive: number[][][];
  /** For every ring of `drive` in order (drive.flat()): what's beyond each edge (edge k runs from point k to k+1). */
  beyond: string[];
  /** Ground that isn't plain grass, by kind: polygons [outer, ...holes]. */
  areas: Record<string, number[][][]>;
  /** [x, z, kind, canopy radius] per tree. Kinds: 0 rain tree, 1 round, 2 palm, 3 shrub, 4 forest. */
  trees: number[];
  /** [x, z, heading] per car parked in an open-air car park. */
  lotCars: number[];
  fences: { kind: string; pts: number[] }[];
  /** Motorway pieces (scenery), one-way from the first point: flat [x, y, z, ...]. */
  highway: { w: number; lanes: number; link: number; bridge: number; pts: number[] }[];
  /** Elevated railway tracks (the LRT viaduct): deck height and flat [x, z, ...]. */
  rail?: { y: number; pts: number[] }[];
}

/** What's beyond a drivable edge, by letter: grass, paved, car park, dirt, water, motorway, walkway, building, road, off the map. */
type Beyond = 'g' | 'p' | 'c' | 'd' | 'w' | 'm' | 'k' | 'b' | 'r' | 'x';

// ---------------------------------------------------------------- the drivable area

/** Point-in-area and distance-to-kerb queries on the drivable outline. */
export class DriveArea {
  private band = 4;
  /** Edges by the 4 m band of z they span: [ax, az, bx, bz] flat. */
  private bands = new Map<number, number[]>();
  private cell = 6;
  private cells = new Map<string, number[]>();

  constructor(land: MapLand) {
    for (const ring of land.drive.flat()) {
      const n = ring.length / 2;
      for (let k = 0; k < n; k++) {
        const ax = ring[2 * k], az = ring[2 * k + 1], bx = ring[(2 * k + 2) % ring.length], bz = ring[(2 * k + 3) % ring.length];
        for (let b = Math.floor(Math.min(az, bz) / this.band); b <= Math.floor(Math.max(az, bz) / this.band); b++) {
          let list = this.bands.get(b);
          if (!list) this.bands.set(b, (list = []));
          list.push(ax, az, bx, bz);
        }
        for (let i = Math.floor(Math.min(ax, bx) / this.cell); i <= Math.floor(Math.max(ax, bx) / this.cell); i++) {
          for (let j = Math.floor(Math.min(az, bz) / this.cell); j <= Math.floor(Math.max(az, bz) / this.cell); j++) {
            const key = `${i},${j}`;
            let list = this.cells.get(key);
            if (!list) this.cells.set(key, (list = []));
            list.push(ax, az, bx, bz);
          }
        }
      }
    }
  }

  /** Is (x, z) on the drivable area? */
  contains(x: number, z: number): boolean {
    const list = this.bands.get(Math.floor(z / this.band));
    if (!list) return false;
    let inside = false;
    for (let k = 0; k < list.length; k += 4) {
      const ax = list[k], az = list[k + 1], bx = list[k + 2], bz = list[k + 3];
      if ((az > z) !== (bz > z) && x < ax + ((z - az) / (bz - az)) * (bx - ax)) inside = !inside;
    }
    return inside;
  }

  /** Distance to the nearest kerb (edge of the drivable area), up to `max` metres. */
  kerbDistance(x: number, z: number, max = 12): number {
    let best = max;
    const r = Math.ceil(max / this.cell);
    const ci = Math.floor(x / this.cell), cj = Math.floor(z / this.cell);
    for (let i = ci - r; i <= ci + r; i++) {
      for (let j = cj - r; j <= cj + r; j++) {
        const list = this.cells.get(`${i},${j}`);
        if (!list) continue;
        for (let k = 0; k < list.length; k += 4) {
          const ax = list[k], az = list[k + 1], ex = list[k + 2] - ax, ez = list[k + 3] - az;
          const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1e-9)));
          best = Math.min(best, Math.hypot(x - ax - ex * t, z - az - ez * t));
        }
      }
    }
    return best;
  }
}

/**
 * The kerb walls: one triangle-mesh collider standing on every edge of the
 * drivable outline inside the play area (the map's own boundary wall does the rest).
 */
export function addKerbWalls(physics: Physics, land: MapLand, bounds: Rect) {
  const verts: number[] = [];
  const idx: number[] = [];
  const inPlay = (x: number, z: number) => x > bounds.x0 - 2 && x < bounds.x1 + 2 && z > bounds.z0 - 2 && z < bounds.z1 + 2;
  for (const ring of land.drive.flat()) {
    const n = ring.length / 2;
    for (let k = 0; k < n; k++) {
      const ax = ring[2 * k], az = ring[2 * k + 1], bx = ring[(2 * k + 2) % ring.length], bz = ring[(2 * k + 3) % ring.length];
      if (!inPlay(ax, az) && !inPlay(bx, bz)) continue;
      const v = verts.length / 3;
      // Taller than a car can be squeezed up, so nothing ends up riding on top of it.
      verts.push(ax, -0.5, az, bx, -0.5, bz, bx, 3, bz, ax, 3, az);
      idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
  }
  if (!idx.length) return null;
  // Low friction: you slide along the kerb rather than stick to it.
  return physics.addStaticTrimesh(new Float32Array(verts), new Uint32Array(idx), 'kerb', 0.15);
}

// ---------------------------------------------------------------- drawing helpers

function seeded(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Flat-coloured pieces merged into one mesh (vertex colours). */
class Parts {
  private list: THREE.BufferGeometry[] = [];
  private c = new THREE.Color();
  add(g: THREE.BufferGeometry, color: THREE.ColorRepresentation) {
    const geo = g.index ? g.toNonIndexed() : g;
    if (geo !== g) g.dispose();
    this.c.set(color);
    const n = geo.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([this.c.r, this.c.g, this.c.b], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    if (!geo.attributes.normal) geo.computeVertexNormals();
    this.list.push(geo);
  }
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: THREE.ColorRepresentation, rotY = 0) {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    if (rotY) g.rotateY(rotY);
    g.translate(cx, cy, cz);
    this.add(g, color);
  }
  /** Flat polygon with holes (rings flat [x, z, ...]) at height y. */
  poly(rings: number[][], y: number, color: THREE.ColorRepresentation) {
    const toV = (r: number[]) => { const out: THREE.Vector2[] = []; for (let k = 0; k < r.length; k += 2) out.push(new THREE.Vector2(r[k], -r[k + 1])); return out; };
    const shape = new THREE.Shape(toV(rings[0]));
    for (const h of rings.slice(1)) shape.holes.push(new THREE.Path(toV(h)));
    const g = new THREE.ShapeGeometry(shape);
    g.rotateX(-Math.PI / 2);
    g.translate(0, y, 0);
    this.add(g, color);
  }
  /** Quad from four corners (counter-clockwise seen from the side it faces). */
  quad(a: THREE.Vector3Like, b: THREE.Vector3Like, c: THREE.Vector3Like, d: THREE.Vector3Like, color: THREE.ColorRepresentation) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z], 3));
    g.computeVertexNormals();
    this.add(g, color);
  }
  get empty() { return this.list.length === 0; }
  build(mat: THREE.Material, cast = false, receive = true) {
    const merged = this.list.length ? mergeGeometries(this.list, false) : null;
    for (const p of this.list) p.dispose();
    this.list = [];
    const m = new THREE.Mesh(merged ?? new THREE.BufferGeometry(), mat);
    m.castShadow = cast;
    m.receiveShadow = receive;
    m.matrixAutoUpdate = false;
    return m;
  }
}

const GROUND: Record<string, string> = {
  park: '#7b9656',
  scrub: '#66773f',
  wood: '#55703f',
  dirt: '#9b8162',
  paved: '#b3a893',
  parking: '#5c5f64',
  playground: '#b86a4c',
  pitch: '#4c8a68',
  water: '#4b7f95',
};
const ASPHALT = '#4d5056';
const CONCRETE = '#bdb8ae';

/** A ring pulled in by `d` metres (simple vertex offset; fine for convex-ish courts). */
function insetRing(r: number[], d: number): number[] {
  const n = r.length / 2;
  let area = 0;
  for (let k = 0; k < n; k++) { const j = (k + 1) % n; area += r[2 * k] * r[2 * j + 1] - r[2 * j] * r[2 * k + 1]; }
  const sgn = area > 0 ? 1 : -1;
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const p = (k - 1 + n) % n, q = (k + 1) % n;
    const e1x = r[2 * k] - r[2 * p], e1z = r[2 * k + 1] - r[2 * p + 1], e2x = r[2 * q] - r[2 * k], e2z = r[2 * q + 1] - r[2 * k + 1];
    const l1 = Math.hypot(e1x, e1z) || 1, l2 = Math.hypot(e2x, e2z) || 1;
    let nx = -e1z / l1 - e2z / l2, nz = e1x / l1 + e2x / l2;
    const l = Math.hypot(nx, nz) || 1;
    nx /= l; nz /= l;
    out.push(r[2 * k] + nx * d * sgn, r[2 * k + 1] + nz * d * sgn);
  }
  return out;
}

// ---------------------------------------------------------------- trees

const CANOPY = ['#3f6b2f', '#4a7a34', '#557f3a', '#5f8a3f', '#3b5f2c', '#68904a', '#4d7032'];
const RAIN_CANOPY = ['#5b8a3c', '#6a9444', '#4f7f37', '#739a4b'];

/** A palm's crown: eight fronds drooping out from the top of the trunk (unit length). */
function palmCrown(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 8; k++) {
    const g = new THREE.BoxGeometry(1, 0.03, 0.22);
    g.translate(0.5, 0, 0);
    g.rotateZ(-0.35 - (k % 2) * 0.25); // droop
    g.rotateY((k / 8) * Math.PI * 2 + (k % 2) * 0.3);
    parts.push(g.toNonIndexed());
    g.dispose();
  }
  const m = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  return m;
}

type Part = 'trunk' | 'canopy' | 'shrub' | 'palm';
/** One tree or street light: its Polyfork model (near the player) and its simple stand-in (further off, or if the model isn't loaded). */
interface Prop { x: number; z: number; model: SceneryModel | null; mm: THREE.Matrix4 | null; tint: THREE.Color; parts: { p: Part; m: THREE.Matrix4; c: THREE.Color | null }[] }

/** Models out to this far from the player, the simple shapes beyond (the fog starts at 160 m). */
const NEAR = 120;

/**
 * Trees and street lights. The ones near the player are Polyfork models; the
 * rest are a few faceted blobs on a stick (a fraction of the triangles). Which
 * is which is worked out again every time the player has moved 8 m.
 */
class Scenery {
  private props: Prop[] = [];
  private models = new Map<SceneryModel, THREE.InstancedMesh>();
  private parts = new Map<Part, THREE.InstancedMesh>();
  private lastX = Infinity;
  private lastZ = Infinity;

  constructor(group: THREE.Group, trees: number[], lamps: { x: number; z: number; yaw: number }[]) {
    const rnd = seeded(31337);
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const M = (x: number, y: number, z: number, sx: number, sy: number, sz: number, yaw = rnd() * Math.PI * 2) =>
      new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q.setFromAxisAngle(up, yaw).clone(), new THREE.Vector3(sx, sy, sz));
    const pick = (a: string[]) => new THREE.Color(a[Math.floor(rnd() * a.length)]);
    for (let i = 0; i < trees.length; i += 4) {
      const x = trees[i], z = trees[i + 1], kind = trees[i + 2], r = trees[i + 3];
      const tint = new THREE.Color(0.88 + rnd() * 0.2, 0.9 + rnd() * 0.16, 0.86 + rnd() * 0.18);
      const yaw = rnd() * Math.PI * 2;
      const t: Prop = { x, z, model: null, mm: null, tint, parts: [] };
      if (kind === 0) {
        // Rain tree / angsana: tall bare trunk, a wide flat umbrella.
        const th = 3.6 + r * 0.25, tr = 0.22 + r * 0.04;
        t.model = 'fig';
        t.mm = M(x, 0, z, r / 4.4, (r / 4.4) * 1.12, r / 4.4, yaw);
        t.parts.push({ p: 'trunk', m: M(x, 0, z, tr, th + r * 0.2, tr), c: null });
        const c = pick(RAIN_CANOPY);
        t.parts.push({ p: 'canopy', m: M(x, th + r * 0.35, z, r * 0.95, r * 0.4, r * 0.95), c });
        for (let k = 0; k < 2; k++) {
          const a = rnd() * Math.PI * 2;
          t.parts.push({ p: 'canopy', m: M(x + Math.cos(a) * r * 0.35, th + r * 0.5, z + Math.sin(a) * r * 0.35, r * 0.6, r * 0.33, r * 0.6), c });
        }
      } else if (kind === 1 || kind === 4) {
        // Round broadleaf (and the woods' taller trees): a plane tree near you.
        const tall = kind === 4;
        const th = tall ? 2.6 + r * 0.8 : 1.6 + r * 0.45, tr = 0.16 + r * 0.04;
        t.model = 'plane';
        t.mm = M(x, 0, z, r / 3.2, (r / 3.2) * (tall ? 1.35 : 1), r / 3.2, yaw);
        t.parts.push({ p: 'trunk', m: M(x, 0, z, tr, th + r * 0.3, tr), c: null });
        const c = pick(CANOPY);
        t.parts.push({ p: 'canopy', m: M(x, th + r * 0.55, z, r * 0.95, r * 0.85, r * 0.95), c });
        t.parts.push({ p: 'canopy', m: M(x + (rnd() - 0.5) * r * 0.3, th + r * 1.05, z + (rnd() - 0.5) * r * 0.3, r * 0.62, r * 0.55, r * 0.62), c });
      } else if (kind === 2) {
        const th = 5 + r * 1.1 + rnd() * 1.5;
        t.model = 'palm';
        t.mm = M(x, 0, z, r / 2.1, th / 5.6, r / 2.1, yaw);
        t.parts.push({ p: 'trunk', m: M(x, 0, z, 0.17, th, 0.17), c: null });
        t.parts.push({ p: 'palm', m: M(x, th, z, r, r, r), c: null });
      } else {
        t.model = 'bush';
        t.mm = M(x, 0, z, r / 0.6, (r / 0.6) * 0.85, r / 0.6, yaw);
        t.parts.push({ p: 'shrub', m: M(x, r * 0.5, z, r, r * 0.7, r), c: pick(CANOPY) });
      }
      this.props.push(t);
    }
    // Street lights: the arm reaches out over the road.
    const lampGeo = sceneryGeo('streetLight');
    const head = lampGeo ? headAngle(lampGeo) : 0;
    for (const l of lamps) {
      this.props.push({ x: l.x, z: l.z, model: 'streetLight', mm: M(l.x, 0, l.z, 1, 1, 1, l.yaw - head), tint: new THREE.Color(1, 1, 1), parts: [
        { p: 'trunk', m: M(l.x, 0, l.z, 0.12, 8, 0.12, 0), c: new THREE.Color('#9aa3a8') },
      ] });
    }

    // One instanced mesh per model and per simple shape, big enough for every prop at once.
    const modelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    const count = new Map<string, number>();
    for (const t of this.props) {
      if (t.model) count.set(t.model, (count.get(t.model) ?? 0) + 1);
      for (const p of t.parts) count.set(p.p, (count.get(p.p) ?? 0) + 1);
    }
    const make = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number, cast: boolean) => {
      const im = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
      im.count = 0;
      im.castShadow = cast;
      im.receiveShadow = true;
      im.frustumCulled = false; // (instances come and go; the bounds would go stale)
      group.add(im);
      return im;
    };
    for (const m of ['fig', 'plane', 'palm', 'bush', 'streetLight'] as SceneryModel[]) {
      const geo = sceneryGeo(m);
      if (geo && count.get(m)) this.models.set(m, make(geo, modelMat, count.get(m)!, m !== 'bush'));
    }
    const trunkGeo = new THREE.CylinderGeometry(0.7, 1, 1, 6);
    trunkGeo.translate(0, 0.5, 0);
    const leafMat = new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true });
    this.parts.set('trunk', make(trunkGeo, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95 }), count.get('trunk') ?? 0, true));
    this.parts.set('canopy', make(new THREE.IcosahedronGeometry(1, 1), leafMat, count.get('canopy') ?? 0, true));
    this.parts.set('shrub', make(new THREE.IcosahedronGeometry(1, 0), leafMat, count.get('shrub') ?? 0, false));
    this.parts.set('palm', make(palmCrown(), new THREE.MeshStandardMaterial({ color: '#6c8f3a', roughness: 0.9, side: THREE.DoubleSide }), count.get('palm') ?? 0, true));
    this.update(0, 0, true);
  }

  /** Re-sort near and far around the player (only after they've moved a bit, unless `force`). */
  update(px: number, pz: number, force = false) {
    if (!force && (px - this.lastX) ** 2 + (pz - this.lastZ) ** 2 < 64) return;
    this.lastX = px;
    this.lastZ = pz;
    const n = new Map<THREE.InstancedMesh, number>();
    const put = (im: THREE.InstancedMesh, m: THREE.Matrix4, c: THREE.Color | null) => {
      const k = n.get(im) ?? 0;
      im.setMatrixAt(k, m);
      if (c) im.setColorAt(k, c);
      n.set(im, k + 1);
    };
    const r2 = NEAR * NEAR;
    for (const t of this.props) {
      const model = t.model ? this.models.get(t.model) : undefined;
      if (model && t.mm && (t.x - px) ** 2 + (t.z - pz) ** 2 < r2) {
        put(model, t.mm, t.tint);
        continue;
      }
      // (Street lights far away are left out: a thin pole you'd never see.)
      if (t.model === 'streetLight' && model) continue;
      for (const p of t.parts) put(this.parts.get(p.p)!, p.m, p.c ?? (p.p === 'trunk' ? TRUNK : null));
    }
    for (const im of [...this.models.values(), ...this.parts.values()]) {
      im.count = n.get(im) ?? 0;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }
}
const TRUNK = new THREE.Color('#6b5443');

/** Which way a street light's arm points (angle of its lamp head from the pole, atan2(x, z)). */
function headAngle(geo: THREE.BufferGeometry) {
  const p = geo.attributes.position;
  let sx = 0, sz = 0, n = 0;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 7) { sx += p.getX(i); sz += p.getZ(i); n++; }
  return n ? Math.atan2(sx / n, sz / n) : 0;
}

// ---------------------------------------------------------------- the motorway

interface Lane { pts: Float32Array; /** half width at each sample */ half: Float32Array; len: number }
interface HwyCar { lane: Lane; s: number; v: number; off: number; type: CarType; inst: number }

/** Join motorway pieces end to start into long one-way routes (main line first) and sample them every 2 m. */
function highwayRoutes(pieces: MapLand['highway']): Lane[] {
  const start = (p: MapLand['highway'][number]) => [p.pts[0], p.pts[2]];
  const end = (p: MapLand['highway'][number]) => [p.pts[p.pts.length - 3], p.pts[p.pts.length - 1]];
  const meets = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.6;
  const next = pieces.map((p) => pieces.map((_, j) => j).filter((j) => pieces[j] !== p && meets(end(p), start(pieces[j]))));
  const hasPrev = pieces.map((p) => pieces.some((o) => o !== p && meets(end(o), start(p))));
  const routes: Lane[] = [];
  pieces.forEach((_, i0) => {
    if (hasPrev[i0]) return;
    const chain: number[] = [];
    for (let i = i0; i >= 0 && !chain.includes(i) && chain.length < 40;) {
      chain.push(i);
      const cand = next[i];
      i = cand.find((j) => pieces[j].link === pieces[i].link) ?? cand[0] ?? -1;
    }
    const raw: number[] = [];
    const hw: number[] = [];
    for (const i of chain) {
      const p = pieces[i];
      for (let k = raw.length ? 3 : 0; k < p.pts.length; k += 3) { raw.push(p.pts[k], p.pts[k + 1], p.pts[k + 2]); hw.push(p.w / 2); }
    }
    // Resample every 2 m.
    const pts: number[] = [], half: number[] = [];
    let carry = 0;
    for (let k = 0; k + 3 < raw.length; k += 3) {
      const ax = raw[k], ay = raw[k + 1], az = raw[k + 2], bx = raw[k + 3], by = raw[k + 4], bz = raw[k + 5];
      const l = Math.hypot(bx - ax, bz - az);
      for (let s = carry; s < l; s += 2) {
        const t = s / l;
        pts.push(ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t);
        half.push(hw[k / 3] + (hw[k / 3 + 1] - hw[k / 3]) * t);
      }
      carry = (((carry - l) % 2) + 2) % 2;
    }
    if (pts.length >= 60) routes.push({ pts: new Float32Array(pts), half: new Float32Array(half), len: (pts.length / 3 - 1) * 2 });
  });
  return routes;
}

function buildHighway(group: THREE.Group, flatMat: THREE.Material, markMat: THREE.Material, land: MapLand, drive: DriveArea) {
  const surf = new Parts(), marks = new Parts(), solid = new Parts();
  const v = (x: number, y: number, z: number) => ({ x, y, z });
  for (const p of land.highway) {
    const P = p.pts, n = P.length / 3;
    const hw = p.w / 2;
    let along = 0;
    for (let k = 0; k + 1 < n; k++) {
      const ax = P[3 * k], ay = P[3 * k + 1], az = P[3 * k + 2], bx = P[3 * k + 3], by = P[3 * k + 4], bz = P[3 * k + 5];
      const l = Math.hypot(bx - ax, bz - az);
      if (l < 0.05) continue;
      const tx = (bx - ax) / l, tz = (bz - az) / l, nx = tz, nz = -tx; // n = left of travel
      const lift = p.bridge ? 0.02 : 0.03;
      const yA = ay + lift, yB = by + lift;
      // Road surface (two triangles), and a disc at the bend so pieces join up.
      surf.quad(v(ax - nx * hw, yA, az - nz * hw), v(bx - nx * hw, yB, bz - nz * hw), v(bx + nx * hw, yB, bz + nz * hw), v(ax + nx * hw, yA, az + nz * hw), '#55585d');
      if (k > 0) {
        const g = new THREE.CircleGeometry(hw, 12);
        g.rotateX(-Math.PI / 2);
        g.translate(ax, yA, az);
        surf.add(g, '#55585d');
      }
      // Edge lines and dashed lane lines.
      const line = (off: number, w: number, s0: number, s1: number) => {
        const x0 = ax + tx * s0 + nx * off, z0 = az + tz * s0 + nz * off, x1 = ax + tx * s1 + nx * off, z1 = az + tz * s1 + nz * off;
        const y0 = yA + (yB - yA) * (s0 / l) + 0.01, y1 = yA + (yB - yA) * (s1 / l) + 0.01;
        marks.quad(v(x0 - nx * w, y0, z0 - nz * w), v(x1 - nx * w, y1, z1 - nz * w), v(x1 + nx * w, y1, z1 + nz * w), v(x0 + nx * w, y0, z0 + nz * w), '#e8e6df');
      };
      line(hw - 1.0, 0.08, 0, l);
      line(-hw + 1.0, 0.08, 0, l);
      for (let lane = 1; lane < p.lanes; lane++) {
        const off = -hw + 1 + lane * ((p.w - 2) / p.lanes);
        for (let s = (9 - (along % 9)) % 9; s < l; s += 9) line(off, 0.07, s, Math.min(l, s + 3));
      }
      along += l;
      // Concrete barriers both sides (not where a ramp meets a street on the ground).
      const mx = (ax + bx) / 2, mz = (az + bz) / 2, my = (ay + by) / 2;
      const yaw = Math.atan2(tx, tz);
      for (const side of [1, -1]) {
        const ox = mx + nx * side * (hw - 0.2), oz = mz + nz * side * (hw - 0.2);
        if (my < 2 && (drive.contains(ox, oz) || drive.kerbDistance(ox, oz, 1) < 0.6)) continue;
        solid.box(ox, my + 0.42, oz, 0.4, 0.85, l + 0.1, CONCRETE, yaw);
      }
      if (p.bridge && Math.max(ay, by) > 1.5) {
        // Deck: sides and underside of the slab.
        for (const side of [1, -1]) {
          const ex = nx * side * hw, ez = nz * side * hw;
          const a0 = v(ax + ex, ay - 1.1, az + ez), b0 = v(bx + ex, by - 1.1, bz + ez), b1 = v(bx + ex, by, bz + ez), a1 = v(ax + ex, ay, az + ez);
          if (side > 0) solid.quad(b0, a0, a1, b1, '#b8b3a8');
          else solid.quad(a0, b0, b1, a1, '#b8b3a8');
        }
        solid.quad(v(ax + nx * hw, ay - 1.1, az + nz * hw), v(bx + nx * hw, by - 1.1, bz + nz * hw), v(bx - nx * hw, by - 1.1, bz - nz * hw), v(ax - nx * hw, ay - 1.1, az - nz * hw), '#a9a497');
      }
    }
    // Piers under the flyovers, every ~30 m (never standing in a street).
    if (p.bridge) {
      let acc = 15;
      for (let k = 0; k + 1 < n; k++) {
        const ax = P[3 * k], ay = P[3 * k + 1], az = P[3 * k + 2], bx = P[3 * k + 3], by = P[3 * k + 4], bz = P[3 * k + 5];
        const l = Math.hypot(bx - ax, bz - az);
        for (; acc < l; acc += 30) {
          const t = acc / l, x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t;
          if (y < 3.5) continue;
          const yaw = Math.atan2(bx - ax, bz - az);
          const foot = [[0, 0], [1.6, 0], [-1.6, 0], [0, 1], [0, -1]].map(([a, b]) => [x + Math.cos(yaw) * a + Math.sin(yaw) * b, z - Math.sin(yaw) * a + Math.cos(yaw) * b]);
          if (foot.some(([fx, fz]) => drive.contains(fx, fz) || drive.kerbDistance(fx, fz, 1.2) < 1)) continue;
          solid.box(x, (y - 1.1) / 2, z, 2.2, y - 1.1, 1.4, '#c2bdb1', yaw + Math.PI / 2);
          solid.box(x, y - 1.6, z, Math.min(p.w * 0.85, 12), 0.9, 1.7, '#c2bdb1', yaw + Math.PI / 2);
        }
        acc -= l;
      }
    }
  }
  group.add(surf.build(flatMat));
  group.add(marks.build(markMat));
  group.add(solid.build(flatMat, true));
}

/** Traffic on the motorway: cars along each route at a steady speed per lane, looping back to the start. */
function highwayTraffic(group: THREE.Group, land: MapLand) {
  const routes = highwayRoutes(land.highway);
  const rnd = seeded(2024);
  const plan: { lane: Lane; s: number; v: number; off: number; type: CarType; color: number }[] = [];
  for (const lane of routes) {
    const lanes = Math.max(1, Math.round((lane.half[0] * 2 - 2) / 3.5));
    for (let li = 0; li < lanes; li++) {
      // Keep left unless overtaking: the left lane is the slow one, and the only one with lorries and buses in it.
      const v = 12 + rnd() * 8 + li * 1.8;
      const off = -((li - (lanes - 1) / 2) * 3.5); // lane 0 on the left
      let prev = 0;
      for (let s = rnd() * 20; ; ) {
        let type = randomHighwayType(rnd);
        if (type.heavy && li > 0) type = randomHighwayType(rnd);
        if (type.heavy && li > 0) type = CAR_TYPES.sedan;
        s += prev / 2 + type.length / 2;
        if (s >= lane.len) break;
        plan.push({ lane, s, v, off, type, color: colorFor(type) });
        prev = type.length;
        s += 8 + rnd() * 36;
      }
    }
  }
  const cap = Math.min(plan.length, 160);
  const parked = new ParkedInstances(Math.max(1, cap), true);
  group.add(parked.group);
  const cars: HwyCar[] = plan.slice(0, cap).map((p) => ({ ...p, inst: parked.add(p.type, p.color, 0, 0, 0) }));
  const place = (c: HwyCar) => {
    const L = c.lane, n = L.pts.length / 3;
    const f = c.s / 2, k = Math.min(n - 2, Math.floor(f)), t = f - k;
    const ax = L.pts[3 * k], ay = L.pts[3 * k + 1], az = L.pts[3 * k + 2], bx = L.pts[3 * k + 3], by = L.pts[3 * k + 4], bz = L.pts[3 * k + 5];
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
    const half = L.half[k] - 1.6;
    const off = Math.max(-half, Math.min(half, c.off));
    const x = ax + dx * t + (dz / l) * off, z = az + dz * t - (dx / l) * off, y = ay + (by - ay) * t + 0.03;
    parked.pose(c.inst, c.type, x, z, Math.atan2(dx, dz), -Math.atan2(by - ay, l), 0, y);
  };
  for (const c of cars) place(c);
  parked.flush();
  return {
    parked,
    tick: (dt: number) => {
      for (const c of cars) {
        c.s += c.v * dt;
        if (c.s >= c.lane.len) c.s -= c.lane.len;
        place(c);
      }
      parked.flush();
    },
  };
}

// ---------------------------------------------------------------- the LRT

/** The viaduct (deck, parapets, rails, piers clear of the streets) and a train going along each track, again and again. */
function buildRail(group: THREE.Group, flatMat: THREE.Material, rail: NonNullable<MapLand['rail']>, drive: DriveArea) {
  const deck = new Parts();
  const tracks: { pts: number[]; s: number[]; y: number }[] = [];
  for (const t of rail) {
    const P = t.pts, y = t.y;
    const cum = [0];
    let nextPier = 12;
    for (let k = 0; k + 3 < P.length; k += 2) {
      const ax = P[k], az = P[k + 1], bx = P[k + 2], bz = P[k + 3];
      const l = Math.hypot(bx - ax, bz - az);
      cum.push(cum[cum.length - 1] + l);
      if (l < 0.05) continue;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2, yaw = Math.atan2(bx - ax, bz - az);
      const tx = (bx - ax) / l, tz = (bz - az) / l, nx = tz, nz = -tx;
      deck.box(mx, y - 0.8, mz, 4.6, 1.6, l + 0.15, '#c9c5bb', yaw);
      for (const side of [1, -1]) {
        deck.box(mx + nx * side * 2.2, y + 0.45, mz + nz * side * 2.2, 0.2, 0.9, l + 0.15, '#d6d2c8', yaw);
        deck.box(mx + nx * side * 0.72, y + 0.08, mz + nz * side * 0.72, 0.12, 0.16, l + 0.05, '#3c3a38', yaw);
      }
      deck.box(mx, y + 0.02, mz, 2.6, 0.04, l + 0.1, '#8d8679', yaw); // ballast/plinths between the rails
      // Piers every 25 m, never standing in a street.
      const s0 = cum[cum.length - 2];
      for (; nextPier < s0 + l; nextPier += 25) {
        const f = (nextPier - s0) / l, x = ax + (bx - ax) * f, z = az + (bz - az) * f;
        const foot = [[0, 0], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]].map(([a, c]) => [x + nx * a + tx * c, z + nz * a + tz * c]);
        if (foot.some(([fx, fz]) => drive.contains(fx, fz) || drive.kerbDistance(fx, fz, 1) < 0.8)) continue;
        deck.box(x, (y - 1.6) / 2, z, 1.5, y - 1.6, 1.5, '#c2bdb1', yaw);
        deck.box(x, y - 1.95, z, 4.2, 0.7, 1.8, '#c2bdb1', yaw);
      }
    }
    if (cum[cum.length - 1] > 120) tracks.push({ pts: P, s: cum, y });
  }
  group.add(deck.build(flatMat, true));

  // Trains: three cars, white with a dark window band and a blue stripe.
  const CARS = 3, CAR_L = 13, GAP = 0.6;
  const n = tracks.length * CARS;
  if (!n) return null;
  const mk = (sx: number, sy: number, sz: number, color: string, y0: number) => {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    g.translate(0, y0 + sy / 2, 0);
    const im = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.2 }), n);
    im.castShadow = true;
    im.receiveShadow = true;
    im.frustumCulled = false;
    group.add(im);
    return im;
  };
  const body = mk(2.65, 3.1, CAR_L, '#eef0f2', 0.35);
  const band = mk(2.7, 0.95, CAR_L - 1.2, '#1d2530', 1.75);
  const stripe = mk(2.68, 0.3, CAR_L - 0.4, '#1f5fb8', 1.2);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const trains = tracks.map((t, i) => ({ t, s: (i * 137) % t.s[t.s.length - 1], v: 16 }));
  const at = (t: (typeof tracks)[number], d: number) => {
    const S = t.s;
    let k = 0;
    while (k + 2 < S.length && S[k + 1] < d) k++;
    const l = S[k + 1] - S[k] || 1, f = Math.max(0, Math.min(1, (d - S[k]) / l));
    const ax = t.pts[2 * k], az = t.pts[2 * k + 1], bx = t.pts[2 * k + 2], bz = t.pts[2 * k + 3];
    return { x: ax + (bx - ax) * f, z: az + (bz - az) * f, yaw: Math.atan2(bx - ax, bz - az) };
  };
  const place = () => {
    trains.forEach((tr, i) => {
      const L = tr.t.s[tr.t.s.length - 1];
      for (let c = 0; c < CARS; c++) {
        const d = tr.s - c * (CAR_L + GAP) - CAR_L / 2;
        const k = i * CARS + c;
        if (d < 0 || d > L) { m.makeScale(0, 0, 0); }
        else {
          const p = at(tr.t, d);
          m.compose(pos.set(p.x, tr.t.y + 0.1, p.z), q.setFromAxisAngle(up, p.yaw), one);
        }
        body.setMatrixAt(k, m);
        band.setMatrixAt(k, m);
        stripe.setMatrixAt(k, m);
      }
    });
    for (const im of [body, band, stripe]) im.instanceMatrix.needsUpdate = true;
  };
  place();
  // After dark the windows are lit, and the train has its head lamps on at the front and red ones at the back.
  const bandMat = band.material as THREE.MeshStandardMaterial;
  bandMat.emissive.set('#ffe2a8');
  const ends = { m: new THREE.Matrix4(), spots: { head: [] as THREE.Vector3[], tail: [] as THREE.Vector3[] }, length: 0 };
  const fore = [new THREE.Vector3(0.8, 1.2, 0), new THREE.Vector3(-0.8, 1.2, 0)], back = fore.map((v) => v.clone());
  ends.spots.head = fore;
  return {
    tick: (dt: number) => {
      bandMat.emissiveIntensity = VEHICLE_NIGHT.on ? 0.55 : 0;
      for (const tr of trains) {
        tr.s += tr.v * dt;
        // Off the end: the next one comes along after a while (a train every couple of minutes).
        if (tr.s > tr.t.s[tr.t.s.length - 1] + CARS * (CAR_L + GAP) + 900) tr.s = 0;
      }
      place();
    },
    lights: (n: NightLights) => {
      for (const tr of trains) {
        const L = tr.t.s[tr.t.s.length - 1];
        const front = tr.s - 0.2, rear = tr.s - CARS * (CAR_L + GAP) + GAP + 0.2;
        for (const [d, head] of [[front, true], [rear, false]] as const) {
          if (d < 0 || d > L) continue;
          const p = at(tr.t, d);
          ends.m.compose(pos.set(p.x, tr.t.y + 0.1, p.z), q.setFromAxisAngle(up, p.yaw), one);
          ends.spots.head = head ? fore : [];
          ends.spots.tail = head ? [] : back;
          n.vehicle(ends);
        }
      }
    },
  };
}

// ---------------------------------------------------------------- everything

export interface Landscape {
  /** Per frame: the motorway traffic and the trains. */
  tick(dt: number): void;
  /** Where the player is (trees, street lights and cars near them are drawn in full). */
  follow(x: number, z: number): void;
  /** Where the street lights' lamps are (they light up after dark). */
  lampHeads: THREE.Vector3[];
  /** The motorway's traffic, with its lights on after dark. */
  lights(n: NightLights): void;
}

/**
 * Draw the land cover into `group` (the play area is `bounds`).
 * `flatMat` / `markMat` are the world's vertex-coloured materials (markings use polygon offset).
 */
export function buildLandscape(group: THREE.Group, land: MapLand, bounds: Rect, flatMat: THREE.Material, markMat: THREE.Material): Landscape {
  const drive = new DriveArea(land);

  // ---- ground: everything that isn't plain grass, then the drivable area (rounded corners and all)
  const ground = new Parts();
  for (const [kind, polys] of Object.entries(land.areas)) {
    for (const poly of polys) ground.poly(poly, 0.003, GROUND[kind] ?? '#888');
  }
  const groundMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  group.add(ground.build(groundMat));
  const fill = new Parts();
  for (const poly of land.drive) fill.poly(poly, 0.006, ASPHALT);
  group.add(fill.build(flatMat));

  // Court lines.
  const lines = new Parts();
  for (const poly of land.areas.pitch ?? []) {
    const r = insetRing(poly[0], 1.2), n = r.length / 2;
    for (let k = 0; k < n; k++) {
      const ax = r[2 * k], az = r[2 * k + 1], bx = r[(2 * k + 2) % r.length], bz = r[(2 * k + 3) % r.length];
      const l = Math.hypot(bx - ax, bz - az) || 1, nx = ((bz - az) / l) * 0.05, nz = (-(bx - ax) / l) * 0.05;
      lines.quad({ x: ax - nx, y: 0.02, z: az - nz }, { x: bx - nx, y: 0.02, z: bz - nz }, { x: bx + nx, y: 0.02, z: bz + nz }, { x: ax + nx, y: 0.02, z: az + nz }, '#f2f2ee');
    }
  }
  if (!lines.empty) group.add(lines.build(markMat));

  // ---- kerbs: painted black and white along the verges, plain concrete by paving and car parks
  const painted: number[] = [], paintedUv: number[] = [];
  const plain = new Parts();
  const barrier = new Parts();
  const KH = 0.15, KW = 0.2;
  const rings = land.drive.flat();
  // Street lights on the verges, about every 32 m, not in a tree.
  const lamps: { x: number; z: number; yaw: number }[] = [];
  const treeAt = new Set<string>();
  for (let i = 0; i < land.trees.length; i += 4) treeAt.add(`${Math.round(land.trees[i] / 2)},${Math.round(land.trees[i + 1] / 2)}`);
  const nearTree = (x: number, z: number) => {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (treeAt.has(`${Math.round(x / 2) + a},${Math.round(z / 2) + b}`)) return true;
    return false;
  };
  rings.forEach((ring, ri) => {
    const n = ring.length / 2;
    let u = 0;
    let nextLamp = 12;
    for (let k = 0; k < n; k++) {
      const ax = ring[2 * k], az = ring[2 * k + 1], bx = ring[(2 * k + 2) % ring.length], bz = ring[(2 * k + 3) % ring.length];
      const l = Math.hypot(bx - ax, bz - az);
      const what = (land.beyond[ri]?.[k] ?? 'x') as Beyond;
      if (l < 0.02) continue;
      const tx = (bx - ax) / l, tz = (bz - az) / l;
      const ox = -tz, oz = tx; // outward (right of the edge)
      // Run a little past both ends so neighbouring pieces close up at bends.
      const sx = ax - tx * 0.08, sz = az - tz * 0.08, ex = bx + tx * 0.08, ez = bz + tz * 0.08;
      if (what === 'm') {
        barrier.box((ax + bx) / 2 + ox * 0.25, 0.42, (az + bz) / 2 + oz * 0.25, 0.4, 0.85, l + 0.1, CONCRETE, Math.atan2(tx, tz));
        u += l;
        continue;
      }
      if (what !== 'g' && what !== 'p' && what !== 'c' && what !== 'd' && what !== 'w') { u += l; continue; }
      if ((what === 'g' || what === 'p') && l >= 3) {
        for (; nextLamp < u + l; nextLamp += 32) {
          if (nextLamp < u) continue;
          const t = nextLamp - u, x = ax + tx * t + ox * 0.55, z = az + tz * t + oz * 0.55;
          if (x < bounds.x0 - 30 || x > bounds.x1 + 30 || z < bounds.z0 - 30 || z > bounds.z1 + 30) continue;
          if (drive.contains(x, z) || drive.kerbDistance(x, z, 0.5) < 0.4 || nearTree(x, z)) continue;
          lamps.push({ x, z, yaw: Math.atan2(-ox, -oz) });
        }
      } else if (nextLamp < u + l) nextLamp = u + l + 6;
      const P = (x: number, z: number, out: number, y: number) => ({ x: x + ox * out, y, z: z + oz * out });
      // Each face's corners anticlockwise as seen from the side it faces.
      const faces = [
        [P(ex, ez, 0, 0), P(sx, sz, 0, 0), P(sx, sz, 0, KH), P(ex, ez, 0, KH)], // road side
        [P(sx, sz, 0, KH), P(sx, sz, KW, KH), P(ex, ez, KW, KH), P(ex, ez, 0, KH)], // top
        [P(sx, sz, KW, 0), P(ex, ez, KW, 0), P(ex, ez, KW, KH), P(sx, sz, KW, KH)], // verge side
      ];
      if (what === 'g') {
        // UVs run along the kerb (one painted block per metre, continuing round the ring).
        for (const [a, b, c, d] of faces) {
          for (const p of [a, b, c, a, c, d]) {
            painted.push(p.x, p.y, p.z);
            paintedUv.push(u + (p.x - ax) * tx + (p.z - az) * tz, 0.5);
          }
        }
      } else {
        for (const [a, b, c, d] of faces) plain.quad(a, b, c, d, CONCRETE);
      }
      u += l;
    }
  });
  if (painted.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(painted, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(paintedUv, 2));
    g.computeVertexNormals();
    const tex = new THREE.DataTexture(new Uint8Array([28, 28, 30, 255, 236, 235, 228, 255]), 2, 1);
    tex.wrapS = THREE.RepeatWrapping;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.repeat.set(0.5, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }));
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    group.add(m);
  }
  if (!plain.empty) group.add(plain.build(flatMat));
  if (!barrier.empty) group.add(barrier.build(flatMat, true));

  // ---- fences: blue hoarding round the building site, chain-link round the courts
  const fence = new Parts();
  const meshPanels = new Parts();
  for (const f of land.fences) {
    const P = f.pts;
    for (let k = 0; k + 3 < P.length; k += 2) {
      const ax = P[k], az = P[k + 1], bx = P[k + 2], bz = P[k + 3];
      const l = Math.hypot(bx - ax, bz - az);
      if (l < 0.05) continue;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2, yaw = Math.atan2(bx - ax, bz - az);
      if (f.kind === 'hoarding') {
        fence.box(mx, 1.0, mz, 0.06, 2.0, l + 0.02, '#2f62a8', yaw);
        fence.box(mx, 2.2, mz, 0.07, 0.4, l + 0.02, '#f1f1ee', yaw);
      } else {
        fence.box(mx, 3.0, mz, 0.05, 0.05, l, '#2e4a38', yaw);
        for (let s = 0; s < l; s += 3) fence.box(ax + ((bx - ax) * s) / l, 1.5, az + ((bz - az) * s) / l, 0.06, 3, 0.06, '#2e4a38');
        meshPanels.quad({ x: ax, y: 0, z: az }, { x: bx, y: 0, z: bz }, { x: bx, y: 3, z: bz }, { x: ax, y: 3, z: az }, '#3e5a48');
      }
    }
  }
  if (!fence.empty) group.add(fence.build(flatMat, true));
  if (!meshPanels.empty) {
    group.add(meshPanels.build(new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false })));
  }

  // ---- trees and street lights, cars in the car parks, the motorway
  const scenery = new Scenery(group, land.trees, lamps);
  const n = land.lotCars.length / 3;
  let lot: ParkedInstances | null = null;
  if (n) {
    lot = new ParkedInstances(n);
    const rnd = seeded(555);
    const types = [CAR_TYPES.kompak, CAR_TYPES.hatch, CAR_TYPES.hatch, CAR_TYPES.sedan, CAR_TYPES.sedan, CAR_TYPES.mpv, CAR_TYPES.suv, CAR_TYPES.suv, CAR_TYPES.alphard, CAR_TYPES.keivan];
    for (let i = 0; i < n; i++) {
      const t = types[Math.floor(rnd() * types.length)];
      lot.add(t, colorFor(t), land.lotCars[3 * i], land.lotCars[3 * i + 1], land.lotCars[3 * i + 2] + (rnd() - 0.5) * 0.06);
    }
    lot.flush();
    group.add(lot.group);
  }
  let traffic: ReturnType<typeof highwayTraffic> | null = null;
  if (land.highway.length) {
    buildHighway(group, flatMat, markMat, land, drive);
    traffic = highwayTraffic(group, land);
  }
  const trains = land.rail?.length ? buildRail(group, flatMat, land.rail, drive) : null;

  // Where each street light's lamp is: the lens under its head, out over the road.
  const lampGeo = sceneryGeo('streetLight');
  const lens = lampGeo ? lensOf(lampGeo) : { d: 0, y: 7.9 };
  const lampHeads = lamps.map((l) => new THREE.Vector3(l.x + Math.sin(l.yaw) * lens.d, lens.y, l.z + Math.cos(l.yaw) * lens.d));
  const lit = { m: new THREE.Matrix4(), spots: { head: [] as THREE.Vector3[], tail: [] as THREE.Vector3[] }, length: 0, pool: true };
  return {
    tick: (dt) => { traffic?.tick(dt); trains?.tick(dt); },
    follow: (x, z) => {
      scenery.update(x, z);
      lot?.update(x, z);
      traffic?.parked.update(x, z);
    },
    lampHeads,
    lights: (nl) => {
      trains?.lights(nl);
      traffic?.parked.forEach((m, t) => {
        lit.m = m;
        lit.spots = vehicleGeo(t).spots;
        lit.length = t.length;
        nl.vehicle(lit);
      });
    },
  };
}

/** Where a street light's lamp is: how far out from the model's origin (along its arm) and how high. */
function lensOf(geo: THREE.BufferGeometry) {
  const p = geo.attributes.position;
  let sx = 0, sz = 0, n = 0, low = Infinity;
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) <= 7) continue;
    sx += p.getX(i);
    sz += p.getZ(i);
    low = Math.min(low, p.getY(i));
    n++;
  }
  return n ? { d: Math.hypot(sx / n, sz / n), y: low } : { d: 0, y: 7.9 };
}
