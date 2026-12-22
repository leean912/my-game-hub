import * as THREE from 'three';
import { FINISH_S, ROUTE_LEN, frameAt, hash01 } from '../route/route.ts';
import { Glows } from './glow.ts';

// Buildings: plain boxes wearing a painted front. All the fronts are strips of one picture, one
// strip per kind of storey (a terrace house's ground floor, a condo's balconies, an office
// tower's glass...), repeating sideways; each storey of a building gets its own piece of its
// strip, so no two look alike. A second picture says which windows have the lights on at night.

/** Pixels per metre, and one storey's strip (px); a strip is 51.2 m long, eight units of 6.4 m. */
const PPM = 40, ROW = 120, W = 2048, ROWS = 9, H = ROW * ROWS + 72;
export const UNIT_W = 6.4;

export const STOREY = { terrace0: 0, terrace1: 1, shop0: 2, shop1: 3, flat: 4, condo: 5, office: 6, factory0: 7, factory1: 8 } as const;
type Storey = keyof typeof STOREY;

const SHOPS: [string, string][] = [
  ['KEDAI MAKAN', '#b3231c'], ['PASAR MINI', '#1d6b34'], ['MOTOR SERVIS', '#14418f'], ['DOBI 24 JAM', '#0d7f8c'],
  ['KLINIK', '#1b8a4e'], ['TAYAR & BATERI', '#c25a10'], ['KOPITIAM', '#6b2a14'], ['MAMAK CORNER', '#7a1f6a'],
];

export const FACADE = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, emissive: 0xffffff, emissiveIntensity: 0 });
/** The towers on the horizon: the same fronts, seen through a lot of air (uHaze: its colour, and how much). */
const HAZE = { uHaze: { value: new THREE.Color(0.7, 0.75, 0.8) }, uHazeK: { value: 0.5 } };
const FAR = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, emissive: 0xffffff, emissiveIntensity: 0, fog: false });
FAR.onBeforeCompile = (sh) => {
  Object.assign(sh.uniforms, HAZE);
  sh.fragmentShader = 'uniform vec3 uHaze;\nuniform float uHazeK;\n' + sh.fragmentShader.replace('#include <fog_fragment>', 'gl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze, uHazeK);');
};

/** After dark the windows light up (`night` 0..1); the horizon's towers fade into `haze` by `k`. */
export function setFacades(night: number, haze: number, k: number) {
  FACADE.emissiveIntensity = night * 1.15;
  FAR.emissiveIntensity = night * 1.7;
  HAZE.uHaze.value.setHex(haze, THREE.LinearSRGBColorSpace); // (mixed in at the end, as fog is: the colour you see)
  HAZE.uHazeK.value = k;
}

/** Paint the fronts (in a browser). */
export function initFacades() {
  if (FACADE.map || typeof document === 'undefined') return;
  const [map, glow] = paint();
  for (const m of [FACADE, FAR]) { m.map = map; m.emissiveMap = glow; }
}

