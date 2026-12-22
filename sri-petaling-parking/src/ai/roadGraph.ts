import { pick } from '../core/math.ts';
import { MAP, frameAt, onMapChange, polylineLength, projectOnPolyline, type V2 } from '../world/mapData.ts';

// Directed lane graph for AI traffic, built from the real road network.
// Nodes are junctions (and map-edge terminals); each edge is one lane:
//   one-way road -> one lane down the middle (+ a hidden "wrong way" lane
//                   that only lawan-arus drivers use)
//   two-way road -> one lane per direction, offset to the LEFT (Malaysia
//                   drives on the left)
// Lanes are trimmed back from junction centres; cars cut across the junction.
// Everything here is rebuilt when the map changes (see setMap in mapData.ts).

export interface GNode { id: string; x: number; z: number; terminal: boolean; r: number }

export interface GEdge {
  id: number;
  from: string;
  to: string;
  /** Lane polyline (already trimmed back from junctions). */
  pts: V2[];
  len: number;
  speed: number;
  /** Road segment this lane belongs to. */
  seg: number;
  name: string;
  /** The road is one-way. */
  oneway: boolean;
  /** Driving this lane breaks the one-way rule. Only lawan-arus drivers use it. */
  wrongWay: boolean;
  /** Road width (whole carriageway). */
  width: number;
  /** Sideways distance from the road centreline to this lane (left of the lane's direction is +). */
  offset: number;
}

export let NODES: Record<string, GNode> = {};
export let EDGES: GEdge[] = [];
export let LEGAL_EDGES: GEdge[] = [];
export let TERMINAL_STARTS: GEdge[] = [];
/** Lanes that lead (without any choice of turn) into a dead end, where the only way out is turning round, if there is one at all. */
let DEAD_END = new Set<number>();
/** Lanes you can legally drive on from, all the way to the map edge. */
let WAY_OUT = new Set<number>();
/**
 * Two-way stubs under 3 m long joining two junctions: a gap in a central
 * divider, or two junctions almost on top of each other. Traffic crosses them
 * one direction at a time (cars meeting nose to nose in there can't get past).
 */
let GAP = new Set<number>();
let OUT = new Map<string, GEdge[]>();
/** Shortest legal driving distance between junctions (Floyd–Warshall, obeys one-way rules). */
export let ROUTE_DIST: Record<string, Record<string, number>> = {};

function subPolyline(pts: V2[], s0: number, s1: number): V2[] {
  const out: V2[] = [];
  const a = frameAt(pts, s0);
  out.push([a.x, a.z]);
  let acc = 0;
  for (let k = 1; k < pts.length; k++) {
    acc += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
    if (acc > s0 + 0.05 && acc < s1 - 0.05) out.push(pts[k]);
  }
  const b = frameAt(pts, s1);
  out.push([b.x, b.z]);
  return out;
}

/** Shift a polyline sideways (positive = to the left of its direction). */
function offsetPolyline(pts: V2[], off: number): V2[] {
  if (off === 0) return pts.map((p) => [p[0], p[1]] as V2);
  const out: V2[] = [];
  for (let k = 0; k < pts.length; k++) {
    const p = pts[Math.max(0, k - 1)], q = pts[Math.min(pts.length - 1, k + 1)];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const tx = (q[0] - p[0]) / l, tz = (q[1] - p[1]) / l;
    out.push([pts[k][0] + tz * off, pts[k][1] - tx * off]); // left of (tx, tz) is (tz, -tx)
  }
  return out;
}

function laneSpeed(type: string, oneway: boolean) {
  if (type === 'tertiary' || type === 'secondary' || type === 'primary') return 10;
  if (type === 'tertiary_link') return 7;
  return oneway ? 6 : 7.5;
}

const isUTurn = (from: GEdge, to: GEdge) => to.seg === from.seg && to.to === from.from;

