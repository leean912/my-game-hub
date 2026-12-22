import * as THREE from 'three';

// A little kit for building low-poly things out of solid parts (limbs, balls, boxes, bevelled
// slabs cut to a side profile, tyres), flat shaded and coloured per triangle like the Polyfork
// models. What comes out is one geometry with the vehicle attributes (see vehicleGeo.ts), so it's
// drawn with a VehicleMaterial: people, your superbike, the things at the road works.

export type V = readonly [number, number, number];

/** How a part shines (vehicleGeo.ts's `paint` attribute). */
export const MATT = 0, PAINT = 1, GLASS = 3, SHINY = 4;

const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), N = new THREE.Vector3(), M = new THREE.Vector3();
const Q = new THREE.Quaternion(), E = new THREE.Euler(), UP = new THREE.Vector3(0, 1, 0);

export class Sculpt {
  private pos: number[] = [];
  private col: number[] = [];
  private fin: number[] = [];
  private lmp: number[] = [];
  private c = new THREE.Color();
  /** Which lamp the next parts are (0 none, 1 head, 2 tail, 4 / 5 indicators: see vehicleGeo.ts). */
  lamp = 0;

  /** One triangle (counter-clockwise seen from outside). */
  tri(a: V | THREE.Vector3, b: V | THREE.Vector3, c: V | THREE.Vector3, color: number, finish = MATT) {
    this.c.setHex(color);
    for (const p of [a, b, c]) {
      if (p instanceof THREE.Vector3) this.pos.push(p.x, p.y, p.z);
      else this.pos.push(p[0], p[1], p[2]);
      this.col.push(this.c.r, this.c.g, this.c.b);
      this.fin.push(finish);
      this.lmp.push(this.lamp);
    }
    return this;
  }

  quad(a: V, b: V, c: V, d: V, color: number, finish = MATT) {
    return this.tri(a, b, c, color, finish).tri(a, c, d, color, finish);
  }

  /** A triangle of a rounded part: turned to face away from `mid`. */
  private out(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, mid: THREE.Vector3, color: number, finish: number) {
    N.subVectors(b, a).cross(M.subVectors(c, a));
    M.copy(a).add(b).add(c).divideScalar(3).sub(mid);
    if (N.dot(M) >= 0) this.tri(a, b, c, color, finish);
    else this.tri(a, c, b, color, finish);
  }

