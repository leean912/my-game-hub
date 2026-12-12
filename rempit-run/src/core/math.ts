// Small math helpers shared by gameplay code (no Three.js dependency).
//
// Conventions used across the project:
//   +X = east, +Z = south, +Y = up. Units are metres and seconds.
//   A "heading" h is a yaw angle where the forward vector is (sin h, 0, cos h),
//   so h = 0 faces south (+Z) and h = PI faces north (-Z).

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Frame-rate independent smoothing toward a target. */
export const damp = (a: number, b: number, lambda: number, dt: number) =>
  lerp(a, b, 1 - Math.exp(-lambda * dt));

export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapAngle(b - a) * t;
}

export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const randInt = (a: number, b: number) => Math.floor(rand(a, b + 1));
export const chance = (p: number) => Math.random() < p;

export function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export interface Quat { x: number; y: number; z: number; w: number }

/** Heading (yaw) of a quaternion, using the forward = +Z convention. */
export function headingFromQuat(q: Quat): number {
  const fx = 2 * (q.x * q.z + q.w * q.y);
  const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
  return Math.atan2(fx, fz);
}

export function quatFromHeading(h: number): Quat {
  return { x: 0, y: Math.sin(h / 2), z: 0, w: Math.cos(h / 2) };
}

/** World-space forward of a quaternion (+Z local axis). */
export function forwardFromQuat(q: Quat): { x: number; y: number; z: number } {
  return {
    x: 2 * (q.x * q.z + q.w * q.y),
    y: 2 * (q.y * q.z - q.w * q.x),
    z: 1 - 2 * (q.x * q.x + q.y * q.y),
  };
}

/** World-space up of a quaternion (+Y local axis). */
export function upFromQuat(q: Quat): { x: number; y: number; z: number } {
  return {
    x: 2 * (q.x * q.y - q.w * q.z),
    y: 1 - 2 * (q.x * q.x + q.z * q.z),
    z: 2 * (q.y * q.z + q.w * q.x),
  };
}

export const dist2 = (ax: number, az: number, bx: number, bz: number) =>
  Math.hypot(bx - ax, bz - az);
