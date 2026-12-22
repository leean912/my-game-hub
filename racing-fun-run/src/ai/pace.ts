import { DS, LOOP, UP } from '../route/route.ts';

// How fast you can go at each point of the road: limited by the bends ahead
// (the grip you have sideways, and braking in time for them) and a top speed.
// The rivals and the traffic each read their own.

/** A sample index wrapped round a loop (whose arrays end with the first sample again), or held at the ends. */
const at = (i: number) => {
  const m = UP.n - 1;
  return LOOP ? ((i % m) + m) % m : Math.max(0, Math.min(m, i));
};

/**
 * The fastest speed (m/s) at each 2 m of the race road, for a sideways grip (m/s²), braking (m/s²) and a top speed.
 * `curve` is how much the way bends at each sample: the road's curvature, or a racing line's.
 */
export function paceProfile(aLat: number, decel: number, vmax: number, curve: Float64Array = UP.k): Float32Array {
  const n = UP.n;
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // The tightest curvature nearby (a little conservative).
    let k = 0;
    for (let j = i - 3; j <= i + 3; j++) k = Math.max(k, Math.abs(curve[at(j)]));
    v[i] = Math.min(vmax, Math.sqrt(aLat / Math.max(k, 1e-5)));
  }
  // Brake in time for what's coming (round a loop, twice round: the braking for turn 1 starts on the straight before).
  for (let i = LOOP ? 2 * (n - 1) : n - 2; i >= 0; i--) {
    const a = at(i), b = at(i + 1);
    v[a] = Math.min(v[a], Math.sqrt(v[b] * v[b] + 2 * decel * DS));
  }
  if (LOOP) v[n - 1] = v[0];
  return v;
}

export function paceAt(p: Float32Array, s: number) {
  const m = p.length - 1;
  const f = LOOP ? ((s / DS) % m + m) % m : Math.max(0, Math.min(p.length - 1.001, s / DS));
  const i = Math.floor(f);
  return p[i] + (p[i + 1] - p[i]) * (f - i);
}

/** Average curvature over [s + a, s + b] (1/m, + = left). */
export function curvatureAhead(s: number, a: number, b: number) {
  let i0 = Math.round((s + a) / DS), i1 = Math.round((s + b) / DS);
  if (!LOOP) { i0 = Math.max(0, i0); i1 = Math.min(UP.n - 1, i1); }
  let acc = 0;
  for (let i = i0; i <= i1; i++) acc += UP.k[at(i)];
  return i1 >= i0 ? acc / (i1 - i0 + 1) : 0;
}