function paint(): THREE.Texture[] {
  const make = (k: number) => { const c = document.createElement('canvas'); c.width = W * k; c.height = H * k; const x = c.getContext('2d')!; x.scale(k, k); return x; };
  const g = make(1), e = make(0.5);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  e.fillStyle = '#000';
  e.fillRect(0, 0, W, H);
  let seed = 3;
  const rnd = () => hash01(seed++ * 1.37);
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const rect = (x: number, y: number, w: number, h: number, c: string, a = 1) => { g.globalAlpha = a; g.fillStyle = c; g.fillRect(x, y, w, h); g.globalAlpha = 1; };
  const lit = (x: number, y: number, w: number, h: number, c: string, a = 1) => { e.globalAlpha = a; e.fillStyle = c; e.fillRect(x, y, w, h); e.globalAlpha = 1; };
  const LAMP = ['#ffd49a', '#ffc27a', '#ffe2b8', '#dfeaff', '#ffcf8c', '#ffb868', '#ffd9a8'];
  /** A window: frame, dark glass with a bit of sky in it, panes; lit at night this often. */
  const glass = (x: number, y: number, w: number, h: number, panes: number, on: number, frame = '#e9e6de') => {
    rect(x - 3, y - 3, w + 6, h + 6, frame);
    const gr = g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, '#6d8090');
    gr.addColorStop(0.45, '#33404c');
    gr.addColorStop(1, '#232b34');
    g.fillStyle = gr;
    g.fillRect(x, y, w, h);
    for (let k = 1; k < panes; k++) rect(x + (w * k) / panes - 1, y, 2, h, frame);
    if (rnd() > on) return;
    const c = pick(LAMP), a = 0.3 + rnd() ** 1.5 * 0.7;
    lit(x, y, w, h, c, a);
    for (let k = 1; k < panes; k++) lit(x + (w * k) / panes - 1, y, 2, h, '#000');
    if (rnd() < 0.5) lit(x, y, w * (0.2 + rnd() * 0.3), h, '#000', 0.45); // a curtain
  };
  const aircon = (x: number, y: number) => { rect(x, y, 30, 20, '#d9d9d6'); g.fillStyle = '#6d6f70'; g.beginPath(); g.arc(x + 11, y + 10, 7.5, 0, 7); g.fill(); rect(x, y + 20, 30, 3, '#8d8d8a'); };
  const streaks = (x: number, y: number, w: number, h: number, n: number) => { for (let k = 0; k < n; k++) rect(x + rnd() * w, y, 2 + rnd() * 5, h * (0.3 + rnd() * 0.7), '#5b5a50', 0.05 + rnd() * 0.05); };
  const U = UNIT_W * PPM;
  for (let i = 0; i < 8; i++) {
    const x = i * U;
    // -- a terrace house: porch behind a gate; bedrooms above
    let y = 0;
    rect(x, y, U, ROW, '#f3f0ea');
    rect(x + 12, y + 12, U - 24, ROW - 12, '#77746f');
    rect(x + 12, y + 12, U - 24, 14, '#4d4b48');
    glass(x + 34, y + 44, 84, 50, 3, 0.5);
    rect(x + 150, y + 36, 52, ROW - 36, pick(['#6b4a30', '#7d5a3c', '#4c3a2b', '#365a66']));
    lit(x + 12, y + 22, U - 24, 70, '#ffcf90', 0.16 + 0.24 * rnd());
    for (let k = 14; k < U - 12; k += 8) rect(x + k, y + 74, 2.5, ROW - 74, '#2b2a28', 0.85);
    rect(x + 12, y + 72, U - 24, 4, '#2b2a28');
    rect(x, y, 10, ROW, '#dedad2');
    y = ROW;
    rect(x, y, U, ROW, '#f6f3ed');
    rect(x, y + ROW - 8, U, 8, '#cfcac0');
    rect(x, y, U, 6, '#b9b4aa');
    glass(x + 26, y + 34, 84, 52, 3, 0.45);
    if (rnd() < 0.5) glass(x + 142, y + 34, 84, 52, 3, 0.4);
    else { glass(x + 146, y + 26, 78, 82, 2, 0.4); for (let k = 134; k < 238; k += 8) rect(x + k, y + 76, 2.5, 40, '#3a3936', 0.9); rect(x + 132, y + 74, 106, 4, '#3a3936'); }
    aircon(x + 108, y + 90);
    rect(x, y, 8, ROW, '#dedad2');
    streaks(x, y + 6, U, 60, 7);
    // -- a shophouse: signboard over the shop front; louvred windows above
    y = 2 * ROW;
    const [name, bg] = SHOPS[i];
    rect(x, y, U, ROW, '#e8e4da');
    rect(x + 4, y + 4, U - 8, 36, bg);
    g.fillStyle = '#ffffff';
    g.font = '800 25px Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(name, x + U / 2, y + 23, U - 24);
    lit(x + 4, y + 4, U - 8, 36, bg, 0.75);
    e.fillStyle = '#ffffff';
    e.font = '800 25px Arial, sans-serif';
    e.textAlign = 'center';
    e.textBaseline = 'middle';
    e.fillText(name, x + U / 2, y + 23, U - 24);
    if (rnd() < 0.3) { rect(x + 8, y + 44, U - 16, ROW - 44, '#a9adb0'); for (let k = 46; k < ROW; k += 6) rect(x + 8, y + k, U - 16, 2, '#7f8487'); } else {
      rect(x + 8, y + 44, U - 16, ROW - 44, '#3b3a36');
      rect(x + 14, y + 50, U - 28, ROW - 58, '#8f8a7a');
      for (let k = 0; k < 6; k++) rect(x + 18 + rnd() * (U - 60), y + 74 + rnd() * 20, 14 + rnd() * 24, 24, pick(['#b4552c', '#2f6f9c', '#c9a13a', '#4f8a46', '#d9d4c6']));
      lit(x + 8, y + 44, U - 16, ROW - 44, pick(['#fff3da', '#eef4ff', '#ffe3b4']), 0.85);
      rect(x + U / 2 - 2, y + 44, 4, ROW - 44, '#d5d1c6');
    }
    y = 3 * ROW;
    rect(x, y, U, ROW, '#f2eee4');
    rect(x, y, U, 8, '#bdb7a8');
    for (let k = 0; k < 3; k++) glass(x + 18 + k * 78, y + 34, 60, 50, 2, 0.25);
    aircon(x + 60 + rnd() * 90, y + 92);
    streaks(x, y + 8, U, 80, 12);
    // -- a flat: windows, laundry over the parapet, air conditioners
    y = 4 * ROW;
    rect(x, y, U, ROW, '#efebe1');
    rect(x, y + 30, U, 60, '#8c8980');
    glass(x + 16, y + 36, 66, 48, 2, 0.36);
    glass(x + 164, y + 36, 70, 48, 2, 0.36);
    rect(x + 100, y + 34, 40, 56, pick(['#5d4632', '#6f7f86', '#3f5e55']));
    rect(x, y + 88, U, ROW - 88, '#e6e1d5');
    rect(x, y + 86, U, 4, '#c9c3b4');
    for (let k = 0; k < 5; k++) if (rnd() < 0.7) rect(x + 20 + k * 44 + rnd() * 10, y + 80, 16 + rnd() * 14, 26, pick(['#c74b4b', '#3f6fb5', '#e8d24a', '#ffffff', '#4a9a6a', '#d987b0']));
    if (rnd() < 0.6) aircon(x + 120 + rnd() * 40, y + 94);
    streaks(x, y + 88, U, 32, 8);
    // -- a condo: a balcony with a glass rail, a bedroom next to it
    y = 5 * ROW;
    rect(x, y, U, ROW, '#f7f5f0');
    rect(x + 10, y + 10, 142, ROW - 10, '#8f908e');
    glass(x + 20, y + 20, 122, 92, 3, 0.3, '#c9cacb');
    rect(x + 8, y + 72, 146, ROW - 78, '#9fc0c9', 0.75);
    rect(x + 8, y + 70, 146, 3, '#e8eef0');
    glass(x + 176, y + 30, 58, 62, 2, 0.24, '#d9d9d6');
    rect(x, y + ROW - 6, U, 6, '#dcd8ce');
    // -- an office: glass all the way across
    y = 6 * ROW;
    rect(x, y, U, ROW, '#5c6d7a');
    for (let k = 0; k < 4; k++) {
      const px = x + k * (U / 4), c = 70 + rnd() * 50;
      const gr = g.createLinearGradient(0, y, 0, y + 92);
      gr.addColorStop(0, `rgb(${c + 40},${c + 66},${c + 84})`);
      gr.addColorStop(1, `rgb(${c - 10},${c + 14},${c + 32})`);
      g.fillStyle = gr;
      g.fillRect(px + 2, y + 2, U / 4 - 4, 90);
      // (Someone's always working late: two or three lights together, the rest of the floor dark.)
      if (rnd() < ([0.05, 0.42, 0.1, 0.02, 0.05, 0.3, 0.02, 0.08][i])) lit(px + 3, y + 4, U / 4 - 6, 86, pick(['#fff0d2', '#ffe3b4', '#eef3ff']), 0.25 + rnd() * 0.6);
    }
    rect(x, y + 94, U, 26, '#46545f');
    // -- a factory: roller doors below, ribbed steel and a strip of windows above
    y = 7 * ROW;
    rect(x, y, U, ROW * 2, '#eceae4');
    for (let k = 0; k < U; k += 10) rect(x + k, y, 3, ROW * 2, '#a5a6a3', 0.5);
    if (i % 2) {
      rect(x + 40, y + 14, 176, ROW - 14, '#8b9094');
      for (let k = 18; k < ROW; k += 7) rect(x + 40, y + k, 176, 2, '#6d7276');
      lit(x + 40, y + 4, 176, 9, '#ffe8c0', 0.9);
      rect(x + 34, y + 10, 188, 5, '#d8b21f');
    } else rect(x, y + ROW - 22, U, 22, '#8d8c86');
    rect(x, y + ROW + 30, U, 34, '#55616b');
    for (let k = 0; k < 4; k++) { rect(x + (k * U) / 4, y + ROW + 30, 4, 34, '#d9d7d0'); if (rnd() < 0.6) lit(x + (k * U) / 4 + 4, y + ROW + 31, U / 4 - 4, 32, '#eaf1ff', 0.7); }
    streaks(x, y + ROW + 64, U, 50, 7);
  }
  return [g, e].map((c) => {
    const t = new THREE.CanvasTexture(c.canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  });
}

