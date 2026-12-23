import * as THREE from 'three';
import { CORNERS, START_S, trackAt, wallsAt } from '../../route/route.ts';
import { CIRCUIT, GANTRIES, LAP, SAMPLES, UP, at, frameAt, groundAt, hash, onRoad } from './data.ts';
import { Builder, Chunks, type V3 } from './mesh.ts';
import { chevrons, fence, paleNoise, signAtlas } from './textures.ts';
import { FLOOD_RGB, Glows } from '../glow.ts';

// Everything along the walls: armco, the teal and white tyre walls, the pit wall, catch fences, the chevron
// tyre stacks at the ends of the run-off, braking boards, and the gantries across the track.

const STEEL = 0x9aa3a9, POST = 0x6d757c, CONCRETE = 0xd9d8d2, TEAL = 0x2e8c80, PALE = 0xe9ece8, DARK = 0x2a2d31;

/** The pit straight (the right-hand side there is the pit wall). */
const pitStraight = (s: number) => s > LAP - 420 || s < 380;

export function buildBarriers() {
  const group = new THREE.Group();
  const c = CIRCUIT!;
  const solid = new Chunks(220), tyres = new Chunks(220), fences = new Chunks(220), chevron = new Chunks(400), signs = new Builder();
  const atlas = signAtlas();
  const edges = { left: 0, right: 0 };

  /** A point at the wall on side `side` (+1 left), `off` beyond it, `up` over the road. */
  const wall = (s: number, side: 1 | -1, off: number, up: number): V3 => {
    const w = wallsAt(s, edges);
    return onRoad(s, (side > 0 ? w.left : w.right) + side * off, up);
  };
  /** A face along the wall from s0 to s1, `off` beyond it, between two heights, facing the track. */
  const face = (b: Builder, s0: number, s1: number, side: 1 | -1, off: number, y0: number, y1: number, color: number, uv = 0) => {
    const f = frameAt((s0 + s1) / 2);
    const inwards: V3 = [-side * Math.cos(f.h), 0, side * Math.sin(f.h)];
    const u0 = uv ? s0 / uv : 0, u1 = uv ? s1 / uv : 0;
    b.quad(wall(s0, side, off, y0), wall(s1, side, off, y0), wall(s1, side, off, y1), wall(s0, side, off, y1), color, inwards, uv ? [[u0, 0], [u1, 0], [u1, 1], [u0, 1]] : undefined);
  };

  for (let i = 0; i < SAMPLES; i++) {
    const s0 = i * UP.ds, s1 = (i + 1) * UP.ds;
    const chunk = (ch: Chunks) => ch.at(UP.x[i], UP.z[i]);
    for (const side of [1, -1] as const) {
      const data = side > 0 ? c.left : c.right;
      const kind = at(data.kind, i), off = at(data.wall, i);
      if (side < 0 && pitStraight(s0) && off < 4) {
        // The pit wall: white concrete, a fence on top of it.
        const b = chunk(solid);
        face(b, s0, s1, side, 0, -0.1, 1.15, CONCRETE);
        face(b, s0, s1, side, 0.35, -0.1, 1.15, CONCRETE);
        b.quad(wall(s0, side, 0, 1.15), wall(s1, side, 0, 1.15), wall(s1, side, 0.35, 1.15), wall(s0, side, 0.35, 1.15), PALE);
        face(chunk(fences), s0, s1, side, 0.2, 1.15, 3.2, 0xffffff, 1.2);
        if (i % 3 === 0) chunk(solid).beam(wall(s0, side, 0.2, 1.1), wall(s0, side, 0.2, 3.25), 0.09, POST);
        continue;
      }
      // (In front of the main grandstand it's armco, as on the day.)
      if (kind === 1 && !(side > 0 && (s0 > 4440 || s0 < 340))) {
        // Tyre walls in teal and white blocks.
        const col = Math.floor(i / 3) % 2 ? TEAL : PALE, b = chunk(tyres);
        face(b, s0, s1, side, 0, -0.1, 0.95, col);
        b.quad(wall(s0, side, 0, 0.95), wall(s1, side, 0, 0.95), wall(s1, side, 0.7, 0.95), wall(s0, side, 0.7, 0.95), col);
      } else if (kind === 0 || off < 6) {
        // Armco: two rails on posts.
        const b = chunk(solid);
        for (const [y0, y1] of [[0.35, 0.62], [0.74, 1.0]]) face(b, s0, s1, side, 0.02, y0, y1, STEEL);
        if (i % 2 === 0) b.beam(wall(s0, side, 0.12, -0.1), wall(s0, side, 0.12, 1.02), 0.1, POST);
      }
      // The catch fence behind (further back where the run-off is big, there's nothing behind it).
      face(chunk(fences), s0, s1, side, 1.3, 0, 3.1, 0xffffff, 1.6);
      if (i % 4 === 0) {
        const b = chunk(solid);
        b.beam(wall(s0, side, 1.3, -0.2), wall(s0, side, 1.3, 3.1), 0.09, POST);
        b.beam(wall(s0, side, 1.3, 3.1), wall(s0, side, 0.8, 3.55), 0.07, POST);
      }
    }
  }

  // Red and white chevron stacks on the outside of the corners (and where the pit wall ends).
  const stack = (s: number, len: number, side: 1 | -1) => {
    for (let a = 0; a < len; a += 2) face(chevron.at(frameAt(s + a).x, frameAt(s + a).z), s + a, s + a + 2, side, -0.45, -0.05, 1.05, 0xffffff, 2);
    const b = solid.at(frameAt(s).x, frameAt(s).z);
    for (let a = 0; a < len; a += 2) b.quad(wall(s + a, side, -0.45, 1.05), wall(s + a + 2, side, -0.45, 1.05), wall(s + a + 2, side, 0, 1.05), wall(s + a, side, 0, 1.05), 0x1c1c1c);
  };
  for (const { n, s } of CORNERS) {
    if (![1, 2, 4, 6, 9, 11, 14, 15].includes(n)) continue;
    const outside = UP.k[UP.index(s)] > 0 ? -1 : 1;
    stack(s + 6 + hash(n) * 12, 14 + Math.round(hash(n, 3) * 6) * 2, outside);
  }
  stack(LAP - 418, 8, -1);

  // Braking boards: before the big stops at the end of the straights, and T9.
  const board = (s: number, side: 1 | -1, label: string) => {
    const t = trackAt(s, edges), x = side > 0 ? t.left + 2.2 : t.right - 2.2;
    const f = frameAt(s);
    const back: V3 = [-Math.sin(f.h), 0, -Math.cos(f.h)];
    const uv = atlas.uv[label];
    const p = (dx: number, up: number) => onRoad(s, x + dx, up);
    signs.quad(p(-0.8, 0.6), p(0.8, 0.6), p(0.8, 1.6), p(-0.8, 1.6), 0xffffff, back,
      [[uv[2], uv[1]], [uv[0], uv[1]], [uv[0], uv[3]], [uv[2], uv[3]]]);
    const b = solid.at(f.x, f.z);
    b.beam(p(-0.7, -0.1), p(-0.7, 0.62), 0.08, DARK);
    b.beam(p(0.7, -0.1), p(0.7, 0.62), 0.08, DARK);
  };
  board(START_S + 426, 1, '200'); board(START_S + 526, 1, '100');
  board(3000, -1, '150'); board(3100, -1, '50');
  board(4955, 1, '200'); board(5055, 1, '100');

  // ---- gantries across the track
  const gantry = (s: number, kind: string) => {
    const w = wallsAt(s, edges), t = trackAt(s, { left: 0, right: 0 });
    const f = frameAt(s), back: V3 = [-Math.sin(f.h), 0, -Math.cos(f.h)], fwd: V3 = [-back[0], 0, -back[2]];
    const L = Math.min(w.left + 0.8, t.left + 5), R = Math.max(w.right - 0.8, t.right - 5);
    const b = solid.at(f.x, f.z);
    const p = (x: number, up: number, ds = 0): V3 => onRoad(s + ds, x, up);
    const posts = (h: number, size: number, col: number) => { for (const x of [L, R]) b.beam(p(x, -0.2), p(x, h), size, col); };
    const truss = (y0: number, y1: number, ds: number, col: number) => {
      b.beam(p(L, y0, ds), p(R, y0, ds), 0.14, col);
      b.beam(p(L, y1, ds), p(R, y1, ds), 0.14, col);
      const n = Math.max(4, Math.round((L - R) / 1.4));
      for (let i = 0; i <= n; i++) {
        const x = R + ((L - R) * i) / n;
        b.beam(p(x, y0, ds), p(x, y1, ds), 0.07, col);
        if (i < n) b.beam(p(x, i % 2 ? y0 : y1, ds), p(x + (L - R) / n, i % 2 ? y1 : y0, ds), 0.06, col);
      }
    };
    const sign = (y0: number, y1: number, name: string, ds: number, faceDir: V3) => {
      const uv = atlas.uv[name];
      const q = [p(L - 0.4, y0, ds), p(R + 0.4, y0, ds), p(R + 0.4, y1, ds), p(L - 0.4, y1, ds)];
      // (Read from the side it faces: from behind, your left is +x.)
      const flip = faceDir === back;
      const u0 = flip ? uv[0] : uv[2], u1 = flip ? uv[2] : uv[0];
      signs.quad(q[0], q[1], q[2], q[3], 0xffffff, faceDir, [[u0, uv[1]], [u1, uv[1]], [u1, uv[3]], [u0, uv[3]]]);
    };
    if (kind === 'start') {
      posts(8.6, 0.55, 0xc8cbce);
      truss(7.0, 8.4, 0, STEEL);
      sign(7.05, 8.35, 'start', -0.12, back);
      sign(7.05, 8.35, 'start', 0.12, fwd);
      // The five lights under it.
      for (let i = 0; i < 5; i++) {
        const x = (i - 2) * 1.1;
        b.box(...p(x, 5.9, -0.1), 0.55, 0.9, 0.3, f.h, DARK);
        for (let k = 0; k < 2; k++) b.box(...p(x, 6.05 + k * 0.4, -0.28), 0.22, 0.22, 0.04, f.h, 0x5a0d0d);
      }
    } else if (kind === 'bridge') {
      // A footbridge: a deck on stair towers, railings, a banner along it.
      for (const x of [L + 1, R - 1]) {
        b.box(...p(x, -0.2), 2.4, 6.4, 3.2, f.h, 0xc9ccce, 0x9ea3a8);
      }
      b.box(...p((L + R) / 2, 5.6), L - R + 2, 0.45, 3, f.h, 0x8d939a);
      for (const ds of [-1.45, 1.45]) {
        b.beam(p(L, 7.1, ds), p(R, 7.1, ds), 0.08, POST);
        for (let x = R; x <= L; x += 1.5) b.beam(p(x, 6.0, ds), p(x, 7.1, ds), 0.05, POST);
      }
      sign(4.55, 5.6, 'bridge', -1.52, back);
      sign(4.55, 5.6, 'bridge', 1.52, fwd);
    } else if (kind === 'truss') {
      posts(9, 0.3, STEEL);
      posts(9, 0.3, STEEL);
      truss(7.6, 9, -0.4, STEEL);
      truss(7.6, 9, 0.4, STEEL);
    } else if (kind === 'banner') {
      posts(8, 0.4, DARK);
      sign(6.2, 7.6, 'black', -0.08, back);
      sign(6.2, 7.6, 'black', 0.08, fwd);
    } else {
      posts(7.5, 0.3, STEEL);
      truss(6.6, 7.5, 0, STEEL);
      for (let x = R + 2; x < L - 1; x += 2.4) b.box(...p(x, 6.15, -0.1), 0.45, 0.4, 0.3, f.h, DARK);
    }
  };
  for (const g of GANTRIES) gantry(g.kind === 'start' ? START_S + g.s : g.s, g.kind);

  // Floodlight masts every 320 m, on alternate sides, just beyond the fence. They come on in the storm.
  const floods: V3[] = [], glows = new Glows(Math.ceil(LAP / 320), false);
  for (let s = 140, n = 0; s < LAP; s += 320, n++) {
    const side = n % 2 ? 1 : -1;
    const w = wallsAt(s, edges);
    const x = (side > 0 ? w.left : w.right) + side * 6;
    const base = onRoad(s, x);
    base[1] = groundAt(base[0], base[2]);
    const b = solid.at(base[0], base[2]);
    const top: V3 = [base[0], base[1] + 24, base[2]];
    b.beam(base, top, 0.35, 0xaab0b5);
    b.box(top[0], top[1], top[2], 2.6, 1.2, 0.4, frameAt(s).h + Math.PI / 2, DARK);
    for (let k = -2; k <= 2; k++) b.box(top[0] + k * 0.45 * Math.cos(frameAt(s).h + Math.PI / 2), top[1] + 0.35, top[2] - k * 0.45 * Math.sin(frameAt(s).h + Math.PI / 2), 0.34, 0.5, 0.46, frameAt(s).h + Math.PI / 2, 0xf4f1df);
    floods.push([top[0], top[1] + 0.35, top[2]]);
    glows.add(top[0], top[1] + 0.35, top[2], FLOOD_RGB, 1, 6);
  }
  glows.commit();
  group.add(glows.points);

  const solidMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 });
  solid.build(group, solidMat, { cast: true });
  tyres.build(group, new THREE.MeshStandardMaterial({ map: paleNoise(20, 3, 6), vertexColors: true, roughness: 0.8 }), { cast: true });
  fences.build(group, new THREE.MeshBasicMaterial({ map: fence(), transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide, vertexColors: true }), { receive: false, order: 2 });
  chevron.build(group, new THREE.MeshStandardMaterial({ map: chevrons(), vertexColors: true, roughness: 0.6 }), { cast: true });
  const signMesh = new THREE.Mesh(signs.geometry(), new THREE.MeshStandardMaterial({ map: atlas.map, roughness: 0.5, side: THREE.DoubleSide }));
  signMesh.matrixAutoUpdate = false;
  group.add(signMesh);
  return { group, atlas, floods };
}
