import * as THREE from 'three';
import { START_S } from '../../route/route.ts';
import { BUILDINGS, clearOfTrack, frameAt, groundAt, hash, inside, nearTrack, onRoad } from './data.ts';
import { Builder, Chunks, ringArea, sides, type V3 } from './mesh.ts';
import { fabric, flag, lettering, pitFacade, seats, windows } from './textures.ts';

// The buildings: the main grandstand with its tan tensile roofs, K1 and F with their wavy trusses, the umbrella
// tower at the last corner, the pit building, race control and its black tower, the paddock and everything else.

type P2 = [number, number];
const CONCRETE = 0xbfc0bb, PYLON = 0xc9cac5, RAIL = 0x3f7d52, DARK = 0x2a2d31, STEEL = 0x9aa3a9;

/** The umbrella tower (from the satellite picture). */
const UMBRELLA = { x: 384, z: 9, r: 32 };

/** A footprint's outline every `step` m, with the direction it faces out at each point. */
function outline(ring: P2[], step: number) {
  const sign = ringArea(ring) >= 0 ? 1 : -1;
  const out: { x: number; z: number; nx: number; nz: number }[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.5) continue;
    const n = Math.max(1, Math.round(len / step));
    for (let k = 0; k < n; k++) {
      out.push({ x: x0 + ((x1 - x0) * k) / n, z: z0 + ((z1 - z0) * k) / n, nx: ((z1 - z0) / len) * sign, nz: (-(x1 - x0) / len) * sign });
    }
  }
  return out;
}

/** A point of a grandstand's front, and how deep the stand is behind it. */
interface Front { x: number; z: number; nx: number; nz: number; depth: number; y: number }

/** The runs of a footprint's edge that face the track (within 90 m), with their depth. */
function fronts(ring: P2[], maxDepth: number): Front[][] {
  const pts = outline(ring, 4);
  const faces = pts.map((p) => {
    const n = nearTrack(p.x, p.z, 90);
    if (n.i < 0) return false;
    const f = frameAt(n.s), dx = f.x - p.x, dz = f.z - p.z;
    return (dx * p.nx + dz * p.nz) / (Math.hypot(dx, dz) || 1) > 0.55;
  });
  // (Start where a run doesn't go on from the end.)
  const start = Math.max(0, faces.findIndex((v, i) => v && !faces[(i - 1 + faces.length) % faces.length]));
  const runs: Front[][] = [];
  let run: Front[] = [];
  for (let k = 0; k < pts.length; k++) {
    const i = (start + k) % pts.length, p = pts[i];
    if (faces[i]) {
      let depth = 2;
      while (depth < maxDepth && inside(ring, p.x - p.nx * (depth + 2), p.z - p.nz * (depth + 2))) depth += 2;
      run.push({ x: p.x, z: p.z, nx: p.nx, nz: p.nz, depth, y: groundAt(p.x + p.nx, p.z + p.nz) });
    }
    if ((!faces[i] || k === pts.length - 1) && run.length) {
      if (run.length > 4) runs.push(run);
      run = [];
    }
  }
  return runs;
}

/** A point `d` m back from a front point, `h` above its ground. */
const back = (f: Front, d: number, h: number): V3 => [f.x - f.nx * d, f.y + h, f.z - f.nz * d];

interface Parts {
  solid: Chunks;
  seat: Chunks;
  letters: Chunks;
  roof: Chunks;
  dark: Chunks;
  /** K1's and F's roof sheets, and F's lettering on top of them. */
  sheet: Chunks;
  name: Chunks;
}