const C = new THREE.Color();
/** Where the strips end: plain white from here down. */
const PLAIN_V = 1 - (ROW * ROWS + 36) / H;

export interface Building {
  /** Its middle on the ground, and which way its front faces. */
  x: number; y: number; z: number; yaw: number;
  /** Across, along (m; whole units of 6.4 look best), and up. */
  w: number; l: number; h: number;
  ground: Storey; upper: Storey;
  /** A storey's height (its strip is stretched to it). */
  storey?: number;
  /** How many metres of front a unit takes up (default 6.4; the skyline's are bigger, so they show). */
  unit?: number;
  wall: number;
  roof: 'gable' | 'flat' | 'none';
  roofColor?: number;
}

/** Buildings welded into one mesh. */
export class Block {
  private pos: number[] = [];
  private uv: number[] = [];
  private col: number[] = [];
  private idx: number[] = [];
  private seed: number;
  constructor(seed: number) { this.seed = seed; }

  private rnd() { return hash01(this.seed++ * 0.731); }

  private quad(p: number[][], uv: number[][], hex: number, k = 1) {
    const b = this.pos.length / 3;
    C.setHex(hex).multiplyScalar(k);
    p.forEach((v, i) => { this.pos.push(...v); this.uv.push(...uv[i]); this.col.push(C.r, C.g, C.b); });
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }

