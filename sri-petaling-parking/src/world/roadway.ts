import * as THREE from 'three';
import { Mesher } from './facadeKit.ts';
import { BOUNDS, bayDims, frameAt, KERB_H, MAP, polylineLength, type MapSegment, type V2 } from './mapData.ts';
import { groundMaterial, of } from './surface.ts';

// The ground you drive and walk on: the grass everything lies on, the streets (oil down the
// middle of the lanes, trenches dug up and filled in again, manhole covers), the parking
// bays, the paint on the road, and the pavements in front of the shops. The rest of the
// land (verges, car parks, kerbs) is landscape.ts's.
//
// It's all level, in layers a few millimetres apart; groundMaterial() keeps them in order.

/** What the ground is made of: landscape.ts lays the same. */
export const GRASS = of('grass', '#748552');
export const ASPHALT = of('asphalt', '#696865');
const BACK_LANE = of('asphalt', '#5f5e5a');
const BAY = of('asphalt', '#6e6d69');
const BARE = of('dirt', '#a39d90');
const PAVEMENT = of('paving', '#b9b1a4');
const KERB = of('plaster', '#bdb8ae');
const WHITE = of('line', '#ecebe4');

/** Heights of the layers above the ground (m). */
const LANE_Y = 0.01, BAY_Y = 0.012, MARK_Y = 0.025;

