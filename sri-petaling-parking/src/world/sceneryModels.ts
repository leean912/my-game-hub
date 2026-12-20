import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Scenery models from Polyfork (https://polyfork.dev, CC BY 4.0, see the README's credits) in
// public/models/scenery/: the trees, bushes and street lights of the land cover (landscape.ts).
// Loaded before the first map is built (loadSceneryModels). Any that isn't loaded (yet, or at all,
// or in the Node smoke test) leaves the game's own simple shape in its place, so nothing waits on them.
//
// Each model becomes one geometry (position, normal, colour), in metres, standing on y = 0 with
// its trunk (or pole) at x = z = 0, repainted where the game wants other colours.

export type SceneryModel = 'fig' | 'plane' | 'palm' | 'bush' | 'streetLight';

interface Def {
  file: string;
  /** Exact colours (sRGB hex as in the model) to repaint. */
  paint?: [string, number][];
  /** Meshes to leave out (by name). */
  skip?: string[];
}

const DEFS: Record<SceneryModel, Def> = {
  // Stands in for the rain trees and angsanas: a wide dome on a short buttressed trunk.
  // Tropical green instead of the Nile-bank olive, darker bark, no figs.
  fig: { file: 'sycamore-fig-tree', paint: [['#a1a56c', 0x5b8a3c], ['#c1b2a1', 0x77685a]], skip: ['figs-mesh'] },
  // The round broadleaf trees: brown bark instead of a plane tree's cream.
  plane: { file: 'plane-tree', paint: [['#f1ede5', 0x8a7c6a], ['#a2978a', 0x5f5446], ['#5d8636', 0x4f7d33]] },
  palm: { file: 'palm-tree' },
  bush: { file: 'round-bush' },
  streetLight: { file: 'cobra-head-street-light' },
};

const GEOS = new Map<SceneryModel, THREE.BufferGeometry>();

/** A loaded model's geometry (shared: don't dispose it), or null (use the stand-in). */
export const sceneryGeo = (m: SceneryModel): THREE.BufferGeometry | null => GEOS.get(m) ?? null;

/** Load every scenery model (`base` = the scenery folder's URL). One that fails is just left out. */
export async function loadSceneryModels(base: string) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  await Promise.all((Object.keys(DEFS) as SceneryModel[]).map(async (key) => {
    const def = DEFS[key];
    try {
      const gltf = await loader.loadAsync(`${base}${def.file}.glb`);
      GEOS.set(key, prepare(def, gltf.scene));
    } catch (err) {
      console.warn(`${def.file}.glb not loaded (the stand-in is used):`, err);
    }
  }));
}

const C = new THREE.Color();

/** All the meshes in one geometry, in the model's own frame, standing on y = 0, repainted. */
function prepare(def: Def, root: THREE.Object3D): THREE.BufferGeometry {
  root.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || def.skip?.includes(mesh.name)) return;
    const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    src.applyMatrix4(mesh.matrixWorld);
    if (!src.attributes.normal) src.computeVertexNormals();
    const n = src.attributes.position.count;
    const out = new THREE.BufferGeometry();
    for (const name of ['position', 'normal']) {
      const a = src.attributes[name], f = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { f[i * 3] = a.getX(i); f[i * 3 + 1] = a.getY(i); f[i * 3 + 2] = a.getZ(i); }
      out.setAttribute(name, new THREE.BufferAttribute(f, 3));
    }
    const c = src.attributes.color, col = new Float32Array(n * 3);
    const mc = (mesh.material as THREE.MeshStandardMaterial).color ?? new THREE.Color(0xffffff);
    for (let i = 0; i < n; i++) {
      col[i * 3] = c ? c.getX(i) : mc.r;
      col[i * 3 + 1] = c ? c.getY(i) : mc.g;
      col[i * 3 + 2] = c ? c.getZ(i) : mc.b;
    }
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(out);
    src.dispose();
  });
  const geo = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  geo.computeBoundingBox();
  geo.translate(0, -geo.boundingBox!.min.y, 0);
  if (def.paint) {
    const col = geo.attributes.color as THREE.BufferAttribute;
    const paint = def.paint.map(([from, to]) => [parseInt(from.slice(1), 16), new THREE.Color(to)] as const);
    const near = (a: number, b: number) =>
      Math.abs(((a >> 16) & 255) - ((b >> 16) & 255)) < 6 && Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) < 6 && Math.abs((a & 255) - (b & 255)) < 6;
    for (let i = 0; i < col.count; i++) {
      C.setRGB(col.getX(i), col.getY(i), col.getZ(i), THREE.LinearSRGBColorSpace);
      const hit = paint.find(([from]) => near(C.getHex(), from));
      if (hit) col.setXYZ(i, hit[1].r, hit[1].g, hit[1].b);
    }
    col.needsUpdate = true;
  }
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}
