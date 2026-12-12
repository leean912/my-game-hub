import * as THREE from 'three';
import { GLASS_MAT, TRIM_MAT, TYRE_MAT, WHEEL_GEO, boxPart, lightMat, riderMat, type RiderLook } from './carMesh.ts';
import type { BikeId } from './bikes.ts';

// Your bike and rider, with the joints the game moves: the whole thing leans,
// the front wheel steers, the rider tucks (Shift), kicks out sideways (Q/E),
// turns his head to shout, and comes off in a crash.
//
// Origin on the ground under the middle of the bike, nose toward +Z, +X = left.

export interface BikeRig {
  /** Position and heading. */
  root: THREE.Group;
  /** Rolls for the lean (pivot on the ground). */
  lean: THREE.Group;
  wheels: THREE.Group[];
  /** Front fork (turns a little with the steering). */
  fork: THREE.Group;
  rider: THREE.Group;
  /** Pivots at the hips: forward for the tuck. */
  torso: THREE.Group;
  head: THREE.Group;
  /** Hip pivots: [left (+X), right]. Swing out sideways to kick. */
  legs: THREE.Group[];
  headLamp: THREE.MeshStandardMaterial;
  tailLamp: THREE.MeshStandardMaterial;
  /** Where the rider sits (for the crash: the rider is lifted off and thrown from here). */
  seat: THREE.Vector3;
}

const SEAT_H: Record<BikeId, number> = { kapcai: 0.8, scooter: 0.76, bigbike: 0.84 };

