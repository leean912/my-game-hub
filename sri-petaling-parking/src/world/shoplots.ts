import { FacadeKit, Frame, Mesher, frontUv, shade, windowUv, type FrontKind, type WindowKind } from './facadeKit.ts';
import type { V2 } from './mapData.ts';

// Shoplot walls and terrace houses, after what's on Google Street View in SS15 (with
// plainer relatives for Sri Petaling and Hartamas). Everything here is looks: nothing
// touches the colliders, and nothing below head height sticks out further than a step.

export type LotStyle = 'arch' | 'hood' | 'gable' | 'dark' | 'modern' | 'louvre' | 'sp' | 'clad' | 'plain';

export interface Look {
  style: LotStyle;
  wall: string;
  trim: string;
  roof: string;
  /** Which half of the lot the arches are on. */
  flip: boolean;
  seed: number;
}

const WALLS: Record<LotStyle, string[]> = {
  arch: ['#ece6d6', '#e3ded2', '#b9c3cb', '#e9d492', '#dbaaa0', '#f1ede1', '#cbd1d5', '#dcd1ba'],
  hood: ['#e9e3d2', '#cdd6cb', '#e6cab1', '#dad5ca', '#f0e2b6', '#c6d2da'],
  gable: ['#f2ecdb', '#ece4cd', '#f5f2e9', '#e9ddc4'],
  dark: ['#33363b', '#41454a', '#2a2d31'],
  modern: ['#eef0f1', '#dfe3e6', '#d4d8da'],
  louvre: ['#4a3b37', '#3d3a44'],
  sp: ['#f0eee6', '#e9cac3', '#cfe0c6', '#efe3bc', '#d8e4ee', '#f3f1ea'],
  clad: ['#c8ccd0', '#e4e6e8', '#a3a9af', '#babfc4', '#d9d6cf'],
  plain: ['#e9d9b4', '#f0c79d', '#cfe1c3', '#bcd4e6', '#f2e3c6', '#e6b8a2', '#d9d0e8', '#f4efe4', '#c9b79c', '#a9c4b8'],
};
const ROOFS = ['#8c3d31', '#8c3d31', '#7b352b', '#74412f', '#4d5258', '#8c3d31', '#3f648c'];

const pick = <T,>(a: T[], n: number) => a[((n % a.length) + a.length) % a.length];

/** The same number for the same inputs, every time. */
export function hash(a: number, b = 0) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul((b | 0) + 0x165667b1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39);
  return (h ^ (h >>> 16)) >>> 0;
}

/** A lot's colours: the style is the row's, the paint is its own. */
export function lookFor(style: LotStyle, lot: number, row: number, wall?: string): Look {
  const h = hash(lot, 11);
  const paint = wall ?? pick(WALLS[style], h);
  return { style, wall: paint, trim: shade(paint, 0.8), roof: pick(ROOFS, hash(row, 5)), flip: (h & 8) === 0, seed: h };
}

export interface Board { s: number; y: number; w: number; h: number; d: number }
export interface Boards { main: Board; upper: Board | null }

export interface WallOptions {
  floors: number;
  height: number;
  look: Look;
  ground: FrontKind;
  /** Leave room upstairs for another business's board. */
  upper: boolean;
  /** How many shop widths the wall is cut into (worked out from its length if left out). */
  bays?: number;
}

/** Widest bay a wall is cut into (a Malaysian shoplot is about 6.5 m across). */
const BAY = 6.6;
/** Top of the ground floor's signboard: the upper floors start here. */
const UP = 4.46;

/**
 * One street-facing wall of a shop lot: the five-foot way columns, the shop front, the
 * board's backing, the windows upstairs and the roofline. Returns where the signboards go.
 */
