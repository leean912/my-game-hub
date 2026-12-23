import * as THREE from 'three';
import { Environment } from '../env.ts';
import { SEPANG_SKIES } from '../skies.ts';
import { blow } from '../foliage.ts';
import type { World } from '../world.ts';
import { buildBarriers } from './barriers.ts';
import { buildFlora } from './flora.ts';
import { buildGround } from './ground.ts';
import { buildStructures } from './structures.ts';
import { buildTrack } from './track.ts';

// Sepang International Circuit's world: the ground, the track, what's round it, and the sky over it. All built
// from the map data (route/sepang*.json, made by scripts/build-sepang.ts) and painted textures: nothing to fetch.

export const loadModels = () => Promise.resolve();

export function buildWorld(scene: THREE.Scene, renderer: THREE.WebGLRenderer): World {
  const env = new Environment(scene, renderer, SEPANG_SKIES);
  const ground = buildGround();
  const track = buildTrack();
  const barriers = buildBarriers();
  const structures = buildStructures();
  const flora = buildFlora();
  scene.add(ground.group, track.group, barriers.group, structures.group, flora.group);
  return {
    update(dt, cam, at, sky, rain, _fog, lights) {
      env.setSky(sky);
      env.update(dt, cam, at.x, at.y, at.z, rain);
      blow(dt, env.wind * (1 + rain));
      structures.setLights(lights);
      flora.update(cam.position.x, cam.position.z);
    },
    setWet(w) {
      track.setWet(w);
      ground.material.roughness = 0.96 - 0.3 * w;
    },
    floodlights(each) { for (const f of barriers.floods) each(...f); },
  };
}
