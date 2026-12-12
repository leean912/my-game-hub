// The route: the North-South Expressway (E2) northbound, from the Seremban toll
// plaza to the Sungai Besi toll plaza at the edge of Kuala Lumpur.
//
// The real stretch is about 47 km. The game shrinks it 1:5 ALONG the road
// (landmarks keep their real order and spacing, signs and the odometer show real
// km) while everything ACROSS the road (lanes, cars, bikes) stays real size. So
// 1 game metre along the road = 5 real metres, and the whole run is ~9.4 km of
// game road: 6-8 minutes on a kapcai.
//
// The curve itself is hand-drawn (a list of straights and bends below), not
// traced from a map: it heads north-north-west like the real road, with hills
// between Seremban and Nilai and flatter ground towards KL.
//
// Coordinates (same as Parking Rush): +X east, +Z south, +Y up, metres. A heading
// h faces (sin h, cos h). Along the road, `s` is the distance from the start (game
// metres). Across it, `x` is the offset from the centre of the median, positive to
// the LEFT of the direction of travel: Malaysia drives on the left, so our
// carriageway (northbound) is at x > 0 and the southbound one at x < 0.

/** Real metres per game metre along the road. */
export const SCALE = 5;
/** Real kilometre marker at s = 0 (the Seremban toll plaza, by the Seremban interchange at KM 263). */
export const KM_START = 263.0;
/** Real kilometre marker of the Sungai Besi toll plaza (the finish). */
export const KM_FINISH = 310.0;

export const realKm = (s: number) => KM_START + (s * SCALE) / 1000;
export const sAtKm = (km: number) => ((km - KM_START) * 1000) / SCALE;

/** Where the start plaza's booths are, and the finish line (the Sungai Besi booths). */
export const START_PLAZA_S = 40;
export const FINISH_S = sAtKm(KM_FINISH);
/** The road carries on a little past the finish (so the view ahead isn't the end of the world). */
export const ROUTE_LEN = FINISH_S + 700;

// ---- the cross-section (x, metres from the middle of the median, + = our side)

export const LANE_W = 3.6;
export const LANES = 3;
/** Median guardrail (each side of the planted median). */
export const X_MEDIAN_RAIL = 1.9;
/** Inner (fast-lane side) edge line; between it and the median rail is a 1 m shoulder. */
export const X_IN = 2.9;
/** Outer edge line: the left edge of lane 0, where the emergency lane starts. */
export const X_OUT = X_IN + LANE_W * LANES;
/** Outer edge of the emergency lane (paved). */
export const X_EMERGENCY = X_OUT + 3.0;
/** The outer guardrail. */
export const X_RAIL = X_EMERGENCY + 0.7;

/** Centre of lane i: 0 = the leftmost, slow lane (next to the emergency lane), 2 = the fast lane by the median. */
export const laneX = (i: number) => X_IN + LANE_W * (LANES - i - 0.5);
/** Which lane an x is in (clamped to 0..2). */
export const laneOf = (x: number) => Math.max(0, Math.min(LANES - 1, LANES - 1 - Math.floor((x - X_IN) / LANE_W)));
/** Middle of the emergency lane. */
export const X_EMERGENCY_MID = (X_OUT + X_EMERGENCY) / 2;

// ---- toll plazas: the road fans out into booths

export const BOOTHS = 9;
export const BOOTH_W = 4.4;
/** x of the middle of car booth j (0 = by the median). */
export const boothX = (j: number) => X_IN + 1 + BOOTH_W * (j + 0.5);
/** The free motorcycle lane is past the last car booth, on the far left. */
export const X_MOTO = boothX(BOOTHS - 1) + BOOTH_W / 2 + 2.6;
/** The plaza's full width on our side. */
export const X_PLAZA_EDGE = X_MOTO + 2.4;

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * How far the road has fanned out into a toll plaza here: 1 at the booths, 0 on the
 * open highway. The start plaza narrows down over 220 m; the finish fans out over the
 * last 280 m.
 */
export function plazaAt(s: number): number {
  if (s < START_PLAZA_S + 260) return 1 - smooth((s - START_PLAZA_S - 30) / 230);
  if (s > FINISH_S - 340) return smooth((s - (FINISH_S - 340)) / 280);
  return 0;
}

/** The outer edge of the paved road on our side (wider at the plazas). */
export const edgeAt = (s: number) => X_EMERGENCY + (X_PLAZA_EDGE - X_EMERGENCY) * plazaAt(s);