export function buildBikeRig(id: BikeId, color: number, look: RiderLook): BikeRig {
  const root = new THREE.Group();
  const lean = new THREE.Group();
  root.add(lean);
  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.35 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.25, metalness: 0.9 });
  const headLamp = lightMat(0xdddddd, 0xfff4d0);
  const tailLamp = lightMat(0x7a0d0d, 0xff1a1a);
  const seatH = SEAT_H[id];
  const wheelR = id === 'scooter' ? 0.25 : id === 'bigbike' ? 0.33 : 0.3;
  const wb = id === 'bigbike' ? 0.72 : id === 'scooter' ? 0.64 : 0.66; // half wheelbase
  const tyreW = id === 'bigbike' ? 0.19 : id === 'scooter' ? 0.13 : 0.1;

  const fork = new THREE.Group();
  fork.position.set(0, 0, wb);
  lean.add(fork);
  const wheels: THREE.Group[] = [];
  for (const [parent, z] of [[fork, 0], [lean, -wb]] as const) {
    const pivot = new THREE.Group();
    pivot.position.set(0, wheelR, z);
    const tyre = new THREE.Mesh(WHEEL_GEO, TYRE_MAT);
    tyre.scale.set(tyreW, wheelR, wheelR);
    tyre.castShadow = true;
    const rim = new THREE.Mesh(WHEEL_GEO, chrome);
    rim.scale.set(tyreW + 0.01, wheelR * 0.55, wheelR * 0.55);
    pivot.add(tyre, rim);
    parent.add(pivot);
    wheels.push(pivot);
  }

  if (id === 'kapcai') {
    lean.add(
      boxPart(paint, 0.26, 0.22, 0.5, 0, 0.62, 0.32, -0.5),          // down tube under the fairing
      boxPart(paint, 0.4, 0.42, 0.24, 0, 0.9, wb - 0.08),            // front fairing / headlamp housing
      boxPart(paint, 0.3, 0.26, 0.72, 0, 0.72, -0.32),               // body under the seat
      boxPart(TRIM_MAT, 0.27, 0.09, 0.66, 0, seatH - 0.02, -0.3),    // seat
      boxPart(paint, 0.22, 0.1, 0.4, 0, 0.66, -wb - 0.04),           // rear fender
      boxPart(chrome, 0.08, 0.08, 0.7, -0.19, 0.38, -0.36, 0.12),    // the loud exhaust
      boxPart(TRIM_MAT, 0.12, 0.28, 0.42, 0, 0.42, -0.08),           // engine
    );
  } else if (id === 'scooter') {
    lean.add(
      boxPart(paint, 0.42, 0.62, 0.18, 0, 0.66, wb - 0.16, -0.18),   // front apron
      boxPart(paint, 0.4, 0.08, 0.56, 0, 0.34, 0.08),                // floorboard
      boxPart(paint, 0.44, 0.38, 0.74, 0, 0.56, -0.38),              // fat rear body
      boxPart(TRIM_MAT, 0.34, 0.1, 0.62, 0, seatH, -0.34),           // seat
      boxPart(chrome, 0.36, 0.2, 0.3, 0, 1.0, wb + 0.04),            // the shopping basket
      boxPart(TRIM_MAT, 0.1, 0.16, 0.5, -0.17, 0.3, -0.45),          // muffler
    );
  } else {
    lean.add(
      boxPart(paint, 0.46, 0.5, 0.42, 0, 0.84, wb - 0.08, -0.3),     // front fairing
      boxPart(GLASS_MAT, 0.32, 0.2, 0.04, 0, 1.17, wb - 0.24, -0.9), // screen
      boxPart(paint, 0.42, 0.3, 0.6, 0, 0.88, 0.1),                  // fat tank
      boxPart(paint, 0.36, 0.38, 0.62, 0, 0.56, 0.02),               // engine fairing
      boxPart(TRIM_MAT, 0.26, 0.09, 0.42, 0, seatH, -0.38),          // seat
      boxPart(paint, 0.24, 0.16, 0.5, 0, 0.88, -0.66, 0.25),         // tail
      boxPart(chrome, 0.16, 0.16, 0.5, -0.2, 0.52, -0.5, -0.25),     // can
    );
  }
  // Forks, handlebar, lamps (in the fork group so they turn with the steering).
  fork.add(
    boxPart(chrome, 0.05, 0.62, 0.05, 0.08, wheelR + 0.32, -0.05, -0.3),
    boxPart(chrome, 0.05, 0.62, 0.05, -0.08, wheelR + 0.32, -0.05, -0.3),
    boxPart(TRIM_MAT, id === 'bigbike' ? 0.62 : 0.7, 0.05, 0.05, 0, id === 'bigbike' ? 0.98 : 1.04, -0.2),
    boxPart(headLamp, 0.18, 0.12, 0.04, 0, id === 'scooter' ? 0.9 : 0.88, 0.1),
  );
  lean.add(boxPart(tailLamp, 0.18, 0.08, 0.04, 0, 0.78, -wb - 0.26));

  // ---- the rider
  const skin = riderMat(look.skin), shirt = riderMat(look.shirt), pants = riderMat(look.pants), helmet = riderMat(look.helmet);
  // The kapcai rider wears his jacket back to front (against the wind), of course.
  const jacket = id === 'kapcai' ? riderMat(0x1d1f24) : id === 'bigbike' ? riderMat(0x202226) : shirt;
  const rider = new THREE.Group();
  lean.add(rider);
  const hipY = seatH + 0.08, hipZ = -0.24;
  const legs: THREE.Group[] = [];
  for (const sx of [1, -1]) {
    const leg = new THREE.Group();
    leg.position.set(0.13 * sx, hipY, hipZ);
    leg.add(
      boxPart(pants, 0.15, 0.15, 0.46, 0, -0.02, 0.2),          // thigh, forward
      boxPart(pants, 0.13, 0.44, 0.13, 0.04 * sx, -0.28, 0.42), // shin, down to the peg
      boxPart(TRIM_MAT, 0.12, 0.08, 0.24, 0.04 * sx, -0.5, 0.48), // selipar, naturally
    );
    rider.add(leg);
    legs.push(leg);
  }
  const torso = new THREE.Group();
  torso.position.set(0, hipY, hipZ);
  rider.add(torso);
  torso.add(boxPart(jacket, 0.4, 0.56, 0.25, 0, 0.28, 0));
  if (id === 'kapcai') torso.add(boxPart(shirt, 0.3, 0.2, 0.02, 0, 0.42, -0.135)); // the shirt shows at the back
  for (const sx of [1, -1]) {
    torso.add(
      boxPart(jacket, 0.11, 0.11, 0.42, 0.24 * sx, 0.44, 0.2, 0.35),
      boxPart(skin, 0.09, 0.09, 0.32, 0.27 * sx, 0.34, 0.5, 0.2),
    );
  }
  const head = new THREE.Group();
  head.position.set(0, 0.62, 0.02);
  torso.add(head);
  head.add(
    boxPart(skin, 0.11, 0.12, 0.11, 0, -0.04, 0),
    boxPart(helmet, 0.3, 0.29, 0.32, 0, 0.13, 0.02),
    id === 'kapcai'
      ? boxPart(skin, 0.2, 0.12, 0.02, 0, 0.08, 0.18) // open-face helmet: you see the face
      : boxPart(GLASS_MAT, 0.24, 0.1, 0.02, 0, 0.12, 0.19),
  );
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return { root, lean, wheels, fork, rider, torso, head, legs, headLamp, tailLamp, seat: new THREE.Vector3(0, hipY, hipZ) };
}

/** Set the rider's pose: forward lean of the torso (rad), kick (−1 right .. +1 left, 0..1 out), head turn (rad). */
export function poseRider(r: BikeRig, torsoPitch: number, kickSide: number, kickOut: number, headYaw: number) {
  r.torso.rotation.x = torsoPitch;
  for (let i = 0; i < 2; i++) {
    const sx = i === 0 ? 1 : -1;
    const kicking = kickSide === sx ? kickOut : 0;
    // Swing the leg out sideways and straighten it.
    r.legs[i].rotation.set(-kicking * 0.5, 0, sx * kicking * 1.25);
  }
  r.head.rotation.y = headYaw;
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
