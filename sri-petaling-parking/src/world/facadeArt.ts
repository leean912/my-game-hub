import * as THREE from 'three';
import { hasDOM } from './surface.ts';

// The pictures the shop walls use, painted at start-up: one texture of windows and one of
// ground-floor shop fronts, each with a second one of its lights for after dark.

/** A picture's place in its texture. */
export type UvRect = [u0: number, v0: number, u1: number, v1: number];

const WIN_W = 256, WIN_H = 192, WIN_COLS = 4, WIN_ROWS = 8;
const WINDOWS = [
  'casement', 'casementLit', 'grill', 'grillLit', 'arch', 'archLit', 'tinted', 'tintedLit', 'curtain', 'curtainLit', 'green', 'greenLit', 'blue', 'blueLit', 'cloth', 'clothLit',
  'grid', 'gridLit', 'ribbon', 'ribbonLit', 'wide', 'wideLit', 'balcony', 'balconyLit', 'louvre', 'shutters', 'ac', 'vent', 'porthole', 'dormer', 'tube', 'tubeLit',
] as const;
/** What a window looks like. The last ones aren't really windows: an air-conditioner, a vent, the front of a dormer, a lamp on a ceiling. */
export type WindowKind = 'casement' | 'grill' | 'arch' | 'tinted' | 'curtain' | 'green' | 'blue' | 'cloth' | 'grid' | 'ribbon' | 'wide' | 'balcony' | 'louvre' | 'shutters' | 'ac' | 'vent' | 'porthole' | 'dormer' | 'tube';

/** Where a window picture is in the window texture (lit: its evening version, if it has one). */
export function windowUv(kind: WindowKind, lit = false): UvRect {
  const name = lit && WINDOWS.includes(`${kind}Lit` as (typeof WINDOWS)[number]) ? `${kind}Lit` : kind;
  return tile(WINDOWS.indexOf(name as (typeof WINDOWS)[number]), WIN_COLS, WIN_ROWS, WIN_W, WIN_H);
}

const FRONT_W = 512, FRONT_H = 256, FRONT_COLS = 4, FRONT_ROWS = 5;
const FRONTS = ['eatery', 'hawker', 'cafe', 'clinic', 'pharmacy', 'mart', 'salon', 'boutique', 'phones', 'fruit', 'office', 'bank', 'shutter', 'shutterOld', 'gate', 'workshop', 'dobi'] as const;
export type FrontKind = (typeof FRONTS)[number];

export const frontUv = (kind: FrontKind): UvRect => tile(FRONTS.indexOf(kind), FRONT_COLS, FRONT_ROWS, FRONT_W, FRONT_H);

function tile(i: number, cols: number, rows: number, w: number, h: number): UvRect {
  const W = cols * w, H = rows * h, x = (i % cols) * w, y = Math.floor(i / cols) * h, pad = 2;
  return [(x + pad) / W, 1 - (y + h - pad) / H, (x + w - pad) / W, 1 - (y + pad) / H];
}

function texture(canvas: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}