// ---- landmarks (real km markers)

export type LandmarkKind = 'toll' | 'exit' | 'rnr';
export interface Landmark {
  km: number;
  s: number;
  name: string;
  /** Name on the route strip in the HUD. */
  short: string;
  kind: LandmarkKind;
  /** The interchange's exit number, where we know it. */
  exit?: number;
}

// km markers: Seremban (exit 218, KM 263), Bandar Ainsdale (exit 217, KM 269.7),
// Seremban R&R (KM 274.6, southbound), Nilai (exit 215, KM 284), Nilai North
// (exit 214, KM 284.5-285.6: sources differ), UPM (exit 209, ~KM 305) and
// Sungai Besi (~KM 310) are from web listings. Putra Mahkota/Bangi, Kajang and
// Seri Kembangan are approximate. Move any of them here and everything (signs,
// flyovers, the HUD strip) follows.
const LM: Omit<Landmark, 's'>[] = [
  { km: 263.2, name: 'Plaza Tol Seremban', short: 'Seremban', kind: 'toll' },
  { km: 269.7, name: 'Bandar Ainsdale', short: 'Ainsdale', kind: 'exit', exit: 217 },
  { km: 274.6, name: 'R&R Seremban', short: 'R&R', kind: 'rnr' },
  { km: 284.0, name: 'Nilai', short: 'Nilai', kind: 'exit', exit: 215 },
  { km: 285.6, name: 'Nilai Utara · KLIA · Putrajaya', short: '', kind: 'exit', exit: 214 },
  { km: 290.5, name: 'Putra Mahkota · Bangi', short: 'Bangi', kind: 'exit' },
  { km: 297.5, name: 'Kajang', short: 'Kajang', kind: 'exit' },
  { km: 305.0, name: 'UPM · Serdang', short: 'UPM', kind: 'exit', exit: 209 },
  { km: 307.4, name: 'Seri Kembangan', short: 'Sri Kembangan', kind: 'exit' },
  { km: KM_FINISH, name: 'Plaza Tol Sungai Besi', short: 'Sg Besi', kind: 'toll' },
];
export const LANDMARKS: Landmark[] = LM.map((l) => ({ ...l, s: sAtKm(l.km) }));
export const EXITS = LANDMARKS.filter((l) => l.kind === 'exit');

// ---- scenery along the way

export type Scenery = 'town' | 'palm' | 'hills' | 'industry' | 'city';
const ZONES: { to: number; scenery: Scenery }[] = [
  { to: 266.5, scenery: 'town' },      // Seremban's edge
  { to: 275.5, scenery: 'palm' },      // oil palm estates
  { to: 282.0, scenery: 'hills' },     // the hills before Nilai: red cuttings, forest
  { to: 287.5, scenery: 'industry' },  // Nilai's factories
  { to: 292.0, scenery: 'palm' },
  { to: 300.5, scenery: 'town' },      // Bangi, Kajang
  { to: 304.0, scenery: 'hills' },     // the green belt around UPM
  { to: 999, scenery: 'city' },        // Serdang, Seri Kembangan, Sungai Besi
];
export function sceneryAt(s: number): Scenery {
  const km = realKm(s);
  for (const z of ZONES) if (km < z.to) return z.scenery;
  return 'city';
}

/** The median is planted (grass, shrubs, two guardrails) out of town, a concrete wall near KL. */
export const concreteMedian = (s: number) => realKm(s) > 300.5;

// ---- the curve

/** [length (m), radius (m; + = bends left, 0 = straight), grade (%; + = uphill)] */
const SEGMENTS: [number, number, number][] = [
  [420, 0, 0],          // the plaza and the merge
  [260, 900, 1.5],
  [300, 0, 3],
  [260, -1200, 1],
  [350, 0, -2],
  [220, 700, -3],       // Bandar Ainsdale
  [380, 0, 0],
  [300, -800, 3],       // into the hills
  [250, 0, 4],
  [300, 1000, 1.5],
  [300, 0, -3],
  [240, -600, -4],
  [420, 0, -1],
  [350, 1400, 2],
  [500, 0, 0],          // Nilai
  [300, -1500, 0],
  [450, 0, 1],
  [280, 900, -1],       // Bangi
  [600, 0, 0],
  [330, -1100, 1],
  [520, 0, -1],         // Kajang
  [260, 800, 0],
  [450, 0, 2],
  [300, -1300, 0],
  [400, 0, -1],         // UPM
  [250, 1000, -2],
  [3000, 0, 0],         // the long run in to Sungai Besi (trimmed to the route's length)
];