  /** A tapered limb from a to b, with rounded-off ends. */
  limb(a: V, b: V, ra: number, rb: number, color: number, finish = MATT, sides = 7) {
    A.set(...a);
    B.set(...b);
    const dir = new THREE.Vector3().subVectors(B, A).normalize();
    const mid = new THREE.Vector3().addVectors(A, B).multiplyScalar(0.5);
    Q.setFromUnitVectors(UP, dir);
    const ring = (p: THREE.Vector3, r: number, lift: number) => Array.from({ length: sides }, (_, i) => {
      const t = (i / sides) * Math.PI * 2;
      return new THREE.Vector3(Math.cos(t) * r, lift, Math.sin(t) * r).applyQuaternion(Q).add(p);
    });
    const tipA = A.clone().addScaledVector(dir, -ra * 0.75), tipB = B.clone().addScaledVector(dir, rb * 0.75);
    const rings = [ring(A, ra * 0.62, -ra * 0.5), ring(A, ra, 0), ring(B, rb, 0), ring(B, rb * 0.62, rb * 0.5)];
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      this.out(tipA, rings[0][i], rings[0][j], mid, color, finish);
      for (let k = 0; k < 3; k++) {
        this.out(rings[k][i], rings[k + 1][i], rings[k + 1][j], mid, color, finish);
        this.out(rings[k][i], rings[k + 1][j], rings[k][j], mid, color, finish);
      }
      this.out(tipB, rings[3][i], rings[3][j], mid, color, finish);
    }
    return this;
  }

  /** An egg: a faceted ball squashed to these radii. */
  ball(at: V, r: V, color: number, finish = MATT, detail = 1, rx = 0) {
    const g = new THREE.IcosahedronGeometry(1, detail);
    g.scale(r[0], r[1], r[2]);
    if (rx) g.rotateX(rx);
    g.translate(at[0], at[1], at[2]);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i += 3) this.tri(A.fromBufferAttribute(p, i), B.fromBufferAttribute(p, i + 1), C.fromBufferAttribute(p, i + 2), color, finish);
    g.dispose();
    return this;
  }

  /** A box (size, centre, turned rx about its own middle, then ry, rz). */
  box(size: V, at: V, color: number, finish = MATT, rx = 0, ry = 0, rz = 0) {
    const g = new THREE.BoxGeometry(size[0], size[1], size[2]).toNonIndexed();
    g.applyQuaternion(Q.setFromEuler(E.set(rx, ry, rz))).translate(at[0], at[1], at[2]);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i += 3) this.tri(A.fromBufferAttribute(p, i), B.fromBufferAttribute(p, i + 1), C.fromBufferAttribute(p, i + 2), color, finish);
    g.dispose();
    return this;
  }

  /**
   * A solid with elliptical cross-sections, bottom to top: each [x, y, z, half width, half depth]. `color` can
   * depend on where round it is: a function of the direction faced (x, z: +z is the front) and which band.
   */
  loft(rings: readonly (readonly [number, number, number, number, number])[], color: number | ((nx: number, nz: number, band: number) => number), finish = MATT, sides = 10) {
    const colorAt = (i: number, k: number) => {
      if (typeof color === 'number') return color;
      const t = ((i + 1) / sides) * Math.PI * 2;
      return color(Math.cos(t), Math.sin(t), k);
    };
    const pts = rings.map(([x, y, z, rx, rz]) => Array.from({ length: sides }, (_, i) => {
      const t = ((i + 0.5) / sides) * Math.PI * 2;
      return new THREE.Vector3(x + Math.cos(t) * rx, y, z + Math.sin(t) * rz);
    }));
    const mids = rings.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    for (let k = 0; k + 1 < rings.length; k++) {
      const mid = mids[k].clone().add(mids[k + 1]).multiplyScalar(0.5);
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        this.out(pts[k][i], pts[k + 1][i], pts[k + 1][j], mid, colorAt(i, k), finish);
        this.out(pts[k][i], pts[k + 1][j], pts[k][j], mid, colorAt(i, k), finish);
      }
    }
    const mid = mids[0].clone().add(mids[mids.length - 1]).multiplyScalar(0.5);
    for (const k of [0, rings.length - 1]) for (let i = 0; i < sides; i++) this.out(mids[k], pts[k][i], pts[k][(i + 1) % sides], mid, colorAt(i, Math.min(k, rings.length - 2)), finish);
    return this;
  }

  /**
   * A slab cut to a side profile ([z, y] points, either way round), `half` wide each side of x, its edges
   * bevelled by `bevel`. `narrow`: how much of the width is left at a point (0..1), for tapering noses and tails.
   */
  slab(profile: readonly (readonly [number, number])[], half: number, color: number, finish = MATT, bevel = 0.02, x = 0, narrow: (z: number, y: number) => number = () => 1) {
    let pts = profile.map(([z, y]) => new THREE.Vector2(z, y));
    if (THREE.ShapeUtils.area(pts) < 0) pts = pts.reverse();
    const n = pts.length;
    // The face, moved in from the outline by the bevel (along each corner's bisector).
    const inner = pts.map((p, i) => {
      const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
      const e1 = new THREE.Vector2().subVectors(p, a).normalize(), e2 = new THREE.Vector2().subVectors(b, p).normalize();
      const n1 = new THREE.Vector2(-e1.y, e1.x), n2 = new THREE.Vector2(-e2.y, e2.x);
      const m = n1.clone().add(n2).normalize();
      return p.clone().addScaledVector(m, Math.min(2.2 * bevel, bevel / Math.max(0.35, m.dot(n1))));
    });
    const faces = THREE.ShapeUtils.triangulateShape(inner, []);
    const at = (p: THREE.Vector2, side: number, w: number): V => [x + side * w * narrow(p.x, p.y), p.y, p.x];
    for (const side of [1, -1]) {
      for (const [a, b, c] of faces) {
        // (Counter-clockwise in z-y is clockwise seen from +X.)
        const [p, q, r] = [at(inner[a], side, half), at(inner[b], side, half), at(inner[c], side, half)];
        if (side > 0) this.tri(p, r, q, color, finish);
        else this.tri(p, q, r, color, finish);
      }
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a = at(pts[i], side, half - bevel), b = at(pts[j], side, half - bevel), c = at(inner[j], side, half), d = at(inner[i], side, half);
        if (side > 0) this.quad(a, d, c, b, color, finish);
        else this.quad(a, b, c, d, color, finish);
      }
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.quad(at(pts[i], -1, half - bevel), at(pts[i], 1, half - bevel), at(pts[j], 1, half - bevel), at(pts[j], -1, half - bevel), color, finish);
    }
    return this;
  }

  /** A ring around the X axis at `at` (a tyre, a rim, a brake disc), from its cross-section: [x, radius] points, in order around it. */
  ring(at: V, section: readonly (readonly [number, number])[], color: number, finish = MATT, segs = 20) {
    const n = section.length;
    const p = (k: number, i: number): THREE.Vector3 => {
      const t = (i / segs) * Math.PI * 2, [x, r] = section[k % n];
      return new THREE.Vector3(at[0] + x, at[1] + Math.cos(t) * r, at[2] + Math.sin(t) * r);
    };
    const cxs = section.reduce((s, q) => s + q[0], 0) / n, crs = section.reduce((s, q) => s + q[1], 0) / n;
    for (let i = 0; i < segs; i++) {
      const t = ((i + 0.5) / segs) * Math.PI * 2;
      const mid = new THREE.Vector3(at[0] + cxs, at[1] + Math.cos(t) * crs, at[2] + Math.sin(t) * crs);
      for (let k = 0; k < n; k++) {
        this.out(p(k, i), p(k + 1, i), p(k + 1, i + 1), mid, color, finish);
        this.out(p(k, i), p(k + 1, i + 1), p(k, i + 1), mid, color, finish);
      }
    }
    return this;
  }

  /** Everything so far as one geometry (with the vehicle attributes). */
  build(): THREE.BufferGeometry {
    const n = this.pos.length / 3;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.computeVertexNormals();
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('paint', new THREE.Float32BufferAttribute(this.fin, 1));
    g.setAttribute('lamp', new THREE.Float32BufferAttribute(this.lmp, 1));
    g.setAttribute('hub', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
    return g;
  }
}
