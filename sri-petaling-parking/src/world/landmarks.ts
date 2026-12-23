import * as THREE from 'three';
import { FacadeKit, Frame, shade, windowUv, type WindowKind } from './facadeKit.ts';
import { hash } from './shoplots.ts';
import type { V2 } from './mapData.ts';
import type { SignSpec } from './shopSigns.ts';

// The buildings that aren't rows of shop lots. Each is drawn over its own map footprint:
// the walls stay where the colliders are; towers stand back inside it, higher than a car
// will ever matter.

export type LandmarkKind = 'courtyard' | 'subang' | 'asiae' | 'asiaeWing' | 'market' | 'carpark' | 'podium' | 'offices';

/** A board the landmark wants on one of its walls. */
export interface LandmarkSign { at: [number, number, number]; w: number; h: number; face: [number, number]; sign: SignSpec }

export interface LandmarkCtx {
  kit: FacadeKit;
  /** Walls and roof of a footprint, casting shadows. */
  prism(pts: V2[], y0: number, y1: number, color: string): void;
}

/** Twice the signed area: which way round the footprint goes. */
function turn(pts: V2[]) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a;
}

/** Every wall of a footprint, facing out. */
export function walls(pts: V2[], min = 1.5) {
  const k = turn(pts) > 0 ? 1 : -1;
  const out: Frame[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const ex = b[0] - a[0], ez = b[1] - a[1], len = Math.hypot(ex, ez);
    if (len >= min) out.push(new Frame((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (k * ez) / len, (-k * ex) / len, len));
  }
  return out;
}

/** A rectangle `k` of the footprint's size, lined up with its longest wall. */
function inset(pts: V2[], k: number, shift = 0): V2[] {
  let ux = 1, uz = 0, best = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > best) { best = l; ux = (b[0] - a[0]) / l; uz = (b[1] - a[1]) / l; }
  }
  const us = pts.map(([x, z]) => x * ux + z * uz), vs = pts.map(([x, z]) => -x * uz + z * ux);
  const u = (Math.min(...us) + Math.max(...us)) / 2 + shift * (Math.max(...us) - Math.min(...us));
  const v = (Math.min(...vs) + Math.max(...vs)) / 2;
  const hu = ((Math.max(...us) - Math.min(...us)) / 2) * k, hv = ((Math.max(...vs) - Math.min(...vs)) / 2) * k;
  return ([[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]] as const).map(([a, b]) => [ux * (u + a) - uz * (v + b), uz * (u + a) + ux * (v + b)] as V2);
}

const mid = (F: Frame) => F.p(F.len / 2, 0, 0);

/** Rows of windows up a wall: one picture per bay per storey, a slab line between storeys. */
function glazing(kit: FacadeKit, F: Frame, y0: number, y1: number, storey: number, bay: number, kind: WindowKind, slab: string | null, seed: number, gap = 0.12, sill = 0.55) {
  const [x, , z] = mid(F), m = kit.at(x, z);
  const n = Math.max(1, Math.round(F.len / bay)), w = F.len / n;
  const rows = Math.max(1, Math.round((y1 - y0) / storey)), h = (y1 - y0) / rows;
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < n; i++) {
      const lit = (hash(seed, r * 97 + i) & 15) < 5;
      m.win.rect(F, i * w + gap, (i + 1) * w - gap, y0 + r * h + sill, y0 + (r + 1) * h - 0.22, 0.05, '#ffffff', windowUv(kind, lit));
    }
    if (slab) m.solid.box(F, 0, F.len, y0 + r * h - 0.05, y0 + r * h + 0.2, 0, 0.18, slab);
  }
}

