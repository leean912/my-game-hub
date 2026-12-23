import * as THREE from 'three';
import { setBuildingLights } from './buildings.ts';
import { Culler } from './cull.ts';
import { Environment } from './env.ts';
import { SHADOW_LAYER } from './plants.ts';
import { setWet } from './asphalt.ts';
import { Roads, setLampsOn } from './roads.ts';
import { Scenery } from './scenery.ts';
import { loadSceneryModels } from './sceneryModels.ts';
import { GENTING_SKIES } from './skies.ts';
import { Terrain } from './terrain.ts';
import { blow } from './foliage.ts';
import type { World } from './world.ts';

// Genting Highlands' world: the mountain, the two carriageways and everything beside them.

export const loadModels = (base: string) => loadSceneryModels(base);

export function buildWorld(scene: THREE.Scene, renderer: THREE.WebGLRenderer): World {
  const env = new Environment(scene, renderer, GENTING_SKIES);
  // (The trees' shadow-only copies are on a layer of their own: plants.ts.)
  env.sun.shadow.camera.layers.enable(SHADOW_LAYER);
  const terrain = new Terrain();
  const cull = new Culler();
  const roads = new Roads(cull);
  const scenery = new Scenery(cull);
  scene.add(terrain.group, roads.group, scenery.group);
  // The street lamps' light, stored in the road and the land under them.
  for (const o of [...roads.group.children, ...terrain.group.children]) {
    const m = o as THREE.Mesh;
    if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh) continue;
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
    if (roads.light.reaches(m.geometry.boundingSphere!)) roads.light.bake(m);
  }
  return {
    update(dt, cam, at, sky, rain, fog, lights) {
      setLampsOn(lights);
      setBuildingLights(lights);
      env.setSky(sky);
      env.update(dt, cam, at.x, at.y, at.z, rain, fog);
      blow(dt, env.wind * (1 + rain));
      // In the mist there's no point drawing what can't be seen.
      cull.update(cam.position, Math.max(0.25, Math.exp(-fog * 2.6)));
    },
    setWet,
    streetLight: (x, y, z) => roads.light.at(x, y, z),
  };
}
