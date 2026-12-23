import * as THREE from 'three';
import type { CarMesh } from './carMesh.ts';
import { MATT, Sculpt } from './sculpt.ts';

// The inside of your sports car, for the view from behind the wheel (C). The model has no inside: without this you'd
// look down through the floor at its front wheels. Nose toward +Z, left side +X, like the car; you sit on the right.

const TRIM = 0x26292d, DARK = 0x131416, ALLOY = 0x9298a0, MARK = 0xf2c400, SCREEN = 0x8fd6e6;
/** The body leans on its springs about this height (m; see VehicleMaterial's sway), and this goes with it. */
const PIVOT = 0.4;
/** The steering wheel: its middle, how far it's tilted (rad), and how much further it turns than the front wheels. */
const WHEEL = { x: -0.38, y: 0.865, z: 0.23, tilt: 0.42, ratio: 3 };

function dashboard() {
  const s = new Sculpt();
  // From the foot of the windscreen back towards you, and down.
  s.slab([[0.71, 0.775], [0.5, 0.815], [0.31, 0.805], [0.25, 0.74], [0.32, 0.35], [0.71, 0.3]], 0.75, TRIM, MATT, 0.02);
  // The instruments' hood, the steering column, and the tops of the doors.
  s.slab([[0.5, 0.8], [0.46, 0.885], [0.36, 0.88], [0.37, 0.79]], 0.17, DARK, MATT, 0.015, WHEEL.x);
  s.limb([WHEEL.x, WHEEL.y, WHEEL.z + 0.02], [WHEEL.x, 0.78, 0.42], 0.03, 0.035, DARK);
  for (const side of [1, -1]) s.box([0.05, 0.5, 1.1], [side * 0.74, 0.56, 0.02], TRIM);
  return s.build().translate(0, -PIVOT, 0);
}

/** Built round the X axis (as Sculpt's rings are), then turned to face you. */
function steeringWheel() {
  const s = new Sculpt(), r = 0.165, t = 0.015;
  s.ring([0, 0, 0], Array.from({ length: 6 }, (_, i) => [Math.cos((i / 6) * Math.PI * 2) * t, r + Math.sin((i / 6) * Math.PI * 2) * t] as const), DARK, MATT, 28);
  s.box([0.034, 0.034, 0.03], [0, r, 0], MARK); // (straight ahead)
  for (const [y, z] of [[0.01, 1], [0.01, -1], [-1, 0]]) s.box([0.012, y === -1 ? r : 0.036, y === -1 ? 0.036 : r], [0, y === -1 ? -r / 2 : y, (z * r) / 2], ALLOY);
  s.box([0.03, 0.085, 0.13], [0.004, 0, 0], DARK);
  s.box([0.004, 0.034, 0.075], [0.02, 0.014, 0], SCREEN);
  return s.build().rotateY(Math.PI / 2);
}

export class Cockpit {
  private root = new THREE.Group();
  private wheel: THREE.Mesh;

  constructor() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
    const dash = new THREE.Mesh(dashboard(), mat);
    this.wheel = new THREE.Mesh(steeringWheel(), mat);
    this.wheel.position.set(WHEEL.x, WHEEL.y - PIVOT, WHEEL.z);
    dash.receiveShadow = this.wheel.receiveShadow = true;
    this.root.position.y = PIVOT;
    this.root.add(dash, this.wheel);
  }

  /** You're looking out of this car (null: from outside), as it's drawn this frame. */
  update(car: CarMesh | null) {
    this.root.visible = !!car;
    if (!car) return;
    if (this.root.parent !== car.root) car.root.add(this.root);
    const { uSway, uWheel } = car.mat.u;
    this.root.rotation.set(uSway.value.x, 0, uSway.value.y);
    this.wheel.rotation.set(WHEEL.tilt, 0, -uWheel.value.y * WHEEL.ratio);
  }
}