  add(d: Building) {
    const sn = Math.sin(d.yaw), cs = Math.cos(d.yaw), sh = d.storey ?? 3.2, n = Math.max(1, Math.round(d.h / sh)), unit = (d.unit ?? UNIT_W) * 8;
    const at = (x: number, y: number, z: number) => [d.x + cs * x + sn * z, d.y + y, d.z - sn * x + cs * z];
    const hw = d.w / 2, hl = d.l / 2;
    // The four walls, storey by storey (a wall seen from outside, left to right).
    const walls: [number, number, number, number, number][] = [[hw, hl, hw, -hl, d.l], [-hw, -hl, -hw, hl, d.l], [-hw, hl, hw, hl, d.w], [hw, -hl, -hw, -hl, d.w]];
    for (const [x0, z0, x1, z1, len] of walls) {
      for (let j = 0; j < n; j++) {
        const row = STOREY[j ? d.upper : d.ground], v0 = 1 - ((row + 1) * ROW - 1.5) / H, v1 = 1 - (row * ROW + 1.5) / H;
        const u0 = Math.floor(this.rnd() * 8) / 8, u1 = u0 + len / unit;
        this.quad([at(x0, j * sh, z0), at(x1, j * sh, z1), at(x1, (j + 1) * sh, z1), at(x0, (j + 1) * sh, z0)], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], d.wall, 0.92 + this.rnd() * 0.08);
      }
    }
    const top = n * sh, plain = [[0.5, PLAIN_V], [0.5, PLAIN_V], [0.5, PLAIN_V], [0.5, PLAIN_V]], roof = d.roofColor ?? 0x9a9890;
    if (d.roof === 'gable') {
      const e = 0.6, rise = Math.min(d.w * 0.27, 1.7 + d.w * 0.08), a = hw + e, b = hl + e, lift = -0.12;
      this.quad([at(a, top + lift, -b), at(0, top + rise, -b), at(0, top + rise, b), at(a, top + lift, b)], plain, roof);
      this.quad([at(-a, top + lift, b), at(0, top + rise, b), at(0, top + rise, -b), at(-a, top + lift, -b)], plain, roof, 0.92);
      for (const z of [1, -1]) {
        const p = [at(-hw * z, top, hl * z), at(hw * z, top, hl * z), at(0, top + rise - 0.1, hl * z)];
        this.quad([p[0], p[1], p[2], p[2]], plain, d.wall, 0.95);
      }
    } else {
      this.quad([at(-hw, top, -hl), at(-hw, top, hl), at(hw, top, hl), at(hw, top, -hl)], plain, roof);
      if (d.roof === 'none') return this;
      // A parapet, water tanks and the lift motor room.
      this.lump(at, 0, top + 0.5, 0, d.w + 0.3, 1, d.l + 0.3, d.wall, 0.86);
      this.lump(at, hw * 0.25, top + 2, -hl * 0.3, Math.min(7, d.w * 0.5), 3, Math.min(9, d.l * 0.4), d.wall, 0.95);
      this.lump(at, -hw * 0.4, top + 1.8, hl * 0.45, 2.6, 2, 2.6, 0x8d9aa2);
    }
    return this;
  }

  /** A plain box on or beside a building. */
  private lump(at: (x: number, y: number, z: number) => number[], x: number, y: number, z: number, w: number, h: number, l: number, hex: number, k = 1) {
    const plain = [[0.5, PLAIN_V], [0.5, PLAIN_V], [0.5, PLAIN_V], [0.5, PLAIN_V]], a = w / 2, b = h / 2, c = l / 2;
    for (const f of [
      [[a, -b, -c], [a, b, -c], [a, b, c], [a, -b, c]], [[-a, -b, c], [-a, b, c], [-a, b, -c], [-a, -b, -c]],
      [[a, -b, c], [a, b, c], [-a, b, c], [-a, -b, c]], [[-a, -b, -c], [-a, b, -c], [a, b, -c], [a, -b, -c]],
      [[-a, b, -c], [-a, b, c], [a, b, c], [a, b, -c]],
    ]) this.quad(f.map(([p, q, r]) => at(x + p, y + q, z + r)), plain, hex, k);
  }

  get empty() { return !this.idx.length; }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