/** A grandstand along one run of front: the wall, a lower and upper tier, the back wall and pylons, and its roof. */
function grandstand(parts: Parts, run: Front[], tensile: boolean, word: string, onRoof: boolean, skip: (x: number, z: number) => boolean) {
  let along = 0;
  const length = run.reduce((a, p, i) => (i ? a + Math.hypot(p.x - run[i - 1].x, p.z - run[i - 1].z) : 0), 0);
  // How far along the run a point is, as read from in front (left to right).
  const reads = run.length > 1 && (run[1].x - run[0].x) * run[0].nz - (run[1].z - run[0].z) * run[0].nx > 0;
  const read = (d: number) => (reads ? d / length : 1 - d / length);
  const dist = run.map((_, i) => run.slice(1, i + 1).reduce((a, p, j) => a + Math.hypot(p.x - run[j].x, p.z - run[j].z), 0));
  for (let i = 0; i + 1 < run.length; i++) {
    const a = run[i], b = run[i + 1];
    const step = Math.hypot(b.x - a.x, b.z - a.z);
    if (step > 9) { along += step; continue; }
    const out: V3 = [a.nx, 0, a.nz];
    const solid = parts.solid.at(a.x, a.z), seat = parts.seat.at(a.x, a.z);
    const Da = Math.max(12, a.depth), Db = Math.max(12, b.depth);
    // The front wall with a rail along it.
    solid.quad(back(a, 0, -0.3), back(b, 0, -0.3), back(b, 0, 2.4), back(a, 0, 2.4), CONCRETE, out);
    solid.quad(back(a, 0, 2.4), back(b, 0, 2.4), back(b, 1, 2.4), back(a, 1, 2.4), CONCRETE);
    solid.quad(back(a, 0, 3.1), back(b, 0, 3.1), back(b, 0, 3.2), back(a, 0, 3.2), RAIL, out);
    // The lower tier of seats.
    const lowA = Math.min(Da * 0.62, 16), lowB = Math.min(Db * 0.62, 16);
    const u0 = along / 16, u1 = (along + step) / 16;
    seat.quad(back(a, 1, 2.4), back(b, 1, 2.4), back(b, lowB, 10), back(a, lowA, 10), 0xffffff, [a.nx, 1, a.nz], [[u0, 0], [u1, 0], [u1, 1], [u0, 1]]);
    // Its back wall (the boxes behind) and the upper tier on a balcony over it.
    solid.quad(back(a, lowA, 10), back(b, lowB, 10), back(b, lowB, 11.2), back(a, lowA, 11.2), 0x34383d, out);
    const upA = Math.min(Da * 0.9, 22), upB = Math.min(Db * 0.9, 22);
    solid.quad(back(a, lowA - 1.6, 10.9), back(b, lowB - 1.6, 10.9), back(b, lowB - 1.6, 11.6), back(a, lowA - 1.6, 11.6), CONCRETE, out);
    solid.quad(back(a, lowA - 1.6, 12.4), back(b, lowB - 1.6, 12.4), back(b, lowB - 1.6, 12.5), back(a, lowA - 1.6, 12.5), RAIL, out);
    solid.quad(back(a, lowA - 1.6, 10.9), back(b, lowB - 1.6, 10.9), back(b, lowB, 10.9), back(a, lowA, 10.9), 0x7b8085, [0, -1, 0]);
    seat.quad(back(a, lowA - 1.5, 11.5), back(b, lowB - 1.5, 11.5), back(b, upB, 15), back(a, upA, 15), 0xffffff, [a.nx, 1, a.nz], [[u0, 0], [u1, 0], [u1, 0.62], [u0, 0.62]]);
    solid.quad(back(a, upA, -0.3), back(b, upB, -0.3), back(b, upB, 15.2), back(a, upA, 15.2), 0x9ea2a4, [-a.nx, 0, -a.nz]);
    // The ends.
    if (i === 0 || i + 2 === run.length) {
      const e = i === 0 ? a : b, D = i === 0 ? Da : Db, side: V3 = i === 0 ? [a.x - b.x, 0, a.z - b.z] : [b.x - a.x, 0, b.z - a.z];
      const low = Math.min(D * 0.62, 16), up = Math.min(D * 0.9, 22);
      solid.quad(back(e, 0, -0.3), back(e, low, -0.3), back(e, low, 10), back(e, 1, 2.4), 0xaeb0ab, side);
      solid.quad(back(e, low, -0.3), back(e, up, -0.3), back(e, up, 15), back(e, low - 1.6, 11.5), 0xaeb0ab, side);
    }
    along += step;
  }

  // The letters across the lower seats (K1 and F).
  if (word) {
    for (let i = 0; i + 1 < run.length; i++) {
      const a = run[i], b = run[i + 1], step = Math.hypot(b.x - a.x, b.z - a.z);
      const t0 = read(dist[i]), t1 = read(dist[i + 1]);
      if (step > 9) continue;
      const la = Math.min(Math.max(12, a.depth) * 0.62, 16), lb = Math.min(Math.max(12, b.depth) * 0.62, 16);
      const lift = (f: Front, l: number, k: number): V3 => back(f, 1 + (l - 1) * k, 2.4 + 7.6 * k + 0.06);
      parts.letters.at(a.x, a.z).quad(lift(a, la, 0.12), lift(b, lb, 0.12), lift(b, lb, 0.88), lift(a, la, 0.88), 0xffffff, [a.nx, 1, a.nz], [[t0, 0], [t1, 0], [t1, 1], [t0, 1]]);
    }
  }

  // The roof, a module at a time, with a pylon (or two) under each joint.
  const modules: { a: Front; b: Front; u0: number; u1: number }[] = [];
  let from = 0, acc = 0;
  for (let i = 1; i < run.length; i++) {
    const step = Math.hypot(run[i].x - run[i - 1].x, run[i].z - run[i - 1].z);
    acc += step;
    if (step > 9) { from = i; acc = 0; continue; }
    if (acc >= (tensile ? 13 : 16) || i === run.length - 1) { modules.push({ a: run[from], b: run[i], u0: read(dist[from]), u1: read(dist[i]) }); from = i; acc = 0; }
  }
  for (const { a, b, u0, u1 } of modules) {
    const mid: Front = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, nx: (a.nx + b.nx) / 2, nz: (a.nz + b.nz) / 2, depth: (a.depth + b.depth) / 2, y: (a.y + b.y) / 2 };
    if (skip(mid.x, mid.z)) continue;
    const D = Math.min(22, Math.max(12, mid.depth));
    const solid = parts.solid.at(mid.x, mid.z), roof = parts.roof.at(mid.x, mid.z), dark = parts.dark.at(mid.x, mid.z);
    if (tensile) {
      // A tent panel: high ridge from mast to front, sagging at the joints, its front edge scalloped.
      const fa = back(a, -0.5, 18.2), fm = back(mid, -3.5, 19.8), fb = back(b, -0.5, 18.2);
      const ba = back(a, D + 1, 19.4), bm = back(mid, D + 1, 22.4), bb = back(b, D + 1, 19.4);
      const uv = (u: number, v: number): [number, number] => [u, v];
      roof.tri(fa, fm, bm, 0xffffff, [0, 1, 0], uv(0, 1), uv(0.5, 1), uv(0.5, 0));
      roof.tri(fa, bm, ba, 0xffffff, [0, 1, 0], uv(0, 1), uv(0.5, 0), uv(0, 0));
      roof.tri(fm, fb, bb, 0xffffff, [0, 1, 0], uv(0.5, 1), uv(1, 1), uv(1, 0));
      roof.tri(fm, bb, bm, 0xffffff, [0, 1, 0], uv(0.5, 1), uv(1, 0), uv(0.5, 0));
      solid.beam(back(mid, D + 1, 22.4), back(mid, -3.5, 19.8), 0.22, PYLON);
      // The pylon at the joint, with its arm and the stay to the roof's front.
      solid.beam(back(a, D * 0.92, -0.3), back(a, D * 0.92, 20.2), 0.9, PYLON);
      solid.beam(back(a, D * 0.92, 17), back(a, D * 0.35, 19), 0.3, PYLON);
      solid.beam(back(a, D * 0.92, 23.5), back(a, -0.5, 18.2), 0.12, STEEL);
      solid.beam(back(a, D * 0.92, 20.2), back(a, D * 0.92, 23.5), 0.3, PYLON);
    } else {
      // A barrel of dark steel over each bay, on slim posts.
      const N = 5;
      for (let k = 0; k < N; k++) {
        const at2 = (t: number, d: number): V3 => {
          const f: Front = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, nx: mid.nx, nz: mid.nz, depth: D, y: mid.y };
          return back(f, d, 17.2 + Math.sin(Math.PI * t) * 2.6 + (d < D / 2 ? 0.9 : 0));
        };
        const t0 = k / N, t1 = (k + 1) / N;
        const lift = (p: V3, h: number): V3 => [p[0], p[1] + h, p[2]];
        const sheet = parts.sheet.at(mid.x, mid.z);
        sheet.quad(lift(at2(t0, -2), 0.06), lift(at2(t1, -2), 0.06), lift(at2(t1, D), 0.06), lift(at2(t0, D), 0.06), 0xe8e9e4, [0, 1, 0]);
        sheet.quad(at2(t0, -2), at2(t1, -2), at2(t1, D), at2(t0, D), 0x4a4f55, [0, -1, 0]);
        if (onRoof) {
          const ua = u0 + (u1 - u0) * t0, ub = u0 + (u1 - u0) * t1;
          parts.name.at(mid.x, mid.z).quad(lift(at2(t0, 2), 0.14), lift(at2(t1, 2), 0.14), lift(at2(t1, D - 3), 0.14), lift(at2(t0, D - 3), 0.14), 0xffffff, [0, 1, 0], [[ua, 0], [ub, 0], [ub, 1], [ua, 1]]);
        }
        for (const d of [-2, D]) dark.beam(at2(t0, d), at2(t1, d), 0.28, DARK);
        dark.beam(at2(t0, -2), at2(t0, D), 0.14, DARK);
        const under = at2(t0, -2);
        dark.beam(under, [under[0], under[1] - 1.1, under[2]], 0.1, DARK);
        const e0 = at2(t0, -2), e1 = at2(t1, -2);
        dark.beam([e0[0], e0[1] - 1.1, e0[2]], [e1[0], e1[1] - 1.1, e1[2]], 0.14, DARK);
      }
      for (const d of [D * 0.2, D * 0.95]) dark.beam(back(a, d, -0.3), back(a, d, 17.4), 0.3, 0xb8bcbf);
    }
  }
}

