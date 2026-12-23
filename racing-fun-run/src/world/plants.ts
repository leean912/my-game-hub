import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BUILDINGS, DOWN, HALF_W, UP, hash01 } from '../route/route.ts';
import { TERRAIN_BOUNDS, groundAt, lastEdge } from './terrain.ts';
import { sceneryGeo, type SceneryModel } from './sceneryModels.ts';
import { lightThrough, sway } from './foliage.ts';

// The rainforest along both carriageways, thick by the road and thinning out up the slopes, changing with the
// height as it does on the real road:
// - below ~1,300 m, hill dipterocarp forest: broad round-crowned trees, tall emergents with flat umbrella crowns
//   sticking out over the canopy, clumps of bamboo and wild bananas by the road, tree ferns;
// - above ~1,400 m, montane (cloud) forest: shorter, denser, bluer trees and many more tree ferns.
// Ferns line the verges.
//
// Trees are drawn as one InstancedMesh per kind per 500 m region (switched off by distance, see cull.ts). Their
// crowns are shaded darker underneath and lighter on top (baked into the vertex colours); the per-instance colour
// tints only the leaves (the `tint` attribute), so the trunks keep their own colour. They sway in the wind (foliage.ts;
// not the far ones, where nobody would see it), and the sun shines through the crowns.
//
// The plants by the road are Polyfork models (sceneryModels.ts) close up, and cheap stand-ins of the same size
// further away: both are drawn, and the vertex shader drops each instance from whichever of the two it doesn't
// belong to (by its distance to the camera), so they swap one by one at NEAR_LOD metres.

const NEAR_LOD = 140;
/** Verge ferns are only drawn close up. */
const FERN_LOD = 95;
/**
 * Each 500 m stretch of forest is drawn with the trees' far versions once its nearest edge is about this far away
 * (whole stretches swap, so it goes by the stretch's middle: up to ~350 m further).
 */
const FAR_LOD = 550;
/**
 * The shadows: the sun's shadow covers only ~50 m round you, so only the trees within this of the road cast
 * them, from small shadow-only copies (layer 1, which the sun's shadow camera sees and the view doesn't). The
 * forest itself casts none: it's drawn in big stretches, and the shadow pass would draw all of each.
 */
const SHADOW_D = 90, SHADOW_REGION = 120, SHADOW_CULL = 160;
export const SHADOW_LAYER = 1;

// ------------------------------------------------------------------ materials

/** `still`: too far off to see it sway. */
type Lod = 'all' | 'near' | 'far' | 'still';
/** How much of the sun gets through a crown. */
const THROUGH = '0.055';
const materials = new Map<string, THREE.MeshStandardMaterial>();

/**
 * The plants' material: vertex colours, the instance colour only where `tint` > 0, and (near / far) the instance
 * dropped when it's beyond / within `dist` of the camera.
 */
function plantMaterial(lod: Lod, dist = NEAR_LOD) {
  const key = `${lod}-${dist}`;
  let m = materials.get(key);
  if (m) return m;
  m = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.92, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float tint;\nvarying float vLeaf;')
      .replace('#include <color_vertex>', THREE.ShaderChunk.color_vertex.replace(
        'vColor.rgb *= instanceColor.rgb;',
        'vColor.rgb *= mix( vec3( 1.0 ), instanceColor.rgb, tint );',
      ) + '\nvLeaf = step( 0.001, tint );');
    // The sun through the leaves: the far side of a crown and its underside glow a warm green (they'd be black, lit only
    // off the ground).
    sh.fragmentShader = 'varying float vLeaf;\n' + sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
	reflectedLight.indirectDiffuse += vLeaf * diffuseColor.rgb * vec3( 1.15, 1.05, 0.55 ) * directionalLights[ 0 ].color * ${THROUGH} * ( 1.0 - dot( normal, directionalLights[ 0 ].direction ) );
#endif`);
    lightThrough(sh);
    if (lod !== 'still') sway(sh);
    if (lod === 'near' || lod === 'far') {
      sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
#ifdef USE_INSTANCING
	{
		vec3 lodAt = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
		if ( distance( lodAt, cameraPosition ) ${lod === 'near' ? '>' : '<'} ${dist.toFixed(1)} ) gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );
	}
#endif`);
    }
  };
  m.customProgramCacheKey = () => `plant-${key}`;
  materials.set(key, m);
  return m;
}