export function shopWall(kit: FacadeKit, F: Frame, o: WallOptions): Boards {
  const W = F.len, H = o.height, look = o.look;
  const [cx, , cz] = F.p(W / 2, 0, 0);
  const m = kit.at(cx, cz);
  const bays = o.bays ?? Math.max(1, Math.round(W / BAY));
  const bw = W / bays;
  const front = (bays - 1) >> 1;
  const storeys = Math.max(1, o.floors - 1);
  const zh = (H - UP) / storeys;
  const upperAt = o.floors >= 3 ? 1 : 0; // which upper storey the second board hangs on

  for (let b = 0; b < bays; b++) {
    const G = bays === 1 ? F : F.sub(b * bw, (b + 1) * bw);
    const seed = hash(look.seed, b);
    groundFloor(m, G, b === front ? o.ground : pick<FrontKind>(['shutter', 'gate', 'office', 'shutterOld', o.ground], seed >>> 3), seed, look);
    for (let k = 0; k < storeys; k++) {
      const taken = o.upper && b === front && k === upperAt;
      storey(m, G, UP + k * zh, zh, look, hash(seed, k + 1), k, storeys, taken);
    }
  }
  roofline(m, F, H, look, bays);

  const main: Board = { s: (front + 0.5) * bw, y: 3.85, w: Math.min(bw - 0.3, 9), h: 1.14, d: 0.21 };
  m.solid.box(F, main.s - main.w / 2 - 0.06, main.s + main.w / 2 + 0.06, main.y - 0.63, main.y + 0.63, 0, 0.18, '#dcdcd8');
  let upper: Board | null = null;
  if (o.upper) {
    const y = UP + upperAt * zh + zh * 0.5;
    const w = Math.min(bw * 0.86, 5.6);
    upper = { s: main.s, y, w, h: 0.95, d: 0.42 };
    m.solid.box(F, upper.s - w / 2 - 0.05, upper.s + w / 2 + 0.05, y - 0.53, y + 0.53, 0.04, 0.39, '#dcdcd8');
  }
  return { main, upper };
}

/** The five-foot way: a column each side, the shop behind, a step, sometimes an awning. */
function groundFloor(m: { solid: Mesher; front: Mesher }, G: Frame, kind: FrontKind, seed: number, look: Look) {
  const w = G.len;
  if (w < 1.6) return;
  const col = look.style === 'dark' || look.style === 'louvre' ? '#2f3236' : look.style === 'gable' ? '#f4f2ea' : look.trim;
  m.solid.box(G, 0, 0.24, 0, 3.28, 0, 0.17, col);
  m.solid.box(G, w - 0.24, w, 0, 3.28, 0, 0.17, col);
  m.front.rect(G, 0.24, w - 0.24, 0.14, 3.0, 0.03, '#ffffff', frontUv(kind));
  m.solid.box(G, 0.24, w - 0.24, 3.0, 3.22, 0, 0.1, '#43484e'); // shutter box
  m.solid.box(G, 0, w, 0, 0.14, 0, 0.2, '#a19a8e'); // step up to the five-foot way
  if (look.style === 'gable' && w > 3) {
    // arched five-foot way: white spandrels in the top corners
    for (const [s, dir] of [[0.24, 1], [w - 0.24, -1]] as const) {
      const pts: [number, number][] = [[s, 3.0]];
      for (let i = 0; i <= 5; i++) {
        const a = (i / 5) * (Math.PI / 2);
        pts.push([s + dir * 1.15 * (1 - Math.cos(a)), 2.12 + 0.88 * Math.sin(a)]);
      }
      // (the corner stays first, as the fan's apex; the right-hand one is mirrored, so its arc is reversed)
      m.solid.poly(G, dir > 0 ? pts : [pts[0], ...pts.slice(1).reverse()], 0.12, '#f4f2ea');
    }
  } else if ((seed & 7) < 2) {
    // a canvas awning, well above the cars
    const tones = pick([['#b3262e', '#efe9dc'], ['#1f6b4a', '#efe9dc'], ['#27497a', '#27497a'], ['#3a3d42', '#3a3d42'], ['#d98a1f', '#f2e7c9']], seed >>> 5);
    const n = Math.max(2, Math.round(w / 0.55));
    for (let i = 0; i < n; i++) {
      const s0 = 0.2 + ((w - 0.4) * i) / n, s1 = 0.2 + ((w - 0.4) * (i + 1)) / n;
      m.solid.slope(G, s0, s1, 2.74, 0.95, 3.18, 0.12, tones[i % 2]);
      m.solid.rect(G, s0, s1, 2.56, 2.74, 0.95, tones[i % 2]);
    }
  }
}