/** The umbrella: a mast with viewing decks, sixteen radial roof panels with scalloped rims, a flag on top. */
function umbrella(group: THREE.Group, parts: Parts) {
  const { x, z, r } = UMBRELLA;
  const y = groundAt(x, z);
  const solid = parts.solid.at(x, z), roof = parts.roof.at(x, z);
  const N = 16;
  const P = (a: number, rr: number, h: number): V3 => [x + Math.cos(a) * rr, y + h, z + Math.sin(a) * rr];
  solid.beam([x, y - 0.3, z], [x, y + 36, z], 2.6, PYLON);
  for (const [h, rr] of [[9, 12], [15, 14], [21, 8]]) {
    for (let i = 0; i < N; i++) {
      const a0 = (i / N) * 6.2832, a1 = ((i + 1) / N) * 6.2832;
      solid.tri(P(a0, rr, h), P(a1, rr, h), [x, y + h, z], CONCRETE);
      solid.quad(P(a0, rr, h - 0.6), P(a1, rr, h - 0.6), P(a1, rr, h), P(a0, rr, h), CONCRETE, [Math.cos(a0), 0, Math.sin(a0)]);
      solid.quad(P(a0, rr, h + 0.9), P(a1, rr, h + 0.9), P(a1, rr, h + 1), P(a0, rr, h + 1), RAIL, [Math.cos(a0), 0, Math.sin(a0)]);
      if (i % 2 === 0) solid.beam(P(a0, rr - 1, -0.3), P(a0, rr - 1, h - 0.6), 0.45, PYLON);
    }
  }
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * 6.2832, a1 = ((i + 1) / N) * 6.2832, am = (a0 + a1) / 2;
    const top: V3 = [x, y + 31, z], p0 = P(a0, r, 23.5), pm = P(am, r - 3, 25.2), p1 = P(a1, r, 23.5), q0 = P(a0, r * 0.5, 27.6), q1 = P(a1, r * 0.5, 27.6), qm = P(am, r * 0.5, 28.4);
    roof.tri(top, q0, qm, 0xffffff, [0, 1, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]);
    roof.tri(top, qm, q1, 0xffffff, [0, 1, 0], [0.5, 0], [0.5, 0.5], [1, 0.5]);
    roof.tri(q0, p0, pm, 0xffffff, [0, 1, 0], [0, 0.5], [0, 1], [0.5, 0.9]);
    roof.tri(q0, pm, qm, 0xffffff, [0, 1, 0], [0, 0.5], [0.5, 0.9], [0.5, 0.5]);
    roof.tri(qm, pm, q1, 0xffffff, [0, 1, 0], [0.5, 0.5], [0.5, 0.9], [1, 0.5]);
    roof.tri(q1, pm, p1, 0xffffff, [0, 1, 0], [1, 0.5], [0.5, 0.9], [1, 1]);
    solid.beam(top, q0, 0.3, PYLON);
    solid.beam(q0, p0, 0.3, PYLON);
  }
  solid.beam([x, y + 31, z], [x, y + 45, z], 0.3, STEEL);
  const cloth = new THREE.Mesh(new THREE.PlaneGeometry(7, 3.5, 8, 1), new THREE.MeshBasicMaterial({ map: flag(), side: THREE.DoubleSide }));
  const pos = cloth.geometry.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.sin((pos.getX(i) + 3.5) * 1.4) * 0.22 * ((pos.getX(i) + 3.5) / 7));
  cloth.position.set(x + 3.6, y + 43.2, z);
  group.add(cloth);
}

