import * as THREE from 'three';
import { VEHICLE_NIGHT } from '../vehicle/carMesh.ts';
import { windowUv } from './facadeArt.ts';
import { FacadeKit, Frame, Mesher } from './facadeKit.ts';
import { walls } from './landmarkKit.ts';
import type { DriveArea } from './landscape.ts';
import { MAP, MAP_DEF, type V2 } from './mapData.ts';
import type { NightLights } from './nightLights.ts';
import type { ShopAtlas } from './shopAtlas.ts';
import { hasDOM, surfaceMaterial } from './surface.ts';

// The Kelana Jaya line past SS15, after street photos of it: the stained concrete box
// girders on portal frames, the SS 15 station (concourse, island platform, the long
// curved metal roof on white trusses, a tower in grey louvres, the entrance under its
// folded canopy with the covered stair up, the stair and link bridge from the SS17 side)
// and the Innovia Metro 300 trains in Rapid KL's white and blue.
// All of it is scenery: nothing here has a collider.

type P3 = [number, number, number];
type XY = [number, number];
type Rail = { y: number; pts: number[] };

/** Extrude an outline (anticlockwise seen from the far end) from s0 to s1; `at` places it, `age` says how stained it is by height. */
function extrude(m: Mesher, at: (u: number, y: number, s: number) => P3, outline: XY[], s0: number, s1: number, color: string, caps = false, age: (y: number) => number = () => 0) {
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i], b = outline[(i + 1) % outline.length], p = age(a[1]), q = age(b[1]);
    m.tri(at(a[0], a[1], s0), at(b[0], b[1], s0), at(b[0], b[1], s1), color, undefined, undefined, undefined, [p, q, q]);
    m.tri(at(a[0], a[1], s0), at(b[0], b[1], s1), at(a[0], a[1], s1), color, undefined, undefined, undefined, [p, q, p]);
  }
  if (!caps) return;
  for (let i = 1; i + 1 < outline.length; i++) {
    const a = outline[0], b = outline[i], c = outline[i + 1];
    m.tri(at(a[0], a[1], s1), at(b[0], b[1], s1), at(c[0], c[1], s1), color);
    m.tri(at(a[0], a[1], s0), at(c[0], c[1], s0), at(b[0], b[1], s0), color);
  }
}

/** A thin bar from one point to another, `w` thick. */
function bar(m: Mesher, a: P3, b: P3, w: number, color: string) {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1, t = [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l];
  // two directions across it
  const u: P3 = Math.abs(t[1]) > 0.9 ? [1, 0, 0] : [t[2] / Math.hypot(t[0], t[2]), 0, -t[0] / Math.hypot(t[0], t[2])];
  const v: P3 = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]];
  const at = (p: P3, i: number): P3 => {
    const [j, k] = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)[i & 3];
    return [0, 1, 2].map((n) => p[n] + ((u[n] * j + v[n] * k) * w) / 2) as P3;
  };
  for (let i = 0; i < 4; i++) m.quad(at(a, i), at(a, i + 1), at(b, i + 1), at(b, i), color);
}

const rect = (u0: number, u1: number, y0: number, y1: number): XY[] => [[u0, y0], [u1, y0], [u1, y1], [u0, y1]];

/** A square column, `bottom` and `top` half as wide there; dark runs down from its head. */
function column(m: Mesher, x: number, z: number, yaw: number, bottom: number, top: number, y0: number, y1: number, color: string, age = 0.55) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const corner = (h: number, y: number, i: number): P3 => {
    const [u, v] = ([[-h, -h], [-h, h], [h, h], [h, -h]] as const)[i % 4];
    return [x + u * c + v * s, y, z - u * s + v * c];
  };
  const mid = Math.max(y0, y1 - 3), half = bottom + ((top - bottom) * (mid - y0)) / (y1 - y0 || 1);
  for (let i = 0; i < 4; i++) {
    if (mid > y0) m.quad(corner(bottom, y0, i), corner(bottom, y0, i + 1), corner(half, mid, i + 1), corner(half, mid, i), color, undefined, y0 < 0.1 ? 0.25 : 0, 0);
    m.quad(corner(half, mid, i), corner(half, mid, i + 1), corner(top, y1, i + 1), corner(top, y1, i), color, undefined, 0, age);
  }
}

/** Where a track crosses `z` (the first place), or null. */
function xAt(P: number[], z: number) {
  for (let k = 0; k + 3 < P.length; k += 2) {
    const az = P[k + 1], bz = P[k + 3];
    if (az !== bz && (az - z) * (bz - z) <= 0) return P[k] + (P[k + 2] - P[k]) * ((z - az) / (bz - az));
  }
  return null;
}

function inside(x: number, z: number, P: V2[]) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    if ((P[i][1] > z) !== (P[j][1] > z) && x < ((P[j][0] - P[i][0]) * (z - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
  }
  return c;
}

/** The station is the roofed building a track runs through (OpenStreetMap draws only its outline). */
export function stationBuilding() {
  const rail = MAP_DEF.land?.rail;
  if (!rail) return -1;
  return MAP.buildings.findIndex((b) => b.kind === 'roof' && rail.some((t) => {
    for (let k = 0; k + 3 < t.pts.length; k += 2) {
      const ax = t.pts[k], az = t.pts[k + 1], bx = t.pts[k + 2], bz = t.pts[k + 3];
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 4) || 1;
      for (let i = 0; i <= n; i++) if (inside(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n, b.pts)) return true;
    }
    return false;
  }));
}