function glassUv(kind: WindowKind, seed: number) {
  return windowUv(kind, (seed & 0xf) < 6);
}

/** A window in a shallow frame with a sill. */
function window_(m: { solid: Mesher; win: Mesher }, G: Frame, s0: number, s1: number, y0: number, y1: number, kind: WindowKind, seed: number, frame: string, d = 0) {
  m.solid.box(G, s0 - 0.07, s1 + 0.07, y1, y1 + 0.08, d, d + 0.12, frame);
  m.solid.box(G, s0 - 0.1, s1 + 0.1, y0 - 0.1, y0, d, d + 0.17, frame);
  m.solid.box(G, s0 - 0.07, s0, y0, y1, d, d + 0.09, frame);
  m.solid.box(G, s1, s1 + 0.07, y0, y1, d, d + 0.09, frame);
  m.win.rect(G, s0, s1, y0, y1, d + 0.03, '#ffffff', glassUv(kind, seed));
}

/** An air-conditioner condenser on its bracket. */
export function condenser(m: { solid: Mesher; win: Mesher }, G: Frame, s: number, y: number, d = 0) {
  m.solid.box(G, s, s + 0.78, y, y + 0.52, d, d + 0.3, '#d8d7d1');
  m.win.rect(G, s + 0.02, s + 0.76, y + 0.02, y + 0.5, d + 0.305, '#ffffff', windowUv('ac'));
  m.solid.box(G, s + 0.05, s + 0.73, y - 0.06, y - 0.01, d, d + 0.34, '#55585c');
}

/** The outline of an arched opening (anticlockwise), `t` inside its full size. */
function arch(mid: number, half: number, y0: number, spring: number, t = 0): [number, number][] {
  const r = half - t, pts: [number, number][] = [[mid - r, y0 + t], [mid + r, y0 + t]];
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * Math.PI;
    pts.push([mid + Math.cos(a) * r, spring + Math.sin(a) * r]);
  }
  return pts;
}

/** An arched recess: a deep-looking surround, the arched window in it. */
function archWindow(m: { solid: Mesher; win: Mesher }, G: Frame, mid: number, half: number, y0: number, top: number, seed: number, look: Look) {
  const spring = Math.max(y0 + 0.3, top - half);
  const outer = arch(mid, half, y0, spring), inner = arch(mid, half, y0, spring, 0.17);
  m.solid.ring(G, [...outer, outer[0]], [...inner, inner[0]], 0.13, shade(look.wall, 1.25));
  // the reveal: shadow just inside the surround
  const reveal = arch(mid, half, y0, spring, 0.34);
  m.solid.ring(G, [...inner, inner[0]], [...reveal, reveal[0]], 0.05, shade(look.wall, 0.55));
  m.win.poly(G, reveal, 0.035, '#ffffff', glassUv('arch', seed));
}

