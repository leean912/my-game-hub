import {
  BOOTHS, EXITS, FINISH_S, LANDMARKS, ROUTE_LEN, START_PLAZA_S, X_MOTO, boothX, edgeAt, realKm,
} from '../route/route.ts';

// Where the street lights are, and how much light they throw where. Tall sodium lamps on the
// median, two arms to a pole, light the interchanges and the whole run in from UPM to Sungai Besi;
// white floodlights light the toll plazas and the R&R's car park. The highway stores the light in its
// geometry when it's built (attribute `lit`, roadKit.ts); vehicles ask for theirs as they ride under.

/** The lamps on the median: this far apart, this high, this far out from the middle (m). */
export const LAMP_PITCH = 36;
export const LAMP_H = 9.7;
export const LAMP_ARM = 2.4;

export interface Lamp {
  s: number;
  x: number;
  h: number;
  /** How bright it is right underneath (linear rgb), and how sharply that falls off to the sides. */
  rgb: readonly [number, number, number];
  fall: number;
  kind: 'street' | 'canopy' | 'mast' | 'lot';
}

/** Sodium orange; cool white floodlight (linear, for a grey road to come out well lit). */
const SODIUM = [1.12, 0.68, 0.29] as const, FLOOD = [0.62, 0.68, 0.75] as const, LOT = [0.8, 0.82, 0.8] as const;

/** Is this stretch lit? */
export const litStretch = (s: number) =>
  EXITS.some((e) => Math.abs(e.s - s) < 220) || Math.abs(s - FINISH_S) < 300 || s < START_PLAZA_S + 260 || realKm(s) > 304;

/** The R&R: the middle of its car park. */
export const RNR_S = LANDMARKS.find((l) => l.kind === 'rnr')!.s + 100;

const LAMPS: Lamp[] = (() => {
  const out: Lamp[] = [];
  for (let s = LAMP_PITCH; s < ROUTE_LEN; s += LAMP_PITCH) {
    if (!litStretch(s) || [START_PLAZA_S, FINISH_S].some((p) => Math.abs(p - s) < 18)) continue;
    for (const side of [1, -1]) out.push({ s, x: side * LAMP_ARM, h: LAMP_H, rgb: SODIUM, fall: 1.35, kind: 'street' });
  }
  for (const p of [START_PLAZA_S, FINISH_S]) {
    // Under the canopy, a row over every other lane, and masts where the road fans out.
    for (const side of [1, -1]) {
      for (const ds of [-8, 0, 8]) for (const x of [boothX(0), boothX(2), boothX(4), boothX(6), boothX(BOOTHS - 1), X_MOTO]) out.push({ s: p + ds, x: side * x, h: 6.3, rgb: [FLOOD[0] * 0.55, FLOOD[1] * 0.55, FLOOD[2] * 0.55], fall: 1.6, kind: 'canopy' });
      for (const ds of [-130, -62, 62, 130]) {
        const s = p + ds;
        if (s > 5 && s < ROUTE_LEN) out.push({ s, x: side * (edgeAt(s) + 2.6), h: 17, rgb: FLOOD, fall: 1.35, kind: 'mast' });
      }
    }
  }
  for (const ds of [-66, -22, 22, 66]) for (const dx of [36, 62]) out.push({ s: RNR_S + ds, x: -(edgeAt(RNR_S) + dx), h: 9, rgb: LOT, fall: 1.4, kind: 'lot' });
  return out.sort((a, b) => a.s - b.s);
})();

/** Which lamps can be felt at s (within REACH), by 20 m stretch. */
const REACH = 64, CELL = 20;
const CELLS: Lamp[][] = [];
for (let c = 0; c * CELL < ROUTE_LEN + CELL; c++) CELLS.push(LAMPS.filter((l) => l.s > c * CELL - REACH && l.s < (c + 1) * CELL + REACH));
const NONE: Lamp[] = [];
const near = (s: number) => CELLS[Math.max(0, Math.floor(s / CELL))] ?? NONE;

/** The lamps from s0 up to s1. */
export const lampsIn = (s0: number, s1: number) => LAMPS.filter((l) => l.s >= s0 && l.s < s1);

const OUT = [0, 0, 0];
/**
 * The street light falling on a surface at s, x, `y` above the road, facing (nx across, ny up, nz along the
 * road): linear rgb. The array is reused: copy it to keep it.
 */
export function streetLight(s: number, x: number, y = 0, nx = 0, ny = 1, nz = 0): number[] {
  OUT[0] = OUT[1] = OUT[2] = 0;
  for (const l of near(s)) {
    const ds = l.s - s, dx = l.x - x, dy = l.h - y;
    if (dy < 0.2) continue; // (above the lamp)
    const d2 = ds * ds + dx * dx + dy * dy;
    const facing = (nx * dx + ny * dy + nz * ds) / Math.sqrt(d2);
    if (facing <= 0) continue;
    // Straight down it's 1; the shape of the lamp spreads it wider than a bare bulb would.
    const k = ((l.h * l.h) / d2) ** l.fall * Math.min(1, facing / Math.max(0.35, dy / Math.sqrt(d2)));
    if (k < 0.004) continue;
    OUT[0] += l.rgb[0] * k;
    OUT[1] += l.rgb[1] * k;
    OUT[2] += l.rgb[2] * k;
  }
  return OUT;
}
