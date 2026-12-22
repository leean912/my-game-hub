import * as THREE from 'three';
import { frameAt } from '../route/route.ts';
import { STREAK } from './glow.ts';

// On a wet road every light leaves a long streak of itself on the asphalt: the water is a mirror, but
// a rippled one, so instead of one bright spot you see the lamp smeared out towards you, all the way
// along the line where some ripple is tilted just right. nightLights.ts asks for one per lamp.

const MAX = 420;
/** No streaks beyond this (m): they're a pixel wide by then. */
const FAR = 240;
/** How far the water's surface tilts either way (radians): how long the streaks are. */
const TILT = 0.1;

export class Streaks {
  readonly mesh: THREE.InstancedMesh;
  n = 0;
  private cam = new THREE.Vector3();
  private camS = 0;
  private camH = 0;
  private wet = 0;
  private p = new THREE.Vector3();
  private s = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private m = new THREE.Matrix4();
  private c = new THREE.Color();

  constructor() {
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), STREAK, MAX);
    this.mesh.setColorAt(0, this.c);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  /** Start a frame: where the camera is (`s` along the road), and how wet the road is (0..1). */
  begin(cam: THREE.Vector3, s: number, wet: number) {
    this.n = 0;
    this.wet = wet;
    this.cam.copy(cam);
    this.camS = s;
    this.camH = Math.max(0.3, cam.y - frameAt(s).y);
  }

  /** A lamp at x, y, z (at `s` along the road): its colour, how bright, and how big its glow is. */
  add(x: number, y: number, z: number, s: number, rgb: readonly number[], k: number, size: number) {
    if (this.wet < 0.03 || this.n >= MAX) return;
    const dx = x - this.cam.x, dz = z - this.cam.z, d = Math.hypot(dx, dz), e = this.camH, h = y - frameAt(s).y;
    if (d < 4 || d > FAR || h < 0.05) return;
    // From the nearest ripple that could show it to the furthest; `mid` is where a flat mirror would.
    const b = 2 * TILT * d + e + h, c = 2 * TILT * d - e - h, mid = (d * e) / (e + h);
    const near = (b - Math.sqrt(b * b - 8 * TILT * e * d)) / (4 * TILT), far = Math.min(d * 0.985, (c + Math.sqrt(c * c + 8 * TILT * e * d)) / (4 * TILT));
    const len = far - near;
    if (len < 0.2) return;
    // Water reflects far more at a glancing angle.
    const shine = 0.12 + 1.1 * (1 - e / Math.hypot(e, mid)) ** 4;
    const at = (r: number) => frameAt(this.camS + ((s - this.camS) * r) / d).y;
    const y0 = at(near), y1 = at(far), t = (near + far) / 2 / d;
    this.p.set(this.cam.x + dx * t, (y0 + y1) / 2 + 0.035, this.cam.z + dz * t);
    this.q.setFromEuler(this.e.set(-Math.atan((y1 - y0) / len), Math.atan2(dx, dz), 0));
    this.mesh.setMatrixAt(this.n, this.m.compose(this.p, this.q, this.s.set(size * 0.3 + (3 * TILT * e * h) / (e + h), 1, len)));
    this.mesh.setColorAt(this.n++, this.c.setRGB(rgb[0], rgb[1], rgb[2]).multiplyScalar(k * shine * this.wet * (1 - (d / FAR) ** 3)));
  }

  /** Finish the frame: upload them. */
  end() {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}
