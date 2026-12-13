import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLASS_MAT, TRIM_MAT, TYRE_MAT, WHEEL_GEO, boxPart, lightMat, riderMat, type RiderLook } from './carMesh.ts';
import type { BikeId } from './vehicles.ts';

// Your bike and rider, with the joints the game moves: the whole thing leans,
// the front wheel steers, the rider goes superman (Space: lies flat on the bike
// with both legs stretched out straight behind), kicks out sideways (Q/E),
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
  /** Pivots at the hips: forward, and flat on the bike in the superman. */
  torso: THREE.Group;
  head: THREE.Group;
  /** Hip pivots: [left (+X), right]. Swing out sideways to kick, back for the superman. */
  legs: THREE.Group[];
  /** Knee pivots (same order): straighten the leg for the superman. */
  knees: THREE.Group[];
  /** Shoulder pivot: the arms keep reaching for the handlebar however far the torso goes down. */
  arms: THREE.Group;
  headLamp: THREE.MeshStandardMaterial;
  tailLamp: THREE.MeshStandardMaterial;
  /** Where the rider sits (for the crash: the rider is lifted off and thrown from here). */
  seat: THREE.Vector3;
}

const SEAT_H: Record<BikeId, number> = { kapcai: 0.8, bigbike: 0.84 };

export function buildBikeRig(id: BikeId, color: number, look: RiderLook): BikeRig {
  const root = new THREE.Group();
  const lean = new THREE.Group();
  root.add(lean);
  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.35 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.25, metalness: 0.9 });
  const headLamp = lightMat(0xdddddd, 0xfff4d0);
  const tailLamp = lightMat(0x7a0d0d, 0xff1a1a);
  const seatH = SEAT_H[id];
  const wheelR = id === 'bigbike' ? 0.33 : 0.3;
  const wb = id === 'bigbike' ? 0.72 : 0.66; // half wheelbase
  const tyreW = id === 'bigbike' ? 0.19 : 0.1;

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
    boxPart(headLamp, 0.18, 0.12, 0.04, 0, 0.88, 0.1),
  );
  lean.add(boxPart(tailLamp, 0.18, 0.08, 0.04, 0, 0.78, -wb - 0.26));

  // ---- the rider
  const skin = riderMat(look.skin), shirt = riderMat(look.shirt), pants = riderMat(look.pants), helmet = riderMat(look.helmet);
  // The kapcai rider wears his jacket back to front (against the wind), of course.
  const jacket = id === 'kapcai' ? riderMat(0x1d1f24) : id === 'bigbike' ? riderMat(0x202226) : shirt;
  const rider = new THREE.Group();
  lean.add(rider);
  const hipY = seatH + 0.08, hipZ = -0.24;
  const legs: THREE.Group[] = [], knees: THREE.Group[] = [];
  for (const sx of [1, -1]) {
    const leg = new THREE.Group();
    leg.position.set(0.13 * sx, hipY, hipZ);
    leg.add(boxPart(pants, 0.15, 0.15, 0.46, 0, -0.02, 0.2)); // thigh, forward
    const knee = new THREE.Group();
    knee.position.set(0.04 * sx, -0.02, 0.42);
    knee.add(
      boxPart(pants, 0.13, 0.44, 0.13, 0, -0.26, 0),        // shin, down to the peg
      boxPart(TRIM_MAT, 0.12, 0.08, 0.24, 0, -0.48, 0.06),  // selipar, naturally
    );
    leg.add(knee);
    rider.add(leg);
    legs.push(leg);
    knees.push(knee);
  }
  const torso = new THREE.Group();
  torso.position.set(0, hipY, hipZ);
  rider.add(torso);
  torso.add(boxPart(jacket, 0.4, 0.56, 0.25, 0, 0.28, 0));
  if (id === 'kapcai') torso.add(boxPart(shirt, 0.3, 0.2, 0.02, 0, 0.42, -0.135)); // the shirt shows at the back
  const SHOULDER_Y = 0.5;
  const arms = new THREE.Group();
  arms.position.set(0, SHOULDER_Y, 0);
  torso.add(arms);
  for (const sx of [1, -1]) {
    arms.add(
      boxPart(jacket, 0.11, 0.11, 0.42, 0.24 * sx, 0.44 - SHOULDER_Y, 0.2, 0.35),
      boxPart(skin, 0.09, 0.09, 0.32, 0.27 * sx, 0.34 - SHOULDER_Y, 0.5, 0.2),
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
  // Fewer draw calls: each moving part becomes one mesh (the colours go into the vertices); the lamps stay apart.
  mergeParts(root, new Set<THREE.Material>([headLamp, tailLamp]));
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return { root, lean, wheels, fork, rider, torso, head, legs, knees, arms, headLamp, tailLamp, seat: new THREE.Vector3(0, hipY, hipZ) };
}

const PART_MAT = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.55, metalness: 0.2 });
/** In every group, merge the plain meshes hanging directly off it into one vertex-coloured mesh (except `keep`). */
function mergeParts(g: THREE.Object3D, keep: Set<THREE.Material>) {
  for (const c of [...g.children]) if (!(c as THREE.Mesh).isMesh) mergeParts(c, keep);
  const meshes = g.children.filter((c) => (c as THREE.Mesh).isMesh && !keep.has((c as THREE.Mesh).material as THREE.Material)) as THREE.Mesh[];
  if (meshes.length < 2) return;
  const geos = meshes.map((m) => {
    m.updateMatrix();
    const geo = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(m.matrix);
    const col = new Float32Array(geo.attributes.position.count * 3);
    const c = ((m.material as THREE.MeshStandardMaterial).color ?? new THREE.Color(0xffffff));
    for (let i = 0; i < col.length; i += 3) { col[i] = c.r; col[i + 1] = c.g; col[i + 2] = c.b; }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') geo.deleteAttribute(k);
    return geo;
  });
  const merged = new THREE.Mesh(mergeGeometries(geos, false)!, PART_MAT);
  for (const m of meshes) m.removeFromParent();
  g.add(merged);
}

