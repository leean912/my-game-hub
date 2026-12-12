import { MAP, bayDims } from './mapData.ts';
import { LEGAL_EDGES, alongLane, lanePoint } from '../ai/roadGraph.ts';
import type { CarType } from '../vehicle/carTypes.ts';
import type { CarMesh } from '../vehicle/carMesh.ts';

/** A car sitting still in a bay, drawn with instancing and backed by a static collider. */
export interface ParkedCar {
  type: CarType;
  color: number;
  x: number;
  z: number;
  heading: number;
  instance: number;
  colliderHandle: number;
  /** A motorbike (not drawn with the instanced cars): its own mesh. */
  mesh?: CarMesh;
}

/**
 * A parking bay next to a lane: nose-in (perpendicular), or parallel along the kerb. Geometry:
 *   (ux, uz) points into the bay (from the lane toward the shops),
 *   (tx, tz) points along the lane's direction of travel,
 *   the mouth is the edge of the bay that touches the lane,
 *   `bw` is its size along the kerb and `bd` how deep it is.
 */
export interface Bay {
  id: number;
  x: number;
  z: number;
  ux: number;
  uz: number;
  tx: number;
  tz: number;
  /** Lane (graph edge id) that drives past the bay, and how far along it the bay is. */
  lane: number;
  s: number;
  /** +1 if the bay is on the left of the lane's direction, -1 on the right. */
  side: 1 | -1;
  /** Distance from the lane's line to the bay mouth. */
  mouthLat: number;
  /** A parallel ("side") bay: cars park along the kerb, facing the way the traffic goes. */
  parallel: boolean;
  bw: number;
  bd: number;
  street: string;
  /** Something is parked in it (static parked car, a thief, or a car about to leave). */
  occupied: boolean;
  /** AI car id that is driving toward it, or -1. */
  reservedBy: number;
  /** A double-parked car sits in front of it. */
  blocked: boolean;
  /** A double-parker is close enough that AI swinging in/out would hit it. AI avoids it; the player may still try. */
  aiAvoid: boolean;
  /** The car in it is pulling out: it will be free in a few seconds. */
  leaving: boolean;
  /** Someone is standing in it "saving" it for their car (pedestrian id), or -1. Nobody can park there until they move. */
  saver: number;
  /** Game time when the car started pulling out. */
  leavingSince: number;
  parked: ParkedCar | null;
}

export function createBays(): Bay[] {
  const bays: Bay[] = [];
  for (const mb of MAP.bays) {
    const seg = MAP.segments[mb.seg];
    // One-way road: its single lane, bay on either side. Two-way road: the
    // keep-left lane whose left-hand kerb the bay is on.
    const lanes = LEGAL_EDGES.filter((e) => e.seg === mb.seg);
    const lane = seg.oneway ? lanes[0] : lanes.find((e) => (e.from === seg.a) === (mb.side > 0));
    if (!lane) continue;
    const { w: bw, d: bd } = bayDims(mb);
    const mx = mb.x - mb.ux * (bd / 2), mz = mb.z - mb.uz * (bd / 2);
    const s = alongLane(lane, mx, mz);
    const lp = lanePoint(lane, s);
    const side: 1 | -1 = seg.oneway ? mb.side : 1;
    bays.push({
      id: bays.length,
      x: mb.x,
      z: mb.z,
      ux: mb.ux,
      uz: mb.uz,
      tx: lp.tx,
      tz: lp.tz,
      lane: lane.id,
      s,
      side,
      mouthLat: Math.hypot(mx - lp.x, mz - lp.z),
      parallel: !!mb.p,
      bw,
      bd,
      street: seg.name || 'a side street',
      occupied: false,
      reservedBy: -1,
      saver: -1,
      blocked: false,
      aiAvoid: false,
      leaving: false,
      leavingSince: 0,
      parked: null,
    });
  }
  return bays;
}

/** How a car sits in the bay: nose in toward the shops, or (parallel bays) along the kerb facing the traffic's way. */
export const noseInHeading = (b: Bay) => (b.parallel ? Math.atan2(b.tx, b.tz) : Math.atan2(b.ux, b.uz));

/** Position in the bay's own frame: `a` sideways across the bay, `d` depth in from the mouth. */
export function bayLocal(b: Bay, x: number, z: number) {
  const rx = x - (b.x - b.ux * (b.bd / 2)), rz = z - (b.z - b.uz * (b.bd / 2));
  return { a: rx * -b.uz + rz * b.ux, d: rx * b.ux + rz * b.uz };
}

/** Is (x, z) inside the bay (grown by `pad` metres on every side)? */
export function inBay(b: Bay, x: number, z: number, pad = 0) {
  const { a, d } = bayLocal(b, x, z);
  return Math.abs(a) <= b.bw / 2 + pad && d >= -pad && d <= b.bd + pad;
}