function seeded(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Where a road's lanes have their middles, across it (+ is left of the way it runs). */
function laneMiddles(s: MapSegment) {
  const n = s.oneway ? Math.max(1, Math.round(s.width / 3.4)) : 2 * Math.max(1, Math.round(s.width / 6.8));
  return Array.from({ length: n }, (_, i) => -s.width / 2 + ((i + 0.5) * s.width) / n);
}

/**
 * A strip of road along a line. `oil`: where across it cars have dripped (the middles of its
 * lanes), but not within `ends` metres of its two ends, where other roads join it.
 */
function ribbon(m: Mesher, pts: V2[], w: number, y: number, color: string, oil: number[] = [], ends: [number, number] = [0, 0], seed = 1) {
  const rnd = seeded(seed), L = polylineLength(pts);
  // Points along it: every bend, and at least every 9 m. Sideways goes halfway between the two pieces that meet in a bend.
  const at: { x: number; z: number; nx: number; nz: number; s: number }[] = [];
  let s = 0;
  const way = (k: number) => { const a = pts[k], b = pts[k + 1], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return { tx: (b[0] - a[0]) / l, tz: (b[1] - a[1]) / l, l }; };
  for (let k = 0; k + 1 < pts.length; k++) {
    const t = way(k), before = k ? way(k - 1) : t;
    if (t.l < 0.02) continue;
    const bx = t.tx + before.tx, bz = t.tz + before.tz, b = Math.hypot(bx, bz), cos = b / 2;
    if (cos > 0.75) at.push({ x: pts[k][0], z: pts[k][1], nx: bz / b / cos, nz: -bx / b / cos, s });
    else {
      // A sharp corner: finish one strip, round it off, start the next.
      at.push({ x: pts[k][0], z: pts[k][1], nx: before.tz, nz: -before.tx, s }, { x: pts[k][0], z: pts[k][1], nx: t.tz, nz: -t.tx, s });
      m.disc(pts[k][0], pts[k][1], w / 2, y, color, 12);
    }
    const n = Math.ceil(t.l / 9);
    for (let i = 1; i < n; i++) at.push({ x: pts[k][0] + (t.tx * t.l * i) / n, z: pts[k][1] + (t.tz * t.l * i) / n, nx: t.tz, nz: -t.tx, s: s + (t.l * i) / n });
    s += t.l;
  }
  const last = way(pts.length - 2), end = pts[pts.length - 1];
  at.push({ x: end[0], z: end[1], nx: last.tz, nz: -last.tx, s });
  const across: [number, number][] = [[-w / 2, 0], ...oil.flatMap((o): [number, number][] => [[o - 0.8, 0], [o, 1], [o + 0.8, 0]]), [w / 2, 0]];
  const dirt = at.map((p) => (oil.length && p.s > ends[0] && p.s < L - ends[1] ? 0.3 + rnd() * 0.35 : 0));
  for (let i = 0; i + 1 < at.length; i++) {
    const p = at[i], q = at[i + 1];
    for (let k = 0; k + 1 < across.length; k++) {
      const [o, a] = across[k], [r, b] = across[k + 1];
      if (r - o < 0.01) continue;
      const P = (c: typeof p, off: number): [number, number, number] => [c.x + c.nx * off, y, c.z + c.nz * off];
      const A = P(p, o), B = P(q, o), C = P(q, r), D = P(p, r);
      m.tri(A, B, C, color, undefined, undefined, undefined, [a * dirt[i], a * dirt[i + 1], b * dirt[i + 1]]);
      m.tri(A, C, D, color, undefined, undefined, undefined, [a * dirt[i], b * dirt[i + 1], b * dirt[i]]);
    }
  }
}

/** A straight painted line from a to b, `w` wide. */
function line(m: Mesher, a: V2, b: V2, w: number, color: string) {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
  if (l < 1e-3) return;
  const nx = (dz / l) * (w / 2), nz = (-dx / l) * (w / 2);
  m.ground([[a[0] + nx, a[1] + nz, b[0] + nx, b[1] + nz, b[0] - nx, b[1] - nz, a[0] - nx, a[1] - nz]], MARK_Y, color, Math.atan2(dz, dx));
}

/** A one-way arrow, as (across, along) points. */
const ARROW: V2[] = [[-0.2, -1.6], [0.2, -1.6], [0.2, 0.3], [0.6, 0.3], [0, 1.6], [-0.6, 0.3], [-0.2, 0.3]];

/** Where the road has been dug up and filled in again, and what's under a cover in it. */
function repairs(m: Mesher, s: MapSegment) {
  const rnd = seeded(900 + s.id), L = polylineLength(s.pts), a = MAP.nodes[s.a].r + 3, b = L - MAP.nodes[s.b].r - 3;
  const patch = (from: number, long: number, o: number, wide: number, color: string) => {
    const p = frameAt(s.pts, from), q = frameAt(s.pts, from + long);
    if (from + long > b || p.tx * q.tx + p.tz * q.tz < 0.9995) return;
    const at = (f: typeof p, off: number) => [f.x + f.tz * off, f.z - f.tx * off];
    m.ground([[...at(p, o - wide / 2), ...at(q, o - wide / 2), ...at(q, o + wide / 2), ...at(p, o + wide / 2)]], BAY_Y - 0.001, color, Math.atan2(p.tz, p.tx));
  };
  const room = s.width / 2 - 0.6;
  for (let at = a + rnd() * 30; at < b - 8; at += 26 + rnd() * 50) {
    const tone = of('asphalt', ['#565553', '#5d5c5a', '#75746f', '#7a7870'][Math.floor(rnd() * 4)]), kind = rnd();
    if (kind < 0.45) patch(at, 8 + rnd() * 18, (rnd() * 2 - 1) * room * 0.8, 0.7 + rnd() * 0.5, tone);
    else if (kind < 0.75) patch(at, 1.6 + rnd() * 3, (rnd() * 2 - 1) * room * 0.6, 1.4 + rnd() * 1.2, tone);
    else patch(at, 0.8 + rnd() * 0.5, 0, s.width - 0.2, tone);
  }
  for (let at = a + 6 + rnd() * 40; at < b; at += 40 + rnd() * 50) {
    const f = frameAt(s.pts, at), o = (rnd() < 0.5 ? 1 : -1) * room * 0.55, x = f.x + f.tz * o, z = f.z - f.tx * o;
    m.disc(x, z, 0.4, BAY_Y, of('plaster', '#7d7b76'), 16);
    m.disc(x, z, 0.32, BAY_Y + 0.004, of('metal', '#3b3c3d'), 16);
  }
}

/** Build it into `group`. `onGrass`: whether the town stands on grass (there's land cover to come on top) or on bare ground. */
export function buildRoadway(group: THREE.Group, onGrass: boolean) {
  const earth = new Mesher(), roads = new Mesher(), bays = new Mesher(), marks = new Mesher(), walks = new Mesher();

  // Grass as a frame round the town rather than one huge sheet under it: big triangles that
  // nearly touch flicker through each other on some graphics cards.
  const cb = MAP.ctxBounds, G = 1500;
  const field = (x0: number, z0: number, x1: number, z1: number, y: number, color: string) => earth.ground([[x0, z0, x1, z0, x1, z1, x0, z1]], y, color);
  field(-G, -G, G, cb.z0, -0.02, GRASS);
  field(-G, cb.z1, G, G, -0.02, GRASS);
  field(-G, cb.z0, cb.x0, cb.z1, -0.02, GRASS);
  field(cb.x1, cb.z0, G, cb.z1, -0.02, GRASS);
  field(cb.x0, cb.z0, cb.x1, cb.z1, 0, onGrass ? GRASS : BARE);

  // The streets, those round the play area too.
  for (const r of MAP.ctxRoads) {
    if (r.pts.every((p) => p[0] > BOUNDS.x0 && p[0] < BOUNDS.x1 && p[1] > BOUNDS.z0 && p[1] < BOUNDS.z1)) continue;
    ribbon(roads, r.pts, r.width, LANE_Y - 0.002, r.type === 'service' ? BACK_LANE : ASPHALT);
  }
  for (const s of MAP.segments) {
    if (!s.ai) { ribbon(roads, s.pts, s.width, LANE_Y - 0.001, BACK_LANE, [0], [4, 4], s.id); continue; }
    const ends: [number, number] = [MAP.nodes[s.a].r + 1, MAP.nodes[s.b].r + 1];
    ribbon(roads, s.pts, s.width, LANE_Y, ASPHALT, laneMiddles(s), ends, s.id);
    repairs(bays, s);
  }
  for (const n of Object.values(MAP.nodes)) if (!n.terminal) roads.disc(n.x, n.z, Math.max(2, n.r - 1), LANE_Y, ASPHALT, 16);

  // Parking bays: an oil stain under where the engines stand.
  const rnd = seeded(4711);
  for (const b of MAP.bays) {
    const { w: W, d: D } = bayDims(b); // (parallel bays: long along the kerb, shallow)
    const tx = -b.uz, tz = b.ux; // across the bay
    const mx = b.x - b.ux * (D / 2), mz = b.z - b.uz * (D / 2);
    const P = (a: number, d: number): V2 => [mx + tx * a + b.ux * d, mz + tz * a + b.uz * d];
    const C = [P(-W / 2, 0), P(W / 2, 0), P(W / 2, D), P(-W / 2, D)];
    const spot = b.p ? P((rnd() < 0.5 ? 0.25 : -0.25) * W, D / 2) : P(0, D * (rnd() < 0.5 ? 0.28 : 0.72)), drip = 0.25 + rnd() ** 2 * 0.75;
    for (let k = 0; k < 4; k++) {
      const p = C[k], q = C[(k + 1) % 4];
      bays.tri([spot[0], BAY_Y, spot[1]], [p[0], BAY_Y, p[1]], [q[0], BAY_Y, q[1]], BAY, undefined, undefined, undefined, [drip, 0, 0]);
    }
    for (const a of [-W / 2, W / 2]) line(marks, P(a, 0), P(a, D), 0.1, WHITE);
    line(marks, P(-W / 2, D - 0.05), P(W / 2, D - 0.05), 0.1, WHITE);
  }

  // The pavement behind them, its blocks laid along the street.
  for (const w of MAP.walkways) {
    walks.prism(w, 0, KERB_H, KERB, 0, null);
    let e = 0;
    for (let k = 1; k < w.length; k++) if (len(w, k) > len(w, e)) e = k;
    const p = w[e], q = w[(e + 1) % w.length];
    walks.ground([w.flat()], KERB_H, PAVEMENT, Math.round(Math.atan2(q[1] - p[1], q[0] - p[0]) * 200) / 200);
  }

  // One-way arrows down the middle of one-way roads, centre dashes on two-way roads.
  for (const s of MAP.segments) {
    if (!s.ai) continue;
    const L = polylineLength(s.pts), ra = MAP.nodes[s.a].r + 3, rb = MAP.nodes[s.b].r + 3;
    if (s.oneway) {
      for (let at = ra + 4; at < L - rb - 2; at += 24) {
        const f = frameAt(s.pts, at);
        marks.ground([ARROW.flatMap(([a, b]) => [f.x + f.tx * b - f.tz * a, f.z + f.tz * b + f.tx * a])], MARK_Y, WHITE, Math.atan2(f.tz, f.tx));
      }
    } else {
      for (let at = ra; at + 3 < L - rb; at += 6) {
        const a = frameAt(s.pts, at), b = frameAt(s.pts, at + 3);
        line(marks, [a.x, a.z], [b.x, b.z], 0.12, WHITE);
      }
    }
  }

  const receive = { receive: true };
  group.add(earth.build(groundMaterial(0), receive, true));
  group.add(roads.build(groundMaterial(3), receive, true));
  group.add(bays.build(groundMaterial(4), receive, true));
  group.add(marks.build(groundMaterial(5, { roughness: 0.8 }), receive, true));
  group.add(walks.build(groundMaterial(0), receive, true));
}

const len = (w: V2[], k: number) => { const p = w[k], q = w[(k + 1) % w.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]); };
