import * as THREE from 'three';
import { CORNERS, GREEN_W, GRID, KERB_W, LINE_K, START_S, idealX, trackAt } from '../../route/route.ts';
import { CIRCUIT, PIT, SAMPLES, UP, at, groundAt, hash, onRoad } from './data.ts';
import { Builder, Chunks, type V3 } from './mesh.ts';
import { GRAVEL, RUNOFF_COLORS } from './ground.ts';
import { asphalt, paleNoise } from './textures.ts';
import { setGrain } from '../glow.ts';

// The track itself: asphalt with the rubber laid down along the racing line and streaks where they brake and
// drift, white edge lines, red and white kerbs, the green strips behind them, painted run-off and gravel traps,
// the start line, the grid and the pit lane. Wet, it all shines.

const ASPHALT = 0xffffff;
const WHITE = 0xecebe6, RED = 0xbe2a24, GREEN = 0x3f7d45;

/** How much rubber is down at each sample: the racing line, most where they brake and turn. */
function rubber() {
  return Float32Array.from({ length: SAMPLES }, (_, i) => {
    const k = Math.abs(LINE_K[i]);
    let ahead = k;
    for (let j = 1; j <= 45; j++) ahead = Math.max(ahead, Math.abs(LINE_K[(i + j) % SAMPLES]));
    const braking = Math.min(1, Math.max(0, (ahead - k) * 45));
    return 0.2 + 0.2 * braking + 0.16 * Math.min(1, k * 60);
  });
}

