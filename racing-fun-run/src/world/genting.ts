import type * as THREE from 'three';
import { setBuildingLights } from './buildings.ts';
import { Culler } from './cull.ts';
import { Environment } from './env.ts';
import { Roads, setLampsOn, setWet } from './roads.ts';
import { Scenery } from './scenery.ts';
import { loadSceneryModels } from './sceneryModels.ts';
import { Terrain } from './terrain.ts';
import type { World } from './world.ts';

// Genting Highlands' world: the mountain, the two carriageways and everything beside them.

export const loadModels = (base: string) => loadSceneryModels(base);

export function buildWorld(scene: THREE.Scene, renderer: THREE.WebGLRenderer): World {
  const env = new Environment(scene, renderer);
  const terrain = new Terrain();
  const cull = new Culler();
  const roads = new Roads(cull);
  const scenery = new Scenery(cull);
  scene.add(terrain.group, roads.group, scenery.group);
  return {
    update(dt, cam, at, rain, fog, lights) {
      setLampsOn(lights);
      setBuildingLights(lights);
      env.update(dt, cam, at.x, at.y, at.z, rain, fog);
      // In the mist there's no point drawing what can't be seen.
      cull.update(cam.position, Math.max(0.25, Math.exp(-fog * 2.6)));
    },
    setWet,
  };
}