/** Kuala Lumpur on the horizon past the finish: towers of flats and offices, a twin pair, a needle and one very tall one. */
export function buildSkyline(): THREE.Group {
  const group = new THREE.Group(), glows = new Glows(200, false);
  const at = FINISH_S + 2600, f = frameAt(Math.min(at, ROUTE_LEN)), extra = Math.max(0, at - ROUTE_LEN); // (past the end of the road, straight on)
  const cx = f.x + Math.sin(f.h) * extra, cz = f.z + Math.cos(f.h) * extra;
  const place = (along: number, across: number) => [cx + Math.sin(f.h) * along + Math.cos(f.h) * across, cz + Math.cos(f.h) * along - Math.sin(f.h) * across];
  const b = new Block(501);
  // (Storeys and windows five times life size: any smaller and they wouldn't show from here.)
  const tower = (along: number, across: number, w: number, l: number, y: number, h: number, kind: Storey, wall: number, yaw = 0) => {
    const [x, z] = place(along, across);
    b.add({ x, y: f.y + y, z, yaw: f.h + yaw, w, l, h, storey: 11, unit: 22, ground: kind, upper: kind, wall, roof: 'none', roofColor: 0x70767c });
    return [x, z];
  };
  const red = (x: number, y: number, z: number, k = 1.6) => glows.add(x, y, z, [1, 0.08, 0.05], k, 14);
  for (let k = 0; k < 74; k++) {
    const h = 45 + hash01(k * 3.3) ** 2 * 200, w = 22 + hash01(k * 5.1) * 26, kind = k % 3 ? (k % 2 ? 'office' : 'condo') : 'flat';
    const along = (hash01(k * 7.7) - 0.5) * 1400, across = (hash01(k * 9.1) - 0.5) * 2700;
    const [x, z] = tower(along, across, w, w * (0.7 + hash01(k) * 0.6), -4, h, kind, kind === 'office' ? 0xc6d2dc : [0xe6e0d4, 0xd8dde0, 0xe9d9c4][k % 3], (hash01(k * 2.2) - 0.5) * 0.8);
    if (h > 120) tower(along, across, w * 0.6, w * 0.5, h - 5, h * 0.22, kind, 0xcfd6dc);
    if (h > 110) red(x, f.y + h + (h > 120 ? h * 0.22 : 0) + 2, z);
  }
  // The twins, tapering in steps, with a bridge between them.
  for (const side of [-1, 1]) {
    let y = -4;
    for (const [w, h] of [[46, 210], [40, 90], [33, 60], [24, 34], [14, 22]]) { tower(200, -260 + side * 42, w, w, y, h, 'office', 0xdfe8ee, 0.4); y += h - (h % 11); }
    const [x, z] = tower(200, -260 + side * 42, 4, 4, y, 66, 'office', 0xe8eef2);
    red(x, f.y + y + 70, z, 2.2);
  }
  tower(200, -260, 62, 8, 165, 11, 'office', 0xdfe8ee);
  // The needle on its hill, with a pod near the top.
  for (const [w, y, h] of [[26, 0, 44], [11, 40, 230], [36, 262, 33], [20, 290, 22], [5, 308, 88]]) tower(420, 170, w, w, y, h, w > 15 ? 'office' : 'flat', 0xe4e2dc, 0.3);
  const [nx, nz] = place(420, 170);
  red(nx, f.y + 400, nz, 2.2);
  // The newest and tallest: a shard of glass.
  let y = -4;
  for (const [w, h] of [[66, 165], [58, 143], [48, 121], [36, 99], [22, 66], [8, 66]]) { tower(900, -40, w, w * 0.8, y, h, 'office', 0xd2e2ee, 0.55); y += h; }
  const [tx, tz] = place(900, -40);
  red(tx, f.y + y + 4, tz, 2.4);
  const mesh = new THREE.Mesh(b.build(), FAR);
  mesh.frustumCulled = false;
  glows.commit();
  group.add(mesh, glows.points);
  return group;
}
