// How a shop's signboard is drawn: the board's colours and lettering, not anybody's
// logo. Malaysian boards have a few habits worth copying: a small "RESTORAN" or
// "KEDAI" in the corner, the Chinese name large beside the Latin one, timber slats on
// the old kopitiams, a picture of the food at one end, and a little emblem (a cup, a
// cross, a pair of scissors). Many shops hang a second sign out from the wall as well,
// round or tall and narrow, for people coming along the street.

export type SignDesign = 'plain' | 'emblem' | 'twoLine' | 'wood' | 'serif' | 'script' | 'band' | 'plate' | 'stripes';
/** A board on the wall, or a sign standing out from it: a disc, or tall and narrow. */
export type SignShape = 'board' | 'round' | 'upright';
export type Emblem = 'bowl' | 'cup' | 'cross' | 'scissors' | 'tooth' | 'bag' | 'fork' | 'book' | 'wheel' | 'bank' | 'bed' | 'glasses' | 'fruit' | 'drop';

export interface SignSpec {
  name: string;
  zh?: string;
  bg: string;
  fg: string;
  /** Second colour: emblem, stripe or the Chinese name. */
  accent?: string;
  design?: SignDesign;
  emblem?: Emblem;
  /** Small words in the top corner, e.g. RESTORAN. */
  tag?: string;
  /** A made-up name that hangs in many places. */
  common?: boolean;
}

const SANS = '"Arial Black", "Helvetica Neue", Arial, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
const SERIF = 'Georgia, "Times New Roman", "Songti SC", "SimSun", serif';
const SCRIPT = '"Brush Script MT", "Segoe Script", "Comic Sans MS", cursive';
const CJK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';

type G = CanvasRenderingContext2D;

/** The largest size (up to `max`) at which `text` fits in `w` pixels. */
function fit(g: G, text: string, w: number, max: number, family: string, weight = 900) {
  let size = max;
  for (;;) {
    g.font = `${weight} ${size}px ${family}`;
    if (size <= 9 || g.measureText(text).width <= w) return size;
    size -= 2;
  }
}

/** Long names break at a space near the middle. */
function wrap(text: string) {
  if (text.length < 22) return [text];
  const mid = text.length / 2;
  let best = -1;
  for (let i = 0; i < text.length; i++) if (text[i] === ' ' && (best < 0 || Math.abs(i - mid) < Math.abs(best - mid))) best = i;
  return best < 0 ? [text] : [text.slice(0, best), text.slice(best + 1)];
}