/** An open roof on posts that follows the ground (the long ones stand on the hillstands' banks). */
function canopy(cloth: Builder, posts: Builder, ring: P2[], h: number) {
  const up = (x: number, z: number): V3 => [x, groundAt(x, z) + h, z];
  // Big triangles are split, so the sheet bends with the hill.
  const sheet = (a: P2, b: P2, c: P2) => {
    const long = [[a, b, c], [b, c, a], [c, a, b]].map(([p, q, r]) => ({ p, q, r, d: Math.hypot(q[0] - p[0], q[1] - p[1]) })).sort((m, n) => n.d - m.d)[0];
    if (long.d <= 14) return cloth.tri(up(...a), up(...b), up(...c), 0x4d5358);
    const mid: P2 = [(long.p[0] + long.q[0]) / 2, (long.p[1] + long.q[1]) / 2];
    sheet(long.p, mid, long.r);
    sheet(mid, long.q, long.r);
  };
  const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) sheet(ring[i], ring[j], ring[k]);
  for (let i = 0; i < ring.length; i++) {
    const a = up(...ring[i]), b = up(...ring[(i + 1) % ring.length]);
    cloth.quad([a[0], a[1] - 1, a[2]], [b[0], b[1] - 1, b[2]], b, a, 0x2c3034);
  }
  for (let i = 0; i < ring.length; i += Math.max(1, Math.round(ring.length / 16))) {
    const top = up(...ring[i]);
    posts.beam([top[0], top[1] - h - 0.3, top[2]], top, 0.3, STEEL);
  }
}

