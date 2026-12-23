import type * as THREE from 'three';
import type { SkyKind } from './env.ts';

// What main.ts needs of a map's world: built once as the page loads, then kept up to date each frame.
// Genting's is world/genting.ts, Sepang's world/sepang/world.ts.

export interface World {
  /**
   * The race's sky, with its sun, haze, rain and mist; lamps and windows lit when everyone's lights are on; what's
   * far off switched off.
   */
  update(dt: number, cam: THREE.Camera, at: { x: number; y: number; z: number }, sky: SkyKind, rain: number, fog: number, lights: boolean): void;
  /** How wet the road is (0..1). */
  setWet(wet: number): void;
  /** The light of the street lamps falling on something here (linear rgb; the array is reused), if the map has any. */
  streetLight?(x: number, y: number, z: number): readonly number[];
  /** The floodlights, if there are any, one by one (for their reflections on a wet track). */
  floodlights?(each: (x: number, y: number, z: number) => void): void;
}

export interface WorldModule {
  /** Models to fetch before building (ones that don't arrive are done without). */
  loadModels(base: string): Promise<unknown>;
  buildWorld(scene: THREE.Scene, renderer: THREE.WebGLRenderer): World;
}
