import type * as THREE from 'three';

// What main.ts needs of a map's world: built once as the page loads, then kept up to date each frame.
// Genting's is world/genting.ts, Sepang's world/sepang/world.ts.

export interface World {
  /**
   * Sky, sun, haze and rain; lamps and windows lit when everyone's lights are on; what's far off switched off.
   * `sky`: the race's sky round the circuit (Genting's sky goes by rain and mist).
   */
  update(dt: number, cam: THREE.Camera, at: { x: number; y: number; z: number }, rain: number, fog: number, lights: boolean, sky?: 'noon' | 'afternoon' | 'storm'): void;
  /** How wet the road is (0..1). */
  setWet(wet: number): void;
}

export interface WorldModule {
  /** Models to fetch before building (ones that don't arrive are done without). */
  loadModels(base: string): Promise<unknown>;
  buildWorld(scene: THREE.Scene, renderer: THREE.WebGLRenderer): World;
}
