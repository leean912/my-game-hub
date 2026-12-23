import * as THREE from 'three';
import { MATT, SHINY, Sculpt, type V } from './sculpt.ts';
import { VehicleMaterial } from './vehicleGeo.ts';

// Low-poly people: the riders on the traffic's motorbikes, people standing about (sheltering
// under a flyover, working on the road), and the pieces of your own rider (bikeMesh.ts puts
// those together with joints). One mesh each, drawn with one shared material.

/** What a rider looks like (the same mix of people as on the five-foot ways). */
export interface RiderLook { skin: number; shirt: number; pants: number; helmet: number }

const RIDER_SKIN = [0xf1c9a5, 0xe8b98f, 0xd9a273, 0xc68a5e, 0xa8714a, 0x8a5a3a, 0x6b4428];
const RIDER_SHIRT = [0xd94848, 0x3a7bd5, 0xf2c14e, 0x2e8b57, 0xf5f5f5, 0x262626, 0xe07b39, 0x8e44ad, 0x16a085, 0x95a5a6, 0x1e3a5f, 0x7fb3d5];
const RIDER_PANTS = [0x1f2a44, 0x2b2b2b, 0x5a4a3a, 0x3d5a80, 0x7f7f7f, 0x0f3057];
const HELMETS = [0xf2f2f2, 0x161616, 0xb3202a, 0x1f4e9c, 0xf2c14e, 0x9aa0a6, 0x2e6b46];
const pickOf = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

export function randomRider(): RiderLook {
  return { skin: pickOf(RIDER_SKIN), shirt: pickOf(RIDER_SHIRT), pants: pickOf(RIDER_PANTS), helmet: pickOf(HELMETS) };
}

/** Shared by everyone (their colours are in the geometry). */
export const PEOPLE_MAT = new VehicleMaterial();

const SHOE = 0x26272b, VISOR = 0x151b22, SOLE = 0x15161a;

/** A helmet, its middle at (0, y, z). `open`: open-faced, the face showing; else a full-face one with a dark visor. */
export function helmet(s: Sculpt, at: V, color: number, skin: number, open: boolean, stripe?: number) {
  const [x, y, z] = at;
  if (open) {
    s.ball([x, y - 0.045, z + 0.015], [0.098, 0.125, 0.112], skin); // the face
    s.loft([[x, y - 0.08, z - 0.03, 0.143, 0.138], [x, y + 0.03, z - 0.012, 0.152, 0.158], [x, y + 0.11, z - 0.008, 0.125, 0.13], [x, y + 0.155, z - 0.01, 0.055, 0.06]], color, SHINY, 12);
    s.box([0.25, 0.018, 0.09], [x, y + 0.035, z + 0.165], color, SHINY, 0.25); // peak
    // The front of the shell is cut away over the face: a dark opening with the face in it.
    s.box([0.2, 0.105, 0.03], [x, y - 0.03, z + 0.128], skin);
    s.box([0.205, 0.03, 0.02], [x, y - 0.002, z + 0.137], VISOR, SHINY); // shades
    s.box([0.22, 0.025, 0.03], [x, y - 0.115, z + 0.06], SHOE); // chin strap
  } else {
    s.loft([[x, y - 0.135, z + 0.03, 0.098, 0.115], [x, y - 0.06, z + 0.022, 0.135, 0.165], [x, y + 0.03, z, 0.148, 0.165], [x, y + 0.11, z - 0.012, 0.118, 0.135], [x, y + 0.155, z - 0.015, 0.05, 0.06]], color, SHINY, 12);
    // Visor, wrapped round the front, and the vents.
    s.loft([[x, y - 0.045, z + 0.036, 0.122, 0.16], [x, y + 0.035, z + 0.02, 0.132, 0.16], [x, y + 0.062, z + 0.014, 0.12, 0.148]], VISOR, SHINY, 12);
    s.box([0.07, 0.022, 0.02], [x, y - 0.095, z + 0.172], VISOR, SHINY);
    if (stripe !== undefined) s.box([0.055, 0.02, 0.22], [x, y + 0.142, z - 0.02], stripe, SHINY, -0.06);
  }
  return s;
}

/** Where the rider sits on each traffic bike, from where they'd sit on a kapcai with its seat at 0.8 m. */
const RIDER_AT: Record<string, V> = { bike: [0, -0.08, -0.15], scooter: [0, -0.06, -0.12] };

