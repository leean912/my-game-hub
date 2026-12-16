import * as THREE from 'three';

// The whole mountain is built at once, so to keep the frame cheap the small
// stuff far away is switched off: rails and signs past a few hundred metres,
// the forest past a kilometre or so, the roads past two (the big buildings at
// the top stay in view from further). In the mist, everything's nearer.

interface Item { o: THREE.Object3D; c: THREE.Vector3; r: number; d: number; from: number }

export class Culler {
  private items: Item[] = [];
  private frame = 0;

  /**
   * Watch an object (in world coordinates, not moving): shown while within maxDist of the camera, and (minDist)
   * no nearer than that: a far version, taking over from a near one watched with maxDist = this minDist and the
   * same bounding sphere.
   */
  add(o: THREE.Object3D, maxDist: number, minDist = 0) {
    const sphere = new THREE.Sphere();
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && !(o as THREE.InstancedMesh).isInstancedMesh && mesh.geometry) {
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      sphere.copy(mesh.geometry.boundingSphere!).applyMatrix4(o.matrixWorld);
    } else if ((o as THREE.InstancedMesh).isInstancedMesh) {
      const im = o as THREE.InstancedMesh;
      if (!im.boundingSphere) im.computeBoundingSphere();
      sphere.copy(im.boundingSphere!).applyMatrix4(o.matrixWorld);
    } else {
      new THREE.Box3().setFromObject(o).getBoundingSphere(sphere);
    }
    this.items.push({ o, c: sphere.center, r: sphere.radius, d: maxDist, from: minDist });
  }

  /** Every few frames: who's in range. `scale` shrinks the ranges (the mist). */
  update(cam: THREE.Vector3, scale: number) {
    if (this.frame++ % 6) return;
    for (const it of this.items) {
      const reach = it.d * scale + it.r, d2 = it.c.distanceToSquared(cam);
      const from = it.from ? it.from * scale + it.r : 0;
      it.o.visible = d2 < reach * reach && d2 >= from * from;
    }
  }

  /** Show everything (before the first update). */
  showAll() { for (const it of this.items) it.o.visible = true; }
}
