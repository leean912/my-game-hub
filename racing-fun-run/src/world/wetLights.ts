import * as THREE from 'three';
import { STREAK } from './glow.ts';

// On a wet road every light leaves a long streak of itself on the asphalt: the water is a mirror, but
// a rippled one, so instead of one bright spot you see the lamp smeared out towards you, all the way
// along the line where some ripple is tilted just right. nightLights.ts asks for one per lamp.

const MAX = 420;
/** No streaks beyond this (m): they're a pixel wide by then. */
const FAR = 240;
/** How far the water's surface tilts either way (radians): how long the streaks are (`NEAR`: more for a lamp within this many metres, or it'd be a dot). */
const TILT = 0.1, NEAR = 14;

export class Streaks {
  readonly mesh: THREE.InstancedMesh;
  /** How high the road is, `s` metres along it. */
  private roadY: (s: number) => number;
  /** How far x, z is off the side of the road at s (m; below 0: on it). A streak lies straight between the lamp and you, so round a bend it may miss the road. */
  private offRoad: (s: number, x: number, z: number) => number;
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

  constructor(roadY: (s: number) => number = () => 0, offRoad: (s: number, x: number, z: number) => number = () => -1) {
    this.roadY = roadY;
    this.offRoad = offRoad;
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
    this.camH = Math.max(0.3, cam.y - this.roadY(s));
  }

  /** A lamp at x, y, z (at `s` along the road): its colour, how bright, and how big its glow is. */
  add(x: number, y: number, z: number, s: number, rgb: readonly number[], k: number, size: number) {
    if (this.wet < 0.03 || this.n >= MAX) return;
    const dx = x - this.cam.x, dz = z - this.cam.z, d = Math.hypot(dx, dz), e = this.camH, h = y - this.roadY(s);
    if (d < 4 || d > FAR || h < 0.05 || Math.abs(s - this.camS) > d * 1.25 + 8) return;
    // From the nearest ripple that could show it to the furthest; `mid` is where a flat mirror would.
    const tilt = TILT * (1 + 2.2 * Math.max(0, 1 - d / NEAR));
    const b = 2 * tilt * d + e + h, c = 2 * tilt * d - e - h, mid = (d * e) / (e + h);
    const near = (b - Math.sqrt(b * b - 8 * tilt * e * d)) / (4 * tilt), far = Math.min(d * 0.985, (c + Math.sqrt(c * c + 8 * tilt * e * d)) / (4 * tilt));
    const len = far - near, t = (near + far) / 2 / d;
    if (len < 0.2 || this.offRoad(this.camS + (s - this.camS) * t, this.cam.x + dx * t, this.cam.z + dz * t) > 0) return;
    // Water reflects far more at a glancing angle.
    const shine = 0.12 + 1.1 * (1 - e / Math.hypot(e, mid)) ** 4;
    const at = (r: number) => this.roadY(this.camS + ((s - this.camS) * r) / d);
    const y0 = at(near), y1 = at(far);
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