function build() {
  NODES = {};
  for (const s of MAP.segments) {
    if (!s.ai) continue;
    for (const id of [s.a, s.b]) if (!NODES[id]) NODES[id] = { id, ...MAP.nodes[id] };
  }
  EDGES = [];
  for (const s of MAP.segments) {
    if (!s.ai) continue;
    const A = NODES[s.a], B = NODES[s.b];
    const L = polylineLength(s.pts);
    let s0 = A.terminal ? 0 : A.r + 0.5;
    let s1 = L - (B.terminal ? 0 : B.r + 0.5);
    if (s1 - s0 < 1) { s0 = L * 0.45; s1 = L * 0.55; } // tiny link between close junctions
    const centre = subPolyline(s.pts, s0, s1);
    const rev = centre.slice().reverse();
    const add = (from: string, to: string, pts: V2[], off: number, wrongWay: boolean) => {
      const lane = offsetPolyline(pts, off);
      EDGES.push({
        id: EDGES.length, from, to, pts: lane, len: polylineLength(lane),
        speed: wrongWay ? 5 : laneSpeed(s.type, s.oneway), seg: s.id, name: s.name,
        oneway: s.oneway, wrongWay, width: s.width, offset: off,
      });
    };
    if (s.oneway) {
      add(s.a, s.b, centre, 0, false);
      add(s.b, s.a, rev, 0, true);
    } else {
      add(s.a, s.b, centre, s.width / 4, false);
      add(s.b, s.a, rev, s.width / 4, false);
    }
  }

  LEGAL_EDGES = EDGES.filter((e) => !e.wrongWay);
  OUT = new Map<string, GEdge[]>();
  for (const e of LEGAL_EDGES) {
    if (!OUT.has(e.from)) OUT.set(e.from, []);
    OUT.get(e.from)!.push(e);
  }
  // Lanes that legally lead on to the map edge in the end. (A few don't: a one-way stub whose next street isn't on the
  // map. Whoever drove in there would just stand at the end of it, with a clear road in front, for good.)
  WAY_OUT = new Set(LEGAL_EDGES.filter((e) => NODES[e.to].terminal).map((e) => e.id));
  for (let n = 0; n < WAY_OUT.size;) {
    n = WAY_OUT.size;
    for (const e of LEGAL_EDGES) if ((OUT.get(e.to) ?? []).some((o) => WAY_OUT.has(o.id))) WAY_OUT.add(e.id);
  }
  TERMINAL_STARTS = LEGAL_EDGES.filter((e) => NODES[e.from].terminal && WAY_OUT.has(e.id));
  GAP = new Set(LEGAL_EDGES.filter((e) => !e.oneway && e.len < 3 && !NODES[e.from].terminal && !NODES[e.to].terminal).map((e) => e.id));
  DEAD_END = new Set(LEGAL_EDGES.filter((e) => !WAY_OUT.has(e.id)).map((e) => e.id));
  for (const e of LEGAL_EDGES) {
    let cur = e;
    for (let k = 0; k < 12 && !NODES[cur.to].terminal; k++) {
      const ahead = (OUT.get(cur.to) ?? []).filter((o) => !isUTurn(cur, o));
      if (ahead.length === 0) { DEAD_END.add(e.id); break; }
      if (ahead.length > 1) break;
      cur = ahead[0];
    }
  }

  // ---- Routing (used by spot-snatchers) ----
  const NODE_IDS = Object.keys(NODES);
  ROUTE_DIST = {};
  for (const a of NODE_IDS) {
    ROUTE_DIST[a] = {};
    for (const b of NODE_IDS) ROUTE_DIST[a][b] = a === b ? 0 : Infinity;
  }
  for (const e of LEGAL_EDGES) ROUTE_DIST[e.from][e.to] = Math.min(ROUTE_DIST[e.from][e.to], e.len + 3);
  for (const k of NODE_IDS) {
    const Dk = ROUTE_DIST[k];
    for (const i of NODE_IDS) {
      const Di = ROUTE_DIST[i];
      const ik = Di[k];
      if (ik === Infinity) continue;
      for (const j of NODE_IDS) {
        const d = ik + Dk[j];
        if (d < Di[j]) Di[j] = d;
      }
    }
  }
}
build();
onMapChange(build);

export const outgoing = (node: string) => OUT.get(node) ?? [];
/** Is lane `id` one of the short two-way gaps between two junctions (crossed one direction at a time)? */
export const isGapLane = (id: number) => GAP.has(id);
/** Does lane `id` lead into a dead end (no traffic is put there; through traffic doesn't turn in)? */
export const isDeadEnd = (id: number) => DEAD_END.has(id);
export const incoming = (node: string) => LEGAL_EDGES.filter((e) => e.to === node);

/**
 * Next lane at the end of `edge`. Never breaks one-way rules; U-turns only at
 * dead ends. Like real through traffic, it doesn't turn into a dead-end street
 * if there's anywhere else to go (on a busy level, cars driving in and cars
 * turning round at the end meet nose to nose and lock up), nor back to a
 * junction it's just come from (`been`), round and round a traffic island.
 */
export function nextEdge(edge: GEdge, been: readonly string[] = []): GEdge | null {
  const all = outgoing(edge.to);
  const options = all.filter((e) => !isUTurn(edge, e));
  const through = options.filter((e) => !DEAD_END.has(e.id) && !gapUTurn(edge, e));
  const onward = through.filter((e) => !been.includes(e.to));
  if (onward.length) return pick(onward);
  if (through.length) return pick(through);
  if (options.length) return pick(options);
  return all.length ? all[0] : null;
}

/** Through a gap in a central divider and straight back down the other carriageway (traffic only does that if it must). */
function gapUTurn(edge: GEdge, o: GEdge) {
  if (!GAP.has(o.id)) return false;
  const a = edge.pts[edge.pts.length - 2], b = edge.pts[edge.pts.length - 1];
  const ax = b[0] - a[0], az = b[1] - a[1];
  const after = outgoing(o.to).filter((x) => !isUTurn(o, x));
  return after.length > 0 && after.every((x) => {
    const p = x.pts[0], q = x.pts[1];
    const bx = q[0] - p[0], bz = q[1] - p[1];
    return (ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz) || 1) < -0.7;
  });
}

/** Point on a lane at distance `s`, shifted `lat` metres to the left of the lane direction. */
export function lanePoint(e: GEdge, s: number, lat = 0): { x: number; z: number; tx: number; tz: number } {
  const f = frameAt(e.pts, s);
  return { x: f.x + f.tz * lat, z: f.z - f.tx * lat, tx: f.tx, tz: f.tz };
}

/** Distance along the lane of the point closest to (x, z). */
export const alongLane = (e: GEdge, x: number, z: number) => projectOnPolyline(e.pts, x, z).s;

/** Driving distance from junction `node` to the spot `s` metres along lane `target`. */
export const distToLaneSpot = (node: string, target: GEdge, s: number) => ROUTE_DIST[node][target.from] + s;

/** At the end of `edge`, the next lane that gets fastest to the spot `s` metres along `target`. */
export function edgeToward(edge: GEdge, target: GEdge, s: number): GEdge | null {
  let best: GEdge | null = null;
  let bestCost = Infinity;
  for (const o of outgoing(edge.to)) {
    if (isUTurn(edge, o)) continue;
    const cost = o.id === target.id ? s : o.len + 3 + distToLaneSpot(o.to, target, s);
    if (cost < bestCost) { bestCost = cost; best = o; }
  }
  return best;
}
