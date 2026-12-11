import * as THREE from 'three';
import type { Ped } from '../ai/pedestrians.ts';

// Low-poly people drawn with instancing: one InstancedMesh per body part, so
// every pedestrian on screen costs nothing extra in draw calls. Limbs swing
// from hip and shoulder pivots for the walk cycle; gestures (scolding with a
// raised fist, a little sorry-bow, stumbling back) are poses on top.

const HIP = 0.88;
const SHOULDER = HIP + 0.55;
const NECK = HIP + 0.63;
const HEAD_R = 0.115;

const BOX = new THREE.BoxGeometry(1, 1, 1);
const SPHERE = new THREE.SphereGeometry(1, 10, 8);
const HEMI = new THREE.SphereGeometry(1, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2);

export class PedInstances {
  readonly group = new THREE.Group();
  private legs: THREE.InstancedMesh;
  private torso: THREE.InstancedMesh;
  private arms: THREE.InstancedMesh;
  private head: THREE.InstancedMesh;
  private hair: THREE.InstancedMesh;
  private scarf: THREE.InstancedMesh;
  private drape: THREE.InstancedMesh;
  private phone: THREE.InstancedMesh;
  private all: THREE.InstancedMesh[];
  readonly capacity: number;

  private base = new THREE.Matrix4();
  private upper = new THREE.Matrix4();
  private m = new THREE.Matrix4();
  private t = new THREE.Matrix4();
  private c = new THREE.Color();
  private headM = new THREE.Matrix4();
  private static readonly ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(capacity: number) {
    this.capacity = capacity;
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
    const mk = (geo: THREE.BufferGeometry, n: number, shadow: boolean, material: THREE.Material = mat) => {
      const im = new THREE.InstancedMesh(geo, material, n);
      im.castShadow = shadow;
      im.receiveShadow = false;
      im.frustumCulled = false;
      im.count = 0;
      this.group.add(im);
      return im;
    };
    this.legs = mk(BOX, capacity * 2, true);
    this.torso = mk(BOX, capacity, true);
    this.arms = mk(BOX, capacity * 2, false);
    this.head = mk(SPHERE, capacity, false);
    this.hair = mk(HEMI, capacity, false);
    this.scarf = mk(SPHERE, capacity, false);
    this.drape = mk(BOX, capacity, false);
    this.phone = mk(BOX, capacity, false, new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.3, emissive: 0x223344 }));
    this.all = [this.legs, this.torso, this.arms, this.head, this.hair, this.scarf, this.drape, this.phone];
  }

  private put(im: THREE.InstancedMesh, i: number, parent: THREE.Matrix4, x: number, y: number, z: number, sx: number, sy: number, sz: number, color?: number) {
    this.m.copy(parent).multiply(this.t.makeTranslation(x, y, z)).multiply(this.t.makeScale(sx, sy, sz));
    im.setMatrixAt(i, this.m);
    if (color !== undefined) im.setColorAt(i, this.c.setHex(color));
  }

  /** A limb hanging from a pivot, swung by `angle` (radians, negative = forward). */
  private limb(im: THREE.InstancedMesh, i: number, parent: THREE.Matrix4, px: number, py: number, angle: number, w: number, len: number, d: number, color: number) {
    this.m.copy(parent)
      .multiply(this.t.makeTranslation(px, py, 0))
      .multiply(this.t.makeRotationX(angle))
      .multiply(this.t.makeTranslation(0, -len / 2, 0))
      .multiply(this.t.makeScale(w, len, d));
    im.setMatrixAt(i, this.m);
    im.setColorAt(i, this.c.setHex(color));
  }

  sync(peds: readonly Ped[], alpha: number, time: number) {
    const n = Math.min(peds.length, this.capacity);
    for (let i = 0; i < n; i++) {
      const p = peds[i];
      const L = p.look;
      const x = p.px + (p.x - p.px) * alpha;
      const z = p.pz + (p.z - p.pz) * alpha;
      const y = p.py + (p.y - p.py) * alpha;
      const h = p.ph + Math.atan2(Math.sin(p.heading - p.ph), Math.cos(p.heading - p.ph)) * alpha;

      const walkAmt = Math.min(1, p.v / 1.3);
      const run = p.v > 2;
      const swing = Math.sin(p.phase) * (run ? 0.75 : 0.5) * walkAmt;
      const bob = Math.abs(Math.cos(p.phase)) * 0.035 * walkAmt;
      let lean = L.elder ? 0.14 : p.phoneOut ? 0.06 : 0;
      if (run) lean += 0.18;
      let armL = swing * 0.8, armR = -swing * 0.8;
      let headPitch = p.phoneOut ? 0.5 : 0;
      let headYaw = 0;
      let phoneOn = p.phoneOut;
      if (p.phoneOut) armR = -1.25; // holding the phone up

      // Waiting to cross: look one way, then the other.
      if (p.state === 'kerb' && !p.phoneOut) headYaw = Math.sin(time * 1.7 + p.id) * 1.0;
      if (p.gesture === 'scold') {
        armR = -2.7 + Math.sin(time * 16 + p.id) * 0.3; // fist in the air, shaking
        armL = -0.35;
        lean = -0.05;
        headPitch = -0.1;
        phoneOn = false;
      } else if (p.gesture === 'sorry') {
        armL = armR = -0.9;
        lean = 0.32; // a little bow
        phoneOn = false;
      } else if (p.gesture === 'wave') {
        armR = -2.85 + Math.sin(time * 9 + p.id) * 0.22; // a friendly hand up: "thanks!"
        armL = 0;
        lean = 0;
        headPitch = 0.12; // a little nod
        phoneOn = false;
      } else if (p.gesture === 'stumble') {
        const k = Math.min(1, p.gestureT / 1.1);
        lean = -0.55 * Math.sin(k * Math.PI);
        armL = armR = -1.6 * k;
      }

      const sc = L.height;
      this.base.makeTranslation(x, y + bob, z).multiply(this.t.makeRotationY(h)).multiply(this.t.makeScale(sc, sc, sc));
      this.upper.copy(this.base).multiply(this.t.makeTranslation(0, HIP, 0)).multiply(this.t.makeRotationX(lean)).multiply(this.t.makeTranslation(0, -HIP, 0));

      this.limb(this.legs, i * 2, this.base, -0.1, HIP, -swing, 0.15, HIP - 0.02, 0.17, L.pants);
      this.limb(this.legs, i * 2 + 1, this.base, 0.1, HIP, swing, 0.15, HIP - 0.02, 0.17, L.pants);
      this.put(this.torso, i, this.upper, 0, HIP + 0.3, 0, 0.4, 0.6, 0.23, L.shirt);
      this.limb(this.arms, i * 2, this.upper, -0.255, SHOULDER, armL, 0.1, 0.62, 0.11, L.shirt);
      this.limb(this.arms, i * 2 + 1, this.upper, 0.255, SHOULDER, armR, 0.1, 0.62, 0.11, L.shirt);

      // Head (turns and tilts on the neck).
      this.m.copy(this.upper).multiply(this.t.makeTranslation(0, NECK, 0)).multiply(this.t.makeRotationY(headYaw)).multiply(this.t.makeRotationX(headPitch));
      const headM = this.headM.copy(this.m);
      this.put(this.head, i, headM, 0, HEAD_R + 0.02, 0, HEAD_R, HEAD_R * 1.08, HEAD_R, L.skin);
      if (L.scarf >= 0) {
        this.hair.setMatrixAt(i, PedInstances.ZERO);
        this.put(this.scarf, i, headM, 0, HEAD_R + 0.01, -0.035, HEAD_R + 0.016, HEAD_R * 1.2, HEAD_R + 0.008, L.scarf);
        this.put(this.drape, i, this.upper, 0, NECK - 0.03, -0.015, 0.34, 0.17, 0.25, L.scarf);
      } else {
        this.put(this.hair, i, headM, 0, HEAD_R + 0.04, -0.012, HEAD_R + 0.01, HEAD_R * 0.85, HEAD_R + 0.014, L.hair);
        this.scarf.setMatrixAt(i, PedInstances.ZERO);
        this.drape.setMatrixAt(i, PedInstances.ZERO);
      }
      if (phoneOn) {
        // In the right hand, at the end of the raised forearm.
        this.m.copy(this.upper).multiply(this.t.makeTranslation(0.255, SHOULDER, 0)).multiply(this.t.makeRotationX(armR))
          .multiply(this.t.makeTranslation(-0.02, -0.6, 0.03)).multiply(this.t.makeRotationX(0.9)).multiply(this.t.makeScale(0.075, 0.14, 0.015));
        this.phone.setMatrixAt(i, this.m);
      } else this.phone.setMatrixAt(i, PedInstances.ZERO);
    }
    for (const im of this.all) {
      im.count = n * (im === this.legs || im === this.arms ? 2 : 1);
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }
}