/** One storey above the shop, in the lot's style. */
function storey(m: { solid: Mesher; win: Mesher }, G: Frame, y: number, zh: number, look: Look, seed: number, k: number, storeys: number, signed: boolean) {
  const w = G.len;
  if (w < 2) return;
  const top = y + zh;
  const frame = look.style === 'dark' ? '#1c1e22' : look.style === 'sp' ? '#3f70ae' : look.style === 'clad' ? '#5c636a' : '#f1efe8';
  switch (look.style) {
    case 'arch': {
      // one half arched, the other a wide window with a strip of roof tiles under the next floor
      const half = w / 2;
      const at = look.flip ? 0 : half;
      const other = look.flip ? half : 0;
      const r = Math.min(half / 2 - 0.22, 1.3);
      if (!signed) archWindow(m, G, at + half / 2, r, y + 0.18, top - 0.16, seed, look);
      if (!signed) window_(m, G, other + 0.3, other + half - 0.3, y + zh * 0.34, y + zh * 0.8, seed & 16 ? 'grill' : 'casement', seed >>> 4, frame);
      if (k < storeys - 1) m.solid.tiles(G, other + 0.08, other + half - 0.08, top - 0.3, 0.46, top + 0.16, 0.02, look.roof, 3);
      if (!signed && (seed & 3) !== 0) condenser(m, G, at + half / 2 - 0.4 + ((seed >>> 8) % 3 - 1) * 0.3, y + 0.04, 0.14);
      if ((seed & 0x300) === 0) condenser(m, G, other + 0.4, y + 0.1);
      break;
    }
    case 'hood': {
      const half = w / 2;
      for (let i = 0; i < 2; i++) {
        const s0 = i * half + 0.34, s1 = (i + 1) * half - 0.34;
        if (!signed) window_(m, G, s0, s1, y + zh * 0.24, y + zh * 0.68, 'casement', hash(seed, i), frame);
        m.solid.tiles(G, s0 - 0.2, s1 + 0.2, y + zh * 0.72, 0.42, y + zh * 0.92, 0.02, look.roof, 2);
      }
      if ((seed & 1) === 0) condenser(m, G, half - 0.4, y + zh * 0.1);
      break;
    }
    case 'gable': {
      const n = w > 5 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const mid = ((i + 0.5) * w) / n;
        if (!signed) archWindow(m, G, mid, Math.min(0.72, w / n / 2 - 0.3), y + 0.3, top - 0.24, hash(seed, i), look);
      }
      m.solid.box(G, 0.05, w - 0.05, top - 0.14, top - 0.02, 0, 0.12, '#f7f5ee');
      if ((seed & 7) === 0) condenser(m, G, w / 2 - 0.4, y + 0.1);
      break;
    }
    case 'dark': {
      if (!signed) {
        const n = Math.max(2, Math.round(w / 1.5));
        for (let i = 0; i < n; i++) {
          const s0 = 0.28 + ((w - 0.56) * i) / n, s1 = 0.28 + ((w - 0.56) * (i + 1)) / n;
          window_(m, G, s0 + 0.06, s1 - 0.06, y + 0.4, top - 0.45, 'tinted', hash(seed, i), frame);
        }
      }
      m.solid.box(G, 0, w, top - 0.18, top, 0, 0.14, '#202327');
      break;
    }
    case 'modern': {
      if (!signed) {
        m.win.rect(G, 0.34, w - 0.34, y + 0.3, top - 0.3, 0.04, '#ffffff', glassUv('curtain', seed));
        m.solid.box(G, 0.22, 0.34, y + 0.2, top - 0.2, 0, 0.16, look.trim);
        m.solid.box(G, w - 0.34, w - 0.22, y + 0.2, top - 0.2, 0, 0.16, look.trim);
        m.solid.box(G, w * 0.5 - 0.05, w * 0.5 + 0.05, y + 0.3, top - 0.3, 0, 0.1, '#f4f5f6');
      }
      m.solid.box(G, 0, w, top - 0.3, top, 0, 0.22, look.wall);
      break;
    }
    case 'louvre': {
      m.win.rect(G, 0.2, w - 0.2, y + 0.35, top - 0.35, 0.03, '#ffffff', glassUv('tinted', seed));
      if (!signed) {
        const fin = seed & 1 ? '#9c4a2f' : '#a8552f';
        for (let s = 0.2; s < w - 0.2; s += 0.34) m.solid.box(G, s, s + 0.09, y + 0.06, top - 0.04, 0.12, 0.3, look.wall === '#3d3a44' ? '#6a3f6e' : fin);
      }
      break;
    }
    case 'sp': {
      const half = w / 2;
      for (let i = 0; i < 2; i++) {
        const s0 = i * half + 0.42, s1 = (i + 1) * half - 0.42;
        if (!signed) window_(m, G, s0, s1, y + zh * 0.26, y + zh * 0.76, 'blue', hash(seed, i), frame);
      }
      m.solid.box(G, half - 0.11, half + 0.11, y, top, 0, 0.34, shade(look.wall, 1.3));
      m.solid.box(G, 0, w, top - 0.12, top, 0, 0.26, look.trim);
      if ((seed & 3) === 1) condenser(m, G, 0.5, y + 0.06);
      break;
    }
    case 'clad': {
      if (!signed) {
        const n = Math.max(2, Math.round(w / 1.4));
        for (let i = 0; i < n; i++) {
          const s0 = 0.3 + ((w - 0.6) * i) / n, s1 = 0.3 + ((w - 0.6) * (i + 1)) / n;
          m.win.rect(G, s0 + 0.04, s1 - 0.04, y + zh * 0.3, y + zh * 0.82, 0.03, '#ffffff', glassUv('tinted', hash(seed, i)));
        }
        m.solid.box(G, 0.22, w - 0.22, y + zh * 0.82, y + zh * 0.86, 0, 0.16, frame);
        m.solid.box(G, 0.22, w - 0.22, y + zh * 0.26, y + zh * 0.3, 0, 0.16, frame);
      }
      // louvre blades under the windows
      for (let j = 0; j < 3; j++) m.solid.box(G, 0.22, w - 0.22, y + 0.12 + j * zh * 0.07, y + 0.15 + j * zh * 0.07, 0, 0.14, '#7d848b');
      m.solid.box(G, 0, 0.18, y, top, 0, 0.2, look.trim);
      break;
    }
    case 'plain': {
      const n = Math.max(1, Math.round(w / 2.6));
      for (let i = 0; i < n; i++) {
        const s0 = (i * w) / n + 0.4, s1 = ((i + 1) * w) / n - 0.4;
        if (!signed && s1 - s0 > 0.6) window_(m, G, s0, s1, y + zh * 0.28, y + zh * 0.74, seed & 1 ? 'cloth' : 'casement', hash(seed, i), frame);
      }
      if ((seed & 7) === 2) condenser(m, G, w - 1.3, y + 0.08);
      break;
    }
  }
}

