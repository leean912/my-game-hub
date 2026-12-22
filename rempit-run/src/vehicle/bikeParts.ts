import * as THREE from 'three';
import { GLASS, MATT, PAINT, SHINY, Sculpt } from './sculpt.ts';
import type { LampSpots } from './vehicleGeo.ts';

// Your two bikes, made by hand (no real makes or models) out of bevelled slabs, tubes and rings,
// flat shaded like the Polyfork vehicles they ride among: a sporty underbone kapcai, stripped
// down the rempit way (no mirrors, no basket, a very loud exhaust), and a litre-class superbike.
//
// Origin on the ground under the middle, nose +Z, +X = left. The front end (forks, wheel,
// handlebars, mudguard) is separate, so it steers.

export interface BikeParts {
  body: THREE.BufferGeometry;
  /** The front end, around the steering head (`forkAt`; the forks turn about a line from there to the front axle). */
  fork: THREE.BufferGeometry;
  forkAt: THREE.Vector3;
  front: { at: THREE.Vector3; geo: THREE.BufferGeometry };
  rear: { at: THREE.Vector3; geo: THREE.BufferGeometry };
  wheelR: number;
  spots: LampSpots;
}

const BLACK = 0x17181b, DARK = 0x26282c, GREY = 0x6a6e74, STEEL = 0xb9bdc4, GOLD = 0xb98a2e, TI = 0x8d8478;
const WHITE = 0xf1f1ee, LENS = 0xecebe4, RED_LENS = 0x8c1c16, AMBER = 0xc4801e;
/** (Painted parts take the bike's paint.) */
const W = 0xffffff;

/** A wheel around the X axis: tyre, rim, five spokes, brake discs. */
function wheel(r: number, w: number, discs: number[], hoop: number, spoke = DARK) {
  const s = new Sculpt();
  const h = w / 2, in_ = r * 0.8;
  s.ring([0, 0, 0], [[-h * 0.86, in_], [-h, r * 0.9], [-h * 0.62, r * 0.975], [0, r], [h * 0.62, r * 0.975], [h, r * 0.9], [h * 0.86, in_]], BLACK, MATT, 22);
  s.ring([0, 0, 0], [[-h * 0.88, in_ + 0.004], [h * 0.88, in_ + 0.004], [h * 0.8, in_ - 0.028], [-h * 0.8, in_ - 0.028]], hoop, SHINY, 22);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const at = (d: number): [number, number, number] => [0, Math.cos(a) * d, Math.sin(a) * d];
    s.limb(at(0.03), at(in_ - 0.02), Math.min(0.024, w * 0.2), Math.min(0.017, w * 0.15), spoke, SHINY, 5);
  }
  s.ring([0, 0, 0], [[-h * 0.9, 0.05], [h * 0.9, 0.05], [h * 0.9, 0.012], [-h * 0.9, 0.012]], GREY, SHINY, 8);
  for (const x of discs) s.ring([x, 0, 0], [[-0.003, r * 0.52], [0.003, r * 0.52], [0.003, r * 0.3], [-0.003, r * 0.3]], STEEL, SHINY, 18);
  return s.build();
}

/** An arc of a mudguard's side profile around an axle: [z, y] points out along one radius and back along the other. */
function arc(cz: number, cy: number, r0: number, r1: number, from: number, to: number, n = 7): [number, number][] {
  const pts: [number, number][] = [];
  const p = (r: number, k: number): [number, number] => { const a = from + ((to - from) * k) / n; return [cz + Math.cos(a) * r, cy + Math.sin(a) * r]; };
  for (let k = 0; k <= n; k++) pts.push(p(r1, k));
  for (let k = n; k >= 0; k--) pts.push(p(r0, k));
  return pts;
}

/** How much of a slab's width is left at z: 1 at `lo`, easing to `end` at `hi`. */
const taper = (z: number, lo: number, hi: number, end: number) => 1 - (1 - end) * Math.min(1, Math.max(0, (z - lo) / (hi - lo)));

