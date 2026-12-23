import * as THREE from 'three';
import { hash01 } from '../route/route.ts';
import { setGrain } from './glow.ts';
import { mat, pixelTexture, tileNoise } from './lit.ts';

// The surface of Genting's roads (from Rempit Run's highway): worn asphalt a lane wide, darker and smoother where
// the wheels run; patches, sealed cracks, oil and skid marks laid over it; and the painted lines. All painted here
// on canvases. Wet, it's dark and glossy.

/** Metres of road to one repeat of the asphalt's texture. */
export const TILE = 7.2;

/** The race road and the way down: one lane wide across the texture, toned stretch by stretch (vertex colours). */
export const ASPHALT = mat(0xffffff, { roughness: 0.95, vertexColors: true });
/** Side roads and the roundabout: the same, older and paler. */
export const SIDE_ASPHALT = mat(0xffffff, { roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
/** What time has done to it: the four pictures of wearTexture(). */
export const WEAR = mat(0xffffff, { roughness: 0.85, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
export const MARK = mat(0xe4e2da, { roughness: 0.65, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
export const MARK_Y = mat(0xe2ae1c, { roughness: 0.65, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });

/** Which picture of the wear texture. */
export const PATCH = 0, CRACK = 1, OIL = 2, SKID = 3;

const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** The two tracks the wheels have worn, across a lane. */
const track = (u: number) => Math.exp(-(((u - 0.26) / 0.085) ** 2)) + Math.exp(-(((u - 0.74) / 0.085) ** 2));

/** Paint the textures (once; nothing outside a browser). */
export function initAsphalt() {
  if (ASPHALT.map || typeof document === 'undefined') return;
  const a = tileNoise(4, 8, 11), b = tileNoise(19, 38, 12), c = tileNoise(90, 180, 13);
  ASPHALT.map = SIDE_ASPHALT.map = pixelTexture(256, 512, (u, v) => {
    const t = track(u), oil = Math.exp(-(((u - 0.5) / 0.07) ** 2)) * (0.6 + 0.4 * a(u, v));
    const r = Math.random(), chip = r < 0.05 ? 16 + Math.random() * 22 : r < 0.1 ? -20 : 0;
    const l = 98 + a(u, v) * 5 + b(u, v) * 5 + (c(u, v) * 8 + (Math.random() - 0.5) * 15 + chip) * (1 - 0.45 * t) - 9 * t - 11 * oil;
    return [l + 5, l + 1, l - 7];
  });
  setGrain(ASPHALT.map);
  // (Smoother in the wheel tracks, and where water would lie.)
  ASPHALT.roughnessMap = SIDE_ASPHALT.roughnessMap = pixelTexture(128, 256, (u, v) => {
    const l = 255 * Math.min(1, 0.98 - 0.13 * track(u) - 0.11 * smooth(0.1, 0.7, a(u, v)));
    return [l, l, l];
  }, false);
  WEAR.map = wearTexture();
}

/** Four pictures in one: a patch, a sealed crack, oil, a pair of skid marks (they run along the canvas's height). */
function wearTexture() {
  const N = 256, cv = document.createElement('canvas');
  cv.width = N * 4;
  cv.height = N * 2;
  const g = cv.getContext('2d')!, H = cv.height;
  let k = 1;
  const rnd = () => hash01(k++ * 3.17);
  // Patch: new black asphalt, its edges sealed.
  g.fillStyle = 'rgba(30,29,28,0.32)';
  g.fillRect(10, 10, N - 20, H - 20);
  g.strokeStyle = 'rgba(12,12,13,0.5)';
  g.lineWidth = 5;
  g.strokeRect(11, 11, N - 22, H - 22);
  // Crack: a wandering line of tar, with branches.
  const crack = (x: number, y: number, dx: number, dy: number, n: number, w: number) => {
    g.beginPath();
    g.moveTo(x, y);
    for (let i = 0; i < n; i++) {
      x += dx + (rnd() - 0.5) * 34;
      y += dy;
      x = Math.min(N * 2 - 14, Math.max(N + 14, x));
      g.lineTo(x, y);
      if (w > 4 && rnd() < 0.35) { crack(x, y, (rnd() - 0.5) * 34, 13, 4, 3); g.beginPath(); g.moveTo(x, y); }
      g.lineWidth = w;
      g.strokeStyle = 'rgba(14,14,15,0.7)';
      g.lineJoin = 'round';
      g.stroke();
    }
  };
  crack(N * 1.5, 0, 0, H / 16, 16, 6);
  // Oil.
  for (let i = 0; i < 9; i++) {
    const x = N * 2.5 + (rnd() - 0.5) * 90, y = H * (0.12 + rnd() * 0.76), r = 18 + rnd() * 46;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(10,10,12,0.6)');
    gr.addColorStop(0.6, 'rgba(12,12,14,0.32)');
    gr.addColorStop(1, 'rgba(12,12,14,0)');
    g.fillStyle = gr;
    g.fillRect(N * 2, 0, N, H);
  }
  // Skid marks.
  for (const x of [N * 3.14, N * 3.74]) {
    for (let w = 0; w < 9; w++) {
      const gr = g.createLinearGradient(0, 0, 0, H);
      gr.addColorStop(0, 'rgba(12,12,12,0)');
      gr.addColorStop(0.25 + rnd() * 0.2, `rgba(12,12,12,${0.2 + rnd() * 0.25})`);
      gr.addColorStop(0.85, `rgba(12,12,12,${0.25 + rnd() * 0.25})`);
      gr.addColorStop(1, 'rgba(12,12,12,0)');
      g.fillStyle = gr;
      g.fillRect(x + w * 3.4, 0, 3, H);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const WHITE = MARK.color.clone(), YELLOW = MARK_Y.color.clone();

/** Wet road: darker and glossier. */
export function setWet(w: number) {
  ASPHALT.color.setScalar(1 - w * 0.42);
  SIDE_ASPHALT.color.setScalar(1.12 * (1 - w * 0.42));
  ASPHALT.roughness = SIDE_ASPHALT.roughness = 0.95 - w * 0.66;
  WEAR.roughness = 0.85 - w * 0.5;
  WEAR.opacity = 1 - w * 0.4;
  MARK.roughness = MARK_Y.roughness = 0.65 - w * 0.4;
  MARK.color.copy(WHITE).multiplyScalar(1 - w * 0.15);
  MARK_Y.color.copy(YELLOW).multiplyScalar(1 - w * 0.15);
}
