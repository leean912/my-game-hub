import * as THREE from 'three';
import { buildKapcai, buildSuperbike } from './bikeParts.ts';
import { boxPart, riderMat, type RiderLook } from './carMesh.ts';
import { helmet } from './people.ts';
import { MATT, SHINY, Sculpt } from './sculpt.ts';
import { VehicleMaterial, type LampSpots } from './vehicleGeo.ts';
import type { BikeId } from './vehicles.ts';

// Your bike and rider, with the joints the game moves: the whole thing leans,
// the front end steers, the rider goes superman (Space: lies flat on the bike
// with both legs stretched out straight behind), kicks out sideways (Q/E),
// turns their head to shout, and comes off in a crash. The hands stay on the
// grips whatever the rest of them does.
//
// The bikes themselves are in bikeParts.ts; the rider's limbs are low-poly solids to match. This is Rempit
// Run's bikeMesh.ts, except that the trim on a racing suit takes the bike's colour, to tell the riders apart.
//
// Origin on the ground under the middle of the bike, nose toward +Z, +X = left.

interface Arm {
  /** Upper arm and forearm, each hanging down its own -Y from its joint. */
  upper: THREE.Group;
  fore: THREE.Group;
  shoulder: THREE.Vector3;
  /** Where the grip is (in the bike's frame, wheel straight ahead). */
  grip: THREE.Vector3;
}

export interface BikeRig {
  /** Position and heading. */
  root: THREE.Group;
  /** Rolls for the lean (pivot on the ground). */
  lean: THREE.Group;
  /** Front, rear: turn them about X. */
  wheels: THREE.Mesh[];
  wheelR: number;
  /** The front end (steers about Y, which here is the raked steering head). */
  fork: THREE.Group;
  rider: THREE.Group;
  /** Pivots at the hips: forward, and flat on the bike in the superman. */
  torso: THREE.Group;
  head: THREE.Group;
  /** Hip pivots: [left (+X), right]. Swing out sideways to kick, back for the superman. */
  legs: THREE.Group[];
  /** Knee pivots (same order): straighten the leg for the superman. */
  knees: THREE.Group[];
  /** Ankle pivots: toes back in the superman. */
  feet: THREE.Group[];
  arms: Arm[];
  /** Everything's paint and lamps (rider and all). */
  mat: VehicleMaterial;
  spots: LampSpots;
  /** Where the rider sits (for the crash: the rider is lifted off and thrown from here), and where their hips go lying flat. */
  seat: THREE.Vector3;
  flat: THREE.Vector3;
  /** How far the knee turns to straighten the leg (rad). */
  kneeOut: number;
  /** Steering head (where, and which way its axis points). */
  forkAt: THREE.Vector3;
  forkAxis: THREE.Vector3;
}

/** How each bike is sat on: hips, knee and ankle (left leg, from the hip and from the knee), grips, hips when flat out. */
const FIT = {
  kapcai: { hip: [0, 0.85, -0.29], knee: [0.09, -0.09, 0.405], ankle: [0.02, -0.4, -0.14], grip: [0.295, 0.995, 0.27], flat: [0, 0.98, -0.6] },
  bigbike: { hip: [0, 0.945, -0.37], knee: [0.1, -0.13, 0.385], ankle: [0, -0.31, -0.29], grip: [0.305, 0.925, 0.375], flat: [0, 1.085, -0.52] },
} as const;

const UPPER = 0.29, FORE = 0.265;