/** A glass canopy on thin ties over the pavement, well above the cars. */
function canopy(kit: FacadeKit, F: Frame, y: number) {
  const [x, , z] = mid(F), m = kit.at(x, z);
  const n = Math.max(1, Math.round(F.len / 2.2)), w = F.len / n;
  for (let i = 0; i < n; i++) {
    m.win.quad(F.p(i * w + 0.05, y, 1.15), F.p((i + 1) * w - 0.05, y, 1.15), F.p((i + 1) * w - 0.05, y + 0.35, 0.05), F.p(i * w + 0.05, y + 0.35, 0.05), '#ffffff', windowUv('curtain'));
    m.solid.box(F, i * w - 0.03, i * w + 0.03, y - 0.03, y + 0.05, 0, 1.18, '#4a4f55');
  }
  m.solid.box(F, 0, F.len, y - 0.06, y + 0.02, 1.12, 1.18, '#4a4f55');
}

/** Balconies and windows of a block of flats. */
export function flats(kit: FacadeKit, F: Frame, y0: number, y1: number, seed: number) {
  const [x, , z] = mid(F), m = kit.at(x, z);
  const n = Math.max(1, Math.round(F.len / 3.4)), w = F.len / n;
  const rows = Math.max(1, Math.floor((y1 - y0) / 3.05));
  for (let r = 0; r < rows; r++) {
    const y = y0 + r * 3.05;
    for (let i = 0; i < n; i++) {
      const s = i * w;
      if ((i + seed) % 2 === 0) {
        // a balcony: slab, solid upstand, the sliding door behind
        m.win.rect(F, s + 0.35, s + w - 0.35, y + 0.15, y + 2.45, 0.04, '#ffffff', windowUv('tinted', (hash(seed, r * 31 + i) & 7) < 2));
        m.solid.box(F, s + 0.18, s + w - 0.18, y + 0.02, y + 0.16, 0, 0.62, '#e9e7e1');
        m.solid.box(F, s + 0.18, s + w - 0.18, y + 0.16, y + 1.05, 0.54, 0.62, '#d6d3cb');
      } else {
        m.win.rect(F, s + 0.7, s + w - 0.7, y + 0.95, y + 2.35, 0.04, '#ffffff', windowUv('casement', (hash(seed, r * 31 + i) & 15) < 5));
        if ((hash(seed, r + i * 13) & 7) === 1) m.solid.box(F, s + 0.5, s + 1.25, y + 0.3, y + 0.8, 0, 0.26, '#d8d7d1');
      }
    }
  }
}

/** Big signboard on the longest wall that looks roughly toward `toward`. */
function boardOn(pts: V2[], toward: [number, number], y: number, w: number, h: number, sign: SignSpec, out = 0.35): LandmarkSign {
  const faces = walls(pts, 6);
  const F = faces.sort((a, b) => b.len * (0.2 + Math.max(0, b.ox * toward[0] + b.oz * toward[1])) - a.len * (0.2 + Math.max(0, a.ox * toward[0] + a.oz * toward[1])))[0];
  return { at: F.p(F.len / 2, y, out), w: Math.min(w, F.len - 0.6), h, face: [F.ox, F.oz], sign };
}

