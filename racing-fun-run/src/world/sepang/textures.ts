import * as THREE from 'three';
import { pixelTexture, tileNoise } from '../lit.ts';
import { hash } from './data.ts';

// Sepang's textures, all painted here on a canvas: no image files.

export function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!] as const;
}

export function texture(c: HTMLCanvasElement, opts: { repeat?: boolean; linear?: boolean; aniso?: number } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (opts.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (!opts.linear) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = opts.aniso ?? 8;
  return t;
}

/** Speckles of grey (`base` ± `spread`), `n` of them, `size` px across. */
function speckle(g: CanvasRenderingContext2D, w: number, h: number, base: number, spread: number, n: number, size: number, seed: number) {
  for (let i = 0; i < n; i++) {
    const v = Math.round(base + (hash(i, seed) - 0.5) * 2 * spread);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(hash(i, seed + 1) * w, hash(i, seed + 2) * h, size, size);
  }
}

/** Soft blotches (lighter and darker patches), wrapping at the edges. */
function blotches(g: CanvasRenderingContext2D, w: number, h: number, n: number, r: number, light: string, dark: string, seed: number) {
  for (let i = 0; i < n; i++) {
    const x = hash(i, seed) * w, y = hash(i, seed + 3) * h, rr = r * (0.4 + hash(i, seed + 5));
    const col = hash(i, seed + 7) > 0.5 ? light : dark;
    for (const ox of [0, -w, w]) for (const oy of [0, -h, h]) {
      if (x + ox + rr < 0 || x + ox - rr > w || y + oy + rr < 0 || y + oy - rr > h) continue;
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rr);
      gr.addColorStop(0, col);
      gr.addColorStop(1, col.replace(/[\d.]+\)$/, '0)'));
      g.fillStyle = gr;
      g.fillRect(x + ox - rr, y + oy - rr, rr * 2, rr * 2);
    }
  }
}

/** The track's asphalt: grey with fine chips of stone (a 5 m square). */
export function asphalt() {
  const a = tileNoise(5, 5, 11), b = tileNoise(24, 24, 12), c = tileNoise(128, 128, 13);
  return pixelTexture(512, 512, (u, v) => {
    const r = Math.random(), chip = r < 0.04 ? 10 + Math.random() * 20 : r < 0.1 ? -16 : 0;
    const l = 120 + a(u, v) * 5 + b(u, v) * 4 + c(u, v) * 7 + (Math.random() - 0.5) * 16 + chip;
    return [l + 2, l, l - 2];
  });
}

/** Pale noise to tint with a colour (run-off asphalt, painted strips). */
export function paleNoise(spread = 26, size = 2, seed = 4) {
  const [c, g] = canvas(256, 256);
  g.fillStyle = 'rgb(225,225,225)';
  g.fillRect(0, 0, 256, 256);
  speckle(g, 256, 256, 222, spread, 7000, size, seed);
  return texture(c, { repeat: true });
}

/** Grey noise, 128 on average, to multiply the painted ground with up close. */
export function detail() {
  const [c, g] = canvas(256, 256);
  g.fillStyle = 'rgb(128,128,128)';
  g.fillRect(0, 0, 256, 256);
  blotches(g, 256, 256, 90, 22, 'rgba(160,160,160,0.5)', 'rgba(96,96,96,0.5)', 11);
  speckle(g, 256, 256, 128, 40, 5200, 2, 12);
  return texture(c, { repeat: true, linear: true });
}

/** Rows of seats going back: green and white, with stairs up between blocks. 16 m by 8 rows. */
export function seats(letters = '') {
  const w = letters ? 2048 : 512, h = 128;
  const [c, g] = canvas(w, h);
  g.fillStyle = '#7b8185';
  g.fillRect(0, 0, w, h);
  const rows = 8, pitch = 8;
  for (let r = 0; r < rows; r++) {
    const y = (h / rows) * r + 3;
    for (let x = 0; x < w; x += pitch) {
      const block = Math.floor(x / 256);
      const pale = (block + Math.floor(r / 4)) % 3 === 0;
      g.fillStyle = pale ? '#eceee8' : hash(x, r) > 0.08 ? '#1f9a57' : '#46b873';
      g.fillRect(x + 1, y, pitch - 2.5, h / rows - 6);
    }
  }
  // Stairs.
  for (let x = 0; x < w; x += 256) { g.fillStyle = '#a7a9a6'; g.fillRect(x, 0, 12, h); }
  if (letters) {
    g.font = '900 104px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 8;
    g.fillStyle = '#eef1ea';
    g.fillText(letters, w / 2, h / 2 + 6, w * 0.92);
  }
  return texture(c, { repeat: true });
}

