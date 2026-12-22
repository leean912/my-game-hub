// Pure-pursuit path following over a polyline. The follower projects the car
// onto the path, then aims at a point `lookahead` metres further along.

export interface Pt { x: number; z: number }

export interface TrackResult {
  tx: number;
  tz: number;
  /** Distance left to the end of the path. */
  remaining: number;
}

export interface ProbeResult {
  /** Distance along the path from the follower to the point's projection. */
  along: number;
  /** Sideways distance from the path line. */
  lat: number;
  /** Path direction at that spot. */
  dx: number;
  dz: number;
}

export class PathFollower {
  pts: Pt[] = [];
  /** Edge id each point belongs to (-1 for hand-made manoeuvre paths). */
  tags: number[] = [];
  seg = 0;

  clear() {
    this.pts = [];
    this.tags = [];
    this.seg = 0;
  }

  push(x: number, z: number, tag = -1) {
    const last = this.pts[this.pts.length - 1];
    if (last && Math.hypot(last.x - x, last.z - z) < 0.05) return;
    this.pts.push({ x, z });
    this.tags.push(tag);
  }

  pop() {
    this.pts.pop();
    this.tags.pop();
  }

  get length() { return this.pts.length; }
  get last(): Pt | undefined { return this.pts[this.pts.length - 1]; }
  get lastTag() { return this.tags[this.tags.length - 1] ?? -1; }
  get currentTag() { return this.tags[Math.min(this.seg + 1, this.tags.length - 1)] ?? -1; }

  /** Drop points that are already behind the follower. */
  compact() {
    if (this.seg > 6) {
      const n = this.seg - 1;
      this.pts.splice(0, n);
      this.tags.splice(0, n);
      this.seg -= n;
    }
  }

  /**
   * Where is point (ox, oz) relative to the road ahead of a follower at (px, pz)?
   * Returns the distance along the path to it and how far it is from the path
   * line, using the path segment it is closest to. Null if it's behind us or
   * more than `maxAhead` metres down the path.
   */
  probe(px: number, pz: number, ox: number, oz: number, maxAhead: number): ProbeResult | null {
    const P = this.pts;
    if (P.length < 2) return null;
    const i0 = Math.min(this.seg, P.length - 2);
    const a = P[i0], b = P[i0 + 1];
    const abx = b.x - a.x, abz = b.z - a.z;
    const t0 = Math.max(0, Math.min(1, ((px - a.x) * abx + (pz - a.z) * abz) / (abx * abx + abz * abz || 1e-6)));
    let sx = a.x + abx * t0, sz = a.z + abz * t0;
    let s0 = 0;
    let best: ProbeResult | null = null;
    const n = P.length;
    // Walk the segments ahead; the extra iteration extends the final segment a
    // few metres so a queue just past the end of the path still counts.
    for (let i = i0; i <= n - 1 && s0 < maxAhead; i++) {
      let ex: number, ez: number;
      if (i < n - 1) { ex = P[i + 1].x; ez = P[i + 1].z; }
      else {
        const p = P[n - 2], q = P[n - 1];
        const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
        ex = q.x + ((q.x - p.x) / l) * 6;
        ez = q.z + ((q.z - p.z) / l) * 6;
      }
      const len = Math.hypot(ex - sx, ez - sz);
      if (len < 1e-4) { sx = ex; sz = ez; continue; }
      const ux = (ex - sx) / len, uz = (ez - sz) / len;
      const t = (ox - sx) * ux + (oz - sz) * uz;
      if (!(i === i0 && t <= 0)) {
        const tc = Math.max(0, Math.min(len, t));
        const lat = Math.hypot(ox - (sx + ux * tc), oz - (sz + uz * tc));
        const along = s0 + tc;
        if (along <= maxAhead && (!best || lat < best.lat)) best = { along, lat, dx: ux, dz: uz };
      }
      s0 += len;
      sx = ex;
      sz = ez;
    }
    return best;
  }

