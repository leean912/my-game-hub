import * as THREE from 'three';
import {
  EXITS, concreteMedian, edgeAt, frameAt, hash01, plazaAt, sceneryAt, worldAt, type Scenery,
} from '../route/route.ts';
import { mat, newBuf, pixelTexture, ribbon, tileNoise, toGeo } from './roadKit.ts';
import { RNR_S, streetLight } from './streetLights.ts';

// The land on both sides: a grid of ground that starts level with the verge and rolls away into
// hills (or cuttings, red where the road was dug through), coloured by what grows there, with the
// concrete storm drain along the foot of the slopes.

export function vnoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const h = (i: number, j: number) => hash01(i * 57.31 + j * 131.7 + 0.5) * 2 - 1;
  const a = h(xi, yi) + (h(xi + 1, yi) - h(xi, yi)) * u;
  const b = h(xi, yi + 1) + (h(xi + 1, yi + 1) - h(xi, yi + 1)) * u;
  return a + (b - a) * v;
}
const fbm = (x: number, y: number) => vnoise(x, y) * 0.65 + vnoise(x * 2.3 + 7, y * 2.3 + 3) * 0.35;
const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

const AMP: Record<Scenery, number> = { hills: 26, palm: 9, town: 3, industry: 2.5, city: 2.5 };
/** Hill amplitude, smoothed across zone changes. */
function ampAt(s: number) {
  let a = 0;
  for (let k = -2; k <= 2; k++) a += AMP[sceneryAt(s + k * 70)];
  return a / 5;
}

/** How levelled the land beside the road is here, 0..1: at the interchanges (for the slip roads) and the R&R. `side`: +1 ours. */
export function levelAt(s: number, side: number) {
  let l = 0;
  for (const e of EXITS) l = Math.max(l, smooth(-260, -185, s - e.s) * (1 - smooth(265, 340, s - e.s)));
  if (side < 0) l = Math.max(l, smooth(-170, -115, s - RNR_S) * (1 - smooth(115, 170, s - RNR_S)));
  return l;
}

const F = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
const P = { x: 0, y: 0, z: 0 };
/** Height of the land at s, x (beside the road it's level with the verge, then it rolls into hills or cuttings). */
export function terrainY(s: number, x: number) {
  const road = frameAt(s, F).y;
  const d = Math.abs(x) - edgeAt(s);
  if (d < 3) return road - 0.14;
  const amp = ampAt(s);
  const ramp = amp > 15 ? 24 : 45;
  const st = smooth(0, 1, (d - 3) / ramp) * (1 - levelAt(s, x) * (1 - smooth(75, 125, d)));
  const side = x > 0 ? 0 : 53.1;
  const n = fbm(s * 0.006 + side, Math.abs(x) * 0.012 + side);
  // A ridge further back, and down behind it, so the land doesn't end in a cliff on the horizon.
  const far = smooth(120, 215, d) * (0.75 + 0.5 * vnoise(s * 0.004 + side, 9.5)), end = smooth(215, 300, d);
  return road - 0.14 + (st * amp * (n + 0.4) + far * amp * 0.85) * (1 - end) - end * 6;
}

/** What could be in the way of planting or building at s, `d` metres off the edge of the road (`side`: +1 ours): a slip road, a flyover's bank, the R&R. */
export function taken(s: number, side: number, d: number, flyovers: number[]) {
  for (const e of EXITS) {
    const t = s - e.s;
    if (t > -185 && t < 20 && d < rampOut((t + 170) / 180) + 7 && d > rampOut((t + 170) / 180) - 4) return true;
    if (t > 80 && t < 265 && d < rampOut((250 - t) / 160) + 7 && d > rampOut((250 - t) / 160) - 4) return true;
  }
  if (d < 140) for (const f of flyovers) if (Math.abs(s - f) < 13) return true;
  return side < 0 && Math.abs(s - RNR_S) < 112 && d > 2 && d < 100;
}
/** How far a slip road has swung out from the edge of the road, t = 0..1 along it. */
export const rampOut = (t: number) => (t <= 0 ? 0 : Math.min(1, t) ** 2 * 34);

const C = new THREE.Color(), C2 = new THREE.Color();