/** A small repeatable random, so the pictures are the same every time. */
function dice(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type G = CanvasRenderingContext2D;
const box = (g: G, x: number, y: number, w: number, h: number, c: string) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
const dot = (g: G, x: number, y: number, r: number, c: string) => { g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };

/** Glass: sky reflected at the top, dark below, with a couple of slanting glints. */
function glass(g: G, x: number, y: number, w: number, h: number, top: string, bottom: string, glint = 0.14) {
  const grad = g.createLinearGradient(0, y, 0, y + h);
  grad.addColorStop(0, top);
  grad.addColorStop(1, bottom);
  g.fillStyle = grad;
  g.fillRect(x, y, w, h);
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.fillStyle = `rgba(255,255,255,${glint})`;
  for (const [at, wide] of [[0.18, 0.12], [0.36, 0.05]]) {
    g.beginPath();
    g.moveTo(x + w * at, y + h);
    g.lineTo(x + w * (at + wide), y + h);
    g.lineTo(x + w * (at + wide + 0.3), y);
    g.lineTo(x + w * (at + 0.3), y);
    g.fill();
  }
  g.restore();
}

/** Mullions: `cols` x `rows` panes in frames `t` thick. */
function panes(g: G, cols: number, rows: number, t: number, color: string) {
  for (let i = 0; i <= cols; i++) box(g, Math.min(WIN_W - t, Math.max(0, (i * WIN_W) / cols - t / 2)), 0, t, WIN_H, color);
  for (let i = 0; i <= rows; i++) box(g, 0, Math.min(WIN_H - t, Math.max(0, (i * WIN_H) / rows - t / 2)), WIN_W, t, color);
}

/** Paint one window picture; `lit` paints its light (for the evening). */
function paintWindow(g: G, name: string, lit: boolean) {
  const W = WIN_W, H = WIN_H;
  const warm = () => {
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#fff0c4');
    grad.addColorStop(1, '#d99a4e');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    box(g, W * 0.55, H * 0.45, W * 0.3, H * 0.55, 'rgba(120,70,30,0.35)');
  };
  const pane = (top: string, bottom: string, glint?: number) => (lit ? warm() : glass(g, 0, 0, W, H, top, bottom, glint));
  switch (name) {
    case 'casement':
      pane('#8fa6b4', '#27333e');
      panes(g, 4, 1, 9, lit ? '#3a2c20' : '#e8e8e2');
      box(g, 0, H * 0.28, W, 6, lit ? '#3a2c20' : '#e8e8e2');
      break;
    case 'grill':
      pane('#7d929f', '#222c36');
      panes(g, 3, 1, 12, lit ? '#33261c' : '#4a3a2e');
      g.strokeStyle = lit ? 'rgba(40,26,16,0.8)' : 'rgba(220,222,224,0.75)';
      g.lineWidth = 3;
      for (let x = 14; x < W; x += 18) { g.beginPath(); g.moveTo(x, 8); g.lineTo(x, H - 8); g.stroke(); }
      for (const y of [H * 0.3, H * 0.7]) { g.beginPath(); g.moveTo(6, y); g.lineTo(W - 6, y); g.stroke(); }
      break;
    case 'arch': {
      pane('#8c9fae', '#232d37');
      const f = lit ? '#3a2b1f' : '#ece9df';
      for (const x of [0, W * 0.33, W * 0.67, W - 8]) box(g, x - 2, H * 0.36, 8, H * 0.64, f);
      box(g, 0, H * 0.36, W, 10, f);
      box(g, 0, H - 9, W, 9, f);
      g.strokeStyle = f;
      g.lineWidth = 6;
      for (const a of [0.2, 0.4, 0.6, 0.8]) {
        g.beginPath();
        g.moveTo(W / 2, H * 0.38);
        g.lineTo(W / 2 - Math.cos(a * Math.PI) * W * 0.6, H * 0.38 - Math.sin(a * Math.PI) * H * 0.55);
        g.stroke();
      }
      break;
    }
    case 'tinted':
      pane('#566878', '#161d25', 0.1);
      panes(g, 3, 2, 8, lit ? '#2a2018' : '#20252b');
      break;
    case 'curtain':
      pane('#a9cbe2', '#2f5576', 0.18);
      panes(g, 4, 3, 5, lit ? '#3c3224' : '#c9d3da');
      break;
    case 'green':
      pane('#9fcfc0', '#1f4e49', 0.16);
      panes(g, 4, 3, 5, lit ? '#2f2a1c' : '#aebfb9');
      break;
    case 'blue':
      pane('#93acbf', '#26333f');
      panes(g, 3, 1, 14, lit ? '#1d2a44' : '#3d6fae');
      box(g, 0, H * 0.3, W, 8, lit ? '#1d2a44' : '#3d6fae');
      break;
    case 'cloth': {
      pane('#8ea2b0', '#242f39');
      const r = dice(7);
      const cloth = lit ? ['#f2b765', '#e79a57'] : ['#c9b9a4', '#a9a0b8'];
      for (const [x0, x1, c] of [[8, W * 0.3, cloth[0]], [W * 0.66, W - 8, cloth[1]]] as const) {
        box(g, x0, 8, x1 - x0, H - 16, c);
        for (let x = x0; x < x1; x += 12) box(g, x, 8, 3 + r() * 3, H - 16, 'rgba(0,0,0,0.16)');
      }
      panes(g, 3, 1, 9, lit ? '#3a2c20' : '#f0eee6');
      break;
    }
    case 'grid': // tall white frames, three by three
      pane('#93abba', '#27333e');
      panes(g, 3, 3, 13, lit ? '#3a2c20' : '#f1f0ea');
      break;
    case 'ribbon': { // part of a long dark window, blinds down here and there
      pane('#5e7486', '#19212a', 0.09);
      const r = dice(23), blind = lit ? 'rgba(255,240,205,0.5)' : 'rgba(190,198,204,0.5)';
      box(g, 0, 0, W * 0.24, H * (0.3 + r() * 0.5), blind);
      box(g, W * 0.5, 0, W * 0.24, H * 0.42, blind);
      for (let i = 0; i < 5; i++) box(g, W * (0.26 + r() * 0.62), H * (0.7 + r() * 0.12), W * 0.08, H * 0.3, 'rgba(20,16,14,0.55)');
      panes(g, 4, 1, 7, lit ? '#241c14' : '#2c3136');
      break;
    }
    case 'wide': { // big panes in pale aluminium, a fanlight row above
      pane('#8ba0ae', '#28333d');
      const cloth = lit ? '#e8a860' : '#6b5f86';
      for (const x of [0, 0.75]) { box(g, W * x, H * 0.3, W * 0.25, H * 0.7, cloth); for (let k = 0; k < 6; k++) box(g, W * (x + k * 0.042), H * 0.3, 4, H * 0.7, 'rgba(0,0,0,0.2)'); }
      panes(g, 4, 1, 9, lit ? '#3a2c20' : '#cfd3d3');
      box(g, 0, H * 0.28, W, 9, lit ? '#3a2c20' : '#cfd3d3');
      break;
    }
    case 'balcony': // sliding doors at the back of a balcony
      pane('#4a5762', '#12171c', 0.05);
      panes(g, 4, 1, 8, lit ? '#241c14' : '#b9bdbd');
      box(g, 0, 0, W, H * 0.08, lit ? '#120d08' : '#5d5a55');
      break;
    case 'porthole': { // a round vent: a lattice in a deep brown ring
      box(g, 0, 0, W, H, '#1f1813');
      for (let k = 0; k < 9; k++) { box(g, (k + 0.5) * (W / 9) - 4, 0, 8, H, '#7a5540'); box(g, 0, (k + 0.5) * (H / 9) - 3, W, 6, '#8a624b'); }
      break;
    }
    case 'dormer': { // the front of a little gable: plaster, dark timbers, a half-round fanlight
      box(g, 0, 0, W, H, '#ece8dc');
      g.save();
      g.translate(W / 2, H * 0.9);
      g.scale(1, H / W * 1.25);
      dot(g, 0, 0, W * 0.27, '#5b4436');
      dot(g, 0, 0, W * 0.23, '#2b333b');
      g.strokeStyle = '#ece8dc'; g.lineWidth = 7;
      for (let k = 1; k < 6; k++) { g.beginPath(); g.moveTo(0, 0); g.lineTo(-Math.cos((k / 6) * Math.PI) * W * 0.23, -Math.sin((k / 6) * Math.PI) * W * 0.23); g.stroke(); }
      g.restore();
      box(g, 0, H * 0.9, W, H * 0.1, '#5b4436');
      break;
    }
    case 'tube': // a fluorescent tube on a ceiling
      if (lit) {
        const grad = g.createRadialGradient(W / 2, H / 2, 4, W / 2, H / 2, W * 0.5);
        grad.addColorStop(0, 'rgba(214,232,255,0.5)');
        grad.addColorStop(1, 'rgba(214,232,255,0)');
        g.fillStyle = grad;
        g.fillRect(0, 0, W, H);
      } else box(g, 0, 0, W, H, '#8f8c86');
      box(g, W * 0.12, H * 0.42, W * 0.76, H * 0.16, lit ? '#f4f9ff' : '#e9ecee');
      break;
    case 'louvre':
      pane('#6d7f8c', '#2a333b');
      for (let y = 6; y < H; y += 20) { box(g, 0, y, W, 12, 'rgba(225,232,236,0.55)'); box(g, 0, y + 12, W, 3, 'rgba(0,0,0,0.35)'); }
      panes(g, 3, 1, 10, '#d8d6ce');
      break;
    case 'shutters':
      box(g, 0, 0, W, H, '#6e4a34');
      for (let y = 10; y < H; y += 16) box(g, 0, y, W, 5, 'rgba(0,0,0,0.3)');
      panes(g, 4, 1, 12, '#8a6248');
      break;
    case 'ac':
      box(g, 0, 0, W, H, '#e4e3dd');
      box(g, 0, H - 14, W, 14, '#c6c5bf');
      dot(g, W * 0.4, H * 0.48, H * 0.38, '#3f464d');
      g.strokeStyle = '#d5d5d0';
      g.lineWidth = 4;
      for (let r = H * 0.09; r < H * 0.38; r += H * 0.09) { g.beginPath(); g.arc(W * 0.4, H * 0.48, r, 0, Math.PI * 2); g.stroke(); }
      for (let y = 30; y < H - 30; y += 14) box(g, W * 0.76, y, W * 0.18, 5, '#9b9a95');
      break;
    default:
      box(g, 0, 0, W, H, '#7d838a');
      for (let y = 8; y < H; y += 18) box(g, 6, y, W - 12, 8, '#3c4248');
  }
}

let windows: { map: THREE.Texture; glow: THREE.Texture } | null = null;

export function windowTextures() {
  if (!hasDOM) return null;
  if (windows) return windows;
  const [c, g] = canvas(WIN_COLS * WIN_W, WIN_ROWS * WIN_H);
  const [e, eg] = canvas(WIN_COLS * WIN_W, WIN_ROWS * WIN_H);
  eg.fillStyle = '#000';
  eg.fillRect(0, 0, e.width, e.height);
  WINDOWS.forEach((name, i) => {
    const x = (i % WIN_COLS) * WIN_W, y = Math.floor(i / WIN_COLS) * WIN_H;
    const lit = name.endsWith('Lit');
    const base = lit ? name.slice(0, -3) : name;
    const draw = (ctx: G, light: boolean) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.beginPath();
      ctx.rect(0, 0, WIN_W, WIN_H);
      ctx.clip();
      paintWindow(ctx, base, light);
      ctx.restore();
    };
    draw(g, false); // by day a lit window looks like its neighbours
    if (lit) draw(eg, true);
  });
  windows = { map: texture(c), glow: texture(e) };
  return windows;
}