/** Big dark letters on a clear ground (painted on a white roof). */
export function lettering(text: string) {
  const [c, g] = canvas(2048, 192);
  g.font = 'italic 900 170px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#1f2126';
  g.fillText(text, 1024, 104, 1960);
  return texture(c);
}

/** A tensile roof panel: tan fabric, seams fanning out from the mast (u across a module, v from back to front). */
export function fabric() {
  const [c, g] = canvas(256, 256);
  const gr = g.createLinearGradient(0, 0, 256, 0);
  gr.addColorStop(0, '#b89a62');
  gr.addColorStop(0.5, '#e3c98e');
  gr.addColorStop(1, '#b89a62');
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(122,100,62,0.55)';
  g.lineWidth = 3;
  for (const x of [0, 64, 128, 192, 256]) { g.beginPath(); g.moveTo(128, 0); g.lineTo(x, 256); g.stroke(); }
  g.strokeStyle = 'rgba(255,248,222,0.35)';
  for (let y = 40; y < 256; y += 48) { g.beginPath(); g.moveTo(0, y); g.quadraticCurveTo(128, y + 18, 256, y); g.stroke(); }
  return texture(c, { repeat: true });
}

/** A catch fence: a thin mesh between posts (mostly see-through). */
export function fence() {
  const [c, g] = canvas(64, 64);
  g.strokeStyle = 'rgba(150,158,164,0.95)';
  g.lineWidth = 3;
  for (let x = 0; x <= 64; x += 16) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 64); g.stroke(); }
  for (let y = 0; y <= 64; y += 16) { g.beginPath(); g.moveTo(0, y); g.lineTo(64, y); g.stroke(); }
  return texture(c, { repeat: true });
}

/** Red and white chevrons on the tyre barriers: 2 m of them. */
export function chevrons() {
  const [c, g] = canvas(256, 128);
  g.fillStyle = '#f2f0ea';
  g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#c62822';
  for (let x = -128; x < 256; x += 64) {
    g.beginPath();
    g.moveTo(x, 0); g.lineTo(x + 32, 0); g.lineTo(x + 96, 64); g.lineTo(x + 32, 128); g.lineTo(x, 128); g.lineTo(x + 64, 64);
    g.closePath();
    g.fill();
  }
  g.fillStyle = 'rgba(0,0,0,0.18)';
  for (let y = 0; y < 128; y += 32) g.fillRect(0, y, 256, 3);
  return texture(c, { repeat: true });
}

/**
 * Signs and banners, one atlas (each entry a row): braking boards and the gantry banners.
 * Returns the texture and each entry's [u0, v0, u1, v1].
 */
export function signAtlas() {
  const entries: [string, number, number, (g: CanvasRenderingContext2D, w: number, h: number) => void][] = [];
  const board = (n: string) => entries.push([n, 160, 100, (g, w, h) => {
    g.fillStyle = '#111'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#eee'; g.lineWidth = 6; g.strokeRect(5, 5, w - 10, h - 10);
    g.fillStyle = '#fff'; g.font = '900 68px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(n, w / 2, h / 2 + 4);
  }]);
  for (const n of ['200', '150', '100', '50']) board(n);
  const banner = (name: string, text: string, bg: string, fg: string, accent: string) => entries.push([name, 1024, 96, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = accent;
    for (let x = 0; x < w; x += 256) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 48, 0); g.lineTo(x + 70, 0); g.lineTo(x + 22, h); g.fill(); }
    g.fillStyle = fg; g.font = '900 58px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 3, w * 0.9);
  }]);
  banner('start', 'SEPANG  ·  INTERNATIONAL CIRCUIT', '#15161a', '#ffffff', '#c8102e');
  banner('black', 'SELAMAT DATANG KE SEPANG', '#101216', '#ffd23f', '#1d4ed8');
  banner('bridge', 'SEPANG', '#e9ebee', '#1b2a4a', '#c8102e');
  banner('pit', 'PIT LANE', '#10233f', '#ffffff', '#ffd23f');
  banner('tower', 'SEPANG', '#0d0f12', '#ffffff', '#c8102e');
  const W = 1024, H = entries.reduce((a, e) => a + e[2] + 4, 0);
  const [c, g] = canvas(W, H);
  const uv: Record<string, [number, number, number, number]> = {};
  let y = 0;
  for (const [name, w, h, draw] of entries) {
    g.save(); g.translate(0, y); draw(g, w, h); g.restore();
    uv[name] = [0, 1 - (y + h) / H, w / W, 1 - y / H];
    y += h + 4;
  }
  return { map: texture(c), uv };
}

