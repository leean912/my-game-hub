import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Scenery models from Polyfork (https://polyfork.dev, CC BY 4.0, see the README's credits) in
// public/models/scenery/: the plants by the road (tree ferns, bamboo, bananas, ferns), the temple pieces at Chin Swee
// (pagoda, archway, pavilion) and the water tanks on the flats' roofs. Loaded before the world is built
// (loadSceneryModels). Any that aren't loaded (yet, or at all, or in the Node smoke test) leave the procedural
// stand-in in their place, so nothing waits on them.
//
// Each model becomes one geometry (position, normal, colour, and `tint`: how much a plant's per-instance colour
// shows), in metres, standing on y = 0, repainted where the game wants other colours (the temple roofs in orange
// glazed tiles, the banana a fresher green).

export type SceneryModel = 'treeFern' | 'bamboo' | 'banana' | 'fernBush' | 'pagoda' | 'archway' | 'pavilion' | 'waterTank';

interface Def {
  file: string;
  /** Exact zone colours (sRGB hex as in the model) to repaint. */
  paint?: [string, number][];
  /** Every low-saturation grey-blue (roof tiles) to this colour, keeping each tile's shade. */
  greyTo?: number;
  /** How much the per-instance colour tints it (plants vary a little from one to the next). */
  tint: number;
}

const DEFS: Record<SceneryModel, Def> = {
  treeFern: { file: 'tree-fern', tint: 0.5 },
  bamboo: { file: 'bamboo-clump', tint: 0.5 },
  banana: { file: 'banana-plant', paint: [['#867626', 0x4d8a2a], ['#a38e24', 0x86a83c], ['#aa7649', 0x7a8040]], tint: 0.5 },
  fernBush: { file: 'tropical-fern-bush', tint: 0.5 },
  // Chin Swee's roofs are orange glazed tiles; the trim gold, the woodwork red lacquer.
  pagoda: { file: 'chinese-pagoda', paint: [['#455b67', 0xd2682c], ['#b3b961', 0xd9ae3a], ['#a27851', 0xa8392a]], tint: 0 },
  archway: { file: 'chinese-archway', greyTo: 0xd8702e, paint: [['#b3b961', 0xd9ae3a]], tint: 0 },
  pavilion: { file: 'chinese-pavilion', greyTo: 0xd8702e, paint: [['#b3b961', 0xd9ae3a]], tint: 0 },
  waterTank: { file: 'rooftop-water-tank', tint: 0 },
};

const GEOS = new Map<SceneryModel, THREE.BufferGeometry>();

/** A loaded model's geometry (shared: don't dispose it), or null (use the stand-in). */
export const sceneryGeo = (m: SceneryModel): THREE.BufferGeometry | null => GEOS.get(m) ?? null;

/** Load every scenery model (`base` = the models folder's URL). One that fails is just left out. */
export async function loadSceneryModels(base: string) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  await Promise.all((Object.keys(DEFS) as SceneryModel[]).map(async (key) => {
    const def = DEFS[key];
    try {
      const gltf = await loader.loadAsync(`${base}scenery/${def.file}.glb`);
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
    if (!mesh.isMesh) return;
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
    out.setAttribute('tint', new THREE.BufferAttribute(new Float32Array(n).fill(def.tint), 1));
    parts.push(out);
  });
  const geo = mergeGeometries(parts, false)!;
  for (const p of parts) p.dispose();
  geo.computeBoundingBox();
  geo.translate(0, -geo.boundingBox!.min.y, 0);
  repaint(geo, def);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function repaint(geo: THREE.BufferGeometry, def: Def) {
  if (!def.paint && def.greyTo === undefined) return;
  const col = geo.attributes.color as THREE.BufferAttribute;
  const paint = (def.paint ?? []).map(([from, to]) => [parseInt(from.slice(1), 16), new THREE.Color(to)] as const);
  const grey = def.greyTo !== undefined ? new THREE.Color(def.greyTo) : null;
  const near = (a: number, b: number) =>
    Math.abs(((a >> 16) & 255) - ((b >> 16) & 255)) < 6 && Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) < 6 && Math.abs((a & 255) - (b & 255)) < 6;
  for (let i = 0; i < col.count; i++) {
    C.setRGB(col.getX(i), col.getY(i), col.getZ(i), THREE.LinearSRGBColorSpace);
    const hex = C.getHex();
    const hit = paint.find(([from]) => near(hex, from));
    if (hit) { col.setXYZ(i, hit[1].r, hit[1].g, hit[1].b); continue; }
    if (grey) {
      // Grey-blue roof tiles: low saturation, blue at least as strong as red, mid lightness.
      const r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx - mn < 40 && b >= r && mx > 90 && mx < 200) {
        const k = mx / 160;
        col.setXYZ(i, grey.r * k, grey.g * k, grey.b * k);
      }
    }
  }
  col.needsUpdate = true;
}