/** Draws the building; returns its own name boards. */
export function landmark(ctx: LandmarkCtx, kind: LandmarkKind, pts: V2[], seed: number): LandmarkSign[] {
  const { kit, prism } = ctx;
  const signs: LandmarkSign[] = [];
  const faces = walls(pts);
  switch (kind) {
    case 'courtyard': {
      // SS15 Courtyard: a green-glass podium, a canopy, and a grey tower with coloured fins.
      prism(pts, 0, 12.4, '#565b60');
      for (const F of faces) {
        glazing(kit, F, 4.3, 11.8, 3.75, 2.4, 'green', '#8f959a', seed);
        if (F.len > 8) canopy(kit, F, 4.05);
      }
      const tower = inset(pts, 0.56, 0.06);
      prism(tower, 12.4, 52, '#4b5057');
      const fins = ['#8f3b30', '#4c6b45', '#8a6a45', '#777d84', '#9c4a2f', '#5f7f55'];
      for (const F of walls(tower)) {
        glazing(kit, F, 13, 51, 3.2, 3.2, 'tinted', '#6b7077', seed + 1);
        const [x, , z] = mid(F), m = kit.at(x, z);
        for (let s = 0.6, i = 0; s < F.len - 0.6; s += 1.05, i++) {
          const h = hash(seed, i);
          m.solid.box(F, s, s + 0.16, 14 + (h % 5) * 2.4, 34 + (h % 7) * 2.5, 0.2, 0.55, fins[h % fins.length]);
        }
      }
      signs.push(boardOn(pts, [0, 1], 10.9, 11, 1.7, { name: 'SS15 COURTYARD', bg: '#22262b', fg: '#ffffff', design: 'serif' }, 0.6));
      signs.push(boardOn(pts, [1, 0], 10.9, 9, 1.5, { name: 'JAYA GROCER', bg: '#c8102e', fg: '#ffffff' }, 0.6));
      break;
    }
    case 'subang': {
      // Subang Square: cream podium, blue glass tower between cream piers.
      prism(pts, 0, 13.5, '#d8cdb2');
      for (const F of faces) {
        glazing(kit, F, 4.6, 13, 4.2, 3.4, 'curtain', '#c6b999', seed, 0.45);
        if (F.len > 8) canopy(kit, F, 4.15);
      }
      const tower = inset(pts, 0.6, -0.1);
      prism(tower, 13.5, 54, '#cdd6dd');
      for (const F of walls(tower)) {
        glazing(kit, F, 14, 53, 3.3, 2.6, 'curtain', '#dfe4e8', seed + 1, 0.06, 0.3);
        const [x, , z] = mid(F), m = kit.at(x, z);
        for (const s of [0, F.len / 2 - 0.6, F.len - 1.2]) m.solid.box(F, s, s + 1.2, 13.5, 56, 0, 0.45, '#d5c9ac');
      }
      prism(inset(pts, 0.4, -0.1), 54, 58, '#d5c9ac');
      signs.push(boardOn(pts, [0, 1], 12.4, 12, 1.6, { name: 'Subang Square', bg: '#d8cdb2', fg: '#3b4350', design: 'serif' }, 0.5));
      signs.push(boardOn(pts, [-1, 0], 9, 7, 1.7, { name: 'ALFA UNIVERSITY COLLEGE', bg: '#1b1b1f', fg: '#ffffff', accent: '#d8232a' }, 0.5));
      break;
    }
    case 'asiae': {
      // Asia e University: a white tower with a round glass bay ringed in white slabs.
      prism(pts, 0, 31, '#eceeef');
      for (const F of faces) glazing(kit, F, 4.4, 30.4, 3.25, 3, 'curtain', '#f7f8f9', seed, 0.4, 0.9);
      // the drum on the corner that looks down the street
      let corner = pts[0];
      for (const p of pts) if (p[1] - p[0] * 0.6 > corner[1] - corner[0] * 0.6) corner = p;
      const cx = corner[0], cz = corner[1];
      const ring = (r: number) => Array.from({ length: 14 }, (_, i) => [cx + Math.cos((i / 14) * Math.PI * 2) * r, cz + Math.sin((i / 14) * Math.PI * 2) * r] as V2);
      // held a little inside the walls so it never stands further out than the collider allows at street level
      for (const F of walls(ring(5.2), 0.5)) glazing(kit, F, 6.6, 33, 3.3, 3, 'curtain', null, seed + 2, 0.02, 0.2);
      prism(ring(5.1), 6.3, 33, '#dfe3e6');
      for (let y = 6.6; y <= 33; y += 3.3) prism(ring(5.75), y - 0.35, y, '#f7f8f9');
      prism(ring(3.2), 33, 36, '#eceeef');
      signs.push(boardOn(pts, [-0.7, 0.7], 12, 7.5, 2.2, { name: 'ASIA e UNIVERSITY', bg: '#f6f7f8', fg: '#8c1d25', design: 'plain' }, 0.4));
      break;
    }
    case 'asiaeWing': {
      prism(pts, 0, 24, '#e6e9ea');
      for (const F of faces) glazing(kit, F, 4.4, 23.4, 3.2, 2.8, 'tinted', '#f7f8f9', seed, 0.3, 0.8);
      break;
    }
    case 'market': {
      // Pasar SS15: low walls under one great red-brown roof on steel trusses.
      prism(pts, 0, 5.2, '#8f8a82');
      for (const F of faces) {
        const [x, , z] = mid(F), m = kit.at(x, z);
        for (let s = 0.2; s < F.len; s += 4.2) m.solid.box(F, s, s + 0.3, 0, 7.4, 0, 0.24, '#4a4642');
        m.solid.box(F, 0, F.len, 4.9, 5.25, 0, 0.3, '#5b554f');
        if (F.len > 10) m.solid.tiles(F, -0.3, F.len + 0.3, 5.5, 0.95, 6.7, -0.4, '#7d382a', 3);
      }
      const R = inset(pts, 1.02);
      const [a, b, c, d] = R; // a->b along the long side
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]), across = Math.hypot(d[0] - a[0], d[1] - a[1]);
      const rise = Math.min(8, across * 0.2);
      const P = (p: V2, y: number): [number, number, number] => [p[0], y, p[1]];
      const half = (p: V2, q: V2): V2 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      const e0 = half(a, d), e1 = half(b, c);
      const [x, , z] = P(half(e0, e1), 0), m = kit.at(x, z);
      const y0 = 6.6, y1 = 6.6 + rise;
      m.solid.quad(P(b, y0), P(a, y0), P(e0, y1), P(e1, y1), '#8a3b2c');
      m.solid.quad(P(d, y0), P(c, y0), P(e1, y1), P(e0, y1), '#9a4634');
      // gable ends: the dark triangle and its white steel struts
      for (const [p, q, e] of [[a, d, e0], [c, b, e1]] as const) {
        m.solid.tri(P(p, y0), P(q, y0), P(e, y1 - 0.15), '#33302e');
        m.solid.tri(P(q, y0), P(p, y0), P(e, y1 - 0.15), '#33302e');
        for (let t = 0.12; t < 0.9; t += 0.11) {
          const px = p[0] + (q[0] - p[0]) * t, pz = p[1] + (q[1] - p[1]) * t;
          const top = y0 + rise * (1 - Math.abs(t - 0.5) * 2) - 0.2;
          m.solid.block(px, (5.2 + top) / 2, pz, 0.22, top - 5.2, 0.22, '#cfd2d4');
        }
      }
      // ridge vent
      const yaw = Math.atan2(e1[0] - e0[0], e1[1] - e0[1]);
      m.solid.block(x, y1 + 0.35, z, 2.2, 0.7, long * 0.7, '#6d2f24', yaw);
      signs.push(boardOn(pts, [0, -1], 4.3, 9, 1.2, { name: 'PASAR SS15', zh: '巴刹', bg: '#1f6b3a', fg: '#ffffff' }, 0.45));
      break;
    }
    case 'carpark': {
      // Open decks on columns: dark inside, a parapet and rail at each floor.
      prism(inset(pts, 0.9), 0, 9.6, '#3c4045');
      for (const F of faces) {
        const [x, , z] = mid(F), m = kit.at(x, z);
        for (let s = 0; s < F.len; s += 6) m.solid.box(F, s, s + 0.45, 0, 10.4, -0.4, 0.04, '#b9b6ae');
        for (const y of [0, 3.2, 6.4, 9.6]) {
          m.solid.box(F, 0, F.len, y === 0 ? 0 : y - 0.35, y + (y === 0 ? 1.0 : 0.95), -0.25, 0.06, '#cfccc3');
          if (y) m.solid.box(F, 0, F.len, y + 1.1, y + 1.18, -0.05, 0.02, '#5b6066');
        }
      }
      signs.push(boardOn(pts, [0, -1], 4.3, 6, 1.1, { name: 'TEMPAT LETAK KERETA', bg: '#1d4fa3', fg: '#ffffff' }, 0.2));
      break;
    }
    case 'podium': {
      // Condos over a car park podium screened with coloured blades.
      prism(pts, 0, 14, '#a9a9a6');
      const blades = ['#8d9a7a', '#a48d7a', '#8b93a6', '#b0aa9a', '#97a58a'];
      for (const F of faces) {
        glazing(kit, F, 0.6, 7.4, 3.4, 4, 'tinted', '#8f8f8c', seed, 0.5);
        const [x, , z] = mid(F), m = kit.at(x, z);
        for (let s = 0.3, i = 0; s < F.len - 0.3; s += 0.95, i++) {
          const h = hash(seed + 3, i);
          m.solid.box(F, s, s + 0.2, 7.6 + (h % 3) * 0.6, 13.2 + (h % 4) * 0.4, 0.06, 0.42, blades[h % blades.length]);
        }
        m.solid.box(F, 0, F.len, 13.9, 14.4, -0.2, 0.2, '#c9c8c3');
      }
      const tower = inset(pts, 0.5);
      const top = 46 + (hash(seed, 4) % 5) * 4;
      prism(tower, 14, top, '#dcd9d2');
      for (const F of walls(tower)) flats(kit, F, 14.6, top - 0.6, seed);
      prism(inset(pts, 0.3), top, top + 3, '#8f9499');
      break;
    }
    case 'offices': {
      // Cream offices with blue glass bays and a curved metal roof.
      prism(pts, 0, 15.5, '#ddd2b8');
      for (const F of faces) {
        const [x, , z] = mid(F), m = kit.at(x, z);
        const n = Math.max(1, Math.round(F.len / 7)), w = F.len / n;
        for (let i = 0; i < n; i++) {
          const G = F.sub(i * w, (i + 1) * w);
          glazing(kit, G.sub(1.1, w - 1.1), 4.6, 15, 3.4, 1.8, 'curtain', '#c9d3da', seed + i, 0.04, 0.25);
          m.solid.box(F, i * w + 0.9, i * w + 1.1, 4.4, 15.6, 0, 0.36, shade('#ddd2b8', 0.9));
          // the bowed roof over the glass
          for (let k = 0; k < 6; k++) {
            const a0 = (k / 6) * Math.PI, a1 = ((k + 1) / 6) * Math.PI;
            const s0 = i * w + w / 2 - Math.cos(a0) * (w / 2 - 0.9), s1 = i * w + w / 2 - Math.cos(a1) * (w / 2 - 0.9);
            const y0 = 15.5 + Math.sin(a0) * 1.4, y1 = 15.5 + Math.sin(a1) * 1.4;
            m.solid.quad(F.p(s0, y0, 0.6), F.p(s1, y1, 0.6), F.p(s1, y1, -1.6), F.p(s0, y0, -1.6), k % 2 ? '#8d9aa3' : '#9aa7b0');
            m.solid.tri(F.p(s0, 15.5, 0.55), F.p(s1, 15.5, 0.55), F.p(s1, y1, 0.55), '#c9d3da');
            m.solid.tri(F.p(s0, 15.5, 0.55), F.p(s1, y1, 0.55), F.p(s0, y0, 0.55), '#c9d3da');
          }
        }
      }
      break;
    }
  }
  return signs;
}

/** Flat polygon facing up (for roofs that aren't rectangles). */
export function slab(kit: FacadeKit, pts: V2[], y: number, color: string) {
  const tris = THREE.ShapeUtils.triangulateShape(pts.map(([x, z]) => new THREE.Vector2(x, z)), []);
  const m = kit.at(pts[0][0], pts[0][1]).solid;
  for (const [a, b, c] of tris) {
    const A = pts[a], B = pts[b], C = pts[c];
    const up = (B[1] - A[1]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[1] - A[1]) > 0;
    m.tri([A[0], y, A[1]], up ? [B[0], y, B[1]] : [C[0], y, C[1]], up ? [C[0], y, C[1]] : [B[0], y, B[1]], color);
  }
}