export function buildBikeRig(id: BikeId, color: number, look: RiderLook): BikeRig {
  const parts = id === 'bigbike' ? buildSuperbike() : buildKapcai();
  const mat = new VehicleMaterial(color);
  const mesh = (g: THREE.BufferGeometry) => {
    const m = new THREE.Mesh(g, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  };
  const root = new THREE.Group(), lean = new THREE.Group();
  root.add(lean);
  lean.add(mesh(parts.body));

  // The front end turns about the raked line from the steering head down to the front axle.
  const rake = Math.atan2(parts.front.at.z - parts.forkAt.z, parts.forkAt.y - parts.front.at.y);
  const holder = new THREE.Group(), fork = new THREE.Group(), upright = new THREE.Group();
  holder.position.copy(parts.forkAt);
  holder.rotation.x = -rake;
  upright.rotation.x = rake;
  lean.add(holder.add(fork.add(upright.add(mesh(parts.fork)))));
  const front = mesh(parts.front.geo), rear = mesh(parts.rear.geo);
  front.position.copy(parts.front.at).sub(parts.forkAt);
  upright.add(front);
  rear.position.copy(parts.rear.at);
  lean.add(rear);

  // ---- the rider
  const fit = FIT[id], sport = id === 'bigbike';
  const rider = new THREE.Group();
  lean.add(rider);
  const seat = new THREE.Vector3(...fit.hip);
  // The kapcai rider: T-shirt, jacket back to front (against the wind), jeans and selipar, of course.
  // The big bike's: the whole racing suit, on hire purchase like the bike.
  const SUIT = 0x1c1d21, TRIM = color, WHITE = 0xf1f1ee, JACKET = 0x23262d;
  const legs: THREE.Group[] = [], knees: THREE.Group[] = [], feet: THREE.Group[] = [], arms: Arm[] = [];
  const kneeAt = new THREE.Vector3(...fit.knee), ankleAt = new THREE.Vector3(...fit.ankle);
  for (const k of [1, -1]) {
    const leg = new THREE.Group(), knee = new THREE.Group();
    leg.position.set(0.1 * k, seat.y, seat.z);
    const kx = kneeAt.x * k, ax = ankleAt.x * k;
    const t = new Sculpt().limb([0, 0, 0], [kx, kneeAt.y, kneeAt.z], 0.097, 0.07, sport ? SUIT : look.pants, MATT, 9);
    if (sport) t.slab([[0.06, 0.055], [0.33, -0.02], [0.35, -0.075], [0.06, -0.02]], 0.012, TRIM, MATT, 0.004, kx * 0.55 + 0.075 * k);
    leg.add(mesh(t.build()));
    knee.position.set(kx, kneeAt.y, kneeAt.z);
    const c = new Sculpt(), h = new Sculpt();
    const ankle = [ax, ankleAt.y, ankleAt.z] as const, along = (f: number) => [ax * f, ankleAt.y * f, ankleAt.z * f] as const;
    if (sport) {
      c.limb([0, 0, 0], ankle, 0.07, 0.056, SUIT, MATT, 9);
      c.ball([0.02 * k, 0.01, 0.03], [0.062, 0.075, 0.06], WHITE, SHINY, 1); // knee slider
      c.limb(along(0.5), ankle, 0.064, 0.06, WHITE, SHINY, 9); // boot
      h.box([0.09, 0.085, 0.27], [0, -0.055, 0.055], WHITE, SHINY).box([0.094, 0.03, 0.272], [0, -0.105, 0.055], SUIT, MATT);
    } else {
      c.limb([0, 0, 0], along(0.86), 0.073, 0.062, look.pants, MATT, 9);
      c.limb(along(0.8), ankle, 0.042, 0.038, look.skin, MATT, 7);
      h.box([0.08, 0.045, 0.23], [0, -0.045, 0.06], look.skin, MATT);
      h.box([0.092, 0.022, 0.265], [0, -0.078, 0.055], 0x2f6fd0, MATT).box([0.086, 0.02, 0.03], [0, -0.018, 0.1], 0x2f6fd0, MATT, 0.4); // selipar
    }
    knee.add(mesh(c.build()));
    const foot = new THREE.Group();
    foot.position.set(...ankle);
    foot.add(mesh(h.build()));
    knee.add(foot);
    feet.push(foot);
    leg.add(knee);
    rider.add(leg);
    legs.push(leg);
    knees.push(knee);
  }
  const torso = new THREE.Group();
  torso.position.copy(seat);
  rider.add(torso);
  const b = new Sculpt();
  const rings = [[0, -0.1, 0, 0.165, 0.125], [0, 0.03, -0.005, 0.17, 0.128], [0, 0.16, -0.01, 0.152, 0.112], [0, 0.32, -0.012, 0.182, 0.125], [0, 0.45, -0.01, 0.205, 0.118], [0, 0.51, 0, 0.15, 0.095], [0, 0.55, 0.01, 0.075, 0.068]] as const;
  if (sport) {
    b.loft(rings, (nx, nz, band) => (band > 2 && Math.abs(nx) > 0.75 ? TRIM : band === 2 && nz < 0.2 ? WHITE : SUIT), MATT, 14);
    b.slab([[-0.1, 0.5], [-0.17, 0.46], [-0.17, 0.33], [-0.1, 0.24]], 0.07, TRIM, SHINY, 0.02); // speed hump
  } else {
    // The jacket's open back shows the T-shirt.
    b.loft(rings, (nx, nz, band) => (band === 0 ? look.pants : nz < -0.35 && Math.abs(nx) < 0.93 ? look.shirt : JACKET), MATT, 14);
    b.box([0.27, 0.035, 0.1], [0, 0.005, -0.09], 0x3a2a1e); // belt
  }
  b.limb([0, 0.5, 0], [0, 0.62, 0.02], 0.058, 0.055, sport ? SUIT : look.skin, MATT, 8);
  torso.add(mesh(b.build()));
  const print = backPrint(sport);
  if (print) torso.add(print);
  for (const k of [1, -1]) {
    const upper = new THREE.Group(), fore = new THREE.Group();
    const sleeve = sport ? SUIT : JACKET;
    const u = new Sculpt().limb([0, 0, 0], [0, -UPPER, 0], 0.074, 0.055, sleeve, MATT, 8);
    if (sport) u.ball([0.012 * k, 0.012, 0], [0.078, 0.06, 0.078], TRIM, SHINY, 1);
    upper.add(mesh(u.build()));
    const w = new Sculpt().limb([0, 0, 0], [0, -FORE + 0.03, 0], 0.054, 0.043, sleeve, MATT, 8);
    // The hand, wrapped round the grip.
    w.ball([0, -FORE - 0.005, 0], [0.052, 0.05, 0.045], sport ? WHITE : look.skin, sport ? SHINY : MATT, 1);
    fore.add(mesh(w.build()));
    torso.add(upper, fore);
    arms.push({ upper, fore, shoulder: new THREE.Vector3(0.19 * k, 0.455, 0), grip: new THREE.Vector3(fit.grip[0] * k, fit.grip[1], fit.grip[2]) });
  }
  const head = new THREE.Group();
  head.position.set(0, 0.6, 0.015);
  torso.add(head);
  head.add(mesh(helmet(new Sculpt(), [0, 0.13, 0.02], look.helmet, look.skin, !sport, sport ? TRIM : 0x1f6fd1).build()));
  const kneeOut = Math.atan2(kneeAt.z, kneeAt.y) - (Math.atan2(ankleAt.z, ankleAt.y) + Math.PI * 2);
  return {
    root, lean, wheels: [front, rear], wheelR: parts.wheelR, fork, rider, torso, head, legs, knees, feet, arms, mat, spots: parts.spots,
    seat, flat: new THREE.Vector3(...fit.flat), kneeOut, forkAt: parts.forkAt.clone(), forkAxis: new THREE.Vector3(0, Math.cos(rake), -Math.sin(rake)),
  };
}

/** What's written on the rider's back (the side you see). */
function backPrint(sport: boolean): THREE.Mesh | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = sport ? '#b01626' : '#1a1c22';
  g.font = `italic 900 ${sport ? 78 : 66}px "Arial Narrow", Arial, sans-serif`;
  g.fillText(sport ? 'LAJU' : 'REMPIT', 128, sport ? 80 : 56);
  if (!sport) {
    g.font = 'italic 800 34px "Arial Narrow", Arial, sans-serif';
    g.fillText('TILL I DROP', 128, 112);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(sport ? 0.21 : 0.29, sport ? 0.13 : 0.18), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }));
  m.rotation.y = Math.PI;
  m.position.set(0, sport ? 0.23 : 0.32, sport ? -0.138 : -0.143);
  return m;
}