/** Paint one ground-floor shop front (512 x 256, about 5.5 m x 2.8 m). */
function paintFront(g: G, kind: FrontKind) {
  const W = FRONT_W, H = FRONT_H;
  const r = dice(FRONTS.indexOf(kind) * 977 + 3);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const inside = (top: string, bottom: string) => {
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, top);
    grad.addColorStop(1, bottom);
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
  };
  const posts = (color: string, n: number) => { for (let i = 0; i <= n; i++) box(g, Math.min(W - 10, (i * W) / n - (i ? 5 : 0)), 0, 10, H, color); };
  const lamps = (y: number, n: number, color = '#fff6d5') => { for (let i = 0; i < n; i++) box(g, ((i + 0.3) * W) / n, y, W / n / 2.4, 8, color); };
  const shelves = (x: number, y: number, w: number, rows: number, colors: string[]) => {
    for (let k = 0; k < rows; k++) {
      const sy = y + k * 34;
      for (let bx = x + 3; bx < x + w - 10; bx += 11 + r() * 5) { const bh = 14 + r() * 14; box(g, bx, sy + 30 - bh, 9, bh, pick(colors)); }
      box(g, x, sy + 30, w, 4, '#8b8f93');
    }
  };
  const person = (x: number, y: number, c: string) => { dot(g, x, y - 46, 9, '#c99872'); box(g, x - 11, y - 38, 22, 30, c); box(g, x - 9, y - 8, 7, 22, '#2b2f36'); box(g, x + 2, y - 8, 7, 22, '#2b2f36'); };
  const table = (x: number, y: number) => {
    box(g, x - 34, y, 68, 7, '#d8d2c4');
    box(g, x - 3, y + 7, 6, 34, '#6c6c6c');
    for (const dx of [-42, 30]) { box(g, x + dx, y + 14, 14, 6, '#c0392b'); box(g, x + dx + 2, y + 20, 3, 22, '#7a2a20'); box(g, x + dx + 9, y + 20, 3, 22, '#7a2a20'); }
  };
  const floor = (c: string) => box(g, 0, H - 26, W, 26, c);
  switch (kind) {
    case 'eatery':
      inside('#f4dcae', '#a97c4f');
      lamps(14, 4);
      for (let i = 0; i < 5; i++) { const x = 22 + i * 96; box(g, x, 40, 80, 46, pick(['#c0392b', '#222b33', '#e0a32e'])); for (let k = 0; k < 3; k++) box(g, x + 8, 48 + k * 12, 40 + r() * 26, 5, '#f7efdc'); }
      box(g, 300, 120, 200, 110, '#7b4b2c'); box(g, 300, 112, 200, 12, '#d9c9a8');
      person(360, 126, '#2e7d4f'); person(440, 126, '#8a2f2f');
      table(70, 176); table(200, 186);
      floor('#8c6e55');
      posts('#3b3b3b', 1);
      break;
    case 'hawker':
      inside('#f8e3b0', '#b06c3a');
      for (let i = 0; i < 6; i++) { const x = 42 + i * 86; dot(g, x, 34, 17, '#c8202a'); box(g, x - 8, 14, 16, 5, '#d9a63a'); box(g, x - 2, 50, 4, 14, '#d9a63a'); }
      for (const x of [20, 190, 360]) {
        box(g, x, 108, 132, 118, '#d7d9da'); glass(g, x + 8, 116, 116, 52, '#e9f4f8', '#9fc0cc', 0.3);
        for (let k = 0; k < 7; k++) dot(g, x + 20 + k * 15, 150, 8, pick(['#e0a32e', '#8a4a22', '#4f8a3a', '#d8552f']));
        box(g, x, 172, 132, 20, pick(['#c8232b', '#1f6b50', '#d98a1f']));
        person(x + 66, 112, pick(['#444', '#7a3030', '#2f4f7a']));
      }
      floor('#8d7c6a');
      break;
    case 'cafe':
      inside('#5a4434', '#2b211a');
      glass(g, 14, 30, W - 28, H - 40, 'rgba(255,214,150,0.55)', 'rgba(120,80,48,0.55)', 0.12);
      for (let x = 70; x < W; x += 92) { box(g, x, 0, 2, 56, '#111'); dot(g, x + 1, 62, 10, '#ffe29a'); }
      box(g, 270, 150, 180, 80, '#8a5a34'); box(g, 266, 142, 188, 10, '#c9a06a');
      person(330, 156, '#31424f');
      for (const x of [44, 210, 476]) { box(g, x - 16, 196, 32, 34, '#7b4a32'); for (let k = 0; k < 14; k++) dot(g, x + (r() - 0.5) * 48, 180 + (r() - 0.5) * 44, 11, pick(['#3e7a3a', '#4f8f43', '#2f6b35'])); }
      posts('#241a13', 3);
      break;
    case 'clinic':
      inside('#eef6f6', '#bcd3d6');
      glass(g, 0, 0, W, H, 'rgba(210,238,240,0.5)', 'rgba(120,170,178,0.4)', 0.2);
      box(g, 0, 118, W, 60, 'rgba(255,255,255,0.82)');
      for (const x of [86, 426]) { box(g, x - 10, 124, 20, 48, '#1d8f57'); box(g, x - 24, 138, 48, 20, '#1d8f57'); }
      box(g, 150, 132, 212, 10, '#1d8f57'); box(g, 170, 152, 172, 7, '#6a7c82');
      posts('#b9c2c4', 4);
      break;
    case 'pharmacy':
      inside('#ffffff', '#d7dee2');
      lamps(8, 5, '#f4fbff');
      shelves(16, 26, 148, 5, ['#d8403a', '#2f74c0', '#f0b429', '#3f9b62', '#eeeeee']);
      shelves(348, 26, 148, 5, ['#d8403a', '#2f74c0', '#f0b429', '#3f9b62', '#eeeeee']);
      shelves(182, 60, 148, 3, ['#7a57b5', '#e06c9f', '#33a3b5', '#f28c3b']);
      box(g, 226, 4, 60, 18, '#1d8f57');
      floor('#cfd4d6');
      posts('#9aa4a8', 3);
      break;
    case 'mart':
      inside('#fbfdff', '#cdd8e0');
      lamps(6, 6, '#ffffff');
      for (let x = 12; x < 190; x += 60) { box(g, x, 40, 54, 178, '#5d7f92'); glass(g, x + 4, 46, 46, 166, '#d6f1ff', '#7ab0c8', 0.3); for (let k = 0; k < 5; k++) for (let j = 0; j < 4; j++) box(g, x + 7 + j * 11, 58 + k * 32, 8, 18, pick(['#d8403a', '#2f74c0', '#f0b429', '#3f9b62', '#f28c3b'])); }
      shelves(204, 74, 150, 4, ['#d8403a', '#2f74c0', '#f0b429', '#3f9b62', '#f28c3b', '#ffffff']);
      box(g, 372, 46, 128, 190, '#38464f'); glass(g, 378, 52, 116, 178, '#b9d6e2', '#4a6876'); box(g, 434, 52, 4, 178, '#dfe6e9');
      floor('#c7ccce');
      break;
    case 'salon':
      inside('#efe4da', '#b9a294');
      for (const x of [40, 160, 280]) {
        box(g, x, 44, 84, 112, '#8a6b52'); glass(g, x + 6, 50, 72, 100, '#e6f2f6', '#9db6c0', 0.35);
        box(g, x + 22, 158, 42, 34, '#2d2f36'); box(g, x + 30, 192, 8, 34, '#777'); box(g, x + 16, 224, 36, 6, '#777');
      }
      for (let i = 0; i < 10; i++) box(g, 408, 50 + i * 16, 22, 8, i % 2 ? '#c8232b' : '#1f4fa3');
      box(g, 404, 42, 30, 8, '#cfd3d6'); box(g, 404, 210, 30, 8, '#cfd3d6');
      box(g, 448, 60, 52, 170, '#43515c'); glass(g, 452, 66, 44, 160, '#b9d6e2', '#46606e');
      floor('#7d6c60');
      posts('#4a3a30', 1);
      break;
    case 'boutique':
      inside('#f7efe6', '#c9b6a4');
      lamps(12, 5);
      for (const x of [70, 176, 336, 444]) {
        const c = pick(['#b3202a', '#1f3f73', '#222222', '#d9a63a', '#3f7a62', '#c76f9a']);
        dot(g, x, 74, 15, '#d9cabb');
        g.fillStyle = c; g.beginPath(); g.moveTo(x - 20, 92); g.lineTo(x + 20, 92); g.lineTo(x + 34, 190); g.lineTo(x - 34, 190); g.fill();
        box(g, x - 3, 190, 6, 34, '#777'); box(g, x - 18, 224, 36, 5, '#777');
      }
      shelves(220, 96, 76, 3, ['#8a5a34', '#2b2f36', '#d9a63a']);
      posts('#3a302a', 3);
      break;
    case 'phones':
      inside('#eaf4ff', '#9fb6d0');
      lamps(8, 6, '#ffffff');
      for (let i = 0; i < 6; i++) box(g, 20 + i * 82, 30, 66, 44, pick(['#1f4fa3', '#e2382d', '#f0b429', '#1c1c22']));
      for (let k = 0; k < 2; k++) for (let x = 24; x < 480; x += 30) { box(g, x, 92 + k * 46, 18, 32, '#14161c'); box(g, x + 2, 96 + k * 46, 14, 24, pick(['#6fc3ff', '#ffb86b', '#b48cff', '#7be0a8'])); }
      box(g, 14, 186, W - 28, 44, '#40505c'); glass(g, 22, 192, W - 44, 24, '#dff0ff', '#8fb0c8', 0.35);
      person(452, 188, '#d8403a');
      floor('#aab4bc');
      posts('#2f3b45', 2);
      break;
    case 'fruit':
      inside('#b9855a', '#4f3524');
      lamps(16, 4);
      for (let k = 0; k < 3; k++) for (let i = 0; i < 6; i++) {
        const x = 14 + i * 82 + (k % 2) * 10, y = 96 + k * 46;
        box(g, x, y + 14, 74, 24, '#8a5a34'); box(g, x, y + 24, 74, 3, '#5d3b22');
        const c = pick(['#f2921d', '#d8322f', '#8fbf3f', '#f4d23a', '#7a3f8f', '#c9b037']);
        for (let n = 0; n < 16; n++) dot(g, x + 8 + r() * 58, y + 8 + r() * 10, 8, c);
      }
      person(468, 120, '#c8232b');
      floor('#7a6a5a');
      break;
    case 'office':
      inside('#c9d4da', '#5d6d78');
      glass(g, 0, 0, W, H, 'rgba(170,200,215,0.7)', 'rgba(45,65,80,0.75)', 0.16);
      for (const x of [0, 128, 224, 288, 384, W - 10]) box(g, x, 0, 10, H, '#4a5158');
      box(g, 0, 54, W, 8, '#4a5158');
      for (const x of [244, 300]) box(g, x, 122, 6, 52, '#d9dee1');
      floor('#565d63');
      break;
    case 'bank':
      inside('#dfe9f2', '#7f97ad');
      glass(g, 0, 0, W, H, 'rgba(180,208,226,0.6)', 'rgba(50,76,100,0.6)', 0.2);
      for (let x = 0; x <= W; x += 102) box(g, Math.min(x, W - 9), 0, 9, H, '#c3c8cc');
      box(g, 0, 36, W, 10, '#c3c8cc');
      box(g, 330, 96, 96, 134, '#2d4a6e'); box(g, 344, 112, 68, 42, '#8fd0ff'); box(g, 348, 168, 60, 12, '#c9ced2'); box(g, 362, 188, 32, 6, '#222');
      person(150, 190, '#33404c');
      floor('#8d959c');
      break;
    case 'shutter':
    case 'shutterOld': {
      const base = kind === 'shutter' ? '#9aa0a5' : '#8d7f6f';
      box(g, 0, 0, W, H, base);
      for (let y = 0; y < H; y += 11) { box(g, 0, y, W, 4, 'rgba(255,255,255,0.18)'); box(g, 0, y + 8, W, 3, 'rgba(0,0,0,0.28)'); }
      for (const x of [0, W / 2 - 5, W - 10]) box(g, x, 0, 10, H, '#5f656b');
      if (kind === 'shutterOld') {
        for (let i = 0; i < 50; i++) box(g, r() * W, H * 0.4 + r() * H * 0.6, 4 + r() * 40, 2 + r() * 5, 'rgba(70,45,30,0.25)');
        g.strokeStyle = 'rgba(30,60,150,0.55)'; g.lineWidth = 7; g.beginPath(); g.moveTo(60, 180);
        for (let i = 0; i < 7; i++) g.quadraticCurveTo(80 + i * 26, 110 + (i % 2) * 90, 96 + i * 26, 170);
        g.stroke();
      }
      box(g, W / 2 - 40, H - 30, 22, 9, '#3a3f44'); box(g, W / 2 + 20, H - 30, 22, 9, '#3a3f44');
      break;
    }
    case 'gate':
      inside('#4a4038', '#1c1714');
      shelves(30, 60, 190, 4, ['#8a6a4a', '#5f6f7a', '#a7503f']);
      g.strokeStyle = '#b9bec2'; g.lineWidth = 3;
      for (let x = -H; x < W; x += 30) { g.beginPath(); g.moveTo(x, H); g.lineTo(x + H, 0); g.moveTo(x, 0); g.lineTo(x + H, H); g.stroke(); }
      for (let x = 0; x <= W; x += 64) box(g, Math.min(x, W - 8), 0, 8, H, '#8c9296');
      box(g, 0, 0, W, 10, '#6d7378'); box(g, 0, H - 10, W, 10, '#6d7378');
      break;
    case 'dobi': // a laundry you work yourself: two rows of drums, lit up day and night
      inside('#e9f3f7', '#b9ccd4');
      lamps(12, 4);
      for (let k = 0; k < 2; k++) for (let i = 0; i < 7; i++) {
        const x = 14 + i * 70, y = 48 + k * 92;
        box(g, x, y, 62, 84, '#f4f6f7'); box(g, x + 6, y + 6, 50, 10, '#2f8fbf');
        dot(g, x + 31, y + 50, 25, '#8c979d'); dot(g, x + 31, y + 50, 19, pick(['#33424a', '#4a6f86', '#7a4a52', '#3f5a4a']));
      }
      floor('#c9c4b8');
      posts('#d9dde0', 2);
      break;
    case 'workshop':
      inside('#4c5156', '#1d2023');
      lamps(20, 3, '#e8f4ff');
      for (const x of [56, 130]) for (let k = 0; k < 5; k++) { dot(g, x, 222 - k * 30, 30, '#111214'); dot(g, x, 222 - k * 30, 14, '#6d737a'); }
      box(g, 210, 150, 230, 44, '#2f62a8'); box(g, 244, 122, 150, 34, '#24508c'); glass(g, 254, 128, 130, 22, '#cfe6f2', '#6c92a8');
      dot(g, 252, 196, 24, '#111214'); dot(g, 400, 196, 24, '#111214');
      box(g, 200, 214, 12, 30, '#d9a63a'); box(g, 438, 214, 12, 30, '#d9a63a');
      floor('#55595d');
      posts('#c8232b', 1);
      break;
  }
}

