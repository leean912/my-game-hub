import { frontUv, windowUv } from './facadeArt.ts';
import { condenser, hash, parapet } from './facadeParts.ts';
import { blades, boardOn, canopy, flats, glazing, inset, round, walls, type Landmarks } from './landmarkKit.ts';
import type { V2 } from './mapData.ts';

// Sri Hartamas's own: the fire station and the police station side by side on Jalan
// 23/70A, the police flats behind them, a white office with slits for windows, the
// hotel with a slab reaching out at every floor, the new dark tower.

const WHITE = 'plaster#eceae4', BLUE = '#1f4f9e', BRICK = 'plaster#a34a3a';

const middle = (pts: V2[]): V2 => [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];

export const HARTAMAS_LANDMARKS = {
  firestation({ kit, pts, seed, faces, signs, cell, body }) {
    // Balai Bomba: brick red, red doors for the engines between white piers, the hose tower.
    body(pts, 0, 7.4, BRICK, 0.6);
    for (const F of faces) {
      const c = cell(F);
      c.bold.box(F, 0, F.len, 6.1, 8, 0, 0.35, 'plaster#8f3a2c', 0.6);
      parapet(c, F, 0, F.len, 7.4, 8, 'plaster#8f3a2c', 0.5, 0.35, 0.55);
      if (F.len < 25) { if (F.len > 4) glazing(c, F, 0.4, 6, 2.9, 3, 'casement', '#d9d3c8', seed, 0.5, 0.9); continue; }
      const n = Math.round(F.len / 5.6), w = F.len / n;
      for (let i = 0; i < n; i++) {
        c.solid.rect(F, i * w + 0.5, (i + 1) * w - 0.5, 0.05, 4.7, 0.04, 'blinds#c8231f');
        c.win.rect(F, i * w + 0.9, (i + 1) * w - 0.9, 3, 3.8, 0.06, '#ffffff', windowUv('tinted', hash(seed, i) % 3 === 0));
        c.bold.box(F, i * w - 0.3, i * w + 0.3, 0, 6.1, 0, 0.3, WHITE, 0.3);
      }
    }
    const [x, z] = middle(pts), yaw = faces[0].yaw, m = kit.at(x, z);
    m.bold.block(x, 8.5, z, 3.8, 17, 3.8, WHITE, yaw, 0.7);
    m.bold.block(x, 17.4, z, 4.5, 0.8, 4.5, '#a8321f', yaw);
    for (const F of walls(square(x, z, 3.8, yaw))) for (let y = 9; y < 16; y += 2.4) m.win.rect(F, F.len / 2 - 0.5, F.len / 2 + 0.5, y, y + 1.4, 0.03, '#ffffff', windowUv('louvre'));
    signs.push(boardOn(pts, [-0.7, -0.7], 7.05, 18, 1.5, { name: 'BALAI BOMBA DAN PENYELAMAT', tag: 'SRI HARTAMAS', bg: '#8f3a2c', fg: '#ffffff' }, 0.42));
  },

  police({ pts, seed, faces, signs, cell, body }) {
    // Balai Polis: white, with panels of blue and long blue windows, a round glass tower at the corner by the street.
    const top = 9.6;
    body(pts, 0, top, WHITE, 0.6);
    for (const F of faces) {
      const c = cell(F);
      c.bold.box(F, 0, F.len, top - 0.8, top + 0.7, 0, 0.25, WHITE, 0.8);
      parapet(c, F, 0, F.len, top, top + 0.7, WHITE, 0.8, 0.25, 0.45);
      c.solid.ledge(F, 0, F.len, top - 1.05, top - 0.8, 0, 0.3, BLUE);
      if (F.len < 5) continue;
      const cut = F.len > 9 ? F.len * 0.68 : F.len;
      glazing(c, F.sub(0.5, cut - 0.3), 0.4, top - 1.2, 2.8, 3.2, F.len > 9 ? 'ribbon' : 'louvre', null, seed, 0.12, 0.95);
      if (cut < F.len) c.solid.rect(F, cut, F.len - 0.5, 0.3, 6.6, 0.03, `plaster${BLUE}`);
    }
    const [mx, mz] = middle(pts), corner = pts.reduce((a, p) => (p[0] * 0.75 + p[1] < a[0] * 0.75 + a[1] && p[0] < 32 ? p : a));
    // held inside the walls, so it never stands further out than the collider does
    const l = Math.hypot(mx - corner[0], mz - corner[1]), r = 4, cx = corner[0] + ((mx - corner[0]) / l) * (r + 1.5), cz = corner[1] + ((mz - corner[1]) / l) * (r + 1.5);
    body(round(cx, cz, r, 14), 0, 17, '#dfe5e8', 0);
    for (const F of walls(round(cx, cz, r + 0.05, 14), 0.5)) glazing(cell(F), F, top + 0.8, 16.8, 3, 2, 'curtain', null, seed + 1, 0.02, 0.2);
    for (const y of [top + 0.7, 13.6, 16.8]) body(round(cx, cz, r + 0.3, 14), y, y + 0.35, y > 16 ? BLUE : '#f3f4f4', 0.2, y > 16 ? BLUE : '#f3f4f4');
    signs.push(boardOn(pts, [-0.7, -0.7], 5.2, 7, 1.5, { name: 'BALAI POLIS', tag: 'SRI HARTAMAS', bg: BLUE, fg: '#ffffff' }, 0.12));
    signs.push(boardOn(pts, [0.7, -0.7], 5.2, 9, 1.5, { name: 'BALAI POLIS', tag: 'SRI HARTAMAS', bg: BLUE, fg: '#ffffff' }, 0.12));
  },

  quarters({ pts, seed, faces, cell, body }) {
    // The police flats: a white slab with blue stripes up it, an open frame rimmed in blue on the roof.
    const top = 44;
    body(pts, 0, top, WHITE, 0.4);
    for (const F of faces) {
      const c = cell(F);
      glazing(c, F, 3, top - 0.8, 3.1, 3, 'casement', '#f4f4f1', seed, 0.72, 0.95);
      for (const t of [0.24, 0.5, 0.76]) c.solid.box(F, F.len * t - 0.6, F.len * t + 0.6, 2, top + 0.4, 0, 0.16, BLUE);
      for (let s = 0; s < F.len; s += 5) c.solid.box(F, s, s + 0.5, top, top + 2.8, -0.5, 0, WHITE);
      c.bold.box(F, -0.3, F.len + 0.3, top + 2.8, top + 3.5, -0.7, 0.3, BLUE);
      for (let k = 0; k < 9; k++) { const h = hash(seed + Math.round(F.len), k); condenser(c, F, 1 + (h % 100) / 100 * (F.len - 3), 4 + ((h >>> 8) % 12) * 3.1); }
    }
  },

  maroonFlats({ kit, pts, seed, faces, cell, body }) {
    // Flats in pale pink, their stair ends and every other pair of balconies dark red.
    const top = 40;
    body(pts, 0, top, 'plaster#ecdfd9', 0.45);
    for (const F of faces) {
      const c = cell(F);
      flats(kit, F, 0.4, top - 0.6, seed);
      c.bold.box(F, 0, F.len, top - 0.3, top + 1, 0, 0.25, 'plaster#8f2f2c', 0.5);
      if (F.len > 14) for (const t of [0.12, 0.62]) c.solid.box(F, F.len * t, F.len * t + 1.4, 0, top, 0, 0.3, 'plaster#8f2f2c');
      parapet(c, F, 0, F.len, top, top + 1, 'plaster#8f2f2c', 0.5, 0.25, 0.45);
    }
  },

  wisma({ pts, seed, faces, signs, cell, body }) {
    // Wisma RLS: white, its corners rounded off, thin dark slits for windows.
    const top = 21.4;
    body(pts, 0, top, 'plaster#f3f2ee', 0.4);
    for (const F of faces) {
      const c = cell(F);
      if (F.len > 6.5) glazing(c, F, 0.3, 3.9, 3.6, 3.4, 'tinted', null, seed, 0.35, 0.15);
      for (let k = F.ox < -0.95 ? 3 : 1; k < 6; k++) {
        const y = 0.6 + k * 3.5, h = hash(seed, k * 13 + Math.round(F.len)), long = F.len < 8 ? F.len : F.len * (0.42 + (h % 3) * 0.08);
        c.win.rect(F, 0.12, long - 0.12, y + 1.5, y + 2, 0.03, '#ffffff', windowUv('tinted', (h & 7) === 1));
        c.solid.ledge(F, 0.12, long - 0.12, y + 2, y + 2.12, 0, 0.22, '#dfe1e0');
        if (F.len >= 8) for (let s = long + 1.5, i = 0; s + 1.2 < F.len; s += 3.2, i++) { const tall = (h >>> (i + 4)) & 1; c.win.rect(F, s, s + (tall ? 0.55 : 1.3), y + (tall ? 0.6 : 1.3), y + (tall ? 2.6 : 1.9), 0.03, '#ffffff', windowUv('tinted')); }
      }
      c.bold.box(F, 0, F.len, top - 0.3, top + 0.9, 0, 0.18, 'plaster#f3f2ee', 0.6);
      parapet(c, F, 0, F.len, top, top + 0.9, 'plaster#f3f2ee', 0.6, 0.18, 0.38);
    }
    const front = faces.find((F) => F.ox < -0.95);
    if (front) signs.push({ at: front.p(front.len / 2, 8.6, 0.06), w: front.len - 0.4, h: 1.7, face: [front.ox, front.oz], sign: { name: 'WISMA RLS', bg: '#f3f2ee', fg: '#1f5fae', design: 'serif' } });
    signs.push(boardOn(pts, [0.7, 0.7], 5, 9, 1.7, { name: 'RIVER OF LIFE', tag: 'SANCTUARY', bg: '#8fc3e2', fg: '#17324f', design: 'serif' }, 0.3));
  },

  signature({ pts, seed, faces, signs, cell, body }) {
    // The Signature: white panels between thin slabs that reach out at every floor; the end by the road dark grey, white loops on it.
    const floor = 3.15, y0 = 4.4, top = y0 + 8 * floor;
    body(inset(pts, 0.94), 0, y0, 'panels#4c5155', 0.1);
    body(pts, y0, top, 'panels#efeee9', 0.25);
    for (const F of faces) {
      const c = cell(F), dark = F.oz > 0.8;
      for (let s = 0.4; s < F.len; s += 7) c.bold.box(F, s, s + 0.7, 0, y0, -0.7, 0, WHITE, 0.3);
      if (dark) c.solid.rect(F, F.len * 0.34, F.len - 0.1, y0 + 0.2, top, 0.03, 'panels#555b61');
      glazing(c, dark ? F.sub(0, F.len * 0.34) : F, y0 + 0.1, top, floor, 3.2, 'wide', null, seed, 0.75, 0.3);
      for (let k = 0; k <= 8; k++) c.bold.box(F, -0.8, F.len + 0.8, y0 + k * floor - 0.1, y0 + k * floor + 0.1, 0, 0.85, '#c9cbc9');
      if (dark) for (let k = 0; k < 4; k++) {
        const a = F.len * (0.42 + (k % 2) * 0.2), y = y0 + k * 2 * floor + 1, r = 0.11;
        for (const h of [0, 3.6]) c.solid.box(F, a, a + 3.4, y + h - r, y + h + r, 0.03, 0.08, '#f4f4f2');
        c.solid.box(F, a + (k % 2 ? 0 : 3.4) - r, a + (k % 2 ? 0 : 3.4) + r, y - r, y + 3.6 + r, 0.03, 0.08, '#f4f4f2');
      }
    }
    signs.push(boardOn(pts, [-0.3, 1], 3.1, 8, 1.7, { name: 'THE SIGNATURE', tag: 'HOTEL & SERVICED SUITES', bg: '#c9cbc6', fg: '#26282a' }, 0.3));
  },

  glassCorner({ pts, seed, faces, cell, body }) {
    // Four storeys in white with green glass; the corner toward the road round, all glass, under a heavy crown. Shops under a red awning.
    const y0 = 3.7, top = 13.6, r = 5.5;
    const k = pts.reduce((b, p, i) => (p[0] - p[1] > pts[b][0] - pts[b][1] ? i : b), 0), n = pts.length;
    const toward = (p: V2, q: V2): V2 => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]); return [p[0] + ((q[0] - p[0]) / l) * r, p[1] + ((q[1] - p[1]) / l) * r]; };
    const a = toward(pts[k], pts[(k + n - 1) % n]), b = toward(pts[k], pts[(k + 1) % n]);
    const bend = Array.from({ length: 8 }, (_, i): V2 => { const t = i / 7, u = 1 - t; return [u * u * a[0] + 2 * u * t * pts[k][0] + t * t * b[0], u * u * a[1] + 2 * u * t * pts[k][1] + t * t * b[1]]; });
    const above = [...pts.slice(0, k), ...bend, ...pts.slice(k + 1)];
    body(pts, 0, y0, 'plaster#d9d3c4', 0.1, '#7a2126');
    body(above, y0, top, WHITE, 0.5);
    for (const F of walls(above, 0.3)) {
      const c = cell(F), glass = F.len < 3;
      if (glass) glazing(c, F, y0 + 0.2, top - 0.6, 1.65, F.len, 'curtain', null, seed, 0, 0);
      else glazing(c, F, y0, top - 0.6, 3.1, 3.4, 'green', null, seed, 0.9, 0.9);
      c.bold.box(F, -0.1, F.len + 0.1, top - 0.6, top + 1.1, 0, 0.55, 'plaster#cbbf9c', 0.5);
      parapet(c, F, 0, F.len, top, top + 1.1, 'plaster#cbbf9c', 0.5, 0.55, 0.75);
    }
    for (const F of faces) {
      const c = cell(F), m = Math.max(1, Math.round(F.len / 4));
      for (let i = 0; i < m; i++) c.front.rect(F, (i / m) * F.len + 0.25, ((i + 1) / m) * F.len - 0.25, 0.12, 2.75, 0.05, '#ffffff', frontUv((['cafe', 'boutique', 'eatery', 'salon'] as const)[(seed + i) % 4]));
      c.bold.slope(F, -0.4, F.len + 0.4, 3, 1.2, y0, 0.05, '#8e2229');
    }
  },

  darkTower({ pts, seed, faces, cell, body }) {
    // Forty floors in dark grey, two of the sides gridded in white, over a podium of blades.
    const pod = 17, top = 128;
    body(pts, 0, pod, 'panels#3a3e43', 0.1);
    for (const F of faces) {
      const c = cell(F);
      glazing(c, F, 0.2, 4.6, 4.4, 3.4, 'curtain', '#2b2f33', seed, 0.1, 0.1);
      canopy(c, F, 4.7, 1.2);
      blades(c, F, 0.85, 5.4, pod + 0.3, 0.05, 0.5, ['#6b7075', '#4a4f54', '#a9adb0', '#5a4636'], seed, 0.3);
    }
    const tower = inset(pts, 0.84);
    body(tower, pod, top, 'panels#474c51', 0);
    walls(tower).forEach((F, i) => {
      const c = cell(F), pale = i % 2 === 0;
      glazing(c, F, pod + 0.6, top - 1, 3.15, 3.1, pale ? 'balcony' : 'curtain', pale ? '#e6e8e9' : '#2b2f33', seed + i, pale ? 0.3 : 0.5, 0.25);
      for (const t of [0, 1]) c.solid.box(F, t * (F.len - 1), t * (F.len - 1) + 1, pod, top + 1.4, 0, 0.3, '#2b2f33');
    });
    body(inset(pts, 0.5), top, top + 4.5, '#33373b');
  },
} satisfies Landmarks;

/** A square standing at x, z, turned by `yaw`. */
function square(x: number, z: number, w: number, yaw: number): V2[] {
  const s = Math.sin(yaw), c = Math.cos(yaw), h = w / 2;
  return ([[-h, -h], [h, -h], [h, h], [-h, h]] as const).map(([a, b]) => [x + c * a + s * b, z - s * a + c * b]);
}