const smooth = (a: number, b: number, t: number) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };

/** The superman: chest down on the seat and tank, legs straight out behind and lifted a little. */
const SUPERMAN_PITCH = 1.44;
const SUPERMAN_HIP = Math.PI + 0.14;

const DOWN = new THREE.Vector3(0, -1, 0);
const T = new THREE.Vector3(), DIR = new THREE.Vector3(), N = new THREE.Vector3(), E = new THREE.Vector3(), Q = new THREE.Quaternion();

/** Bend an arm (shoulder and target in the torso's frame) so the hand's on the target, the elbow out and down. */
function reach(a: Arm, target: THREE.Vector3, side: number) {
  DIR.subVectors(target, a.shoulder);
  const d = Math.min(DIR.length(), (UPPER + FORE) * 0.998);
  DIR.normalize();
  const along = (UPPER * UPPER - FORE * FORE + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, UPPER * UPPER - along * along));
  N.set(side * 0.75, -0.6, -0.35).addScaledVector(DIR, -N.dot(DIR)).normalize();
  E.copy(a.shoulder).addScaledVector(DIR, along).addScaledVector(N, out);
  a.upper.position.copy(a.shoulder);
  a.upper.quaternion.setFromUnitVectors(DOWN, N.subVectors(E, a.shoulder).normalize());
  a.fore.position.copy(E);
  a.fore.quaternion.setFromUnitVectors(DOWN, N.copy(a.shoulder).addScaledVector(DIR, d).sub(E).normalize());
}

