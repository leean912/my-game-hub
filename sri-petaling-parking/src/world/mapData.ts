import { MAPS, mapById, type MapDef } from './maps.ts';

// The map being played, converted from OpenStreetMap by scripts/osm-to-level.ts:
// real roads, one-way rules and building footprints (see maps.ts for the list).
// Parking bays, building heights and walkways are generated.
// Map data © OpenStreetMap contributors (ODbL 1.0).
//
// Units: metres. +X = east, +Z = south. Malaysia drives on the LEFT.
//
// MAP, BOUNDS and ROADS always describe the current map: setMap() swaps them
// (ES module bindings are live, so every importer sees the new map) and
// re-runs everything registered with onMapChange() (the lane graph, the
// five-foot ways...). Build the 3D world and the game AFTER switching.

export type V2 = [number, number];
export interface Rect { x0: number; x1: number; z0: number; z1: number }

export interface MapNode { x: number; z: number; terminal: boolean; r: number }
export interface MapSegment {
  id: number;
  name: string;
  type: string;
  oneway: boolean;
  width: number;
  /** Part of the AI traffic network (everything except back lanes / service roads). */
  ai: boolean;
  a: string;
  b: string;
  pts: V2[];
  /** Too narrow to double-park on (and nothing stops in the lane): no double-parkers, no jams. */
  noDP?: boolean;
}
export interface MapBuilding { kind: string; levels: number; pts: V2[]; play: boolean }
/** A parking bay; `p: 1` = a parallel ("side") bay along the kerb instead of a nose-in one. */
export interface MapBay { x: number; z: number; ux: number; uz: number; seg: number; s: number; side: 1 | -1; p?: 1 }
export interface MapSpawn { x: number; z: number; heading: number; seg: number; name: string }
export interface MapFile {
  meta: { source: string; attribution: string; note: string; lat0: number; lon0: number };
  bounds: Rect;
  ctxBounds: Rect;
  nodes: Record<string, MapNode>;
  segments: MapSegment[];
  ctxRoads: { type: string; width: number; pts: V2[] }[];
  buildings: MapBuilding[];
  bays: MapBay[];
  walkways: V2[][];
  spawns: MapSpawn[];
}

/** The current map's entry in MAPS (name, real shops, start points). */
export let MAP_DEF: MapDef = MAPS[0];
export let MAP: MapFile = MAP_DEF.data;
export let BOUNDS: Rect = MAP.bounds;

export const BAY_WIDTH = 2.5;
export const BAY_DEPTH = 5;
/** Parallel bays: this long along the kerb, this deep. */
export const PAR_LENGTH = 6;
export const PAR_DEPTH = 2.4;
/** A bay's size: `w` along the kerb, `d` in from the road. */
export const bayDims = (b: { p?: 1 }) => (b.p ? { w: PAR_LENGTH, d: PAR_DEPTH } : { w: BAY_WIDTH, d: BAY_DEPTH });
export const KERB_H = 0.15;

export function inRect(r: Rect, x: number, z: number, pad = 0): boolean {
  return x >= r.x0 - pad && x <= r.x1 + pad && z >= r.z0 - pad && z <= r.z1 + pad;
}

export function polylineLength(pts: V2[]) {
  let l = 0;
  for (let k = 1; k < pts.length; k++) l += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
  return l;
}

/** Point and unit tangent at distance `s` along a polyline (clamped to its ends). */
export function frameAt(pts: V2[], s: number): { x: number; z: number; tx: number; tz: number } {
  let acc = 0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + l >= s || k === pts.length - 1) {
      const f = l > 0 ? Math.max(0, Math.min(1, (s - acc) / l)) : 0;
      return { x: a[0] + (b[0] - a[0]) * f, z: a[1] + (b[1] - a[1]) * f, tx: (b[0] - a[0]) / (l || 1), tz: (b[1] - a[1]) / (l || 1) };
    }
    acc += l;
  }
  return { x: pts[0][0], z: pts[0][1], tx: 1, tz: 0 };
}