// ------------------------------------------------------------------ procedural geometry

const C = new THREE.Color();

/** A part, non-indexed with flat normals, coloured `hex` (times `shade` per vertex) and tinted by `tint`. */
function part(g: THREE.BufferGeometry, hex: number, tint: number) {
  const geo = g.index ? g.toNonIndexed() : g;
  if (geo.attributes.uv) geo.deleteAttribute('uv');
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  C.setHex(hex);
  for (let i = 0; i < n; i++) { col[i * 3] = C.r; col[i * 3 + 1] = C.g; col[i * 3 + 2] = C.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(n).fill(tint), 1));
  return geo;
}

/**
 * A lumpy blob of leaves: an icosahedron with its corners pushed in and out (the same corner moves the same way).
 * White (the instance colour paints it) unless given its own colour (the stand-ins, whose instances are pale).
 */
function blob(r: number, sx: number, sy: number, sz: number, x: number, y: number, z: number, seed: number, hex = 0xffffff) {
  const g = new THREE.IcosahedronGeometry(r, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i);
    const k = 0.8 + 0.4 * hash01(Math.round(vx * 37) * 3 + Math.round(vy * 41) * 17 + Math.round(vz * 43) * 101 + seed * 977);
    p.setXYZ(i, vx * k * sx + x, vy * k * sy + y, vz * k * sz + z);
  }
  return part(g, hex, 1);
}

/** A trunk or branch: an open tapered tube from (x, y, z), leaning by tiltX / tiltZ. */
function stick(r0: number, r1: number, h: number, seg: number, hex: number, x: number, y: number, z: number, tiltX = 0, tiltZ = 0) {
  const g = new THREE.CylinderGeometry(r1, r0, h, seg, 1, true).translate(0, h / 2, 0).rotateX(tiltX).rotateZ(tiltZ).translate(x, y, z);
  return part(g, hex, 0);
}

/** A flat leaf (a quad), from (x, y, z) outwards along heading `a`, drooping by `droop`. */
function leaf(w: number, l: number, a: number, droop: number, x: number, y: number, z: number, hex: number) {
  const g = new THREE.PlaneGeometry(w, l).translate(0, l / 2, 0).rotateX(-droop).rotateY(a).translate(x, y, z);
  return part(g, hex, 1);
}

/**
 * Bake the light into the leaves: darker underneath and inside the crown, lighter on top, each face a little
 * different. `y0`..`y1` is the crown's height.
 */
function shadeLeaves(geo: THREE.BufferGeometry, y0: number, y1: number, lo = 0.55, hi = 1.12) {
  const pos = geo.attributes.position, col = geo.attributes.color as THREE.BufferAttribute, tint = geo.attributes.tint;
  for (let i = 0; i < pos.count; i++) {
    if (tint.getX(i) === 0) continue;
    const t = THREE.MathUtils.clamp((pos.getY(i) - y0) / (y1 - y0), 0, 1);
    const k = (lo + (hi - lo) * t * t * (3 - 2 * t)) * (0.9 + 0.2 * hash01(Math.floor(i / 3) * 7.31));
    col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k);
  }
  return geo;
}

const merge = (parts: THREE.BufferGeometry[]) => {
  const g = mergeGeometries(parts, false)!;
  g.computeVertexNormals();
  for (const p of parts) p.dispose();
  return g;
};

const BARK = 0x8a8274, BARK_DARK = 0x5e5348;

/** A broad, round-crowned canopy tree (~14 m). The commonest kind: kept to 76 triangles. */
const ROUND = shadeLeaves(merge([
  stick(0.45, 0.3, 8.5, 5, BARK, 0, 0, 0),
  stick(0.2, 0.1, 3.6, 3, BARK, 0, 6.2, 0, 0, 0.75),
  blob(3.4, 1.25, 0.72, 1.25, 0, 10.2, 0, 1),
  blob(2.6, 1, 0.8, 1, 2.0, 11.1, 0.9, 2),
  blob(2.5, 1, 0.8, 1, -1.6, 11.2, -1.3, 3),
]), 7.5, 13.5);