const smooth = (a: number, b: number, t: number) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); };

/** The superman: chest down on the seat and tank, legs straight out behind and lifted a little. */
const SUPERMAN_PITCH = 1.42;
const SUPERMAN_HIP = Math.PI + 0.18;

/**
 * Set the rider's pose: forward lean of the torso (rad), kick (−1 right .. +1 left, 0..1 out), head turn (rad),
 * and how far into the superman (0..1): the legs swing back off the pegs and straighten, the body goes flat.
 */
export function poseRider(r: BikeRig, torsoPitch: number, kickSide: number, kickOut: number, headYaw: number, superman = 0) {
  const pitch = torsoPitch + (SUPERMAN_PITCH - torsoPitch) * smooth(0, 0.7, superman);
  r.torso.rotation.x = pitch;
  // Lying down, the rider slides back a little and drops onto the seat.
  r.torso.position.z = r.seat.z - 0.12 * superman;
  r.torso.position.y = r.seat.y - 0.06 * superman;
  for (let i = 0; i < 2; i++) {
    const sx = i === 0 ? 1 : -1;
    const kicking = kickSide === sx ? kickOut : 0;
    // Kick: swing the leg out sideways. Superman: swing it back (down past the peg,
    // then up behind) and straighten the knee once it's clear of the bike.
    r.legs[i].rotation.set(-kicking * 0.5 + SUPERMAN_HIP * smooth(0, 1, superman), 0, sx * kicking * 1.25 + sx * 0.06 * superman);
    r.legs[i].position.z = r.seat.z - 0.12 * superman;
    r.legs[i].position.y = r.seat.y - 0.06 * superman;
    r.knees[i].rotation.x = -Math.PI / 2 * smooth(0.45, 1, superman);
  }
  // Still holding the bars, and still looking down the road.
  r.arms.rotation.x = -(pitch - torsoPitch) - 0.95 * smooth(0, 0.7, superman);
  r.head.rotation.set(-(pitch - torsoPitch) * 0.85, headYaw, 0, 'YXZ');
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
