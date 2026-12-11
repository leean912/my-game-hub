import * as THREE from 'three';
import { damp } from './math.ts';

// Chase camera that pulls back with speed, a heading-up top-down view for
// precise parking (toggle with C), a rear view that looks back over the car
// (R), and a slow orbit for the menu.

export type CameraMode = 'chase' | 'top' | 'orbit';

export interface CamTarget {
  x: number;
  y: number;
  z: number;
  heading: number;
  speed: number;
}

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: CameraMode = 'orbit';
  /** Looking back: the camera sits ahead of the car, facing behind it. */
  rear = false;
  private pos = new THREE.Vector3(60, 40, 60);
  private look = new THREE.Vector3();
  private upVec = new THREE.Vector3(0, 0, -1);
  private orbitT = 0;
  /** Camera shake after a crash (decays). */
  private shakeAmt = 0;
  private tmp = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(60, aspect, 0.2, 1600);
    this.camera.position.copy(this.pos);
  }

  setMode(m: CameraMode, t?: CamTarget) {
    this.mode = m;
    this.rear = false;
    if (t && m !== 'orbit') this.snap(t);
  }

  toggle() {
    this.mode = this.mode === 'chase' ? 'top' : 'chase';
    this.rear = false;
  }

  /** Jolt the camera (a crash): 0..1. */
  shake(amount: number) {
    this.shakeAmt = Math.min(1, Math.max(this.shakeAmt, 0.35 + amount * 0.65));
  }

  /** Rear view on/off. It's a hard cut (like turning your head), never a swing through the car. */
  setRear(on: boolean, t: CamTarget) {
    if (on === this.rear || this.mode === 'orbit') return;
    this.rear = on;
    if (on || this.mode === 'chase') this.snap(t);
  }

  /** Jump straight to the camera's resting spot (behind the car, or ahead of it in rear view). */
  snap(t: CamTarget) {
    const k = this.rear ? -1 : 1;
    const fx = Math.sin(t.heading) * k, fz = Math.cos(t.heading) * k;
    this.pos.set(t.x - fx * 7, t.y + 3, t.z - fz * 7);
    this.look.set(t.x + fx * 2.5, t.y + 0.6, t.z + fz * 2.5);
    this.upVec.set(Math.sin(t.heading), 0, Math.cos(t.heading));
  }

  update(dt: number, t: CamTarget) {
    const cam = this.camera;
    const fx = Math.sin(t.heading), fz = Math.cos(t.heading);

    if (this.mode === 'orbit') {
      this.orbitT += dt * 0.06;
      cam.up.set(0, 1, 0);
      cam.position.set(Math.cos(this.orbitT) * 330, 210, Math.sin(this.orbitT) * 330);
      cam.lookAt(0, 0, 0);
      cam.fov = 50;
      cam.updateProjectionMatrix();
      return;
    }

    if (this.mode === 'chase' || this.rear) {
      // Same framing either way; in rear view "behind" is in front of the car.
      const k = this.rear ? -1 : 1;
      const fx = Math.sin(t.heading) * k, fz = Math.cos(t.heading) * k;
      const back = 6.8 + Math.min(t.speed, 18) * 0.17;
      const up = 2.9 + Math.min(t.speed, 18) * 0.04;
      this.tmp.set(t.x - fx * back, t.y + up, t.z - fz * back);
      this.pos.set(damp(this.pos.x, this.tmp.x, 5, dt), damp(this.pos.y, this.tmp.y, 5, dt), damp(this.pos.z, this.tmp.z, 5, dt));
      this.tmp.set(t.x + fx * 2.5, t.y + 0.6, t.z + fz * 2.5);
      this.look.set(damp(this.look.x, this.tmp.x, 9, dt), damp(this.look.y, this.tmp.y, 9, dt), damp(this.look.z, this.tmp.z, 9, dt));
      cam.up.set(0, 1, 0);
      cam.position.copy(this.pos);
      cam.lookAt(this.look);
      const fov = 60 + Math.min(t.speed, 18) * 0.45;
      if (Math.abs(cam.fov - fov) > 0.05) {
        cam.fov = damp(cam.fov, fov, 3, dt);
        cam.updateProjectionMatrix();
      }
    } else {
      // Heading-up overhead view: the car always points up the screen.
      this.upVec.set(damp(this.upVec.x, fx, 4, dt), 0, damp(this.upVec.z, fz, 4, dt)).normalize();
      this.pos.set(damp(this.pos.x, t.x + fx * 2, 6, dt), damp(this.pos.y, 26, 4, dt), damp(this.pos.z, t.z + fz * 2, 6, dt));
      cam.up.copy(this.upVec);
      cam.position.copy(this.pos);
      cam.lookAt(this.pos.x, 0, this.pos.z);
      this.look.set(t.x, 0, t.z);
      if (cam.fov !== 50) {
        cam.fov = 50;
        cam.updateProjectionMatrix();
      }
    }
    // Crash shake: a quick jitter on top of wherever the camera is (it never moves this.pos, so it can't drift).
    if (this.shakeAmt > 0.001) {
      const a = this.shakeAmt * this.shakeAmt * 0.22;
      cam.position.x += (Math.random() * 2 - 1) * a;
      cam.position.y += (Math.random() * 2 - 1) * a;
      cam.position.z += (Math.random() * 2 - 1) * a;
      this.shakeAmt *= Math.exp(-7 * dt);
    }
  }
}