/** A tall emergent (a dipterocarp): a long pale trunk and a flat, spreading umbrella crown (~27 m). */
const EMERGENT = shadeLeaves(merge([
  stick(0.65, 0.32, 21, 6, 0xa49c8c, 0, 0, 0),
  stick(0.22, 0.12, 4.5, 3, 0xa49c8c, 0, 17.5, 0, 0, 0.85),
  stick(0.22, 0.12, 4.2, 3, 0xa49c8c, 0, 18, 0, -0.8, -0.4),
  blob(4.3, 1.3, 0.48, 1.3, 0, 22, 0, 5),
  blob(3.3, 1.2, 0.5, 1.2, 3.6, 21.2, 1.4, 6),
  blob(3.1, 1.2, 0.52, 1.2, -3.0, 21.6, -2.1, 7),
]), 19.5, 24.5, 0.6, 1.15);

/** A montane (cloud forest) tree: a short crooked trunk and a dense, rounded crown (~9 m). */
const MONTANE = shadeLeaves(merge([
  stick(0.32, 0.22, 5.4, 5, BARK_DARK, 0, 0, 0, 0.1, 0),
  blob(2.6, 1.1, 0.85, 1.1, 0.4, 6.8, 0.2, 8),
  blob(2.1, 1, 0.85, 1, 1.6, 7.6, -0.6, 9),
  blob(2.0, 1, 0.8, 1, -1.2, 7.3, 0.9, 10),
]), 4.8, 9.6, 0.5, 1.1);

// The far versions of the trees (drawn for the stretches of forest beyond FAR_LOD): the same size and colours,
// one crown and a three-sided trunk, 26 triangles.

const ROUND_FAR = shadeLeaves(merge([
  stick(0.45, 0.3, 8.5, 3, BARK, 0, 0, 0),
  blob(3.9, 1.3, 0.8, 1.3, 0.1, 10.6, -0.1, 1),
]), 7.5, 13.5);

const EMERGENT_FAR = shadeLeaves(merge([
  stick(0.65, 0.32, 21, 3, 0xa49c8c, 0, 0, 0),
  blob(5.2, 1.45, 0.5, 1.45, 0.2, 21.8, -0.2, 5),
]), 19.5, 24.5, 0.6, 1.15);

const MONTANE_FAR = shadeLeaves(merge([
  stick(0.32, 0.22, 5.4, 3, BARK_DARK, 0, 0, 0, 0.1, 0),
  blob(3.0, 1.2, 0.9, 1.2, 0.4, 7.2, 0.1, 8),
]), 4.8, 9.6, 0.5, 1.1);

/** Undergrowth: a low, lumpy bush. */
const BUSH = shadeLeaves(merge([
  blob(1.2, 1.3, 0.75, 1.3, 0, 0.6, 0, 12),
  blob(0.9, 1.1, 0.8, 1.1, 0.8, 0.75, 0.4, 13),
]), 0, 1.6, 0.6, 1.1);

// The stand-ins for the Polyfork plants, at their sizes (they're scaled to these heights, see HEIGHTS).

/** A tree fern (~6 m): a thin dark trunk and a crown of drooping fronds. */
const TREE_FERN_LO = (() => {
  const parts = [stick(0.2, 0.15, 5.2, 5, 0x4a3828, 0, 0, 0)];
  for (let i = 0; i < 9; i++) parts.push(leaf(0.9, 2.8, (i / 9) * Math.PI * 2 + 0.3, 1.05 + 0.25 * (i % 2), 0, 5.1, 0, 0x5a8a3a));
  return shadeLeaves(merge(parts), 3.5, 6.5, 0.7, 1.1);
})();