/** What finishes the wall at the top: tiled roofs and gables, or a parapet; the party-wall fins. */
function roofline(m: { solid: Mesher; win: Mesher }, F: Frame, H: number, look: Look, bays: number) {
  const W = F.len, bw = W / bays;
  switch (look.style) {
    case 'arch':
    case 'hood':
      m.solid.tiles(F, -0.04, W + 0.04, H - 0.18, 0.45, H + 0.98, -0.5, look.roof, 5);
      for (let b = 0; b <= bays; b++) {
        const s = Math.max(0, Math.min(W - 0.2, b * bw - 0.1));
        m.solid.box(F, s, s + 0.2, UP, H + 1.14, -0.5, 0.34, shade(look.wall, 0.94));
      }
      break;
    case 'gable':
      m.solid.tiles(F, -0.04, W + 0.04, H - 0.12, 0.42, H + 1.5, -1.5, look.roof, 6);
      for (let b = 0; b < bays; b++) {
        // a gable over each lot: timber-and-plaster front, its own little roof
        const mid = (b + 0.5) * bw, half = Math.min(1.7, bw * 0.34), y0 = H + 0.1, y1 = H + 0.1 + half * 0.92;
        m.solid.tri(F.p(mid - half, y0, 0.34), F.p(mid + half, y0, 0.34), F.p(mid, y1, 0.34), '#f3efe2');
        for (const side of [-1, 1]) {
          const eave: [number, number] = [mid + side * (half + 0.22), y0 - 0.06];
          const apex: [number, number] = [mid, y1 + 0.16];
          const a = F.p(eave[0], eave[1], 0.52), c = F.p(apex[0], apex[1], 0.52), e = F.p(eave[0], eave[1], -1.0), d = F.p(apex[0], apex[1], -1.0);
          if (side < 0) m.solid.quad(a, c, d, e, shade(look.roof, 1.08));
          else m.solid.quad(c, a, e, d, shade(look.roof, 0.86));
          // barge board
          const t = F.p(eave[0], eave[1] - 0.14, 0.53), u = F.p(apex[0], apex[1] - 0.16, 0.53);
          const v = F.p(apex[0], apex[1], 0.53), q = F.p(eave[0], eave[1], 0.53);
          if (side < 0) m.solid.quad(t, u, v, q, '#4c372b');
          else m.solid.quad(u, t, q, v, '#4c372b');
        }
        m.solid.box(F, mid - 0.06, mid + 0.06, y0, y1 - 0.1, 0.34, 0.37, '#4c372b');
        m.solid.box(F, mid - half * 0.6, mid + half * 0.6, y0 + half * 0.28, y0 + half * 0.36, 0.34, 0.37, '#4c372b');
      }
      break;
    default: {
      const cope = look.style === 'dark' || look.style === 'louvre' ? '#24272b' : shade(look.wall, 1.2);
      m.solid.box(F, 0, W, H, H + 0.62, -0.28, 0.02, look.wall);
      m.solid.box(F, -0.04, W + 0.04, H + 0.62, H + 0.74, -0.34, 0.14, cope);
      if (look.style === 'clad') {
        // roof pergola blades
        for (let s = 0.3; s < W - 0.3; s += 0.9) m.solid.box(F, s, s + 0.14, H + 1.5, H + 1.62, -1.6, 0.5, '#8b9298');
        for (let b = 0; b <= bays; b++) {
          const s = Math.max(0, Math.min(W - 0.16, b * bw - 0.08));
          m.solid.box(F, s, s + 0.16, H + 0.6, H + 1.5, -0.2, -0.04, '#8b9298');
        }
      }
    }
  }
}