/** The kapcai: a 110 underbone, all angles, with gold rims. */
export function buildKapcai(): BikeParts {
  const F = new THREE.Vector3(0, 0.285, 0.64), R = new THREE.Vector3(0, 0.285, -0.6), H = new THREE.Vector3(0, 0.82, 0.41);
  const s = new Sculpt();
  // ---- bodywork
  // Leg shields: down each side of the steering head, over the engine, a white slash on each.
  for (const k of [1, -1]) {
    s.slab([[0.5, 0.78], [0.36, 0.9], [0.27, 0.86], [0.2, 0.62], [0.06, 0.45], [-0.06, 0.36], [0.02, 0.29], [0.22, 0.36], [0.36, 0.5], [0.46, 0.62]], 0.03, W, PAINT, 0.014, 0.135 * k, (z) => 1 - 0.35 * Math.max(0, (z - 0.3) / 0.2) * k * Math.sign(k));
    s.slab([[0.4, 0.74], [0.3, 0.8], [0.13, 0.5], [0.19, 0.45]], 0.006, WHITE, SHINY, 0.002, 0.167 * k);
    s.slab([[0.25, 0.51], [0.19, 0.55], [0.09, 0.43], [0.14, 0.4]], 0.006, BLACK, MATT, 0.002, 0.168 * k);
  }
  // The nose between them, under the headlamp, with a dark grille.
  s.slab([[0.52, 0.74], [0.5, 0.88], [0.4, 0.94], [0.3, 0.9], [0.27, 0.66], [0.42, 0.62]], 0.12, W, PAINT, 0.03, 0, (z) => taper(z, 0.36, 0.54, 0.6));
  s.slab([[0.515, 0.7], [0.53, 0.76], [0.46, 0.76], [0.44, 0.66]], 0.06, BLACK, MATT, 0.008);
  // The spine you step through, and the tail kicking up under the seat.
  s.slab([[0.32, 0.66], [0.16, 0.56], [-0.04, 0.55], [-0.12, 0.62], [-0.2, 0.52], [-0.06, 0.43], [0.18, 0.45], [0.33, 0.56]], 0.07, DARK, MATT, 0.02);
  s.slab([[-0.06, 0.64], [-0.16, 0.71], [-0.5, 0.735], [-0.78, 0.83], [-0.98, 0.9], [-1.0, 0.865], [-0.8, 0.74], [-0.52, 0.6], [-0.3, 0.52], [-0.12, 0.54]], 0.125, W, PAINT, 0.03, 0, (z) => taper(-z, 0.35, 1.0, 0.38) * taper(z, -0.2, 0, 0.75));
  for (const k of [1, -1]) {
    s.slab([[-0.2, 0.68], [-0.5, 0.7], [-0.8, 0.8], [-0.6, 0.69], [-0.36, 0.62]], 0.006, WHITE, SHINY, 0.002, 0.121 * k, (z) => taper(-z, 0.35, 1.0, 0.38));
    s.slab([[-0.24, 0.6], [-0.46, 0.63], [-0.4, 0.58], [-0.28, 0.555]], 0.006, BLACK, MATT, 0.002, 0.123 * k);
  }
  // Seat: long, stepped up for a passenger who should know better.
  s.slab([[-0.04, 0.67], [-0.14, 0.755], [-0.44, 0.76], [-0.52, 0.815], [-0.82, 0.88], [-0.86, 0.85], [-0.5, 0.73], [-0.14, 0.69]], 0.128, BLACK, MATT, 0.034, 0, (z) => taper(-z, 0.4, 0.95, 0.62) * taper(z, -0.22, -0.02, 0.6));
  s.slab([[-0.45, 0.768], [-0.52, 0.822], [-0.54, 0.822], [-0.475, 0.762]], 0.122, 0xc9182b, MATT, 0.008); // red piping at the step
  // ---- the works
  s.box([0.24, 0.2, 0.3], [0, 0.33, -0.06], GREY, SHINY, 0.05);
  s.limb([0, 0.37, 0.04], [0, 0.42, 0.26], 0.085, 0.075, STEEL, SHINY, 8); // the cylinder, lying forward
  for (let i = 0; i < 4; i++) s.limb([0, 0.383 + i * 0.012, 0.1 + i * 0.045], [0, 0.386 + i * 0.012, 0.112 + i * 0.045], 0.1, 0.1, DARK, MATT, 8); // its fins
  s.ring([0.13, 0.32, -0.06], [[-0.012, 0.085], [0.012, 0.085], [0.012, 0.01], [-0.012, 0.01]], STEEL, SHINY, 12); // clutch and magneto covers
  s.ring([-0.13, 0.32, -0.06], [[-0.012, 0.085], [0.012, 0.085], [0.012, 0.01], [-0.012, 0.01]], STEEL, SHINY, 12);
  for (const k of [1, -1]) {
    s.limb([0.1 * k, 0.4, -0.18], [0.095 * k, R.y, R.z], 0.03, 0.024, DARK, SHINY, 6); // swingarm
    s.limb([0.125 * k, 0.34, -0.55], [0.125 * k, 0.66, -0.42], 0.026, 0.026, 0xd8242c, SHINY, 7); // a red spring each side
    s.limb([0.125 * k, 0.3, -0.566], [0.125 * k, 0.7, -0.404], 0.013, 0.013, STEEL, SHINY, 5);
    s.limb([0.11 * k, 0.245, 0.0], [0.27 * k, 0.245, 0.0], 0.015, 0.018, BLACK, MATT, 5); // peg
    s.limb([0.09 * k, 0.8, -0.62], [0.05 * k, 0.93, -0.95], 0.011, 0.011, STEEL, SHINY, 5); // grab rail
  }
  s.limb([-0.05, 0.93, -0.95], [0.05, 0.93, -0.95], 0.011, 0.011, STEEL, SHINY, 5);
  // THE exhaust: a fat can on the right, tipped up at everyone behind.
  s.limb([-0.07, 0.36, 0.28], [-0.12, 0.2, 0.12], 0.022, 0.024, TI, SHINY, 7).limb([-0.12, 0.2, 0.12], [-0.15, 0.24, -0.3], 0.024, 0.028, TI, SHINY, 7);
  s.limb([-0.155, 0.26, -0.32], [-0.2, 0.44, -0.8], 0.05, 0.068, STEEL, SHINY, 10);
  s.limb([-0.198, 0.432, -0.78], [-0.206, 0.465, -0.87], 0.058, 0.05, 0x3a5fae, SHINY, 10).limb([-0.206, 0.462, -0.862], [-0.209, 0.475, -0.9], 0.038, 0.036, BLACK, MATT, 8);
  // Rear mudguard, plate holder.
  s.slab(arc(R.z, R.y, 0.315, 0.33, 1.35, 2.7), 0.055, BLACK, MATT, 0.008);
  s.limb([0, 0.8, -0.84], [0, 0.6, -0.98], 0.02, 0.014, BLACK, MATT, 5);
  s.box([0.2, 0.14, 0.012], [0, 0.6, -1.0], 0x0f1012, SHINY, 0.3);
  s.lamp = 2;
  s.box([0.13, 0.035, 0.03], [0, 0.872, -0.985], RED_LENS, SHINY, 0.4);
  for (const [k, id] of [[1, 4], [-1, 5]]) {
    s.lamp = id;
    s.box([0.055, 0.026, 0.035], [0.1 * k, 0.76, -0.9], AMBER, SHINY).box([0.02, 0.05, 0.075], [0.125 * k, 0.83, 0.46], AMBER, SHINY, 0, 0.45 * k);
  }
  s.lamp = 0;
  const body = s.build();

  // ---- the front end
  const f = new Sculpt();
  for (const k of [1, -1]) {
    f.limb([0.075 * k, F.y, F.z], [0.075 * k, 0.52, 0.54], 0.024, 0.024, DARK, SHINY, 7).limb([0.075 * k, 0.5, 0.548], [0.075 * k, 0.76, 0.436], 0.017, 0.017, STEEL, SHINY, 7);
    // Handlebar, grip, lever.
    f.limb([0.03 * k, 0.95, 0.36], [0.2 * k, 1.0, 0.31], 0.015, 0.014, DARK, SHINY, 6).limb([0.2 * k, 1.0, 0.31], [0.24 * k, 1.0, 0.295], 0.013, 0.013, DARK, SHINY, 6);
    f.limb([0.23 * k, 1.0, 0.298], [0.345 * k, 0.985, 0.245], 0.02, 0.02, BLACK, MATT, 7);
    f.limb([0.19 * k, 1.0, 0.345], [0.33 * k, 0.985, 0.31], 0.006, 0.005, STEEL, SHINY, 4);
  }
  // Handlebar cowl, with the headlamp in it and a little smoked screen on top.
  f.slab([[0.47, 0.93], [0.42, 1.03], [0.34, 1.05], [0.27, 1.01], [0.28, 0.94], [0.38, 0.89]], 0.105, W, PAINT, 0.028, 0, (z) => taper(z, 0.34, 0.48, 0.72));
  f.slab([[0.45, 1.0], [0.36, 1.05], [0.31, 1.14], [0.335, 1.145], [0.41, 1.07]], 0.075, W, GLASS, 0.014);
  f.box([0.12, 0.05, 0.02], [0, 1.045, 0.29], 0x0c1a22, GLASS, -0.7);
  f.slab(arc(F.z, F.y, 0.302, 0.318, 0.15, 2.25), 0.055, W, PAINT, 0.01);
  f.lamp = 1;
  f.slab([[0.485, 0.925], [0.452, 0.985], [0.43, 0.985], [0.44, 0.91]], 0.07, LENS, SHINY, 0.01);
  f.lamp = 0;
  return {
    body, fork: f.build().translate(-H.x, -H.y, -H.z), forkAt: H,
    front: { at: F, geo: wheel(0.285, 0.085, [0.05], GOLD, GOLD) },
    rear: { at: R, geo: wheel(0.285, 0.1, [-0.055], GOLD, GOLD) },
    wheelR: 0.285,
    spots: { head: [new THREE.Vector3(0, 0.955, 0.49)], tail: [new THREE.Vector3(0, 0.872, -1.01)] },
  };
}