function bounds(pts: V2[]) {
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

// ---------------------------------------------------------------- the station

export interface StationOptions {
  group: THREE.Group;
  kit: FacadeKit;
  signs: ShopAtlas;
  drive: DriveArea;
  footprint: V2[];
  /** Materials lit up after dark. */
  glowMats: THREE.MeshStandardMaterial[];
}

export function buildStation({ group, kit, signs, drive, footprint, glowMats }: StationOptions) {
  const m = new Mesher();
  const see = new Mesher(); // mesh fencing and glass screens
  const { x0, x1, z0, z1 } = bounds(footprint);
  const zc = (z0 + z1) / 2;
  const tracks = (MAP_DEF.land?.rail ?? []).map((t) => xAt(t.pts, zc)).filter((x): x is number => x !== null && x > x0 && x < x1).sort((a, b) => a - b);
  const xw = tracks[0] ?? x0 + 6, xe = tracks[tracks.length - 1] ?? x1 - 8, xm = (xw + xe) / 2;
  const clear = (x: number, z: number, r: number) => ![[0, 0], [r, r], [r, -r], [-r, r], [-r, -r]].some(([a, b]) => drive.contains(x + a, z + b));
  // (a box from its corners, in either order)
  const block = (bx0: number, bx1: number, y0: number, y1: number, bz0: number, bz1: number, color: string) => m.block((bx0 + bx1) / 2, (y0 + y1) / 2, (bz0 + bz1) / 2, Math.abs(bx1 - bx0), Math.abs(y1 - y0), Math.abs(bz1 - bz0), color);
  const sign = (name: string, bg: string, fg: string, x: number, y: number, z: number, w: number, h: number, ox: number, oz: number, tag?: string) => signs.add({ name, bg, fg, tag }, x, y, z, w, h, ox, oz);
  const red = '#c8232b', white = '#eef0ef', silver = '#cfd3d6', concrete = 'concrete#c6c4be', render = 'plaster#e6e8e7';
  const free = (ax0: number, ax1: number, az0: number, az1: number) => { for (let x = ax0; x <= ax1 + 0.01; x += (ax1 - ax0) / Math.ceil(ax1 - ax0)) for (let z = az0; z <= az1 + 0.01; z += (az1 - az0) / Math.ceil(az1 - az0)) if (drive.contains(x, z)) return false; return true; };

  // ---- street level. The building can't be driven into (as before), so say why at the
  // roads: water-filled barriers there, a stone wall and mesh fence everywhere else.
  for (const F of walls(footprint, 0.5)) {
    const step = 0.25, n = Math.max(1, Math.ceil(F.len / step));
    const open = (i: number) => {
      const s = Math.min(F.len, i * (F.len / n));
      const [ax, , az] = F.p(s, 0, 0.3), [bx, , bz] = F.p(s, 0, -0.3);
      return drive.contains(ax, az) || drive.contains(bx, bz);
    };
    let from = 0, state = open(0);
    for (let i = 1; i <= n; i++) {
      const now = i < n ? open(i) : !state;
      if (now === state) continue;
      const a = (from * F.len) / n, b = (i * F.len) / n;
      if (state) barriers(F, a, b);
      else if (b - a > 0.3) fence(F, a, b);
      from = i;
      state = now;
    }
  }
  function barriers(F: Frame, a: number, b: number) {
    const count = Math.max(1, Math.round((b - a) / 1.5)), w = (b - a) / count;
    for (let i = 0; i < count; i++) {
      const s0 = a + i * w + 0.03, s1 = a + (i + 1) * w - 0.03, c = i % 2 ? '#f2f2ef' : '#d8342b';
      m.quad(F.p(s0, 0, 0), F.p(s1, 0, 0), F.p(s1, 0.9, -0.18), F.p(s0, 0.9, -0.18), c);
      m.quad(F.p(s1, 0, -0.6), F.p(s0, 0, -0.6), F.p(s0, 0.9, -0.42), F.p(s1, 0.9, -0.42), c);
      m.quad(F.p(s0, 0.9, -0.18), F.p(s1, 0.9, -0.18), F.p(s1, 0.9, -0.42), F.p(s0, 0.9, -0.42), c);
      m.quad(F.p(s0, 0, -0.6), F.p(s0, 0, 0), F.p(s0, 0.9, -0.18), F.p(s0, 0.9, -0.42), c);
      m.quad(F.p(s1, 0, 0), F.p(s1, 0, -0.6), F.p(s1, 0.9, -0.42), F.p(s1, 0.9, -0.18), c);
    }
    if (b - a < 3) return;
    const mid = (a + b) / 2, w2 = Math.min(b - a - 0.6, 4.4) / 2;
    for (const s of [mid - w2, mid + w2 - 0.08]) m.box(F, s, s + 0.08, 0, 2.2, -0.34, -0.26, '#5f676e');
    m.box(F, mid - w2, mid + w2, 1.22, 2.18, -0.33, -0.28, '#f4c400');
    const [x, y, z] = F.p(mid, 1.7, -0.27);
    sign('JALAN DITUTUP', '#f4c400', '#141414', x, y, z, w2 * 2 - 0.1, 0.9, F.ox, F.oz, 'ROAD CLOSED');
  }
  function fence(F: Frame, a: number, b: number) {
    m.box(F, a, b, 0, 1.1, -0.35, 0, 'concrete#a39d92', 0.6);
    m.box(F, a, b, 1.1, 1.18, -0.38, 0.03, '#b9b4aa');
    see.rect(F, a, b, 1.18, 2.55, -0.18, '#aab3b8');
    for (let s = a; s < b; s += 2.4) m.box(F, s, s + 0.07, 1.18, 2.6, -0.22, -0.14, '#5f676e');
    m.box(F, a, b, 2.55, 2.62, -0.22, -0.14, '#5f676e');
  }

  // ---- columns in the median and on the far pavement, with their crossbeams
  const colX = [xw, xe + 2.9];
  for (let z = z0 + 4.9; z < z1 - 2; z += 11.4) {
    for (const x of colX) {
      if (!clear(x, z, 0.8)) continue;
      column(m, x, z, 0, 0.72, 0.66, 0, 5.6, concrete);
      column(m, x, z, 0, 0.55, 0.55, 6.2, 9.2, concrete);
    }
    // white ones on the street side, right up to the platforms' outer wall
    if (clear(x1 - 0.95, z, 0.6)) column(m, x1 - 0.95, z, 0, 0.5, 0.5, 0, 9.05, render, 0.3);
    block(x0 + 0.8, x1 - 0.8, 4.98, 5.6, z - 0.45, z + 0.45, 'concrete#c0beb7');
  }

  // ---- concourse: white walls, louvres, a window band and the station's red name boards
  const cw0 = x0 + 2.2, cw1 = x1 - 1.8, cz0 = z0 + 8.9, cz1 = z1 - 8.5;
  block(cw0 - 0.2, cw1 + 0.2, 5.6, 6.2, cz0 - 0.5, cz1 + 0.5, 'concrete#cfd0cd');
  const sides = [
    new Frame(cw0, (cz0 + cz1) / 2, -1, 0, cz1 - cz0),
    new Frame(cw1, (cz0 + cz1) / 2, 1, 0, cz1 - cz0),
    new Frame((cw0 + cw1) / 2, cz0, 0, -1, cw1 - cw0),
    new Frame((cw0 + cw1) / 2, cz1, 0, 1, cw1 - cw0),
  ];
  for (const F of sides) {
    const len = F.len, mid = len / 2;
    m.worn(F, 0, len, 6.2, 9.2, 0, render, 0.3);
    m.box(F, 0.25, len - 0.25, 6.34, 7.56, 0, 0.12, 'blinds#c3c8cb');
    const count = Math.max(1, Math.floor(len / 2.1)), w = len / count;
    const [wx, , wz] = F.p(mid, 0, 0);
    for (let i = 0; i < count; i++) {
      const s = i * w;
      if (s + w > mid - 3.2 && s < mid + 3.2) continue;
      kit.at(wx, wz).win.rect(F, s + 0.18, s + w - 0.18, 7.75, 8.72, 0.03, '#ffffff', windowUv('tinted', i % 3 !== 1));
    }
    m.box(F, 0, len, 7.64, 7.73, 0, 0.1, '#8d949a');
    m.box(F, 0, len, 8.76, 8.85, 0, 0.1, '#8d949a');
    m.box(F, mid - 2.85, mid + 2.85, 7.66, 8.86, 0, 0.14, red);
    const [x, y, z] = F.p(mid, 8.26, 0.16);
    sign('SS 15', red, '#ffffff', x, y, z, 5.5, 1.14, F.ox, F.oz, 'LRT · KELANA JAYA LINE');
  }

  // ---- track level: outer parapets and the posts that carry the roof
  for (const [x, out] of [[x0 + 0.6, -1], [x1 - 0.6, 1]] as const) {
    block(x - 0.14, x + 0.14, 9.0, 11.3, z0 + 1, z1 - 1, render);
    for (let z = z0 + 4; z < z1 - 2; z += 3.15) block(x + out * 0.14, x + out * 0.17, 9.15, 11.3, z - 0.035, z + 0.035, '#aeb4b9');
    block(x + out * 0.14, x + out * 0.19, 10.62, 10.86, z0 + 1, z1 - 1, red);
    // the roof stands on pairs of raking struts
    for (let z = z0 + 5.2; z < z1 - 4; z += 6.3) for (const dz of [-1.5, 1.5]) bar(m, [x, 11.25, z], [x + out * 0.1, 15.1, z + dz], 0.17, '#e6e8ea');
    for (const y of [13.55, 13.95, 14.35]) block(x + out * 0.14, x + out * 0.2, y, y + 0.14, z0 + 3, z1 - 3, '#b4bbc0');
  }

  // ---- the island platform between the tracks, with its edge screens
  const pw = xw + 1.75, pe = xe - 1.75;
  block(pw + 0.55, pe - 0.55, 9.2, 11.6, z0 + 6, z1 - 10, 'blinds#b4b9bd');
  block(pw, pe, 11.6, 11.95, z0 + 6, z1 - 10, concrete);
  for (const [x, inward] of [[pw, 1], [pe, -1]] as const) {
    block(x + inward * 0.3, x + inward * 0.45, 11.95, 11.97, z0 + 6, z1 - 10, '#e2b42b');
    for (let z = z0 + 6; z <= z1 - 10; z += 2.1) block(x - 0.04, x + 0.04, 11.95, 13.45, z - 0.04, z + 0.04, '#eef0f2');
    block(x - 0.05, x + 0.05, 13.4, 13.48, z0 + 6, z1 - 10, '#8d949a');
    see.quad([x, 12.05, z0 + 6], [x, 12.05, z1 - 10], [x, 13.4, z1 - 10], [x, 13.4, z0 + 6], '#bfe0ea');
  }

  // ---- the roof: two curved metal wings, a raised clerestory, white arched trusses
  const xa = x0 + 0.35, xb = x1 - 0.35, ra = z0 + 3.9, rb = z1 - 3.4;
  const eave = 15.1, knee = 17.1, wing = 7;
  const at = (u: number, y: number, s: number): P3 => [u, y, s];
  /** How high the roof is over x: a wing curves up from its eave to the clerestory. */
  const roofAt = (x: number) => {
    const t = x < xm ? (x - xa) / (xm - 2.6 - xa) : (xb - x) / (xb - xm - 2.6);
    return eave + (knee - eave) * Math.sin((Math.min(1, Math.max(0, t)) * Math.PI) / 2);
  };
  for (const [e, k] of [[xa, xm - 2.6], [xb, xm + 2.6]] as const) for (let i = 0; i < wing; i++) {
    const p = e + ((k - e) * i) / wing, q = e + ((k - e) * (i + 1)) / wing, [l, r] = p < q ? [p, q] : [q, p];
    m.quad([l, roofAt(l), rb], [r, roofAt(r), rb], [r, roofAt(r), ra], [l, roofAt(l), ra], 'metal#cfd4d8');
    m.quad([r, roofAt(r) - 0.12, rb], [l, roofAt(l) - 0.12, rb], [l, roofAt(l) - 0.12, ra], [r, roofAt(r) - 0.12, ra], 'metal#c3c8cc');
    for (const [z, front] of [[rb, 1], [ra, -1]] as const) {
      const [f, g] = front > 0 ? [l, r] : [r, l];
      m.quad([f, roofAt(f) - 0.3, z], [g, roofAt(g) - 0.3, z], [g, roofAt(g) + 0.04, z], [f, roofAt(f) + 0.04, z], '#e3e6e8');
    }
  }
  extrude(m, at, [[xm - 3.3, 17.6], [xm, 18.15], [xm + 3.3, 17.6], [xm + 3.3, 17.72], [xm, 18.27], [xm - 3.3, 17.72]], ra, rb, 'metal#c9ced2', true);
  for (const x of [xa, xb]) block(x - 0.07, x + 0.07, eave - 0.42, eave + 0.06, ra - 0.05, rb + 0.05, white);
  for (const x of [xm - 2.7, xm + 2.7]) for (let z = ra + 0.2; z < rb; z += 3.9) block(x - 0.07, x + 0.07, knee - 0.1, 17.65, z - 0.07, z + 0.07, '#8d949a');
  for (let z = ra + 0.1; z < rb; z += (rb - ra - 0.2) / 9) {
    const n = 12;
    const chord = (i: number): XY => {
      const t = i / n;
      return [xa + 0.1 + (xb - xa - 0.2) * t, 14.75 + 4 * 1.75 * t * (1 - t)];
    };
    for (let i = 0; i < n; i++) {
      const [ax, ay] = chord(i), [bx, by] = chord(i + 1);
      extrude(m, at, [[ax, ay - 0.09], [bx, by - 0.09], [bx, by + 0.09], [ax, ay + 0.09]], z - 0.08, z + 0.08, white, true);
      const top = roofAt(bx) - 0.12;
      if (i < n - 1 && top - by > 0.15) block(bx - 0.05, bx + 0.05, by, top, z - 0.05, z + 0.05, white);
    }
  }

  // ---- lamps under the roof, along both platform edges; they glow after dark
  const lamp = new Mesher();
  for (const x of [pw + 0.9, pe - 0.9]) {
    const y = roofAt(x) - 0.55;
    for (let z = ra + 0.8; z + 1.5 < rb; z += 3.1) {
      lamp.block(x, y, z + 0.75, 0.24, 0.09, 1.5, '#f4f6f7');
      block(x - 0.02, x + 0.02, y + 0.04, y + 0.45, z + 0.73, z + 0.77, '#8d949a');
    }
  }
  const lit = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: '#fff0cc', emissiveIntensity: 0.1, roughness: 0.5 });
  lit.userData.glow = 0.9;
  glowMats.push(lit);
  group.add(lamp.build(lit));

  // ---- radio mast: a red and white lattice
  const mx = x1 - 1.6, mz = z1 - 17.5, leg = 0.42;
  for (let y = 15, i = 0; y < 26.9; y += 1.5, i++) {
    const c = (i >> 1) % 2 ? '#e9e9e6' : red, foot = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [mx + a * leg, y, mz + b * leg] as P3);
    foot.forEach((p, k) => { const q = foot[(k + 1) % 4]; bar(m, p, [p[0], y + 1.5, p[2]], 0.09, c); bar(m, p, [q[0], y + 1.5, q[2]], 0.05, c); });
  }

  // ---- a tower by the street, clad in grey louvres from the ground up to the roof
  const tw = [x1 - 6.8, x1 - 0.3, z1 - 15, z1 - 0.5] as const;
  if (free(...tw)) {
    block(tw[0], tw[1], 3.1, 14.7, tw[2], tw[3], 'blinds#989b93');
    block(tw[0], tw[1], 0, 3.1, tw[2], tw[3], render);
    block(tw[0] - 0.05, tw[1] + 0.12, 14.7, 15, tw[2] - 0.12, tw[3] + 0.12, '#dfe1df');
    for (const F of walls([[tw[0], tw[2]], [tw[1], tw[2]], [tw[1], tw[3]], [tw[0], tw[3]]])) m.rect(F, F.len / 2 - 0.5, F.len / 2 + 0.5, 0, 2.2, 0.03, '#6d7276');
  }

  // ---- the stair up from the SS17 pavement and the link bridge over the road
  const sx0 = x0 - 10.35, sx1 = x0 - 7.75, foot = z1 - 12.5, head = foot - 18;
  if (clear((sx0 + sx1) / 2, foot - 6, 1.1) && clear((sx0 + sx1) / 2, head, 1.1)) {
    // (u is -z here, so the outline runs from the foot of the stair up to its head)
    const slope = (u: number, y: number, s: number): P3 => [s, y, -u];
    const ramp = (a: number, b: number, h0: number, h1: number, color: string) => extrude(m, slope, [[-foot, h0], [-head, 6.2 + h0], [-head, 6.2 + h1], [-foot, h1]], a, b, color, true);
    ramp(sx0, sx1, -0.02, 0.28, 'concrete#a9adb0');
    for (const x of [sx0, sx1 - 0.1]) ramp(x, x + 0.1, 0.28, 1.35, silver);
    ramp(sx0 - 0.1, sx1 + 0.1, 2.55, 2.75, 'metal#b4bbc0');
    for (const x of [sx0 + 0.04, sx1 - 0.04]) see.quad([x, 1.35, foot], [x, 7.55, head], [x, 8.75, head], [x, 2.55, foot], '#bfe0ea');
    for (let i = 0; i <= 9; i++) {
      const z = foot - ((foot - head) * i) / 9, y = (6.2 * i) / 9;
      for (const x of [sx0, sx1 - 0.08]) block(x, x + 0.08, y + 0.28, y + 2.6, z - 0.05, z + 0.05, '#8d949a');
      if (i % 3 === 2) block((sx0 + sx1) / 2 - 0.2, (sx0 + sx1) / 2 + 0.2, 0, y, z - 0.2, z + 0.2, concrete);
    }
    // landing and bridge
    const lz0 = head - 3.6, lz1 = head;
    block(sx0, cw0, 5.9, 6.2, lz0, lz1, concrete);
    block((sx0 + sx1) / 2 - 0.3, (sx0 + sx1) / 2 + 0.3, 0, 5.9, lz0 + 1.2, lz0 + 1.8, concrete);
    for (const [z, out] of [[lz0, -1], [lz1, 1]] as const) {
      block(z === lz1 ? sx1 : sx0, cw0, 6.2, 7.25, z - 0.06, z + 0.06, silver);
      see.quad([sx1, 7.25, z], [cw0, 7.25, z], [cw0, 8.55, z], [sx1, 8.55, z], '#bfe0ea');
      for (let x = sx1; x <= cw0; x += 2) block(x - 0.05, x + 0.05, 7.25, 8.6, z - 0.05, z + 0.05, '#8d949a');
      sign('LRT SS 15', '#ffffff', red, (sx1 + cw0) / 2, 6.72, z + out * 0.08, 4.6, 0.86, 0, out);
    }
    block(sx0 - 0.1, cw0, 8.55, 8.8, lz0 - 0.15, lz1 + 0.1, 'metal#b4bbc0');
  }

  // ---- the street entrance: louvred walls under a big folded canopy, and the covered stair
  // from it up to the concourse, clad in ribbed metal
  const ex = [x1 - 0.7, x1 + 4.3] as const, ez = [z0 - 46, z0 - 34] as const;
  if (free(ex[0], ex[1] + 0.8, ez[0] - 1.2, ez[1])) {
    block(ex[0], ex[1], 0, 0.3, ez[0], ez[1], concrete);
    block(ex[0], ex[1], 0.3, 3.7, ez[0], ez[1], 'blinds#857d74');
    const street = new Frame(ex[1], (ez[0] + ez[1]) / 2, 1, 0, ez[1] - ez[0]), end = new Frame((ex[0] + ex[1]) / 2, ez[0], 0, -1, ex[1] - ex[0]);
    for (const [F, a, b] of [[street, 7.2, 10.6], [end, 0.9, 4.1]] as const) {
      // the way in: dark, with the first steps showing
      m.rect(F, a, b, 0.3, 2.75, 0.03, '#25282b');
      for (let i = 0; i < 5; i++) m.rect(F, a + 0.15, b - 0.15, 0.3 + i * 0.2, 0.42 + i * 0.2, 0.05, i % 2 ? '#8d8f8f' : '#a9abaa');
      m.box(F, a - 0.25, b + 0.25, 2.8, 3.42, 0, 0.14, red);
      const [x, y, z] = F.p((a + b) / 2, 3.11, 0.16);
      sign('SS 15', red, '#ffffff', x, y, z, b - a + 0.4, 0.56, F.ox, F.oz);
    }
    // the canopy, its panels folding down to the ground at the far end
    const c0 = ex[0] - 0.3, c1 = ex[1] + 1.1, n0 = ez[0] - 1.6, n1 = ez[1] + 0.6;
    m.quad([c0, 4.9, n1], [c1, 4.35, n1], [c1, 4.35, n0], [c0, 4.9, n0], 'panels#d5d7d6');
    m.quad([c1, 3.75, n1], [c0, 3.75, n1], [c0, 3.75, n0], [c1, 3.75, n0], '#8f9294');
    m.quad([c1, 3.75, n1], [c1, 3.75, n0], [c1, 4.35, n0], [c1, 4.35, n1], 'panels#cdd0d0');
    m.quad([c1, 3.75, n0], [c0, 3.75, n0], [c0, 4.9, n0], [c1, 4.35, n0], 'panels#cdd0d0');
    m.quad([c0, 3.75, n0], [c0, 3.75, n1], [c0, 4.9, n1], [c0, 4.9, n0], 'panels#c3c6c6');
    m.quad([c1, 0, n1], [c1, 3.75, n1 - 1.6], [c1, 4.35, n1 - 1.4], [c1, 0, n1 + 0.8], 'panels#cdd0d0');
    m.quad([c1 - 0.25, 0, n1 + 0.8], [c1 - 0.25, 4.35, n1 - 1.4], [c1 - 0.25, 3.75, n1 - 1.6], [c1 - 0.25, 0, n1], 'panels#a9acac');
    // (u is z, so the outline runs from the foot of the stair up to the concourse)
    const run = (u: number, y: number, s: number): P3 => [s, y, u], sx = [x1 - 1.05, x1 + 2.15] as const, zt = cz0 - 1.5;
    extrude(m, run, [[ez[1] - 0.5, 0.7], [zt, 6.0], [zt, 9.3], [ez[1] - 0.5, 4]], sx[0], sx[1], 'metal#c5cacc', true, (y) => (y > 3.9 ? 0.25 : 0));
    for (let i = 1; i < 5; i++) { const z = ez[1] + ((zt - ez[1]) * i) / 5; if (clear((sx[0] + sx[1]) / 2, z, 0.5)) column(m, (sx[0] + sx[1]) / 2, z, 0, 0.3, 0.3, 0, 0.7 + (5.3 * i) / 5, concrete, 0.3); }
    block(cw1 - 0.1, sx[1], 5.7, 9.3, zt - 0.1, zt + 4.4, render);
    block(cw1 - 0.2, sx[1] + 0.15, 9.3, 9.5, zt - 0.3, zt + 4.6, 'metal#c5cacc');
    for (const z of [zt + 0.9, zt + 3.4]) if (clear(sx[1] - 0.6, z, 0.5)) column(m, sx[1] - 0.6, z, 0, 0.35, 0.35, 0, 5.7, render, 0.3);
    // a covered walk along the car park beyond it
    for (let z = ez[0] - 1.8, i = 0; z > ez[0] - 60; z -= 3.6, i++) {
      const x = x1 - 0.2;
      if (!free(x - 1.4, x + 1.4, z - 3.6, z)) continue;
      for (const o of [-1.1, 1.1]) block(x + o - 0.05, x + o + 0.05, 0, 2.75, z - 0.1, z, '#5f676e');
      m.quad([x - 1.4, 2.7, z], [x + 1.4, 3.05, z], [x + 1.4, 3.05, z - 3.6], [x - 1.4, 2.7, z - 3.6], 'metal#6d7478');
      m.quad([x + 1.4, 3.0, z], [x - 1.4, 2.65, z], [x - 1.4, 2.65, z - 3.6], [x + 1.4, 3.0, z - 3.6], 'metal#8b9296');
      see.quad([x - 1.15, 0.15, z - 3.6], [x - 1.15, 0.15, z], [x - 1.15, 1.15, z], [x - 1.15, 1.15, z - 3.6], '#aab3b8');
    }
  }

  group.add(m.build(surfaceMaterial({ roughness: 0.75, metalness: 0.05 }), { cast: true, receive: true }, true));
  if (!see.empty) group.add(see.build(new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false, roughness: 0.2 })));
}