/** Distance along a polyline of the closest point to (x, z), plus how far away it is. */
export function projectOnPolyline(pts: V2[], x: number, z: number): { s: number; d: number } {
  let best = { s: 0, d: Infinity };
  let acc = 0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const l2 = ex * ex + ez * ez || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / l2));
    const d = Math.hypot(x - (a[0] + ex * t), z - (a[1] + ez * t));
    if (d < best.d) best = { s: acc + t * Math.sqrt(l2), d };
    acc += Math.sqrt(l2);
  }
  return best;
}

// ---------------------------------------------------------------- road lookup

export interface RoadHit {
  seg: MapSegment;
  /** Distance from the road centreline. */
  dist: number;
  /** Closest point on the centreline and the road direction there (A -> B). */
  px: number;
  pz: number;
  tx: number;
  tz: number;
}

/** Uniform grid over road centreline pieces for fast "which road am I on?" queries. */
class RoadIndex {
  private cell = 20;
  private grid = new Map<string, [number, number][]>(); // [segment id, piece index]

  constructor() {
    for (const s of MAP.segments) {
      for (let k = 0; k < s.pts.length - 1; k++) {
        const a = s.pts[k], b = s.pts[k + 1];
        const pad = s.width / 2 + 2;
        for (let cx = Math.floor((Math.min(a[0], b[0]) - pad) / this.cell); cx <= Math.floor((Math.max(a[0], b[0]) + pad) / this.cell); cx++) {
          for (let cz = Math.floor((Math.min(a[1], b[1]) - pad) / this.cell); cz <= Math.floor((Math.max(a[1], b[1]) + pad) / this.cell); cz++) {
            const key = `${cx},${cz}`;
            let list = this.grid.get(key);
            if (!list) this.grid.set(key, (list = []));
            list.push([s.id, k]);
          }
        }
      }
    }
  }

  /** Nearest road centreline to (x, z), optionally only AI roads. */
  nearest(x: number, z: number, aiOnly = false): RoadHit | null {
    const list = this.grid.get(`${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`);
    if (!list) return null;
    let best: RoadHit | null = null;
    for (const [id, k] of list) {
      const s = MAP.segments[id];
      if (aiOnly && !s.ai) continue;
      const a = s.pts[k], b = s.pts[k + 1];
      const ex = b[0] - a[0], ez = b[1] - a[1];
      const l = Math.hypot(ex, ez) || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (z - a[1]) * ez) / (l * l)));
      const px = a[0] + ex * t, pz = a[1] + ez * t;
      const d = Math.hypot(x - px, z - pz);
      // Prefer the road whose carriageway we're actually on.
      const score = d - s.width / 2;
      if (!best || score < best.dist - best.seg.width / 2) best = { seg: s, dist: d, px, pz, tx: ex / l, tz: ez / l };
    }
    return best;
  }

  /** The road whose carriageway contains (x, z), if any. */
  onRoad(x: number, z: number, aiOnly = false): RoadHit | null {
    const h = this.nearest(x, z, aiOnly);
    return h && h.dist <= h.seg.width / 2 ? h : null;
  }

  /** Pull a point onto the nearest carriageway, `margin` metres in from its edge. */
  clamp(x: number, z: number, margin = 1): { x: number; z: number } {
    const h = this.nearest(x, z);
    if (!h) return { x, z };
    const lim = Math.max(0, h.seg.width / 2 - margin);
    if (h.dist <= lim) return { x, z };
    const f = lim / (h.dist || 1);
    return { x: h.px + (x - h.px) * f, z: h.pz + (z - h.pz) * f };
  }
}

export let ROADS = new RoadIndex();

const listeners: (() => void)[] = [];
/** Run `rebuild` whenever the map changes (it's for data derived from the map; call it yourself for the first map). */
export function onMapChange(rebuild: () => void) {
  listeners.push(rebuild);
}

/** Switch to another map (see MAPS). Returns false for an unknown id. */
export function setMap(id: string): boolean {
  const def = mapById(id);
  if (!def) return false;
  if (def === MAP_DEF) return true;
  MAP_DEF = def;
  MAP = def.data;
  BOUNDS = MAP.bounds;
  ROADS = new RoadIndex();
  for (const fn of listeners) fn();
  return true;
}