export function buildStructures() {
  const group = new THREE.Group();
  const parts: Parts = { solid: new Chunks(260), seat: new Chunks(260), letters: new Chunks(400), roof: new Chunks(260), dark: new Chunks(260), sheet: new Chunks(400), name: new Chunks(400) };
  const facade = new Chunks(400), house = new Chunks(400), glass = new Chunks(400), wavy = new Chunks(400), cloth = new Chunks(400);

  for (const b of BUILDINGS) {
    const ring = b.p as P2[];
    const cx = ring.reduce((a, p) => a + p[0], 0) / ring.length, cz = ring.reduce((a, p) => a + p[1], 0) / ring.length;
    const y = Math.min(...ring.map(([x, z]) => groundAt(x, z)));
    if (b.k === 'grandstand') {
      const main = b.name === 'Main Grandstand';
      const runs = fronts(ring, main ? 24 : 26);
      for (const run of runs) {
        grandstand(parts, run, main, main ? '' : 'SEPANG CIRCUIT', b.name === 'F Grandstand', main ? (x, z) => Math.hypot(x - UMBRELLA.x, z - UMBRELLA.z) < UMBRELLA.r + 6 : () => false);
      }
      continue;
    }
    if (/Pit Building/.test(b.name)) {
      sides(facade.at(cx, cz), ring, y - 0.3, y + b.h, 0xffffff, 8, 1);
      parts.solid.at(cx, cz).flat(ring, y + b.h, 0xcfd2d4);
      // The white roof's wavy edge, out over the pit lane.
      const edge = outline(ring, 4);
      const w = wavy.at(cx, cz);
      for (let i = 0; i < edge.length; i++) {
        const p = edge[i], q = edge[(i + 1) % edge.length];
        if (Math.hypot(q.x - p.x, q.z - p.z) > 9) continue;
        const up = (k: number) => y + b.h + 0.6 + (k % 2 ? 0.75 : 0);
        w.quad([p.x, y + b.h, p.z], [q.x, y + b.h, q.z], [q.x + q.nx * 2.6, up(i + 1), q.z + q.nz * 2.6], [p.x + p.nx * 2.6, up(i), p.z + p.nz * 2.6], 0xf2f3f1);
      }
      continue;
    }
    if (b.k === 'roof') {
      canopy(cloth.at(cx, cz), parts.solid.at(cx, cz), ring, b.h);
      continue;
    }
    const k = hash(cx, cz);
    if (b.k === 'greenhouse') {
      sides(glass.at(cx, cz), ring, y - 0.3, y + 4, 0xdfeee6);
      glass.at(cx, cz).flat(ring, y + 4.2, 0xe8f4ee);
      continue;
    }
    const wall = b.k === 'commercial' ? [0xf1e3c8, 0xe7eef2, 0xf3d9c6, 0xdfe8d4][Math.floor(k * 4)] : [0xe8e8e4, 0xd8dde2, 0xe9e2d2][Math.floor(k * 3)];
    const top = y + b.h;
    sides(house.at(cx, cz), ring, y - 0.3, top, wall, 4, b.h / 3.5);
    const s = parts.solid.at(cx, cz);
    const paddock = /Padock|Paddock/.test(b.name);
    s.flat(ring, top, paddock ? 0x2b3f63 : b.k === 'commercial' ? 0xa4553c : k > 0.7 ? 0x9c4a38 : 0xaeb2b4);
    sides(s, ring, top, top + 0.5, b.k === 'commercial' ? 0x8f4734 : 0xbfc3c6);
    // Solar panels in rows on the paddock roofs.
    if (paddock) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      for (let z = z0 + 2; z < z1; z += 3.4) for (let x = x0 + 2; x < x1; x += 5.4) if (inside(ring, x, z) && inside(ring, x + 4, z)) s.quad([x, top + 0.55, z], [x + 4.6, top + 0.55, z], [x + 4.6, top + 1.15, z - 2], [x, top + 1.15, z - 2], 0x18243d, [0, 1, 0.3]);
    }
  }

  umbrella(group, parts);
  raceControl(parts, facade);
  helipads(parts);

  // ---- materials
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(p);
  const facadeMat = std({ map: pitFacade(), vertexColors: true, roughness: 0.6, emissive: 0xffffff, emissiveMap: null, emissiveIntensity: 0 });
  facadeMat.emissiveMap = facadeMat.map;
  const houseTex = windows('#ffffff', '#3d4f5e');
  const houseMat = std({ map: houseTex, vertexColors: true, roughness: 0.75, emissive: 0xffd9a0, emissiveMap: houseTex, emissiveIntensity: 0 });
  parts.solid.build(group, std({ vertexColors: true, roughness: 0.75 }), { cast: true });
  parts.dark.build(group, std({ vertexColors: true, roughness: 0.45, metalness: 0.5 }), { cast: true });
  const seatTex = seats();
  // (A little of their own light, so the green and white read from the track, even in the roof's shade.)
  parts.seat.build(group, std({ map: seatTex, vertexColors: true, roughness: 0.7, emissive: 0xffffff, emissiveMap: seatTex, emissiveIntensity: 0.22 }), {});
  parts.letters.build(group, std({ map: seats('SEPANG CIRCUIT'), vertexColors: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -1 }), {});
  const roofMat = std({ map: fabric(), vertexColors: true, roughness: 0.8, side: THREE.DoubleSide, emissive: 0x3a2f18, emissiveIntensity: 0.6 });
  parts.roof.build(group, roofMat, { cast: true, receive: false });
  parts.sheet.build(group, std({ vertexColors: true, roughness: 0.55 }), { cast: true, receive: false });
  parts.name.build(group, std({ map: lettering('SEPANG CIRCUIT'), vertexColors: true, transparent: true, roughness: 0.6 }), { receive: false });
  facade.build(group, facadeMat, {});
  house.build(group, houseMat, { cast: true });
  wavy.build(group, std({ vertexColors: true, roughness: 0.5, side: THREE.DoubleSide }), { cast: true });
  cloth.build(group, std({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide }), { cast: true });
  glass.build(group, std({ vertexColors: true, roughness: 0.2, transparent: true, opacity: 0.6, side: THREE.DoubleSide }), {});

  return {
    group,
    setLights(on: boolean) {
      facadeMat.emissiveIntensity = on ? 0.35 : 0;
      houseMat.emissiveIntensity = on ? 0.3 : 0;
    },
  };
}