/** Overall heading at the start: north-north-west, like the real road. */
const H0 = Math.PI + 0.59;
const DS = 2;
const N = Math.ceil(ROUTE_LEN / DS) + 2;
const PX = new Float64Array(N), PZ = new Float64Array(N), PY = new Float64Array(N), PH = new Float64Array(N), PK = new Float64Array(N), PG = new Float64Array(N);

(function buildCurve() {
  // Raw curvature and grade per sample, then smoothed so bends ease in and out
  // (like a transition curve) and hills are rounded.
  const k = new Float64Array(N), g = new Float64Array(N);
  let i = 0;
  for (const [len, r, grade] of SEGMENTS) {
    const n = Math.round(len / DS);
    for (let j = 0; j < n && i < N; j++, i++) { k[i] = r ? 1 / r : 0; g[i] = grade / 100; }
  }
  for (; i < N; i++) { k[i] = 0; g[i] = 0; }
  // The plazas are flat and straight.
  const flat = (s: number) => s < START_PLAZA_S + 200 || s > FINISH_S - 400;
  for (let j = 0; j < N; j++) if (flat(j * DS)) { k[j] = 0; g[j] = 0; }
  const box = (a: Float64Array, win: number) => {
    const out = new Float64Array(N);
    const h = Math.round(win / DS / 2);
    let acc = 0;
    for (let j = -h; j <= h; j++) acc += a[Math.max(0, Math.min(N - 1, j))];
    for (let j = 0; j < N; j++) {
      out[j] = acc / (2 * h + 1);
      acc += a[Math.min(N - 1, j + h + 1)] - a[Math.max(0, j - h)];
    }
    return out;
  };
  const ks = box(box(k, 70), 70);
  const gs = box(box(g, 160), 160);
  let x = 0, z = 0, y = 0, h = H0;
  for (let j = 0; j < N; j++) {
    PX[j] = x; PZ[j] = z; PY[j] = y; PH[j] = h; PK[j] = ks[j]; PG[j] = gs[j];
    h += ks[j] * DS;
    x += Math.sin(h) * DS;
    z += Math.cos(h) * DS;
    y += gs[j] * DS;
  }
})();

export interface Frame { x: number; y: number; z: number; h: number; k: number; grade: number }

/** The centre of the median at distance s: position, heading, curvature (1/m, + = bending left) and grade. */
export function frameAt(s: number, out: Frame = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 }): Frame {
  const f = Math.max(0, Math.min(N - 1.001, s / DS));
  const i = Math.floor(f), t = f - i;
  out.x = PX[i] + (PX[i + 1] - PX[i]) * t;
  out.y = PY[i] + (PY[i + 1] - PY[i]) * t;
  out.z = PZ[i] + (PZ[i + 1] - PZ[i]) * t;
  out.h = PH[i] + (PH[i + 1] - PH[i]) * t;
  out.k = PK[i] + (PK[i + 1] - PK[i]) * t;
  out.grade = PG[i] + (PG[i + 1] - PG[i]) * t;
  return out;
}

const F = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
/** World position of the point x across the road at distance s (on the road surface). */
export function worldAt(s: number, x: number, out: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 }) {
  frameAt(s, F);
  out.x = F.x + Math.cos(F.h) * x;
  out.y = F.y;
  out.z = F.z - Math.sin(F.h) * x;
  return out;
}

/** Road heading at s. */
export const headingAt = (s: number) => frameAt(s, F).h;
/** Road surface height at s. */
export const heightAt = (s: number) => frameAt(s, F).y;

// ---- flyovers (bridges over the highway): one at each interchange, and local
// roads crossing over in between. In the rain, riders shelter under them.

/** A deterministic pseudo-random 0..1 from a number (so the world is the same every run). */
export function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export const FLYOVER_DEPTH = 12;
export const FLYOVERS: number[] = (() => {
  const list = EXITS.map((e) => e.s + 35);
  // Local overpasses: every 600-1000 m where there isn't an interchange close by.
  for (let s = 500, i = 0; s < FINISH_S - 500; s += 600 + hash01(i++) * 400) {
    if (list.every((f) => Math.abs(f - s) > 260) && LANDMARKS.every((l) => l.kind !== 'rnr' || Math.abs(l.s - s) > 150)) list.push(s);
  }
  return list.sort((a, b) => a - b);
})();