/** The big bike. */
export function buildSuperbike(): BikeParts {
  const F = new THREE.Vector3(0, 0.305, 0.72), R = new THREE.Vector3(0, 0.32, -0.7), H = new THREE.Vector3(0, 0.93, 0.45);
  const s = new Sculpt();

  // ---- bodywork
  // Upper fairing: from the nose back over the engine, waisted at the knees.
  s.slab([[0.85, 0.83], [0.8, 0.93], [0.66, 1.02], [0.5, 1.06], [0.36, 1.0], [0.27, 0.9], [0.18, 0.72], [0.3, 0.6], [0.43, 0.6], [0.55, 0.7], [0.72, 0.77]],
    0.205, W, PAINT, 0.045, 0, (z) => taper(z, 0.5, 0.88, 0.3));
  // Side fairings, down past the engine to the belly pan, with a white slash and a dark vent on each.
  s.slab([[0.47, 0.66], [0.3, 0.76], [0.1, 0.74], [-0.02, 0.6], [-0.1, 0.42], [-0.24, 0.29], [-0.1, 0.225], [0.2, 0.215], [0.36, 0.29], [0.41, 0.45]],
    0.195, W, PAINT, 0.04, 0, (_z, y) => (y < 0.42 ? 0.62 + 0.38 * Math.max(0, (y - 0.2) / 0.22) : 1));
  for (const k of [1, -1]) {
    s.slab([[0.36, 0.67], [0.24, 0.69], [0.06, 0.45], [0.14, 0.42]], 0.006, WHITE, SHINY, 0.002, 0.196 * k);
    s.slab([[0.13, 0.66], [0.05, 0.64], [-0.03, 0.5], [0.03, 0.5]], 0.006, BLACK, MATT, 0.002, 0.196 * k);
    s.slab([[0.72, 0.9], [0.5, 0.99], [0.42, 0.95], [0.6, 0.83]], 0.012, WHITE, SHINY, 0.004, 0.172 * k, (z) => taper(z, 0.5, 0.88, 0.3) * 1.02);
  }
  // Screen.
  s.slab([[0.68, 1.02], [0.5, 1.065], [0.33, 1.2], [0.36, 1.21], [0.52, 1.12]], 0.13, W, GLASS, 0.03, 0, (z) => taper(z, 0.35, 0.7, 0.55));
  // Tank: broad shoulders, cut away for the knees.
  s.loft([[0, 0.78, 0.02, 0.13, 0.24], [0, 0.88, 0.04, 0.185, 0.29], [0, 0.98, 0.05, 0.17, 0.25], [0, 1.035, 0.05, 0.1, 0.16]], W, PAINT, 12);
  s.box([0.07, 0.018, 0.1], [0, 1.04, 0.06], DARK, SHINY); // filler cap
  // Seat, and the tail kicking up behind it.
  s.slab([[-0.16, 0.86], [-0.24, 0.845], [-0.46, 0.835], [-0.56, 0.88], [-0.58, 0.8], [-0.2, 0.78]], 0.15, BLACK, MATT, 0.035, 0, (z) => taper(-z, 0.2, 0.2001, 0.96));
  s.slab([[-0.2, 0.8], [-0.52, 0.86], [-0.64, 0.95], [-0.96, 1.035], [-1.02, 1.01], [-0.95, 0.955], [-0.66, 0.83], [-0.4, 0.73]], 0.125, W, PAINT, 0.03, 0, (z) => taper(-z, 0.5, 1.02, 0.42));
  s.slab([[-0.6, 0.945], [-0.66, 0.975], [-0.86, 1.03], [-0.9, 1.02], [-0.66, 0.93]], 0.085, BLACK, MATT, 0.018, 0, (z) => taper(-z, 0.6, 0.95, 0.6)); // pillion pad
  // ---- the works: engine, frame, swingarm, chain, exhaust, pegs
  s.box([0.3, 0.3, 0.34], [0, 0.5, 0.0], DARK, SHINY, -0.25);
  s.box([0.34, 0.12, 0.2], [0, 0.45, -0.1], GREY, SHINY);
  for (const k of [1, -1]) {
    s.limb([0.15 * k, 0.86, 0.3], [0.15 * k, 0.62, -0.2], 0.035, 0.045, STEEL, SHINY, 6); // frame spar
    s.limb([0.13 * k, 0.46, -0.16], [0.125 * k, R.y, R.z], 0.05, 0.034, STEEL, SHINY, 6); // swingarm
    s.limb([0.14 * k, 0.74, -0.2], [0.08 * k, 0.88, -0.7], 0.018, 0.015, DARK, SHINY, 5); // subframe
    s.box([0.012, 0.13, 0.1], [0.16 * k, 0.45, -0.27], STEEL, SHINY); // peg plate
    s.limb([0.16 * k, 0.43, -0.3], [0.26 * k, 0.43, -0.3], 0.014, 0.012, GREY, SHINY, 5); // peg
  }
  s.limb([0, 0.62, -0.16], [0, 0.47, -0.34], 0.032, 0.032, 0xe0b020, SHINY, 6); // shock
  s.ring([0.1, R.y, R.z], [[-0.004, 0.105], [0.004, 0.105], [0.004, 0.08], [-0.004, 0.08]], GOLD, SHINY, 14); // sprocket and chain
  s.limb([0.1, R.y + 0.1, R.z], [0.1, 0.5, -0.12], 0.008, 0.008, GOLD, MATT, 4).limb([0.1, R.y - 0.1, R.z], [0.1, 0.4, -0.12], 0.008, 0.008, GOLD, MATT, 4);
  // Exhaust: a stubby can on the right.
  s.limb([-0.12, 0.3, 0.0], [-0.17, 0.36, -0.36], 0.034, 0.036, TI, SHINY, 8);
  s.limb([-0.175, 0.38, -0.38], [-0.215, 0.53, -0.76], 0.058, 0.064, TI, SHINY, 9);
  s.limb([-0.213, 0.522, -0.74], [-0.219, 0.545, -0.8], 0.052, 0.048, BLACK, MATT, 9);
  // Rear hugger, plate holder.
  s.slab(arc(R.z, R.y, 0.345, 0.36, 1.2, 2.5), 0.09, BLACK, MATT, 0.01);
  s.limb([0, 0.9, -0.86], [0, 0.7, -1.02], 0.018, 0.012, BLACK, MATT, 5);
  s.box([0.2, 0.14, 0.012], [0, 0.7, -1.035], 0x0f1012, SHINY, 0.3);
  // Mirrors, out on the fairing.
  for (const k of [1, -1]) {
    s.limb([0.13 * k, 1.03, 0.55], [0.3 * k, 1.12, 0.5], 0.012, 0.01, BLACK, MATT, 5);
    s.slab([[0.53, 1.1], [0.5, 1.165], [0.46, 1.17], [0.46, 1.095]], 0.065, W, PAINT, 0.012, 0.35 * k);
  }
  // ---- lamps: a pair of slim headlamps under a brow, a strip of LEDs at the tail
  s.box([0.2, 0.05, 0.05], [0, 0.865, 0.815], BLACK, SHINY, -0.3);
  s.lamp = 1;
  for (const k of [1, -1]) s.box([0.075, 0.034, 0.03], [0.052 * k, 0.872, 0.838], LENS, SHINY, -0.3, 0.25 * k, 0.22 * k);
  s.lamp = 2;
  s.box([0.1, 0.03, 0.03], [0, 0.985, -1.0], RED_LENS, SHINY, 0.3);
  for (const [k, id] of [[1, 4], [-1, 5]]) {
    s.lamp = id;
    s.box([0.05, 0.022, 0.03], [0.09 * k, 0.86, -0.93], AMBER, SHINY).box([0.03, 0.022, 0.05], [0.2 * k, 0.86, 0.58], AMBER, SHINY);
  }
  s.lamp = 0;
  const body = s.build();

  // ---- the front end, around the steering head
  const f = new Sculpt();
  for (const k of [1, -1]) {
    f.limb([0.098 * k, F.y + 0.02, F.z], [0.098 * k, 0.58, 0.603], 0.024, 0.024, STEEL, SHINY, 7); // slider
    f.limb([0.098 * k, 0.56, 0.61], [0.098 * k, 0.95, 0.442], 0.031, 0.031, GOLD, SHINY, 7); // gold uppers
    f.box([0.05, 0.1, 0.055], [0.09 * k, F.y + 0.09, F.z - 0.1], GOLD, SHINY, 0.5); // caliper
    // Clip-on, grip, bar end, lever.
    f.limb([0.1 * k, 0.945, 0.445], [0.24 * k, 0.925, 0.4], 0.016, 0.014, DARK, SHINY, 6);
    f.limb([0.23 * k, 0.927, 0.403], [0.36 * k, 0.905, 0.36], 0.021, 0.021, BLACK, MATT, 7);
    f.limb([0.2 * k, 0.935, 0.44], [0.35 * k, 0.905, 0.43], 0.007, 0.005, STEEL, SHINY, 4);
  }
  f.box([0.26, 0.035, 0.09], [0, 0.96, 0.44], DARK, SHINY, -0.38); // top yoke
  f.box([0.25, 0.05, 0.08], [0, 0.74, 0.53], DARK, SHINY, -0.38);
  f.slab(arc(F.z, F.y, 0.322, 0.337, 0.35, 2.35), 0.072, W, PAINT, 0.012); // mudguard
  f.box([0.12, 0.05, 0.012], [0, 1.0, 0.52], 0x0c1a22, GLASS, -0.7); // dash
  return {
    body, fork: f.build().translate(-H.x, -H.y, -H.z), forkAt: H,
    front: { at: F, geo: wheel(0.305, 0.125, [0.075, -0.075], 0xc9182b) },
    rear: { at: R, geo: wheel(0.32, 0.19, [-0.1], 0xc9182b) },
    wheelR: 0.315,
    spots: { head: [new THREE.Vector3(0.055, 0.872, 0.86), new THREE.Vector3(-0.055, 0.872, 0.86)], tail: [new THREE.Vector3(0, 0.985, -1.03)] },
  };
}