/** A bamboo clump (~11 m): culms fanning out, leafy at the top. */
const BAMBOO_LO = (() => {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const t = 0.18 + 0.1 * (i % 3);
    parts.push(stick(0.09, 0.05, 11, 3, 0x7f9a46, Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5, Math.sin(a) * t, -Math.cos(a) * t));
  }
  const LEAF = 0x6fae55;
  parts.push(blob(2.4, 1.3, 0.6, 1.3, 1.2, 9.4, 0.4, 14, LEAF), blob(2.1, 1.2, 0.65, 1.2, -1.3, 9.0, -0.6, 15, LEAF), blob(1.8, 1.1, 0.7, 1.1, 0.1, 10.6, -0.2, 16, LEAF));
  return shadeLeaves(merge(parts), 6, 12, 0.7, 1.15);
})();

/** A banana plant (~4.5 m): a pseudostem and big paddle leaves. */
const BANANA_LO = (() => {
  const parts = [stick(0.2, 0.15, 3, 5, 0x7a8040, 0, 0, 0)];
  for (let i = 0; i < 7; i++) parts.push(leaf(0.9, 2.2, (i / 7) * Math.PI * 2, 0.6 + 0.25 * (i % 3), 0, 2.8, 0, 0x5d9632));
  return shadeLeaves(merge(parts), 2.5, 4.8, 0.75, 1.1);
})();

/** How tall each Polyfork plant is drawn (its model is scaled to this, to match the stand-in). */
const HEIGHTS: Partial<Record<SceneryModel, number>> = { treeFern: 6, bamboo: 11, banana: 4.5, fernBush: 1.5 };

/** Narrower than it's scaled up (the bamboo's model is a 3.6 m clump: scaled evenly to 11 m its culms get fat). */
const WIDTHS: Partial<Record<SceneryModel, number>> = { bamboo: 0.6 };

const scaledModel = (m: SceneryModel) => {
  const g = sceneryGeo(m);
  if (!g) return null;
  const k = HEIGHTS[m]! / (g.boundingBox!.max.y - g.boundingBox!.min.y), w = k * (WIDTHS[m] ?? 1);
  return g.clone().scale(w, k, w);
};

// ------------------------------------------------------------------ kinds

interface Kind {
  /** Far (or only) geometry and the Polyfork model close up (if any). */
  geo: THREE.BufferGeometry;
  model?: SceneryModel;
  /** A cheaper version for the stretches of forest beyond FAR_LOD. */
  far?: THREE.BufferGeometry;
  /** Distance the far version is drawn to (m). */
  cull: number;
  /** Casts shadows (the trees by the road, see SHADOW_D). */
  shadow: boolean;
  /** Drawn only close up (no far version). */
  nearOnly?: number;
}

const KINDS = {
  round: { geo: ROUND, far: ROUND_FAR, cull: 1300, shadow: true },
  emergent: { geo: EMERGENT, far: EMERGENT_FAR, cull: 1600, shadow: true },
  montane: { geo: MONTANE, far: MONTANE_FAR, cull: 1100, shadow: true },
  bush: { geo: BUSH, cull: 450, shadow: false },
  treeFern: { geo: TREE_FERN_LO, model: 'treeFern', cull: 600, shadow: false },
  bamboo: { geo: BAMBOO_LO, model: 'bamboo', cull: 900, shadow: false },
  banana: { geo: BANANA_LO, model: 'banana', cull: 450, shadow: false },
  fernBush: { geo: BUSH, model: 'fernBush', cull: 0, shadow: false, nearOnly: FERN_LOD },
} satisfies Record<string, Kind>;
type KindName = keyof typeof KINDS;

// Leaf colours (the instance colour; the shading is in the vertex colours).
const LOWLAND = [0x3f7a2e, 0x4a8233, 0x2f6a2a, 0x5a8a35, 0x3b6f3c, 0x6b9440, 0x2c5f33, 0x557d2c, 0x48782f];
const EMERGENT_GREENS = [0x5a8a3a, 0x6f9446, 0x4d7f35, 0x7d9b4c, 0x3f7434];
const MONTANE_GREENS = [0x2e5a3c, 0x3a6440, 0x46694a, 0x557352, 0x34603f];
/** Undergrowth catches more light than the canopy's underside. */
const BUSH_GREENS = [0x5a8a35, 0x6b9440, 0x4a8233, 0x77a047, 0x5f8f3f];
/** A few trees in a flush of young red or bronze leaves. */
const FLUSH = [0x9a6a3c, 0xa0553e, 0x8f8a3a];
/** The Polyfork plants vary only a little. */
const PALE = [0xffffff, 0xe8f0d8, 0xf4f8e0, 0xd8e8c8, 0xfff4d8, 0xe0ecc0];