/** The pit building's front, 8 m wide: a garage door below, glazed hospitality above. */
export function pitFacade() {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#c9ccd0'; g.fillRect(0, 0, 256, 256);
  // The glazed floor (top), with mullions.
  g.fillStyle = '#2b4447'; g.fillRect(0, 34, 256, 70);
  g.fillStyle = 'rgba(190,230,230,0.25)'; for (let x = 8; x < 256; x += 36) g.fillRect(x, 40, 14, 58);
  g.fillStyle = '#e4e6e8'; for (let x = 0; x < 256; x += 36) g.fillRect(x, 34, 4, 70);
  g.fillStyle = '#9aa0a6'; g.fillRect(0, 100, 256, 8);
  // The balcony railing.
  g.fillStyle = '#6d747b'; g.fillRect(0, 92, 256, 3); for (let x = 0; x < 256; x += 12) g.fillRect(x, 92, 2, 10);
  // Garage: a white roller door between pillars.
  g.fillStyle = '#eef0f2'; g.fillRect(20, 140, 216, 116);
  g.fillStyle = '#c6cace'; for (let y = 148; y < 256; y += 9) g.fillRect(20, y, 216, 2);
  g.fillStyle = '#3a3e44'; g.fillRect(20, 214, 216, 42);
  g.fillStyle = '#b8bcc1'; g.fillRect(0, 108, 20, 148); g.fillRect(236, 108, 20, 148);
  g.fillStyle = '#1d2a44'; g.fillRect(58, 114, 140, 20);
  g.fillStyle = '#fff'; g.font = '800 15px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('SEPANG  PIT', 128, 125);
  return texture(c, { repeat: true });
}

/** Ordinary windows (for the other buildings): 4 m by 3.5 m, one floor. */
export function windows(wall: string, glass: string) {
  const [c, g] = canvas(64, 56);
  g.fillStyle = wall; g.fillRect(0, 0, 64, 56);
  g.fillStyle = glass; g.fillRect(8, 14, 20, 26); g.fillRect(36, 14, 20, 26);
  g.fillStyle = 'rgba(255,255,255,0.3)'; g.fillRect(8, 14, 20, 3); g.fillRect(36, 14, 20, 3);
  return texture(c, { repeat: true });
}

/** The Jalur Gemilang: 14 stripes, the blue canton with its crescent and 14-point star. */
export function flag() {
  const [c, g] = canvas(560, 280);
  for (let i = 0; i < 14; i++) { g.fillStyle = i % 2 ? '#fff' : '#cc0001'; g.fillRect(0, i * 20, 560, 20); }
  g.fillStyle = '#010066'; g.fillRect(0, 0, 280, 160);
  g.fillStyle = '#ffcc00';
  g.beginPath(); g.arc(112, 80, 58, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#010066';
  g.beginPath(); g.arc(130, 80, 50, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffcc00';
  g.beginPath();
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * Math.PI * 2 - Math.PI / 2, r = i % 2 ? 22 : 48;
    const x = 176 + Math.cos(a) * r, y = 80 + Math.sin(a) * r;
    if (i) g.lineTo(x, y); else g.moveTo(x, y);
  }
  g.closePath(); g.fill();
  return texture(c);
}
