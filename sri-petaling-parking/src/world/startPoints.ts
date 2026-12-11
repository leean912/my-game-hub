import { BOUNDS, MAP, projectOnPolyline, type MapSpawn } from './mapData.ts';
import { LEGAL_EDGES, lanePoint, type GEdge } from '../ai/roadGraph.ts';
import type { Compass, StartPoint } from './maps.ts';

// Where rounds start. Each map lists real spots as GPS coordinates (`starts`
// in src/world/maps.ts); every round picks one at random, whatever the level.
// Each one is snapped onto the nearest lane that legally runs the way the car
// should face, so you start in the correct lane (keep left) pointing with the traffic.

export type { Compass, StartPoint };

// Map frame: +x is east, +z is south; heading 0 drives toward +z.
const FACING: Record<Compass, number> = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 };

/** GPS to map metres, the same projection the OSM converter used. */
export function latLngToXZ(lat: number, lng: number) {
  const { lat0, lon0 } = MAP.meta;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), kz = 110540;
  return { x: (lng - lon0) * kx, z: (lat0 - lat) * kz };
}

/** Margin kept from the map's edge walls, so the whole car starts inside. */
const EDGE_MARGIN = 6;

function inside(x: number, z: number) {
  return x > BOUNDS.x0 + EDGE_MARGIN && x < BOUNDS.x1 - EDGE_MARGIN && z > BOUNDS.z0 + EDGE_MARGIN && z < BOUNDS.z1 - EDGE_MARGIN;
}

/** The start point as a spawn on a lane, or null if there's no suitable lane within 20 m. */
export function startSpawn(p: StartPoint): MapSpawn | null {
  const { x, z } = latLngToXZ(p.lat, p.lng);
  const want = p.facing ? FACING[p.facing] : null;
  let best: { e: GEdge; s: number; d: number } | null = null;
  for (const e of LEGAL_EDGES) {
    const pr = projectOnPolyline(e.pts, x, z);
    if (pr.d > 20 || (best && pr.d >= best.d)) continue;
    if (want !== null) {
      const q = lanePoint(e, pr.s);
      if (q.tx * Math.sin(want) + q.tz * Math.cos(want) < 0.5) continue; // runs the wrong way
    }
    best = { e, s: pr.s, d: pr.d };
  }
  if (!best) return null;
  const { e } = best;
  // Stay off the lane's very ends (junction mouths) and inside the map's edge.
  let s = Math.min(Math.max(best.s, Math.min(5.5, e.len / 2)), e.len - Math.min(3, e.len / 2));
  for (let k = 0; k < 40 && !inside(lanePoint(e, s).x, lanePoint(e, s).z) && s < e.len; k++) s += 1;
  const q = lanePoint(e, s);
  return { x: q.x, z: q.z, heading: Math.atan2(q.tx, q.tz), seg: e.seg, name: p.name };
}
