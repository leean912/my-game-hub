import * as THREE from 'three';
import { noseInHeading, type Bay } from './bays.ts';

// Visual helpers for finding parking: a soft green glow + light beam on every
// free bay (orange when a thief is heading for it, yellow while someone is
// standing in it saving it), and an arrow floating above
// the player's car that points at the nearest free bay.

export class BayMarkers {
  readonly group = new THREE.Group();
  private floor: THREE.InstancedMesh;
  private beam: THREE.InstancedMesh;
  private arrow: THREE.Group;
  private floorMat: THREE.MeshBasicMaterial;
  private beamMat: THREE.MeshBasicMaterial;
  private m = new THREE.Matrix4();
  private c = new THREE.Color();
  private green = new THREE.Color(0x3dff7a);
  private orange = new THREE.Color(0xff8a1f);
  private yellow = new THREE.Color(0xffd23f);

  constructor(capacity: number) {
    const fg = new THREE.PlaneGeometry(2.1, 4.5);
    fg.rotateX(-Math.PI / 2);
    this.floorMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthWrite: false });
    this.floor = new THREE.InstancedMesh(fg, this.floorMat, capacity);
    const bg = new THREE.CylinderGeometry(0.09, 0.09, 1, 8, 1, true);
    bg.translate(0, 0.5, 0);
    this.beamMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.beam = new THREE.InstancedMesh(bg, this.beamMat, capacity);
    for (const im of [this.floor, this.beam]) {
      im.frustumCulled = false;
      im.count = 0;
      im.renderOrder = 2;
      this.group.add(im);
    }

    this.arrow = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: 0x3dff7a, transparent: true, opacity: 0.9 });
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.9, 4), mat);
    head.rotation.x = Math.PI / 2;
    head.position.z = 0.55;
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.8), mat);
    tail.position.z = -0.1;
    this.arrow.add(head, tail);
    this.group.add(this.arrow);
  }

  update(bays: Bay[], nearest: Bay | null, px: number, pz: number, time: number, showGuide: boolean) {
    let n = 0;
    for (const b of bays) {
      if (b.occupied || b.blocked) continue;
      const reserved = b.reservedBy >= 0;
      this.c.copy(b.saver >= 0 ? this.yellow : reserved ? this.orange : this.green);
      this.m.makeRotationY(noseInHeading(b)).setPosition(b.x, 0.035, b.z);
      this.floor.setMatrixAt(n, this.m);
      this.floor.setColorAt(n, this.c);
      const h = b === nearest ? 7 : 4.2;
      this.m.makeScale(1, h, 1).setPosition(b.x, 0, b.z);
      this.beam.setMatrixAt(n, this.m);
      this.beam.setColorAt(n, this.c);
      n++;
    }
    this.floor.count = n;
    this.beam.count = n;
    for (const im of [this.floor, this.beam]) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
    this.floorMat.opacity = 0.22 + 0.12 * Math.sin(time * 4);
    this.beamMat.opacity = 0.35 + 0.15 * Math.sin(time * 4);

    const show = showGuide && !!nearest && Math.hypot(nearest.x - px, nearest.z - pz) > 7;
    this.arrow.visible = show;
    if (show && nearest) {
      this.arrow.position.set(px, 2.7 + Math.sin(time * 3) * 0.12, pz);
      this.arrow.rotation.y = Math.atan2(nearest.x - px, nearest.z - pz);
    }
  }
}
