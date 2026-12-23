import * as THREE from 'three';
import { damp } from './math.ts';

// Chase camera behind the bike (pulls back and widens with speed, rolls a
// little with the lean), a helmet cam (C), a look-back (R), and a slow orbit
// for the menu.

export type CameraMode = 'chase' | 'helmet' | 'orbit';

export interface CamTarget {
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
  /** Bike lean (rad, + = left). */
  lean: number;
  /** Rider's head height above the road. */
  head: number;
  /** Seen from outside even in the helmet cam: a car spinning after a crash (it has no inside behind you). */
  outside?: boolean;
  /** The rider's eyes in the world (helmet cam), if known. */
  eye?: { x: number; y: number; z: number };
  /** How big the thing you're following is (1 = a bike; a car sits the camera further back and higher). */
  size?: number;
}

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'orbit';
  /** Looking back over your shoulder. */
  rear = false;
  private pos = new THREE.Vector3(60, 40, 60);
  private look = new THREE.Vector3();
  private orbitT = 0;
  private roll = 0;
  private shakeAmt = 0;
  private tmp = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 0.3, 10000);
    this.camera.position.copy(this.pos);
  }

  setMode(m: CameraMode, t?: CamTarget) {
    this.mode = m;
    this.rear = false;
    if (t && m !== 'orbit') this.snap(t);
  }

  toggle() {
    this.mode = this.mode === 'chase' ? 'helmet' : 'chase';
  }

  /** A jolt, from 0 (none) to 1 (a crash). */
  shake(amount: number) {
    this.shakeAmt = Math.min(1, Math.max(this.shakeAmt, amount));
  }

  setRear(on: boolean, t: CamTarget) {
    if (on === this.rear || this.mode === 'orbit') return;
    this.rear = on;
    this.snap(t);
  }

  snap(t: CamTarget) {
    const k = this.rear ? -1 : 1;
    const fx = Math.sin(t.heading) * k, fz = Math.cos(t.heading) * k;
    this.pos.set(t.x - fx * 5, t.y + 2.2, t.z - fz * 5);
    this.look.set(t.x + fx * 8, t.y + 1, t.z + fz * 8);
  }

  update(dt: number, t: CamTarget) {
    const cam = this.camera;
    if (this.mode === 'orbit') {
      // Swing slowly round the front of you on the grid (the rivals lined up behind).
      this.orbitT += dt * 0.22;
      const a = t.heading + Math.sin(this.orbitT) * 1.15;
      const r = 6.5 * (t.size ?? 1);
      cam.up.set(0, 1, 0);
      cam.position.set(t.x + Math.sin(a) * r, t.y + 2.1, t.z + Math.cos(a) * r);
      cam.lookAt(t.x, t.y + 0.9, t.z);
      if (cam.fov !== 55) { cam.fov = 55; cam.updateProjectionMatrix(); }
      return;
    }
    const k = this.rear ? -1 : 1;
    const fx = Math.sin(t.heading) * k, fz = Math.cos(t.heading) * k;
    const sp = Math.min(t.speed, 60);
    const inside = this.mode === 'helmet' && !this.rear && !t.outside;
    if (inside) {
      // From the rider's eyes, rolling with the bike.
      if (t.eye) this.pos.set(t.eye.x, t.eye.y, t.eye.z);
      else this.pos.set(t.x + Math.cos(t.heading) * Math.sin(t.lean) * t.head, t.y + t.head * Math.cos(t.lean), t.z - Math.sin(t.heading) * Math.sin(t.lean) * t.head);
      this.look.set(t.x + fx * 30, t.y + 0.8, t.z + fz * 30);
      cam.position.copy(this.pos);
      cam.up.set(Math.cos(t.heading) * Math.sin(t.lean) * 0.8, 1, -Math.sin(t.heading) * Math.sin(t.lean) * 0.8).normalize();
      cam.lookAt(this.look);
    } else {
      const big = t.size ?? 1;
      const back = (4.6 + sp * 0.05) * big;
      const up = (1.9 + sp * 0.012) * (0.85 + big * 0.15);
      this.tmp.set(t.x - fx * back, t.y + up, t.z - fz * back);
      // Stiff along the road (the bike is fast), softer sideways.
      this.pos.set(damp(this.pos.x, this.tmp.x, 9, dt), damp(this.pos.y, this.tmp.y, 6, dt), damp(this.pos.z, this.tmp.z, 9, dt));
      this.tmp.set(t.x + fx * 7, t.y + 1.1, t.z + fz * 7);
      this.look.set(damp(this.look.x, this.tmp.x, 12, dt), damp(this.look.y, this.tmp.y, 12, dt), damp(this.look.z, this.tmp.z, 12, dt));
      this.roll = damp(this.roll, this.rear ? 0 : t.lean * 0.2, 4, dt);
      cam.position.copy(this.pos);
      cam.up.set(Math.cos(t.heading) * this.roll, 1, -Math.sin(t.heading) * this.roll).normalize();
      cam.lookAt(this.look);
    }
    const fov = (inside || (this.mode === 'helmet' && this.rear) ? 70 : 62) + sp * 0.25;
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov = damp(cam.fov, fov, 3, dt);
      cam.updateProjectionMatrix();
    }
    if (this.shakeAmt > 0.001) {
      const a = this.shakeAmt * this.shakeAmt * 0.2;
      cam.position.x += (Math.random() * 2 - 1) * a;
      cam.position.y += (Math.random() * 2 - 1) * a;
      cam.position.z += (Math.random() * 2 - 1) * a;
      this.shakeAmt *= Math.exp(-7 * dt);
    }
  }
}