function emblem(g: G, kind: Emblem, cx: number, cy: number, r: number, disc: string, ink: string) {
  g.fillStyle = disc;
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = ink;
  g.strokeStyle = ink;
  g.lineWidth = Math.max(2, r * 0.14);
  g.lineCap = 'round';
  const u = r / 10;
  const R = (x: number, y: number, w: number, h: number) => g.fillRect(cx + x * u, cy + y * u, w * u, h * u);
  const line = (x0: number, y0: number, x1: number, y1: number) => { g.beginPath(); g.moveTo(cx + x0 * u, cy + y0 * u); g.lineTo(cx + x1 * u, cy + y1 * u); g.stroke(); };
  const ring = (x: number, y: number, rr: number) => { g.beginPath(); g.arc(cx + x * u, cy + y * u, rr * u, 0, Math.PI * 2); g.stroke(); };
  switch (kind) {
    case 'bowl':
      g.beginPath(); g.arc(cx, cy, 6 * u, 0, Math.PI); g.fill();
      line(-2, -6, -1, -2); line(2, -6, 3, -2);
      break;
    case 'cup': R(-5, -3, 8, 8); ring(4.5, 0.5, 2.2); R(-6, 6, 11, 1.4); line(-2, -7, -2, -5); line(1, -7, 1, -5); break;
    case 'cross': R(-2, -6, 4, 12); R(-6, -2, 12, 4); break;
    case 'scissors': line(-4, -6, 3, 3); line(4, -6, -3, 3); ring(-4, 5, 2.2); ring(4, 5, 2.2); break;
    case 'tooth':
      g.beginPath();
      g.moveTo(cx - 6 * u, cy - 3 * u);
      g.quadraticCurveTo(cx - 6 * u, cy - 8 * u, cx, cy - 5 * u);
      g.quadraticCurveTo(cx + 6 * u, cy - 8 * u, cx + 6 * u, cy - 3 * u);
      g.quadraticCurveTo(cx + 6 * u, cy + 7 * u, cx + 3 * u, cy + 6 * u);
      g.quadraticCurveTo(cx, cy - 2 * u, cx - 3 * u, cy + 6 * u);
      g.quadraticCurveTo(cx - 6 * u, cy + 7 * u, cx - 6 * u, cy - 3 * u);
      g.fill();
      break;
    case 'bag': R(-5, -2, 10, 8); ring(0, -2.6, 3); break;
    case 'fork': line(-3, -6, -3, 6); line(-5, -6, -5, -2); line(-1, -6, -1, -2); line(-5, -2, -1, -2); line(4, -6, 4, 6); R(3, -6, 3, 6); break;
    case 'book': R(-6, -5, 5.6, 10); R(0.4, -5, 5.6, 10); break;
    case 'wheel': ring(0, 0, 6); ring(0, 0, 1.6); line(0, -6, 0, 6); line(-6, 0, 6, 0); break;
    case 'bank': R(-6, 4, 12, 2); for (const x of [-5, -1.3, 2.4]) R(x, -2, 2.4, 6); g.beginPath(); g.moveTo(cx - 7 * u, cy - 2 * u); g.lineTo(cx, cy - 7 * u); g.lineTo(cx + 7 * u, cy - 2 * u); g.fill(); break;
    case 'bed': R(-6, 0, 12, 4); R(-6, -4, 2, 10); R(4, -1, 2, 7); R(-3.5, -2.5, 4, 2.5); break;
    case 'glasses': ring(-3.6, 1, 2.8); ring(3.6, 1, 2.8); line(-1, 0.4, 1, 0.4); break;
    case 'fruit': g.beginPath(); g.arc(cx - 2 * u, cy + 2 * u, 4 * u, 0, Math.PI * 2); g.arc(cx + 3 * u, cy + 1 * u, 3.4 * u, 0, Math.PI * 2); g.fill(); line(0, -2, 2, -6); break;
    case 'drop': g.beginPath(); g.moveTo(cx, cy - 7 * u); g.quadraticCurveTo(cx + 9 * u, cy + 5 * u, cx, cy + 6 * u); g.quadraticCurveTo(cx - 9 * u, cy + 5 * u, cx, cy - 7 * u); g.fill(); break;
  }
}