/**
 * A wall that isn't a shop front (the back lane, the side of a house): small windows,
 * a grille or vent at ground level, air-conditioners and a drain pipe. `plain` for
 * walls too far off to matter: windows only.
 */
export function backWall(kit: FacadeKit, F: Frame, floors: number, seed: number, plain = false) {
  const [x, , z] = F.p(F.len / 2, 0, 0);
  const m = kit.at(x, z);
  const n = Math.max(1, Math.floor(F.len / 3.8)), w = F.len / n;
  for (let i = 0; i < n; i++) {
    const h = hash(seed, i * 31 + 5);
    for (let r = 0; r < floors; r++) {
      const y = r === 0 ? 0 : 3.6 + (r - 1) * 3.2;
      if (r === 0) {
        if (!plain && (h & 3) !== 0) m.win.rect(F, i * w + 0.9, i * w + Math.min(w - 0.4, 2.3), y + 0.05, y + 2.35, 0.02, '#ffffff', windowUv(h & 4 ? 'vent' : 'shutters'));
        continue;
      }
      const kind: WindowKind = (h >>> r) & 1 ? 'grill' : (h >>> r) & 2 ? 'louvre' : 'casement';
      m.win.rect(F, i * w + 0.85, i * w + w - 0.85, y + 1.05, y + 2.3, 0.02, '#ffffff', windowUv(kind, ((h >>> (r * 3)) & 7) < 2));
      if (plain) continue;
      m.solid.box(F, i * w + 0.8, i * w + w - 0.8, y + 0.96, y + 1.05, 0, 0.1, '#bdb9ae');
      if (((h >>> (r + 6)) & 7) === 1) condenser(m, F, i * w + 0.9, y + 0.28);
    }
    if (!plain && (h & 0x70) === 0x10) m.solid.box(F, i * w + 0.25, i * w + 0.37, 0, 3.6 + (floors - 1) * 3.2, 0, 0.12, '#8f8b83');
  }
}

/** Water tanks and plant on a flat roof. */
export function roofClutter(kit: FacadeKit, pts: V2[], H: number, seed: number) {
  let x = 0, z = 0;
  for (const p of pts) { x += p[0] / pts.length; z += p[1] / pts.length; }
  const m = kit.at(x, z).solid;
  const corner = pick(pts, seed >>> 2), back = pick(pts, (seed >>> 2) + 2);
  const at = (p: V2, t: number): [number, number] => [x + (p[0] - x) * t, z + (p[1] - z) * t];
  if (seed & 1) {
    const [tx, tz] = at(corner, 0.55);
    m.block(tx, H + 0.75, tz, 1.3, 1.3, 1.3, seed & 2 ? '#c9ccce' : '#6b7f95');
    m.block(tx, H + 1.46, tz, 1.45, 0.12, 1.45, '#9aa0a5');
  }
  if (seed & 4) {
    const [ax, az] = at(back, 0.4);
    m.block(ax, H + 0.35, az, 1.6, 0.6, 0.9, '#b9bcba', (seed >>> 6) % 3);
  }
}

