import { DS, UP } from '../route/route.ts';

// How fast you can go at each point of the road: limited by the bends ahead
// (the grip you have sideways, and braking in time for them) and a top speed.
// The rivals and the traffic each read their own.

/** The fastest speed (m/s) at each 2 m of the race road, for a sideways grip (m/s²), braking (m/s²) and a top speed. */
export function paceProfile(aLat: number, decel: number, vmax: number): Float32Array {
  const n = UP.n;
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // The tightest curvature nearby (a little conservative).
    let k = 0;
    for (let j = Math.max(0, i - 3); j <= Math.min(n - 1, i + 3); j++) k = Math.max(k, Math.abs(UP.k[j]));
    v[i] = Math.min(vmax, Math.sqrt(aLat / Math.max(k, 1e-5)));
  }
  // Brake in time for what's coming.
  for (let i = n - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] * v[i + 1] + 2 * decel * DS));
  return v;
}

export function paceAt(p: Float32Array, s: number) {
  const f = Math.max(0, Math.min(p.length - 1.001, s / DS));
  const i = Math.floor(f);
  return p[i] + (p[i + 1] - p[i]) * (f - i);
}

/** Average curvature over [s + a, s + b] (1/m, + = left). */
export function curvatureAhead(s: number, a: number, b: number) {
  const i0 = Math.max(0, Math.round((s + a) / DS)), i1 = Math.min(UP.n - 1, Math.round((s + b) / DS));
  let acc = 0;
  for (let i = i0; i <= i1; i++) acc += UP.k[i];
  return i1 >= i0 ? acc / (i1 - i0 + 1) : 0;
}
