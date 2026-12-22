import * as THREE from 'three';
import PACK from './scenery.json' with { type: 'json' };

// The roadside models: Polyfork trees, bamboo, bananas, bushes and the street light
// (https://polyfork.dev, CC BY 4.0, see the README's credits), from the pack scripts/pack-scenery.ts
// makes (public/models/scenery.bin, loaded at the start). Any time it isn't loaded (yet, or at all,
// or in the Node smoke test) the game's own simple shapes stand in.

export type SceneryModel = 'fig' | 'plane' | 'coconut' | 'bush' | 'bamboo' | 'banana' | 'streetLight';

interface Meta { palette: string[]; v: number; nv: number; i: number; ni: number; c: number }

const GEOS = new Map<string, THREE.BufferGeometry>();

/** A loaded model's geometry (flat shaded, a colour per triangle, standing on y = 0; shared: don't dispose it), or null. */
export const sceneryGeo = (m: SceneryModel): THREE.BufferGeometry | null => GEOS.get(m) ?? null;

/** Fetch the pack (`url`: public/models/scenery.bin). */
export async function loadSceneryModels(url: string) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    useSceneryPack(await res.arrayBuffer());
  } catch (err) {
    console.warn('scenery.bin not loaded (simple shapes stand in):', err);
  }
}

/** Use this pack from now on (null: back to the stand-ins). Do it before the highway is built. */
export function useSceneryPack(buf: ArrayBuffer | null) {
  GEOS.clear();
  if (!buf) return;
  if (buf.byteLength !== PACK.bytes) throw new Error(`scenery.bin is ${buf.byteLength} bytes, scenery.json expects ${PACK.bytes}: re-run scripts/pack-scenery.ts`);
  const c = new THREE.Color();
  for (const [key, m] of Object.entries(PACK.models as Record<string, Meta>)) {
    const v = new Int16Array(buf, m.v, m.nv * 3), idx = new Uint16Array(buf, m.i, m.ni), tint = new Uint8Array(buf, m.c, m.ni / 3);
    const pos = new Float32Array(m.ni * 3), col = new Float32Array(m.ni * 3);
    for (let k = 0; k < m.ni; k++) {
      for (let a = 0; a < 3; a++) pos[k * 3 + a] = v[idx[k] * 3 + a] / 1000;
      c.set(m.palette[tint[Math.floor(k / 3)]]);
      c.toArray(col, k * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals(); // (no shared corners, so these are flat)
    GEOS.set(key, g);
  }
}