/** Race control at the end of the pit building, by the start line: curved glass, and the black tower behind. */
function raceControl(parts: Parts, facade: Chunks) {
  const s = START_S - 34;
  const f = frameAt(s);
  const P = (ds: number, x: number, h: number): V3 => { const p = onRoad(s + ds, x); return [p[0], groundAt(p[0], p[2]) + h, p[2]]; };
  const solid = parts.solid.at(f.x, f.z), dark = parts.dark.at(f.x, f.z), glass = facade.at(f.x, f.z);
  const front = -28, rear = -42;
  if (!clearOfTrack(...(([x, , z]) => [x, z] as [number, number])(P(0, front, 0)), 3)) return;
  const curve = (t: number) => front + Math.sin(Math.PI * t) * 2.5;
  const N = 8;
  for (let i = 0; i < N; i++) {
    const t0 = i / N, t1 = (i + 1) / N, d0 = -12 + 24 * t0, d1 = -12 + 24 * t1;
    for (const [h0, h1] of [[4, 8], [8, 12], [12, 15.5]]) {
      glass.quad(P(d0, curve(t0), h0), P(d1, curve(t1), h0), P(d1, curve(t1), h1), P(d0, curve(t0), h1), 0xffffff, [Math.cos(f.h), 0, -Math.sin(f.h)], [[i / 4, 0.62], [(i + 1) / 4, 0.62], [(i + 1) / 4, 0.99], [i / 4, 0.99]]);
      solid.quad(P(d0, curve(t0) + 0.8, h1), P(d1, curve(t1) + 0.8, h1), P(d1, curve(t1), h1), P(d0, curve(t0), h1), 0xd6d9dc);
    }
    solid.quad(P(d0, curve(t0), -0.3), P(d1, curve(t1), -0.3), P(d1, curve(t1), 4), P(d0, curve(t0), 4), 0xc9cdd1, [Math.cos(f.h), 0, -Math.sin(f.h)]);
    solid.quad(P(d0, curve(t0), 15.5), P(d1, curve(t1), 15.5), P(d1, rear, 15.5), P(d0, rear, 15.5), 0xdadde0);
    solid.quad(P(d0, rear, -0.3), P(d1, rear, -0.3), P(d1, rear, 15.5), P(d0, rear, 15.5), 0xc2c6ca, [-Math.cos(f.h), 0, Math.sin(f.h)]);
  }
  for (const d of [-12, 12]) solid.quad(P(d, front, -0.3), P(d, rear, -0.3), P(d, rear, 15.5), P(d, front, 15.5), 0xc9cdd1, d < 0 ? [-Math.sin(f.h), 0, -Math.cos(f.h)] : [Math.sin(f.h), 0, Math.cos(f.h)]);
  // The black lattice tower.
  const legs: [number, number][] = [[-2, -45], [2, -45], [2, -49], [-2, -49]];
  for (let k = 0; k < 4; k++) {
    const [a, b] = [legs[k], legs[(k + 1) % 4]];
    dark.beam(P(a[0], a[1], -0.3), P(a[0], a[1], 34), 0.45, DARK);
    for (let h = 0; h < 32; h += 4) {
      dark.beam(P(a[0], a[1], h), P(b[0], b[1], h + 4), 0.14, DARK);
      dark.beam(P(a[0], a[1], h + 4), P(b[0], b[1], h + 4), 0.14, DARK);
    }
  }
  const c = P(0, -47, 34);
  dark.box(c[0], c[1], c[2], 6, 5, 6, f.h, 0x16181c);
  solid.box(c[0], c[1] + 5, c[2], 6.4, 0.4, 6.4, f.h, 0xd6d9dc);
  dark.beam([c[0], c[1] + 5, c[2]], [c[0], c[1] + 11, c[2]], 0.2, 0xbbbfc3);
}