export function buildTrack() {
  const group = new THREE.Group();
  const c = CIRCUIT!;
  const uWet = { value: 0 };
  const chunks = () => new Chunks(220);
  const asphaltC = chunks(), paintC = chunks(), kerbC = chunks(), runoffC = chunks(), gravelC = chunks(), streakC = chunks();
  const rub = rubber();

  const edges = { left: 0, right: 0 };
  /** A strip between offsets from the edge of the track (side +1 left, -1 right) from sample i to the next. */
  const strip = (b: Builder, i: number, side: 1 | -1, d0: number, d1: number, color: number, y0: number, y1 = y0, uv = 0) => {
    const j = i + 1, w = side > 0 ? c.widthL : c.widthR;
    const s0 = i * UP.ds, s1 = j * UP.ds;
    const a = onRoad(s0, side * (at(w, i) + d0), y0), bb = onRoad(s1, side * (at(w, j) + d0), y0);
    const e = onRoad(s1, side * (at(w, j) + d1), y1), d = onRoad(s0, side * (at(w, i) + d1), y1);
    const t = (p: V3): [number, number] => [p[0] * uv, p[2] * uv];
    b.quad(a, bb, e, d, color, undefined, uv ? [t(a), t(bb), t(e), t(d)] : undefined);
  };
  const chunkAt = (chunk: Chunks, i: number) => chunk.at(UP.x[i % SAMPLES], UP.z[i % SAMPLES]);

  for (let i = 0; i < SAMPLES; i++) {
    const j = i + 1;
    // The asphalt, with how far each corner is from the racing line.
    const s0 = i * UP.ds, s1 = j * UP.ds;
    const r0 = -at(c.widthR, i), l0 = at(c.widthL, i), r1 = -at(c.widthR, j), l1 = at(c.widthL, j);
    const q: V3[] = [onRoad(s0, r0, 0.02), onRoad(s1, r1, 0.02), onRoad(s1, l1, 0.02), onRoad(s0, l0, 0.02)];
    const ex = [[r0 - at(c.ideal, i), rub[i]], [r1 - at(c.ideal, j), rub[j % SAMPLES]], [l1 - at(c.ideal, j), rub[j % SAMPLES]], [l0 - at(c.ideal, i), rub[i]]];
    const uv = q.map((p): [number, number] => [p[0] / 5, p[2] / 5]);
    chunkAt(asphaltC, i).quad(q[0], q[1], q[2], q[3], ASPHALT, undefined, uv as [[number, number], [number, number], [number, number], [number, number]], ex);

    for (const side of [1, -1] as const) {
      const data = side > 0 ? c.left : c.right;
      // The white edge line.
      strip(chunkAt(paintC, i), i, side, -0.3, -0.12, WHITE, 0.028);
      // Kerbs: red and white blocks, humped, and a face on the outside.
      const bits = c.kerbs[i];
      if (bits & (side > 0 ? 1 : 2)) {
        const col = i % 2 ? RED : WHITE, b = chunkAt(kerbC, i);
        strip(b, i, side, 0, 0.7, col, 0.025, 0.085);
        strip(b, i, side, 0.7, KERB_W, col, 0.085, 0.02);
        strip(b, i, side, KERB_W, KERB_W + 0.02, col, 0.02, -0.07);
      }
      if (bits & (side > 0 ? 4 : 8)) strip(chunkAt(paintC, i), i, side, KERB_W, KERB_W + GREEN_W, GREEN, 0.012);
      // Painted or plain asphalt run-off, then the gravel trap.
      const pv = at(data.paved, i);
      if (pv > 0.3) {
        const b = chunkAt(runoffC, i), col = RUNOFF_COLORS[at(data.col, i) & 7] ?? RUNOFF_COLORS[1];
        const pv1 = at(data.paved, i + 1);
        const w = side > 0 ? c.widthL : c.widthR;
        const a = onRoad(s0, side * (at(w, i) - 0.05), 0.004), bb = onRoad(s1, side * (at(w, j) - 0.05), 0.004);
        const e = onRoad(s1, side * (at(w, j) + pv1), -0.015), d = onRoad(s0, side * (at(w, i) + pv), -0.015);
        const t = (p: V3): [number, number] => [p[0] / 4, p[2] / 4];
        b.quad(a, bb, e, d, col, undefined, [t(a), t(bb), t(e), t(d)]);
      }
      if (at(data.g1, i) > 0) {
        const g0 = at(data.g0, i), g1 = at(data.g1, i);
        const n1 = at(data.g1, i + 1) > 0 ? i + 1 : i;
        const w = side > 0 ? c.widthL : c.widthR;
        const a = onRoad(s0, side * (at(w, i) + g0), -0.035), bb = onRoad(s1, side * (at(w, j) + at(data.g0, n1)), -0.035);
        const e = onRoad(s1, side * (at(w, j) + at(data.g1, n1)), -0.035), d = onRoad(s0, side * (at(w, i) + g1), -0.035);
        const t = (p: V3): [number, number] => [p[0] / 3, p[2] / 3];
        chunkAt(gravelC, i).quad(a, bb, e, d, GRAVEL, undefined, [t(a), t(bb), t(e), t(d)]);
      }
    }
  }

  // Tyre streaks: pairs of black arcs into and out of the corners.
  const streak = (s: number, len: number, x0: number, x1: number, gap = 0.75) => {
    const n = Math.ceil(len / 2);
    for (let m = 0; m < n; m++) {
      const t0 = m / n, t1 = (m + 1) / n;
      const b = streakC.at(...(([p]) => [p[0], p[2]] as [number, number])([onRoad(s + len * t0, 0)]));
      for (const side of [-gap, gap]) {
        const xa = idealX(s + len * t0) + x0 + (x1 - x0) * t0 + side, xb = idealX(s + len * t1) + x0 + (x1 - x0) * t1 + side;
        const ea = trackAt(s + len * t0, edges), eb = { ...ea };
        trackAt(s + len * t1, eb);
        const ca = Math.max(ea.right + 0.3, Math.min(ea.left - 0.3, xa)), cb = Math.max(eb.right + 0.3, Math.min(eb.left - 0.3, xb));
        b.quad(onRoad(s + len * t0, ca - 0.13, 0.03), onRoad(s + len * t1, cb - 0.13, 0.03), onRoad(s + len * t1, cb + 0.13, 0.03), onRoad(s + len * t0, ca + 0.13, 0.03), 0x161616);
      }
    }
  };
  for (const { n, s } of CORNERS) {
    for (let k = 0; k < 9; k++) {
      const a = hash(n, k), b = hash(n, k + 20), d = hash(n, k + 40);
      streak(s - 70 + a * 75, 12 + b * 30, (d - 0.5) * 3, (hash(n, k + 60) - 0.5) * 3.4);
    }
  }
  // Launches off the grid.
  for (let k = 0; k < 16; k += 1) {
    const s = START_S - GRID.first - k * GRID.step, x = k % 2 ? -GRID.x : GRID.x;
    streak(s - 0.5, 9 + hash(k, 5) * 8, x - idealX(s), x - idealX(s) + (hash(k, 6) - 0.5), 0.7);
  }

  // The start line: two rows of chequers, and the timing line after it.
  {
    const t = trackAt(START_S, edges), w = t.left - t.right, n = Math.round(w / 0.65), sq = w / n;
    const b = paintC.at(UP.x[0], UP.z[0]);
    for (let row = 0; row < 2; row++) {
      for (let m = 0; m < n; m++) {
        const x0 = t.right + m * sq, s = START_S - 0.65 * (2 - row);
        b.quad(onRoad(s, x0, 0.034), onRoad(s + 0.65, x0, 0.034), onRoad(s + 0.65, x0 + sq, 0.034), onRoad(s, x0 + sq, 0.034), (row + m) % 2 ? 0x141414 : WHITE);
      }
    }
  }
  // The grid's boxes: a bar across in front, a short leg back at each end.
  for (let k = 0; k < 16; k++) {
    const s = START_S - GRID.first - k * GRID.step + 2.5, x = k % 2 ? -GRID.x : GRID.x;
    const b = paintC.at(...(([p]) => [p[0], p[2]] as [number, number])([onRoad(s, x)]));
    const bar = (sa: number, sb: number, xa: number, xb: number) => b.quad(onRoad(sa, xa, 0.033), onRoad(sb, xa, 0.033), onRoad(sb, xb, 0.033), onRoad(sa, xb, 0.033), WHITE);
    bar(s, s + 0.18, x - 1.25, x + 1.25);
    bar(s - 0.9, s, x - 1.25, x - 1.07);
    bar(s - 0.9, s, x + 1.07, x + 1.25);
  }

  // The pit lane, behind the pit wall.
  for (let i = 0; i + 1 < PIT.length; i++) {
    const [x0, z0] = PIT[i], [x1, z1] = PIT[i + 1];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.1) continue;
    const lx = (z1 - z0) / len, lz = -(x1 - x0) / len;
    // Short steps, and two halves across, so the ground underneath never pokes through.
    const steps = Math.ceil(len / 2.5);
    for (let m = 0; m < steps; m++) {
      const a = m / steps, b2 = (m + 1) / steps;
      const at2 = (t: number, off: number, lift: number): V3 => {
        const x = x0 + (x1 - x0) * t + lx * off, z = z0 + (z1 - z0) * t + lz * off;
        return [x, groundAt(x, z) + lift, z];
      };
      const b = runoffC.at(x0, z0);
      const uv = (p: V3): [number, number] => [p[0] / 4, p[2] / 4];
      for (const [o0, o1] of [[-3.6, 0], [0, 3.6]]) {
        const q = [at2(a, o0, 0.05), at2(b2, o0, 0.05), at2(b2, o1, 0.05), at2(a, o1, 0.05)];
        b.quad(q[0], q[1], q[2], q[3], 0x5d5f62, undefined, [uv(q[0]), uv(q[1]), uv(q[2]), uv(q[3])]);
      }
      for (const side of [-3.5, 3.5]) paintC.at(x0, z0).quad(at2(a, side - 0.09, 0.065), at2(b2, side - 0.09, 0.065), at2(b2, side + 0.09, 0.065), at2(a, side + 0.09, 0.065), WHITE);
    }
  }

  // ---- materials
  const wettable: { m: THREE.MeshStandardMaterial; dry: number }[] = [];
  const std = (params: THREE.MeshStandardMaterialParameters) => {
    const m = new THREE.MeshStandardMaterial(params);
    wettable.push({ m, dry: m.roughness });
    return m;
  };
  const road = std({ map: asphalt(), roughness: 0.9, vertexColors: true });
  setGrain(road.map);
  road.onBeforeCompile = (sh) => {
    sh.uniforms.uWet = uWet;
    sh.vertexShader = 'attribute vec2 aRub;\nvarying vec2 vRub;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRub = aRub;');
    sh.fragmentShader = 'varying vec2 vRub;\nuniform float uWet;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      diffuseColor.rgb *= 1.0 - vRub.y * exp(-vRub.x * vRub.x / 2.4);
      diffuseColor.rgb *= 1.0 - 0.3 * uWet;`);
  };
  const offset = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 };
  asphaltC.build(group, road, { extra: ['aRub', 2] });
  runoffC.build(group, std({ map: paleNoise(34, 2, 7), vertexColors: true, roughness: 0.92 }), {});
  gravelC.build(group, new THREE.MeshStandardMaterial({ map: paleNoise(60, 3, 8), vertexColors: true, roughness: 1 }), {});
  paintC.build(group, std({ vertexColors: true, roughness: 0.75, ...offset }), {});
  kerbC.build(group, std({ map: paleNoise(20, 2, 3), vertexColors: true, roughness: 0.7 }), {});
  const streaks = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.3, depthWrite: false, ...offset });
  streakC.build(group, streaks, { receive: false, order: 1 });

  return {
    group,
    setWet(w: number) {
      uWet.value = w;
      for (const { m, dry } of wettable) m.roughness = dry + (0.16 - dry) * w;
      road.color.setScalar(1 - 0.12 * w);
    },
  };
}