/** Grass, soil and leaf litter, in greys: the colour comes from the ground's corners. */
const n1 = tileNoise(5, 5, 1), n2 = tileNoise(17, 17, 2), n3 = tileNoise(64, 64, 3);
export const GROUND = mat(0xffffff, { vertexColors: true, roughness: 1 });
/** Paint the ground's texture (in a browser). */
export function initLand() {
  GROUND.map ??= pixelTexture(256, 256, (u, v) => {
    const a = n1(u, v), l = 214 + a * 20 + n2(u, v) * 18 + n3(u, v) * 26 + (Math.random() - 0.5) * 34;
    return [l + a * 8, l, l - 12 - a * 10];
  });
}

const OFFS = [300, 250, 200, 130, 85, 55, 34, 20, 10, 3, 0.4];
const GROW: Record<Scenery, [number, number]> = { palm: [0x4f6b2b, 0x6f7f38], town: [0x6f8c46, 0x8c9258], city: [0x6c8a48, 0x86906a], industry: [0x7d8a55, 0x9a9270], hills: [0x3f6f2a, 0x5b7f34] };

export function groundGeo(s0: number, s1: number) {
  const cols: number[] = [];
  for (const o of OFFS) cols.push(-o);
  cols.push(0);
  for (let k = OFFS.length - 1; k >= 0; k--) cols.push(OFFS[k]);
  const rows = Math.ceil((s1 - s0) / 5);
  const b = newBuf(true, true);
  for (let r = 0; r <= rows; r++) {
    const s = s0 + ((s1 - s0) * r) / rows;
    const edge = edgeAt(s), road = frameAt(s, F).y, scen = sceneryAt(s);
    for (const co of cols) {
      const x = co === 0 ? 0 : Math.sign(co) * (edge + Math.abs(co));
      const y = co === 0 ? road - 0.08 : terrainY(s, x);
      worldAt(s, x, P);
      b.pos.push(P.x, y, P.z);
      b.at.push(s, x, y - road);
      b.uv!.push(x / 9, s / 9);
      // Colour: mown verge, then whatever grows here, in patches; red laterite where the road cuts through a hill.
      const d = Math.abs(x) - edge, n = hash01(Math.round(s / 5) * 13 + Math.round(x / 7) * 7);
      if (co === 0) C.setHex(concreteMedian(s) ? 0x6b6963 : 0x6f9a40);
      else if (d < 1) C.setHex(0x8d9359);
      else if (d < 4) C.setHex(0x7a9c45);
      else {
        C.setHex(GROW[scen][0]).lerp(C2.setHex(GROW[scen][1]), 0.5 + 0.5 * vnoise(s * 0.03 + 3, x * 0.04));
        const cut = y - road - 2.2;
        if (cut > 0 && d < 45) C.lerp(C2.setHex(n > 0.5 ? 0xb4613a : 0xa5583a), Math.min(1, cut / 5) * (0.55 + n * 0.45));
      }
      C.multiplyScalar(0.9 + n * 0.2);
      b.col!.push(C.r, C.g, C.b);
    }
  }
  const nc = cols.length;
  for (let r = 0; r < rows; r++) {
    for (let j = 0; j < nc - 1; j++) {
      const a = r * nc + j, bb = a + 1, cc = a + nc, d = cc + 1;
      b.idx.push(a, cc, bb, bb, cc, d);
    }
  }
  // The storm drain, out of town.
  for (const side of [1, -1]) {
    let from = -1;
    for (let s = s0; s <= s1 + 0.1; s += 5) {
      const ok = s < s1 && plazaAt(s) < 0.01 && levelAt(s, side) < 0.02 && ['hills', 'palm'].includes(sceneryAt(s));
      if (ok && from < 0) from = s;
      if (ok || from < 0) continue;
      if (s > from) {
        for (const [a, z, c] of [[3.2, 3.42, 0xc4c0b4], [3.42, 3.95, 0x3a3a34], [3.95, 4.17, 0xc4c0b4]]) {
          C.setHex(c);
          const tone = [C.r, C.g, C.b], at = (d: number) => (t: number) => side * (edgeAt(t) + d), y = () => -0.1;
          const [p, q] = side > 0 ? [a, z] : [z, a];
          ribbon(b, from, s, 5, at(p), at(q), y, y, (t, x) => [x / 9, t / 9], () => tone);
        }
      }
      from = -1;
    }
  }
  return toGeo(b, (s, x, y, nx, ny) => streetLight(s, x, y, nx, ny));
}