  /**
   * The point to steer for from (px, pz), `lookahead` metres up the path, into `out`: as track, but without
   * adding up what's left of the path (for looking ahead in small steps). False at the end of the path.
   * For someone heading `h` who can turn in a circle of radius `r`: if that point's off to the side or behind (a
   * corner they cut, or shot past), they leave that bit of the path and pick it up again further on, where they
   * can just carry on to it, or else at the first spot outside their turning circle. (Or they'd go round and round.)
   */
  aim(px: number, pz: number, lookahead: number, out: Pt, h = 0, r = 0): boolean {
    const P = this.pts, n = P.length;
    if (n < 2) return false;
    let i = Math.min(this.seg, n - 2), t = 0, dx = 0, dz = 0;
    for (;; i++) {
      const a = P[i], b = P[i + 1];
      dx = b.x - a.x;
      dz = b.z - a.z;
      t = ((px - a.x) * dx + (pz - a.z) * dz) / (dx * dx + dz * dz || 1e-6);
      if (t < 1 || i >= n - 2) break;
    }
    this.seg = i;
    t = Math.max(0, Math.min(1, t));
    let len = Math.sqrt(dx * dx + dz * dz), left = len * (1 - t);
    if (i === n - 2 && left < 0.5) return false;
    let rem = lookahead;
    while (rem > left && i < n - 2) {
      rem -= left;
      i++;
      dx = P[i + 1].x - P[i].x;
      dz = P[i + 1].z - P[i].z;
      left = len = Math.sqrt(dx * dx + dz * dz);
    }
    const f = 1 - Math.max(0, left - rem) / (len || 1e-6);
    out.x = P[i].x + dx * f;
    out.z = P[i].z + dz * f;
    if (r > 0) this.pickUp(px, pz, out, h, r, i, len * f);
    return true;
  }

  /** (See aim: `out` is `along` metres into segment `i`.) */
  private pickUp(px: number, pz: number, out: Pt, h: number, r: number, i: number, along: number) {
    const P = this.pts, n = P.length, fx = Math.sin(h), fz = Math.cos(h);
    let x = out.x, z = out.z, first = -1;
    for (let k = 0; k <= 24; k++) {
      const rx = x - px, rz = z - pz, fwd = rx * fx + rz * fz, side = Math.abs(rx * fz - rz * fx);
      const ahead = fwd > side * 0.39; // (less than 1.2 rad off)
      if (k === 0 && ahead) return;
      if (rx * rx + rz * rz >= 2 * r * side && (ahead || first < 0)) {
        first = i;
        out.x = x;
        out.z = z;
        if (ahead) break;
      }
      // On up the path, half a metre at a time.
      along += 0.5;
      let len = 0;
      while (along > (len = Math.hypot(P[i + 1].x - P[i].x, P[i + 1].z - P[i].z))) {
        if (i >= n - 2) { k = 99; break; }
        along -= len;
        i++;
      }
      const f = Math.min(1, along / (len || 1e-6));
      x = P[i].x + (P[i + 1].x - P[i].x) * f;
      z = P[i].z + (P[i + 1].z - P[i].z) * f;
    }
    if (first >= 0) this.seg = first;
  }

  track(px: number, pz: number, lookahead: number): TrackResult {
    const P = this.pts;
    if (P.length === 0) return { tx: px, tz: pz, remaining: 0 };
    if (P.length === 1) return { tx: P[0].x, tz: P[0].z, remaining: Math.hypot(P[0].x - px, P[0].z - pz) };

    // Advance past finished segments.
    while (this.seg < P.length - 2) {
      const a = P[this.seg], b = P[this.seg + 1];
      const abx = b.x - a.x, abz = b.z - a.z;
      const t = ((px - a.x) * abx + (pz - a.z) * abz) / (abx * abx + abz * abz || 1e-6);
      if (t >= 1) this.seg++;
      else break;
    }
    const a = P[this.seg], b = P[this.seg + 1];
    const abx = b.x - a.x, abz = b.z - a.z;
    let t = ((px - a.x) * abx + (pz - a.z) * abz) / (abx * abx + abz * abz || 1e-6);
    t = Math.max(0, Math.min(1, t));
    const projX = a.x + abx * t, projZ = a.z + abz * t;

    let remaining = Math.hypot(b.x - projX, b.z - projZ);
    for (let i = this.seg + 1; i < P.length - 1; i++) {
      remaining += Math.hypot(P[i + 1].x - P[i].x, P[i + 1].z - P[i].z);
    }
    // If we're past the very end, measure straight to it.
    if (this.seg === P.length - 2 && t >= 1) remaining = Math.hypot(b.x - px, b.z - pz);

    let rem = lookahead;
    let cx = projX, cz = projZ, i = this.seg;
    for (;;) {
      const n = P[i + 1];
      const d = Math.hypot(n.x - cx, n.z - cz);
      if (rem <= d || i >= P.length - 2) {
        if (d < 1e-6) return { tx: n.x, tz: n.z, remaining };
        const f = Math.min(1, rem / d);
        return { tx: cx + (n.x - cx) * f, tz: cz + (n.z - cz) * f, remaining };
      }
      rem -= d;
      cx = n.x; cz = n.z; i++;
    }
  }
}