// ---------------------------------------------------------------- the viaduct

/** Box girder, seen end on (deck top at 0). */
const GREY = 'concrete#bdbcb6';
const GIRDER: XY[] = [[-1.35, -1.6], [1.35, -1.6], [1.7, -0.55], [2.3, -0.35], [2.3, 0], [-2.3, 0], [-2.3, -0.35], [-1.7, -0.55]];

function buildDeck(m: Mesher, rail: Rail[], drive: DriveArea) {
  const station = stationBuilding();
  const keep = station >= 0 ? bounds(MAP.buildings[station].pts) : null;
  const inStation = (x: number, z: number) => !!keep && x > keep.x0 - 3 && x < keep.x1 + 3 && z > keep.z0 - 4 && z < keep.z1 + 4;
  for (const t of rail) {
    const P = t.pts, y = t.y;
    let post = 0.6;
    for (let k = 0; k + 3 < P.length; k += 2) {
      const ax = P[k], az = P[k + 1], bx = P[k + 2], bz = P[k + 3];
      const l = Math.hypot(bx - ax, bz - az);
      if (l < 0.05) continue;
      const tx = (bx - ax) / l, tz = (bz - az) / l;
      const at = (u: number, v: number, s: number): P3 => [ax + tx * s + tz * u, y + v, az + tz * s - tx * u];
      extrude(m, at, GIRDER, -0.08, l + 0.08, GREY, false, (v) => (v > -0.6 ? 0.62 : 0.06));
      for (const side of [1, -1]) {
        extrude(m, at, rect(side * 2.2 - 0.1, side * 2.2 + 0.1, 0, 0.85), -0.05, l + 0.05, GREY, false, (v) => (v > 0.5 ? 0.6 : 0.25));
        extrude(m, at, rect(side * 2.2 - 0.15, side * 2.2 + 0.15, 0.85, 0.96), -0.05, l + 0.05, GREY);
        // a pipe rail along the top, with a post every couple of metres
        for (const v of [1.45, 1.9]) extrude(m, at, rect(side * 2.24 - 0.025, side * 2.24 + 0.025, v, v + 0.05), 0, l, '#c9ced2');
        for (let d = post; d < l; d += 2.4) extrude(m, at, rect(side * 2.24 - 0.03, side * 2.24 + 0.03, 0.96, 1.9), d, d + 0.06, '#c9ced2', true);
        extrude(m, at, rect(side * 0.72 - 0.06, side * 0.72 + 0.06, 0.02, 0.17), -0.03, l + 0.03, '#46423f');
      }
      extrude(m, at, rect(-1.2, 1.2, 0, 0.03), -0.05, l + 0.05, '#8d8679'); // plinths
      extrude(m, at, rect(-0.24, 0.24, 0.03, 0.1), -0.03, l + 0.03, '#a3a9af'); // the motor's reaction rail
      post = (((post - l) % 2.4) + 2.4) % 2.4;
    }
  }

  // Portal frames every 30 m, carrying both running lines, legs clear of the streets.
  const main = rail.slice().sort((a, b) => length(b.pts) - length(a.pts)).slice(0, 2);
  const free = (x: number, z: number) => ![[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => drive.contains(x + a, z + b)) && drive.kerbDistance(x, z, 1.2) > 0.8;
  /** The rainwater pipe down one face of a pier. */
  const drain = (x: number, z: number, yaw: number, half: number, top: number) => {
    const c = Math.cos(yaw), s = Math.sin(yaw), u = half * 0.35, v = half + 0.09;
    m.block(x + u * c + v * s, top / 2, z - u * s + v * c, 0.17, top, 0.17, '#d9dad7', yaw);
  };
  const done = new Set<Rail>();
  if (main.length === 2) {
    const [A, B] = main;
    for (const p of along(A.pts, 14, 30)) {
      const q = nearest(B.pts, p.x, p.z);
      if (q.d > 22 || q.d < 3 || inStation(p.x, p.z)) continue;
      const ux = (q.x - p.x) / q.d, uz = (q.z - p.z) / q.d;
      // the nearest clear spot to each track, looking along the line through both
      const leg = (ox: number, oz: number, out: number) => {
        for (const o of [0, 1, 2, -1, 3, 4, -2, 5, 6, -3]) {
          const x = ox + ux * o * out, z = oz + uz * o * out;
          if (free(x, z)) return { x, z, s: (x - p.x) * ux + (z - p.z) * uz };
        }
        return null;
      };
      const l0 = leg(p.x, p.z, -1), l1 = leg(q.x, q.z, 1);
      if (!l0 || !l1 || l1.s - l0.s < 4) continue;
      const yaw = Math.atan2(ux, uz), y = A.y;
      for (const l of [l0, l1]) { column(m, l.x, l.z, yaw, 0.78, 0.78, 0, y - 2.6, GREY); drain(l.x, l.z, yaw, 0.78, y - 2.6); }
      const s0 = Math.min(l0.s - 0.9, -2.2), s1 = Math.max(l1.s + 0.9, q.d + 2.2);
      m.block(p.x + ux * ((s0 + s1) / 2), y - 2.15, p.z + uz * ((s0 + s1) / 2), 1.7, 1.1, s1 - s0, GREY, yaw, 0.85);
      done.add(A).add(B);
    }
  }
  // Anywhere else (and on the branch line): single columns with a hammerhead.
  for (const t of rail) {
    for (const p of along(t.pts, 12, 28)) {
      if (inStation(p.x, p.z) || !free(p.x, p.z)) continue;
      if (done.has(t) && main.some((o) => o !== t && nearest(o.pts, p.x, p.z).d < 22)) continue;
      column(m, p.x, p.z, p.yaw, 0.78, 0.78, 0, t.y - 2.3, GREY);
      drain(p.x, p.z, p.yaw, 0.78, t.y - 2.3);
      m.block(p.x, t.y - 1.95, p.z, 4.2, 0.7, 1.7, GREY, p.yaw, 0.85);
    }
  }
}

function length(P: number[]) {
  let L = 0;
  for (let k = 0; k + 3 < P.length; k += 2) L += Math.hypot(P[k + 2] - P[k], P[k + 3] - P[k + 1]);
  return L;
}

/** Points every `step` metres along a track, starting at `first`. */
function along(P: number[], first: number, step: number) {
  const out: { x: number; z: number; yaw: number }[] = [];
  let s0 = 0, next = first;
  for (let k = 0; k + 3 < P.length; k += 2) {
    const ax = P[k], az = P[k + 1], bx = P[k + 2], bz = P[k + 3], l = Math.hypot(bx - ax, bz - az);
    for (; next < s0 + l; next += step) {
      const f = (next - s0) / (l || 1);
      out.push({ x: ax + (bx - ax) * f, z: az + (bz - az) * f, yaw: Math.atan2(bx - ax, bz - az) });
    }
    s0 += l;
  }
  return out;
}

function nearest(P: number[], x: number, z: number) {
  let best = { x: 0, z: 0, d: Infinity };
  for (let k = 0; k + 3 < P.length; k += 2) {
    const ax = P[k], az = P[k + 1], ex = P[k + 2] - ax, ez = P[k + 3] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
    const px = ax + ex * t, pz = az + ez * t, d = Math.hypot(px - x, pz - z);
    if (d < best.d) best = { x: px, z: pz, d };
  }
  return best;
}

// ---------------------------------------------------------------- the trains

const CARS = 4, CAR = 16.75, GAP = 0.7;
/** The next train comes this far (metres of running) after the last one has left. */
const HEADWAY = 3 * (13 + 0.6) + 900;

/** A car body's cross-section: half-width `hw`, roof at `top`. */
const section = (hw: number, top: number): XY[] => [
  [-hw, 0.9], [hw, 0.9], [hw, top - 0.5], [hw * 0.935, top - 0.25], [hw * 0.68, top - 0.07], [0, top], [-hw * 0.68, top - 0.07], [-hw * 0.935, top - 0.25], [-hw, top - 0.5],
];

/** One car, nose toward +z if it's an end car: the painted body and the windows that light up. */
function carGeometry(nose: boolean) {
  const body = new Mesher(), glass = new Mesher();
  const H = CAR / 2;
  const at = (u: number, y: number, s: number): P3 => [u, y, s];
  const white = '#eef1f4', navy = '#141d36', blue = '#1f3fa8', dark = '#2b2f34';
  const full = section(1.325, 3.45);
  const loft = (A: XY[], sa: number, B: XY[], sb: number) => {
    for (let i = 0; i < A.length; i++) {
      const j = (i + 1) % A.length;
      body.quad(at(A[i][0], A[i][1], sa), at(A[j][0], A[j][1], sa), at(B[j][0], B[j][1], sb), at(B[i][0], B[i][1], sb), white);
    }
  };
  const cap = (pts: XY[], s: number, front: boolean, color: string) => {
    for (let i = 1; i + 1 < pts.length; i++) {
      const [a, b, c] = [pts[0], pts[i], pts[i + 1]];
      if (front) body.tri(at(a[0], a[1], s), at(b[0], b[1], s), at(c[0], c[1], s), color);
      else body.tri(at(a[0], a[1], s), at(c[0], c[1], s), at(b[0], b[1], s), color);
    }
  };
  /** A flat panel on both sides of the car, `u` out from the middle. */
  const side = (m: Mesher, u: number, s0: number, s1: number, y0: number, y1: number, color: string) => {
    m.quad(at(u, y0, s1), at(u, y0, s0), at(u, y1, s0), at(u, y1, s1), color);
    m.quad(at(-u, y0, s0), at(-u, y0, s1), at(-u, y1, s1), at(-u, y1, s0), color);
  };
  cap(full, -H, false, '#cfd4da');
  if (nose) {
    const B = section(1.27, 3.28), C = section(1.05, 1.75);
    extrude(body, at, full, -H, H - 2.4, white);
    loft(full, H - 2.4, B, H - 1.1);
    loft(B, H - 1.1, C, H);
    cap(C, H, true, white);
    // the windscreen on the sloping nose, in its blue V
    const slope = (u: number, t: number, lift: number): P3 => [u, 1.75 + 1.53 * t + 0.58 * lift, H - 1.1 * t + 0.81 * lift];
    body.quad(slope(-0.5, -0.02, 0.05), slope(0.5, -0.02, 0.05), slope(1.02, 0.97, 0.05), slope(-1.02, 0.97, 0.05), blue);
    body.quad(slope(-0.7, 0.14, 0.075), slope(0.7, 0.14, 0.075), slope(0.72, 0.9, 0.075), slope(-0.72, 0.9, 0.075), navy);
    body.tri(at(-0.52, 1.74, H + 0.02), at(0, 1.3, H + 0.02), at(0.52, 1.74, H + 0.02), blue);
    for (const u of [-0.72, 0.72]) {
      body.quad(at(u - 0.17, 1.14, H + 0.02), at(u + 0.17, 1.14, H + 0.02), at(u + 0.17, 1.34, H + 0.02), at(u - 0.17, 1.34, H + 0.02), '#fbfdff');
      body.quad(at(u - 0.1, 1.0, H + 0.02), at(u + 0.1, 1.0, H + 0.02), at(u + 0.1, 1.09, H + 0.02), at(u - 0.1, 1.09, H + 0.02), '#c02c2c');
    }
    body.block(0, 0.75, H - 0.2, 0.7, 0.3, 0.5, dark); // coupler
  } else {
    extrude(body, at, full, -H, H, white);
    cap(full, H, true, '#cfd4da');
  }
  const front = nose ? H - 2.45 : H - 0.3;
  side(glass, 1.335, -H + 0.3, front, 1.95, 2.76, navy);
  side(body, 1.34, -H + 0.05, nose ? H - 1.2 : H - 0.05, 1.28, 1.43, '#c8232b');
  side(body, 1.34, -H + 0.05, front, 2.84, 2.93, blue);
  for (const s of [-5.6, -0.6, nose ? 4.1 : 4.4]) {
    side(body, 1.348, s - 0.7, s + 0.7, 0.95, 2.86, '#dde1e6');
    side(body, 1.356, s - 0.012, s + 0.012, 0.95, 2.86, '#59616b');
    for (const w of [-0.37, 0.37]) side(glass, 1.362, s + w - 0.22, s + w + 0.22, 1.72, 2.68, navy);
  }
  // underframe, bogies, roof units, gangways
  extrude(body, at, rect(-1.18, 1.18, 0.45, 0.9), -H + 0.25, H - (nose ? 0.7 : 0.25), '#3a3f45', true);
  for (const s of [-H + 3.2, H - 3.4]) body.block(0, 0.28, s, 2.1, 0.46, 2.3, '#1d1f22');
  for (const s of [-3.2, 2.6]) body.block(0, 3.53, s, 1.6, 0.24, 3.4, '#c3c8ce');
  extrude(body, at, rect(-1.08, 1.08, 1.0, 3.12), -H - GAP / 2, -H, dark);
  if (!nose) extrude(body, at, rect(-1.08, 1.08, 1.0, 3.12), H, H + GAP / 2, dark);
  return { body: body.build(new THREE.MeshBasicMaterial()).geometry, glass: glass.build(new THREE.MeshBasicMaterial()).geometry };
}

/** The operator's name on the side of the end cars. */
function labelTexture() {
  if (!hasDOM) return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#eef1f4';
  g.fillRect(0, 0, 256, 64);
  g.font = 'italic 900 46px "Arial Black", Arial, sans-serif';
  g.textBaseline = 'middle';
  const w = g.measureText('rapid').width, total = w + g.measureText('KL').width + 4;
  g.fillStyle = '#d2232a';
  g.fillText('rapid', (256 - total) / 2, 34);
  g.fillStyle = '#1f3fa8';
  g.fillText('KL', (256 - total) / 2 + w + 4, 34);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The viaduct and a train going along each track, again and again. */
export function buildViaduct(group: THREE.Group, rail: Rail[], drive: DriveArea) {
  const deck = new Mesher();
  buildDeck(deck, rail, drive);
  group.add(deck.build(surfaceMaterial({ roughness: 0.92 }), { cast: true, receive: true }, true));

  const tracks = rail.filter((t) => length(t.pts) > 120).map((t) => {
    const s = [0];
    for (let k = 0; k + 3 < t.pts.length; k += 2) s.push(s[s.length - 1] + Math.hypot(t.pts[k + 2] - t.pts[k], t.pts[k + 3] - t.pts[k + 1]));
    return { pts: t.pts, s, y: t.y };
  });
  if (!tracks.length) return null;

  const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.15 });
  const windows = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.35, emissive: '#ffe2a8', emissiveIntensity: 0 });
  const instanced = (g: THREE.BufferGeometry, mat: THREE.Material, cast: boolean) => {
    const im = new THREE.InstancedMesh(g, mat, tracks.length * 2);
    im.castShadow = cast;
    im.receiveShadow = true;
    im.frustumCulled = false;
    im.name = 'lrt train';
    group.add(im);
    return im;
  };
  const endGeo = carGeometry(true), midGeo = carGeometry(false);
  const ends = [instanced(endGeo.body, paint, true), instanced(endGeo.glass, windows, false)];
  const mids = [instanced(midGeo.body, paint, true), instanced(midGeo.glass, windows, false)];
  const label = labelTexture();
  if (label) {
    const g = new Mesher();
    const s0 = 1.05, s1 = 2.85, y0 = 1.5, y1 = 1.9, u = 1.35;
    g.quad([u, y0, s1], [u, y0, s0], [u, y1, s0], [u, y1, s1], '#ffffff', [0, 0, 1, 1]);
    g.quad([-u, y0, s0], [-u, y0, s1], [-u, y1, s1], [-u, y1, s0], '#ffffff', [0, 0, 1, 1]);
    const geo = g.build(new THREE.MeshBasicMaterial()).geometry;
    ends.push(instanced(geo, new THREE.MeshStandardMaterial({ map: label, roughness: 0.4 }), false));
  }

  const trains = tracks.map((t, i) => ({ t, s: (i * 137) % t.s[t.s.length - 1], v: 16 }));
  type Track = (typeof tracks)[number];
  const point = (t: Track, d: number) => {
    const S = t.s;
    let k = 0;
    while (k + 2 < S.length && S[k + 1] < d) k++;
    const l = S[k + 1] - S[k] || 1, f = Math.max(0, Math.min(1, (d - S[k]) / l));
    const ax = t.pts[2 * k], az = t.pts[2 * k + 1], bx = t.pts[2 * k + 2], bz = t.pts[2 * k + 3];
    return { x: ax + (bx - ax) * f, z: az + (bz - az) * f, yaw: Math.atan2(bx - ax, bz - az) };
  };
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), pos = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  /** A car on the rails at distance d: it lies along the chord between its bogies. */
  const seat = (t: Track, d: number, turned: boolean) => {
    const p = point(t, d), a = point(t, d - 5.5), b = point(t, d + 5.5);
    const yaw = Math.hypot(b.x - a.x, b.z - a.z) > 1 ? Math.atan2(b.x - a.x, b.z - a.z) : p.yaw;
    return m.compose(pos.set(p.x, t.y + 0.12, p.z), q.setFromAxisAngle(up, turned ? yaw + Math.PI : yaw), one);
  };
  const place = () => {
    trains.forEach((tr, i) => {
      const L = tr.t.s[tr.t.s.length - 1];
      for (let c = 0; c < CARS; c++) {
        const d = tr.s - c * (CAR + GAP) - CAR / 2;
        const end = c === 0 || c === CARS - 1;
        const k = i * 2 + (end ? (c === 0 ? 0 : 1) : c - 1);
        if (d < 0 || d > L) m.makeScale(0, 0, 0);
        else seat(tr.t, d, c === CARS - 1);
        for (const im of end ? ends : mids) im.setMatrixAt(k, m);
      }
    });
    for (const im of [...ends, ...mids]) im.instanceMatrix.needsUpdate = true;
  };
  place();
  // After dark the windows are lit, with head lamps at the front and red ones at the back.
  const lamps = { m: new THREE.Matrix4(), spots: { head: [] as THREE.Vector3[], tail: [] as THREE.Vector3[] }, length: 0 };
  const fore = [new THREE.Vector3(0.72, 1.22, 0), new THREE.Vector3(-0.72, 1.22, 0)], back = fore.map((v) => v.clone());
  const total = CARS * CAR + (CARS - 1) * GAP;
  return {
    tick: (dt: number) => {
      windows.emissiveIntensity = VEHICLE_NIGHT.on ? 0.55 : 0;
      for (const tr of trains) {
        tr.s += tr.v * dt;
        // Off the end: the next one comes along after a while (a train every couple of minutes).
        if (tr.s > tr.t.s[tr.t.s.length - 1] + HEADWAY) tr.s = 0;
      }
      place();
    },
    lights: (n: NightLights) => {
      for (const tr of trains) {
        const L = tr.t.s[tr.t.s.length - 1];
        // (just clear of the two noses, or the glow is hidden inside them)
        for (const [d, head] of [[tr.s + 0.1, true], [tr.s - total - 0.1, false]] as const) {
          if (d < 0 || d > L) continue;
          const p = point(tr.t, d);
          lamps.m.compose(pos.set(p.x, tr.t.y + 0.12, p.z), q.setFromAxisAngle(up, p.yaw), one);
          lamps.spots.head = head ? fore : [];
          lamps.spots.tail = head ? [] : back;
          n.vehicle(lamps);
        }
      }
    },
  };
}