// ------------------------------------------------------------------ the forest

interface Item { m: THREE.Matrix4; c: number }

/** Somewhere trees can't go (a landmark's grounds). */
export interface Clearing { x: number; z: number; r: number }

export function buildForest(group: THREE.Group, clearings: Clearing[]) {
  const FAR_REGION = 500, NEAR_REGION = 160;
  const far = new Map<string, Item[]>();
  const near = new Map<string, Item[]>();
  const shadows = new Map<string, Item[]>();
  const q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const inTown = buildingGrid();
  const add = (map: Map<string, Item[]>, region: number, kind: KindName, x: number, z: number, item: Item) => {
    const key = `${kind}|${Math.floor(x / region)},${Math.floor(z / region)}`;
    let l = map.get(key);
    if (!l) map.set(key, (l = []));
    l.push(item);
  };
  /** A plant of a kind, `d` m from the road it was planted along. */
  const plant = (kind: KindName, x: number, y: number, z: number, seed: number, size: number, colors: number[], d = 0) => {
    pos.set(x, y - 0.3, z);
    q.setFromAxisAngle(up, hash01(seed * 5.9) * Math.PI * 2);
    sc.set(size, size * (0.85 + hash01(seed * 7.1) * 0.35), size);
    const item = { m: new THREE.Matrix4().compose(pos, q, sc), c: colors[Math.floor(hash01(seed * 11.3) * colors.length)] };
    const k: Kind = KINDS[kind];
    if (!k.nearOnly) add(far, FAR_REGION, kind, x, z, item);
    if (k.model) add(near, NEAR_REGION, kind, x, z, item);
    if (k.shadow && d < SHADOW_D) add(shadows, SHADOW_REGION, kind, x, z, item);
  };
  const clear = (x: number, z: number) => {
    if (x < TERRAIN_BOUNDS.x0 || x > TERRAIN_BOUNDS.x1 || z < TERRAIN_BOUNDS.z0 || z > TERRAIN_BOUNDS.z1) return false;
    if (inTown(x, z)) return false;
    for (const c of clearings) if ((x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r) return false;
    return true;
  };

  /** A tree (or a big plant) `d` m from the road. */
  const tree = (x: number, z: number, seed: number, d: number) => {
    if (!clear(x, z)) return;
    const y = groundAt(x, z);
    // Not on a road or its verge.
    if (lastEdge < 3.2 + hash01(seed * 3.1) * 2) return;
    // 1 in the lowland forest, 0 in the cloud forest, blending in between.
    const low = 1 - THREE.MathUtils.smoothstep(y, 1250, 1450);
    const r = hash01(seed * 1.7), r2 = hash01(seed * 2.9);
    const s = (a: number, b: number) => a + hash01(seed * 2.3) * (b - a);
    if (d < 40) {
      // By the road: tree ferns (more of them higher up), bamboo and wild bananas lower down, bushes.
      if (r < 0.12 + 0.12 * (1 - low)) return plant('treeFern', x, y, z, seed, s(0.75, 1.3), PALE);
      if (r < 0.2 + 0.12 * (1 - low) && y < 1250) return plant('bamboo', x, y, z, seed, s(0.8, 1.25), PALE);
      if (r < 0.25 + 0.12 * (1 - low) && y < 1050) return plant('banana', x, y, z, seed, s(0.8, 1.2), PALE);
      if (r < 0.36 + 0.12 * (1 - low)) return plant('bush', x, y, z, seed, s(0.7, 1.3), BUSH_GREENS);
    }
    if (d > 12 && r2 < 0.04 + 0.08 * low) return plant('emergent', x, y, z, seed, s(0.8, 1.2), EMERGENT_GREENS, d);
    if (hash01(seed * 4.1) < low) return plant('round', x, y, z, seed, s(0.7, 1.4), r2 > 0.985 && y < 1100 ? FLUSH : LOWLAND, d);
    return plant('montane', x, y, z, seed, s(0.75, 1.35), MONTANE_GREENS, d);
  };

  let seed = 1;
  for (const line of [UP, DOWN]) {
    for (let s = 0; s < line.len; s += 6) {
      const i = Math.round(s / line.ds);
      const h = line.h[i];
      const cx = Math.cos(h), cz = -Math.sin(h);
      for (const side of [1, -1]) {
        // Thick by the road, thinner further up the slope.
        for (let k = 0; k < 5; k++) {
          seed++;
          const d = HALF_W + 3 + Math.pow(hash01(seed * 0.37), 1.8) * 110;
          if (k > 2 && hash01(seed * 0.91) < d / 140) continue;
          const along = (hash01(seed * 0.13) - 0.5) * 6;
          tree(line.x[i] + cx * d * side + Math.sin(h) * along, line.z[i] + cz * d * side + Math.cos(h) * along, seed, d);
        }
        // Ferns along the verge (close up only).
        if (hash01(seed * 0.71) < 0.5) {
          seed++;
          const d = HALF_W + 2.6 + hash01(seed * 0.53) * 6;
          const x = line.x[i] + cx * d * side, z = line.z[i] + cz * d * side;
          if (!clear(x, z)) continue;
          const y = groundAt(x, z);
          if (lastEdge < 2.2) continue;
          plant('fernBush', x, y, z, seed, 0.8 + hash01(seed * 2.3) * 0.7, PALE);
        }
      }
    }
  }

  const build = (map: Map<string, Item[]>, isNear: boolean) => {
    for (const [key, items] of map) {
      const kind = KINDS[key.split('|')[0] as KindName] as Kind;
      let geo = kind.geo, mat = plantMaterial('all');
      let cull = kind.cull;
      if (isNear) {
        const model = scaledModel(kind.model!);
        if (!model) continue;
        geo = model;
        mat = plantMaterial('near', kind.nearOnly ?? NEAR_LOD);
        cull = kind.nearOnly ?? NEAR_LOD;
      } else if (kind.model && sceneryGeo(kind.model)) {
        mat = plantMaterial('far');
      }
      const im = new THREE.InstancedMesh(geo, mat, items.length);
      items.forEach((t, j) => { im.setMatrixAt(j, t.m); im.setColorAt(j, C.setHex(t.c)); });
      im.receiveShadow = true;
      im.computeBoundingSphere();
      im.userData.cull = cull;
      group.add(im);
      if (!isNear && kind.far) {
        // The same trees in their far version, drawn instead once the stretch is FAR_LOD away (cull.ts).
        const lo = new THREE.InstancedMesh(kind.far, plantMaterial('still'), items.length);
        lo.instanceMatrix = im.instanceMatrix;
        lo.instanceColor = im.instanceColor;
        lo.boundingSphere = im.boundingSphere!.clone();
        lo.receiveShadow = true;
        im.userData.cull = FAR_LOD;
        lo.userData.cull = cull;
        lo.userData.cullFrom = FAR_LOD;
        group.add(lo);
      }
    }
  };
  build(far, false);
  build(near, true);

  // The shadow-only copies of the trees by the road.
  for (const [key, items] of shadows) {
    const kind = KINDS[key.split('|')[0] as KindName] as Kind;
    const im = new THREE.InstancedMesh(kind.geo, plantMaterial('all'), items.length);
    items.forEach((t, j) => im.setMatrixAt(j, t.m));
    im.castShadow = true;
    im.layers.set(SHADOW_LAYER);
    im.computeBoundingSphere();
    im.userData.cull = SHADOW_CULL;
    group.add(im);
  }
}

/** Is (x, z) in a built-up area (so no forest there)? */
function buildingGrid() {
  const cells = new Set<string>();
  for (const b of BUILDINGS) {
    for (let i = 0; i < b.pts.length; i += 2) {
      for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) cells.add(`${Math.floor(b.pts[i] / 20) + a},${Math.floor(b.pts[i + 1] / 20) + c}`);
    }
  }
  return (x: number, z: number) => cells.has(`${Math.floor(x / 20)},${Math.floor(z / 20)}`);
}