/** The three helipads inside the last corner. */
function helipads(parts: Parts) {
  for (const [x, z] of [[189, -64], [229, -88], [270, -94]]) {
    if (!clearOfTrack(x, z, 2)) continue;
    const b: Builder = parts.solid.at(x, z);
    // The disc lies on the ground, so it's built in rings that follow it.
    const on = (r: number, i: number): V3 => {
      const a = (i / 20) * 6.2832, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      return [px, groundAt(px, pz) + 0.12, pz];
    };
    let y = groundAt(x, z) + 0.12;
    for (let i = 0; i < 20; i++) {
      b.tri([x, y, z], on(3.7, i), on(3.7, i + 1), 0x56585b);
      for (const [r0, r1] of [[3.7, 7.3], [7.3, 11]]) b.quad(on(r0, i), on(r1, i), on(r1, i + 1), on(r0, i + 1), 0x56585b, [0, 1, 0]);
    }
    for (const dx of [-4, 4]) for (const dz of [-4, 4]) y = Math.max(y, groundAt(x + dx, z + dz) + 0.12);
    const square =(dx: number, dz: number, w: number, l: number, color: number, lift: number) => b.quad([x + dx - w, y + lift, z + dz - l], [x + dx - w, y + lift, z + dz + l], [x + dx + w, y + lift, z + dz + l], [x + dx + w, y + lift, z + dz - l], color);
    square(0, 0, 4, 4, 0xecebe6, 0.02);
    square(-1.7, 0, 0.5, 2.6, 0x2a2d31, 0.04);
    square(1.7, 0, 0.5, 2.6, 0x2a2d31, 0.04);
    square(0, 0, 1.3, 0.5, 0x2a2d31, 0.04);
  }
}