/**
 * Set the rider's pose: forward lean of the torso (rad), kick (−1 right .. +1 left, 0..1 out), head turn (rad),
 * and how far into the superman (0..1): the legs swing back off the pegs and straighten, the body goes flat.
 * `holding`: hands on the bars (not when they've come off).
 */
export function poseRider(r: BikeRig, torsoPitch: number, kickSide: number, kickOut: number, headYaw: number, superman = 0, holding = true) {
  const pitch = torsoPitch + (SUPERMAN_PITCH - torsoPitch) * smooth(0, 0.7, superman);
  const down = smooth(0, 0.8, superman);
  r.torso.position.lerpVectors(r.seat, r.flat, down);
  // Leaning away from a kick a little.
  r.torso.rotation.set(pitch, 0, kickSide * kickOut * 0.14);
  for (let i = 0; i < 2; i++) {
    const sx = i === 0 ? 1 : -1;
    const kicking = kickSide === sx ? kickOut : 0;
    // Kick: swing the knee out and straighten the leg. Superman: swing it back (down past the peg,
    // then up behind) and straighten the knee once it's clear of the bike.
    r.legs[i].rotation.set(-kicking * 0.12 + SUPERMAN_HIP * smooth(0, 1, superman), sx * (kicking * 1.12 - 0.1 * superman), 0);
    r.legs[i].position.set(0.1 * sx, r.torso.position.y - 0.02 * superman, r.torso.position.z);
    const straight = Math.max(kicking * 0.86, smooth(0.45, 1, superman));
    r.knees[i].rotation.x = r.kneeOut * straight;
    // Sole first at a door; toes pointing back in the superman.
    r.feet[i].rotation.x = kicking ? -0.35 * kicking : 1.15 * smooth(0.45, 1, superman);
  }
  // Still holding the bars, and still looking down the road.
  Q.copy(r.torso.quaternion).invert();
  for (let i = 0; i < 2; i++) {
    const a = r.arms[i], sx = i === 0 ? 1 : -1;
    if (holding) T.copy(a.grip).sub(r.forkAt).applyAxisAngle(r.forkAxis, r.fork.rotation.y).add(r.forkAt).sub(r.torso.position).applyQuaternion(Q);
    else T.set(sx * 0.45, 0.72, 0.22);
    reach(a, T, sx);
  }
  r.head.rotation.set(-pitch * (superman > 0 ? 0.88 : 0.92), headYaw, 0, 'YXZ');
}

/** A rider standing next to his parked bike under a flyover, in a raincoat. */
export function buildStandingRider(look: RiderLook, raincoat: number): THREE.Group {
  const g = new THREE.Group();
  const coat = riderMat(raincoat), pants = riderMat(look.pants), skin = riderMat(look.skin), helmet = riderMat(look.helmet);
  for (const sx of [1, -1]) g.add(boxPart(pants, 0.14, 0.8, 0.16, 0.11 * sx, 0.4, 0));
  g.add(
    boxPart(coat, 0.46, 0.7, 0.28, 0, 1.12, 0),
    boxPart(coat, 0.1, 0.55, 0.1, 0.28, 1.1, 0.04, -0.2),
    boxPart(coat, 0.1, 0.55, 0.1, -0.28, 1.1, 0.04, -0.2),
    boxPart(skin, 0.2, 0.22, 0.2, 0, 1.6, 0),
    boxPart(helmet, 0.29, 0.27, 0.31, 0, 1.73, -0.02),
  );
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return g;
}