/** A rider on one of the traffic's motorbikes (`key`: which): leaning forward, hands on the bars. */
export function riderGeo(look: RiderLook, key: string, model: boolean): THREE.BufferGeometry {
  const s = new Sculpt();
  for (const k of [1, -1]) {
    s.limb([0.1 * k, 0.93, -0.27], [0.165 * k, 0.94, 0.16], 0.092, 0.072, look.pants); // thigh
    s.limb([0.165 * k, 0.92, 0.17], [0.17 * k, 0.5, 0.2], 0.07, 0.05, look.pants); // shin
    s.box([0.095, 0.075, 0.25], [0.17 * k, 0.42, 0.25], SHOE, MATT, 0.06); // shoe on the footrest
    s.limb([0.2 * k, 1.45, -0.1], [0.29 * k, 1.2, 0.1], 0.066, 0.052, look.shirt); // upper arm
    s.limb([0.29 * k, 1.19, 0.11], [0.31 * k, 1.09, 0.41], 0.048, 0.036, look.skin); // forearm
    s.ball([0.31 * k, 1.09, 0.45], [0.045, 0.04, 0.055], look.skin, MATT, 0); // hand on the grip
  }
  // Torso, leaning forward from the hips.
  s.loft([[0, 0.9, -0.31, 0.165, 0.125], [0, 1.06, -0.28, 0.15, 0.11], [0, 1.28, -0.2, 0.18, 0.12], [0, 1.44, -0.12, 0.2, 0.115], [0, 1.52, -0.09, 0.1, 0.075]], look.shirt);
  s.limb([0, 1.5, -0.09], [0, 1.6, -0.06], 0.055, 0.052, look.skin); // neck
  helmet(s, [0, 1.735, -0.04], look.helmet, look.skin, true);
  const g = s.build();
  const at = model ? RIDER_AT[key] : null;
  return at ? g.translate(at[0], at[1], at[2]) : g;
}

/** Someone standing: hands at their sides or on their hips. `coat`: raincoat or hi-vis vest colour. `hat`: a hard hat. */
export function buildStanding(look: RiderLook, coat: number, hat?: number): THREE.Mesh {
  const s = new Sculpt();
  const akimbo = Math.random() < 0.35;
  for (const k of [1, -1]) {
    s.limb([0.085 * k, 0.84, 0], [0.11 * k, 0.47, 0.015], 0.08, 0.063, look.pants);
    s.limb([0.11 * k, 0.47, 0.015], [0.115 * k, 0.1, -0.01], 0.062, 0.046, look.pants);
    s.box([0.09, 0.075, 0.25], [0.12 * k, 0.038, 0.045], SOLE);
    const hand: V = akimbo ? [0.2 * k, 0.98, 0.07] : [0.27 * k, 0.86, 0.07];
    const elbow: V = akimbo ? [0.38 * k, 1.12, -0.06] : [0.265 * k, 1.12, -0.02];
    s.limb([0.2 * k, 1.38, 0], elbow, 0.066, 0.052, coat);
    s.limb(elbow, hand, 0.05, 0.036, hat === undefined ? coat : look.skin);
    s.ball(hand, [0.042, 0.055, 0.042], look.skin, MATT, 0);
  }
  s.loft([[0, 0.74, 0, 0.195, 0.135], [0, 0.84, 0, 0.178, 0.127], [0, 1.0, 0, 0.155, 0.11], [0, 1.24, 0.005, 0.19, 0.125], [0, 1.4, 0, 0.2, 0.11], [0, 1.47, 0, 0.09, 0.07]], coat);
  s.limb([0, 1.44, 0], [0, 1.54, 0.01], 0.054, 0.052, look.skin);
  if (hat === undefined) helmet(s, [0, 1.67, 0.01], look.helmet, look.skin, true);
  else {
    s.ball([0, 1.63, 0.015], [0.1, 0.13, 0.112], look.skin);
    s.loft([[0, 1.665, 0.015, 0.16, 0.175], [0, 1.68, 0.01, 0.13, 0.14], [0, 1.76, 0, 0.1, 0.112], [0, 1.79, 0, 0.045, 0.05]], hat, SHINY, 12);
    // Reflective bands across the vest.
    s.loft([[0, 1.1, 0.002, 0.172, 0.122], [0, 1.15, 0.003, 0.182, 0.126]], 0xe8ecd8, SHINY);
  }
  const m = new THREE.Mesh(s.build(), PEOPLE_MAT);
  m.castShadow = true;
  return m;
}