// ---------------------------------------------------------------- terrace houses

const TILES = ['#8c3d31', '#7a372c', '#96503a', '#5b5f66', '#6e4a3a', '#8c3d31'];

/**
 * A terrace house: a pitched tile roof over its footprint (walls are drawn by the
 * caller), windows and a tiled porch on the street side.
 */
export function house(kit: FacadeKit, pts: V2[], H: number, faces: { mx: number; mz: number; ox: number; oz: number; len: number }[], wall: string, seed: number) {
  // The footprint's own axes: along its longest wall and across it.
  let ux = 1, uz = 0, best = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > best) { best = l; ux = (b[0] - a[0]) / l; uz = (b[1] - a[1]) / l; }
  }
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity, area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x, z] = pts[i], [nx, nz] = pts[(i + 1) % pts.length];
    const u = x * ux + z * uz, v = -x * uz + z * ux;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u);
    v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    area += x * nz - nx * z;
  }
  const w = v1 - v0, len = u1 - u0;
  const cx = ux * ((u0 + u1) / 2) - uz * ((v0 + v1) / 2), cz = uz * ((u0 + u1) / 2) + ux * ((v0 + v1) / 2);
  const m = kit.at(cx, cz);
  const tile = pick(TILES, hash(Math.round(cx / 30), Math.round(cz / 30)));
  const P = (u: number, y: number, v: number): [number, number, number] => [ux * u - uz * v, y, uz * u + ux * v];
  // Only footprints close to a rectangle get a pitched roof.
  if (Math.abs(area / 2) > len * w * 0.8 && w < 22) {
    const rise = Math.min(2.6, w * 0.24), mid = (v0 + v1) / 2, e = 0.32;
    const ya = H - 0.06, yb = H + rise;
    m.solid.quad(P(u1 + e, ya, v0 - e), P(u0 - e, ya, v0 - e), P(u0 - e, yb, mid), P(u1 + e, yb, mid), shade(tile, 1.08));
    m.solid.quad(P(u0 - e, ya, v1 + e), P(u1 + e, ya, v1 + e), P(u1 + e, yb, mid), P(u0 - e, yb, mid), shade(tile, 0.9));
    m.solid.tri(P(u0, H, v0), P(u0, H, v1), P(u0, yb - 0.1, mid), wall);
    m.solid.tri(P(u1, H, v1), P(u1, H, v0), P(u1, yb - 0.1, mid), wall);
    // ridge tiles
    const [rx, , rz] = P((u0 + u1) / 2, 0, mid);
    m.solid.block(rx, yb + 0.04, rz, 0.28, 0.14, len + 2 * e, shade(tile, 0.7), Math.atan2(ux, uz));
  }
  faces.forEach((f, i) => {
    const F = new Frame(f.mx, f.mz, f.ox, f.oz, f.len);
    const n = Math.max(1, Math.round(F.len / 3.6)), s = F.len / n;
    for (let k = 0; k < n; k++) {
      const h = hash(seed, i * 17 + k);
      if (H > 4.5) window_(m, F, k * s + 0.55, (k + 1) * s - 0.55, 3.8, 5.2, h & 1 ? 'cloth' : 'grill', h >>> 2, '#f4f2ea');
      if (k === (h % n)) {
        m.solid.box(F, k * s + s * 0.28, k * s + s * 0.72, 0, 2.3, 0, 0.06, '#5f4334'); // door
      } else {
        window_(m, F, k * s + 0.45, (k + 1) * s - 0.45, 1.0, 2.3, 'grill', h >>> 6, '#f4f2ea');
      }
    }
    if (i === 0 && H > 4.5) m.solid.tiles(F, 0.1, F.len - 0.1, 2.72, 0.85, 3.25, 0.02, tile, 3);
  });
}