let fronts: { map: THREE.Texture; glow: THREE.Texture } | null = null;

export function frontTextures() {
  if (!hasDOM) return null;
  if (fronts) return fronts;
  const [c, g] = canvas(FRONT_COLS * FRONT_W, FRONT_ROWS * FRONT_H);
  FRONTS.forEach((kind, i) => {
    g.save();
    g.translate((i % FRONT_COLS) * FRONT_W, Math.floor(i / FRONT_COLS) * FRONT_H);
    g.beginPath();
    g.rect(0, 0, FRONT_W, FRONT_H);
    g.clip();
    paintFront(g, kind);
    g.restore();
  });
  // After dark the open shops light the pavement side; shuttered ones stay dark.
  const [e, eg] = canvas(c.width / 2, c.height / 2);
  eg.drawImage(c, 0, 0, e.width, e.height);
  FRONTS.forEach((kind, i) => {
    const dim = kind === 'shutter' || kind === 'shutterOld' || kind === 'gate' ? 0.94 : kind === 'office' || kind === 'bank' ? 0.55 : 0;
    if (!dim) return;
    eg.fillStyle = `rgba(0,0,0,${dim})`;
    eg.fillRect(((i % FRONT_COLS) * FRONT_W) / 2, (Math.floor(i / FRONT_COLS) * FRONT_H) / 2, FRONT_W / 2, FRONT_H / 2);
  });
  fronts = { map: texture(c), glow: texture(e) };
  return fronts;
}