/** Short enough for a small sign: the Chinese name, or the word people would call it by. */
function shortName(s: SignSpec) {
  const words = s.name.replace(/[^\p{L}\p{N}&' ]/gu, ' ').split(/\s+/).filter((w) => w && !/^(restoran|kedai|kafe|cafe|the|klinik|pusat|farmasi|restaurant|sdn|bhd|de|sri|and|dan)$/i.test(w));
  return words[0] ?? s.name;
}

/** A disc that fills the square cell: a ring, and the emblem or the short name. */
function drawRound(g: G, x: number, y: number, w: number, h: number, s: SignSpec) {
  const cx = x + w / 2, cy = y + h / 2, r = Math.min(w, h) / 2;
  const accent = s.accent && s.accent !== s.bg ? s.accent : s.fg;
  g.fillStyle = s.bg;
  g.fillRect(x, y, w, h);
  g.strokeStyle = accent;
  g.lineWidth = r * 0.09;
  g.beginPath();
  g.arc(cx, cy, r * 0.86, 0, Math.PI * 2);
  g.stroke();
  if (s.emblem) { emblem(g, s.emblem, cx, cy, r * 0.62, s.bg, accent); return; }
  g.fillStyle = s.fg;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (s.zh) {
    const a = s.zh.slice(0, 4), two = a.length > 2;
    fit(g, two ? a.slice(0, 2) : a, r * 1.25, Math.round(r * (two ? 0.62 : 0.85)), CJK);
    if (two) { g.fillText(a.slice(0, 2), cx, cy - r * 0.32); g.fillText(a.slice(2), cx, cy + r * 0.36); } else g.fillText(a, cx, cy + 1);
    return;
  }
  fit(g, shortName(s), r * 1.42, Math.round(r * 0.66), s.design === 'serif' ? SERIF : s.design === 'script' ? SCRIPT : SANS);
  g.fillText(shortName(s), cx, cy + 1);
}

/** Tall and narrow: Chinese characters one under the other, or the name turned to read upwards. */
function drawUpright(g: G, x: number, y: number, w: number, h: number, s: SignSpec) {
  const accent = s.accent && s.accent !== s.bg ? s.accent : s.fg;
  g.fillStyle = s.bg;
  g.fillRect(x, y, w, h);
  g.strokeStyle = accent;
  g.lineWidth = Math.max(2, w * 0.05);
  g.strokeRect(x + w * 0.06, y + w * 0.06, w * 0.88, h - w * 0.12);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let top = y + w * 0.14;
  if (s.emblem) { emblem(g, s.emblem, x + w / 2, y + w * 0.56, w * 0.34, accent, s.bg); top = y + w; }
  g.fillStyle = s.fg;
  const room = y + h - w * 0.14 - top;
  if (s.zh) {
    const n = Math.min(5, s.zh.length), step = Math.min(room / n, w * 0.92);
    g.font = `900 ${Math.round(Math.min(w * 0.72, step * 0.9))}px ${CJK}`;
    for (let i = 0; i < n; i++) g.fillText(s.zh[i], x + w / 2, top + room / 2 + (i - (n - 1) / 2) * step);
    return;
  }
  g.save();
  g.translate(x + w / 2, top + room / 2);
  g.rotate(-Math.PI / 2);
  const text = s.name.length > 16 ? shortName(s) : s.name;
  fit(g, text, room * 0.94, Math.round(w * 0.6), s.design === 'serif' ? SERIF : SANS);
  g.fillText(text, 0, 1);
  g.restore();
}

/** A plate of something good, painted at the end of the board. */
function plate(g: G, cx: number, cy: number, r: number, seed: number) {
  const disc = (x: number, y: number, k: number, c: string) => { g.fillStyle = c; g.beginPath(); g.arc(cx + x * r, cy + y * r, k * r, 0, Math.PI * 2); g.fill(); };
  disc(0, 0, 1, '#f3f1ea');
  disc(0, 0, 0.8, '#d9d5c8');
  const food = [['#e0b45c', '#b5562b', '#4d8a3a', '#f2efe4'], ['#7a3a1e', '#d98a3a', '#3f7a34', '#e9d9a8'], ['#c9402a', '#f0d28a', '#5b9446', '#8a4a26']][seed % 3];
  disc(-0.18, 0.05, 0.52, food[0]); disc(0.26, 0.2, 0.36, food[1]); disc(0.2, -0.3, 0.28, food[2]); disc(-0.3, -0.26, 0.24, food[3]);
}

/** Draw one sign into the canvas rectangle (x, y, w, h). */
export function drawShopSign(g: G, x: number, y: number, w: number, h: number, s: SignSpec, shape: SignShape = 'board') {
  const design = s.design ?? (s.zh ? 'twoLine' : s.emblem ? 'emblem' : 'plain');
  const accent = s.accent ?? s.fg;
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  if (shape !== 'board') {
    if (shape === 'round') drawRound(g, x, y, w, h, s); else drawUpright(g, x, y, w, h, s);
    g.restore();
    return;
  }
  g.fillStyle = s.bg;
  g.fillRect(x, y, w, h);
  if (design === 'wood') {
    for (let i = 0; i < w; i += h * 0.3) {
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(x + i, y, h * 0.035, h);
      g.fillStyle = 'rgba(255,255,255,0.08)';
      g.fillRect(x + i + h * 0.035, y, h * 0.03, h);
    }
  }
  if (design === 'band') {
    g.fillStyle = accent;
    g.fillRect(x, y + h * 0.74, w, h * 0.12);
    g.fillStyle = s.fg;
    g.fillRect(x, y + h * 0.89, w, h * 0.04);
  }
  if (design === 'stripes') {
    // two bands of colour across the foot, as the convenience stores have
    g.fillStyle = accent;
    g.fillRect(x, y + h * 0.72, w, h * 0.14);
    g.fillStyle = s.fg;
    g.fillRect(x, y + h * 0.86, w, h * 0.14);
  }
  // a lit box: brighter in the middle, its edges in shadow
  const lit = g.createLinearGradient(0, y, 0, y + h);
  lit.addColorStop(0, 'rgba(0,0,0,0.16)');
  lit.addColorStop(0.22, 'rgba(255,255,255,0.05)');
  lit.addColorStop(0.7, 'rgba(255,255,255,0.03)');
  lit.addColorStop(1, 'rgba(0,0,0,0.2)');
  g.fillStyle = lit;
  g.fillRect(x, y, w, h);
  const rim = Math.max(2, h * 0.045);
  g.strokeStyle = 'rgba(0,0,0,0.38)';
  g.lineWidth = rim;
  g.strokeRect(x + rim / 2, y + rim / 2, w - rim, h - rim);

  g.textBaseline = 'middle';
  g.textAlign = 'center';
  let left = x + h * 0.15, right = x + w - h * 0.15;
  if (design === 'plate') {
    plate(g, right - h * 0.36, y + h * 0.5, h * 0.4, s.name.length);
    right -= h * 0.86;
  }
  if (s.emblem && design !== 'script') {
    emblem(g, s.emblem, x + h * 0.55, y + h * 0.5, h * 0.36, accent === s.bg ? s.fg : accent, s.bg);
    left = x + h * 1.02;
  }
  const family = design === 'serif' || design === 'wood' ? SERIF : design === 'script' ? SCRIPT : SANS;
  const weight = design === 'script' ? 400 : design === 'serif' ? 700 : 900;
  let top = y + h * 0.06, bottom = y + h * (design === 'band' ? 0.74 : design === 'stripes' ? 0.73 : 0.95);
  if (s.tag) {
    g.textAlign = 'left';
    g.fillStyle = s.fg;
    const size = fit(g, s.tag, w * 0.55, Math.round(h * 0.2), SANS, 700);
    g.fillText(s.tag, left, y + h * 0.17);
    g.textAlign = 'center';
    top = y + size + h * 0.1;
  }
  const mid = (left + right) / 2, room = right - left;
  const H = bottom - top;
  const wide = w > h * 6; // (over two shops or more: on one line)
  if (s.zh && !wide && (design === 'twoLine' || w < h * 4)) {
    // Chinese name large on top, the Latin one under it.
    g.fillStyle = accent;
    fit(g, s.zh, room, Math.round(H * 0.6), CJK);
    g.fillText(s.zh, mid, top + H * 0.34);
    g.fillStyle = s.fg;
    fit(g, s.name, room, Math.round(H * 0.34), family, weight);
    g.fillText(s.name, mid, top + H * 0.81);
  } else if (s.zh) {
    // Side by side: the Chinese characters first.
    g.textAlign = 'left';
    g.fillStyle = accent;
    fit(g, s.zh, room * 0.45, Math.round(H * 0.66), CJK);
    g.fillText(s.zh, left, top + H / 2 + 2);
    const used = g.measureText(s.zh).width + 14;
    g.textAlign = 'center';
    g.fillStyle = s.fg;
    fit(g, s.name, room - used, Math.round(H * 0.5), family, weight);
    g.fillText(s.name, left + used + (room - used) / 2, top + H / 2 + 2);
  } else {
    g.fillStyle = s.fg;
    const lines = wide ? [s.name] : wrap(s.name);
    const lh = H / lines.length;
    lines.forEach((line, i) => {
      fit(g, line, room, Math.round(Math.min(H * 0.64, lh * 0.86)) * (design === 'script' ? 1.15 : 1), family, weight);
      g.fillText(line, mid, top + lh * (i + 0.5) + 2);
    });
  }
  g.restore();
}
