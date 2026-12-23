import * as THREE from 'three';

// Street light for a game with roads of its own (Racing Fun Run, Parking Rush): lamps at places in the world, and their
// light stored in meshes that are built already. The sum is the same as in streetLights.ts, which does it along the road.
//
//   const lamps = new WorldLamps(places.map((p) => ({ x: p.x, y: p.y, z: p.z, h: 8, rgb: SODIUM })));
//   for (const mesh of roadAndLand) { streetLit(mesh.material); lamps.bake(mesh); }      // once, after building
//   setStreetLight(car, lamps.at(x, y + 1.2, z));                                       // a vehicle, every frame
//   STREET.uStreet.value = 1;                                                            // it's night
//
// Not for an InstancedMesh, or a geometry that several meshes share: there's one light per corner of the geometry.

export const SODIUM = [1.12, 0.68, 0.29] as const, LED = [0.7, 0.74, 0.78] as const;

export interface WorldLamp {
  /** Where the lamp itself is. */
  x: number;
  y: number;
  z: number;
  /** How high it hangs over the ground (m), and its light right underneath (linear rgb). */
  h: number;
  rgb: readonly [number, number, number];
  /** How sharply that falls off to the sides (1.35; less spreads wider). */
  fall?: number;
}

/** A lamp isn't felt further off than this (m). */
const REACH = 64, CELL = 32;

export class WorldLamps {
  private all: WorldLamp[];
  private cells = new Map<string, WorldLamp[]>();
  private out = [0, 0, 0];

  constructor(lamps: WorldLamp[]) {
    this.all = lamps;
    for (const l of lamps) {
      for (let i = Math.floor((l.x - REACH) / CELL); i <= Math.floor((l.x + REACH) / CELL); i++) {
        for (let j = Math.floor((l.z - REACH) / CELL); j <= Math.floor((l.z + REACH) / CELL); j++) {
          const key = `${i},${j}`, c = this.cells.get(key);
          if (c) c.push(l); else this.cells.set(key, [l]);
        }
      }
    }
  }

  /** The light falling on a surface at x, y, z that faces nx, ny, nz: linear rgb. The array is reused: copy it to keep it. */
  at(x: number, y: number, z: number, nx = 0, ny = 1, nz = 0): number[] {
    const o = this.out;
    o[0] = o[1] = o[2] = 0;
    for (const l of this.cells.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
      const dx = l.x - x, dy = l.y - y, dz = l.z - z;
      if (dy < 0.2) continue; // (above the lamp)
      const d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2), facing = (nx * dx + ny * dy + nz * dz) / d;
      if (facing <= 0) continue;
      const k = ((l.h * l.h) / d2) ** (l.fall ?? 1.35) * Math.min(1, facing / Math.max(0.35, dy / d));
      if (k < 0.004) continue;
      for (let i = 0; i < 3; i++) o[i] += l.rgb[i] * k;
    }
    return o;
  }

  /** Does any of them light something in here? (Most of a mountain is out of their reach.) */
  reaches(s: THREE.Sphere) { return this.all.some((l) => s.center.distanceToSquared(l) < (s.radius + REACH) ** 2); }

  /** Store the light in a mesh's geometry (attribute `lit`): its material shows it after dark if it's a streetLit() one. */
  bake(mesh: THREE.Mesh) {
    mesh.updateWorldMatrix(true, false);
    const g = mesh.geometry, p = g.attributes.position, n = g.attributes.normal;
    const at = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), turn = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld), lit = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      at.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
      if (n) up.fromBufferAttribute(n, i).applyMatrix3(turn).normalize();
      lit.set(this.at(at.x, at.y, at.z, up.x, up.y, up.z), i * 3);
    }
    g.setAttribute('lit', new THREE.BufferAttribute(lit, 3));
  }
}
