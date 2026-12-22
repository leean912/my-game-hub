import * as THREE from 'three';

// Road signs, billboards and the electronic boards: pictures on flat panels, painted once each
// and shared. After dark the signs catch the headlights, and the boards light up.

export interface SignLine { text: string; size: number; color?: string; box?: boolean }

interface Face { m: THREE.MeshStandardMaterial; day: number; night: number }
const FACES = new Map<string, Face>();
let dark = 0;

/** How brightly signs show: 0 by day, 1 at night. */
export function setSigns(night: number) {
  dark = night;
  for (const f of FACES.values()) f.m.emissiveIntensity = f.day + (f.night - f.day) * night;
}

const FONT = '"Arial Narrow", "Liberation Sans Narrow", Arial, sans-serif';

/** A picture `w` x `h` metres, painted by `draw` on a canvas of that shape (`scale` px a metre). */
export function picture(key: string, w: number, h: number, scale: number, draw: (g: CanvasRenderingContext2D, W: number, H: number) => void, day = 0.1, night = 0.55): THREE.MeshStandardMaterial {
  const hit = FACES.get(key);
  if (hit) return hit.m;
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * scale);
  cv.height = Math.round(h * scale);
  draw(cv.getContext('2d')!, cv.width, cv.height);
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.6, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: day + (night - day) * dark });
  FACES.set(key, { m, day, night });
  return m;
}

/** Which way each arrow points (radians, clockwise from straight up). */
const ARROWS: Record<string, number> = { '↑': 0, '↖': -Math.PI / 4 };

/** A Malaysian expressway sign: white text on green (or as given). */
export function signFace(lines: SignLine[], w: number, h: number, bg = '#0a6a3c') {
  const scale = Math.min(200, Math.max(80, 180 / h));
  return picture(JSON.stringify([lines, w, h, bg]), w, h, scale, (g, W, H) => {
    const light = bg === '#f4f4f4', r = Math.min(W, H) * 0.07, line = Math.max(2, H * 0.018);
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.strokeStyle = light ? '#1a1a1a' : '#f2f2f2';
    g.lineWidth = line;
    g.beginPath();
    g.roundRect(line * 1.6, line * 1.6, W - line * 3.2, H - line * 3.2, r);
    g.stroke();
    const total = lines.reduce((a, l) => a + l.size, 0);
    let y = (H - total * scale) / 2;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const l of lines) {
      const px = l.size * scale;
      if (ARROWS[l.text] !== undefined) {
        // An arrow, drawn (not every phone's font has a good one).
        g.save();
        g.translate(W / 2, y + px * 0.5);
        g.rotate(ARROWS[l.text]);
        g.fillStyle = '#f8f8f6';
        g.beginPath();
        for (const [ax, ay] of [[0, -0.46], [0.32, -0.08], [0.11, -0.08], [0.11, 0.42], [-0.11, 0.42], [-0.11, -0.08], [-0.32, -0.08]]) g.lineTo(ax * px, ay * px);
        g.fill();
        g.restore();
        y += px;
        continue;
      }
      let f = px * 0.8;
      do g.font = `700 ${Math.round(f)}px ${FONT}`; while (g.measureText(l.text).width > W - line * 9 && (f *= 0.94) > 8);
      if (l.box) {
        const tw = g.measureText(l.text).width + px * 0.5;
        g.fillStyle = '#f5c400';
        g.beginPath();
        g.roundRect(W / 2 - tw / 2, y + px * 0.06, tw, px * 0.88, px * 0.12);
        g.fill();
        g.fillStyle = '#111';
      } else g.fillStyle = l.color ?? '#f8f8f6';
      g.fillText(l.text, W / 2, y + px * 0.53);
      y += px;
    }
  });
}

/** The big board on the roadside: something to eat, something to fit, somewhere to be. */
export const ADS: [string, string, string, string, string][] = [
  // [top line, big line, small line, background, accent]
  ['MENGANTUK KE TU?', 'KOPI KAW KAW', 'Berhenti rehat. Teguk satu.', '#5a2d16', '#ffd27a'],
  ['TAYAR BOTAK?', 'TAYAR LAJU', 'Tukar sekarang, sayang nyawa', '#101318', '#ffcf1a'],
  ['BUKA 24 JAM', 'NASI KANDAR PAK MAT', 'Banjir kuah · Km 5 lagi', '#8f1d14', '#fff2cf'],
  ['BALIK KAMPUNG?', 'BIAR LAMBAT ASAL SELAMAT', 'Mak tunggu kat rumah', '#0b5a4b', '#ffe07a'],
  ['RUMAH TERES 2 TINGKAT', 'TAMAN BUKIT IMPIAN', 'Deposit rendah · Dekat lebuh raya', '#1f4e8c', '#ffffff'],
];
export function adFace(i: number) {
  const [top, big, small, bg, accent] = ADS[i % ADS.length];
  return picture(`ad${i % ADS.length}`, 12, 4.6, 80, (g, W, H) => {
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, bg);
    grad.addColorStop(1, '#000000');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 0.45;
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 0.16;
    g.fillStyle = accent;
    for (let k = 0; k < 7; k++) { g.beginPath(); g.arc(W * 0.93, H * 0.5, H * (0.18 + k * 0.16), 0, 7); g.lineWidth = H * 0.05; g.strokeStyle = accent; g.stroke(); }
    g.globalAlpha = 1;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    const put = (t: string, y: number, size: number, color: string, weight = 800) => {
      let f = size;
      do g.font = `${weight} ${Math.round(f)}px Arial, sans-serif`; while (g.measureText(t).width > W * 0.88 && (f *= 0.95) > 10);
      g.fillStyle = color;
      g.fillText(t, W * 0.05, y);
    };
    put(top, H * 0.2, H * 0.13, '#ffffff', 700);
    put(big, H * 0.5, H * 0.34, accent, 900);
    put(small, H * 0.8, H * 0.13, '#ffffff', 600);
  }, 0.05, 0.75);
}

/** The electronic message board: amber dots on black, two lines. */
export function ledFace(a: string, b: string) {
  return picture(`led${a}${b}`, 8, 2, 128, (g, W, H) => {
    g.fillStyle = '#0a0a0b';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#ffb21a';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    [a, b].forEach((t, i) => {
      let f = H * 0.4;
      do g.font = `900 ${Math.round(f)}px "Courier New", monospace`; while (g.measureText(t).width > W * 0.94 && (f *= 0.95) > 10);
      g.fillText(t, W / 2, H * (0.27 + i * 0.47));
    });
    // Cut it up into lamps.
    g.fillStyle = '#0a0a0b';
    for (let x = 0; x < W; x += 6) g.fillRect(x, 0, 2, H);
    for (let y = 0; y < H; y += 6) g.fillRect(0, y, W, 2);
  }, 1.2, 1.6);
}

const PLANE = new THREE.PlaneGeometry(1, 1).rotateY(Math.PI);
/** A panel with this face, turned toward traffic coming up the road. */
export function panel(m: THREE.Material, w: number, h: number) {
  const face = new THREE.Mesh(PLANE, m);
  face.scale.set(w, h, 1);
  return face;
}
