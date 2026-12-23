import type { FacadeKit } from './facadeKit.ts';
import { walls, type LandmarkSign, type Site } from './landmarkKit.ts';
import { HARTAMAS_LANDMARKS } from './landmarksHartamas.ts';
import { SRI_PETALING_LANDMARKS } from './landmarksSriPetaling.ts';
import { SS15_LANDMARKS } from './landmarksSs15.ts';
import type { V2 } from './mapData.ts';

// The buildings that aren't rows of shop lots. Each is drawn over its own map footprint:
// the walls stay where the colliders are; towers stand back inside it, higher than a car
// will ever matter.
const ALL = { ...SS15_LANDMARKS, ...SRI_PETALING_LANDMARKS, ...HARTAMAS_LANDMARKS };
export type LandmarkKind = keyof typeof ALL;

/** Draws the building; returns its own name boards. */
export function landmark(kit: FacadeKit, kind: LandmarkKind, pts: V2[], seed: number): LandmarkSign[] {
  const site: Site = {
    kit, pts, seed,
    faces: walls(pts),
    signs: [],
    cell(F) { const [x, , z] = F.p(F.len / 2, 0, 0); return kit.at(x, z); },
    body(P, y0, y1, color, age = 0.35, roof = 'concrete#8f8d88') { kit.at(P[0][0], P[0][1]).bold.prism(P, y0, y1, color, age, roof); },
  };
  ALL[kind](site);
  return site.signs;
}
