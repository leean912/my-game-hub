import * as THREE from 'three';

// Building blocks for Sepang's world: triangles with their own colours (and UVs), gathered by square of ground,
// so what's behind you isn't drawn. Every face says which way it faces out, and is wound to match.

export type V3 = [number, number, number];
export type UV = [number, number];

export class Builder {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private uv: number[] = [];
  private extra: number[] = [];
  private c = new THREE.Color();

  get empty() { return !this.pos.length; }

  private vert(p: V3, nx: number, ny: number, nz: number, t: UV, extra: number[] | undefined) {
    this.pos.push(p[0], p[1], p[2]);
    this.nor.push(nx, ny, nz);
    this.col.push(this.c.r, this.c.g, this.c.b);
    this.uv.push(t[0], t[1]);
    if (extra) this.extra.push(...extra);
  }

  /** A triangle facing towards `out` (or up, if not said). `ex`: extra numbers per corner (for a material's own attribute). */
  tri(a: V3, b: V3, c: V3, color: number, out: V3 = UP, ta: UV = ZERO, tb: UV = ZERO, tc: UV = ZERO, ex?: number[][]) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    this.c.setHex(color);
    if (nx * out[0] + ny * out[1] + nz * out[2] >= 0) {
      this.vert(a, nx, ny, nz, ta, ex?.[0]); this.vert(b, nx, ny, nz, tb, ex?.[1]); this.vert(c, nx, ny, nz, tc, ex?.[2]);
    } else {
      this.vert(a, -nx, -ny, -nz, ta, ex?.[0]); this.vert(c, -nx, -ny, -nz, tc, ex?.[2]); this.vert(b, -nx, -ny, -nz, tb, ex?.[1]);
    }
  }

  /** A four-cornered face, corners in order round it. */
  quad(a: V3, b: V3, c: V3, d: V3, color: number, out: V3 = UP, t?: [UV, UV, UV, UV], ex?: number[][]) {
    this.tri(a, b, c, color, out, t?.[0], t?.[1], t?.[2], ex && [ex[0], ex[1], ex[2]]);
    this.tri(a, c, d, color, out, t?.[0], t?.[2], t?.[3], ex && [ex[0], ex[2], ex[3]]);
  }

  /** A box: centre of its base, size (across, up, along), turned by `yaw` (a road heading). No bottom. */
  box(x: number, y: number, z: number, w: number, h: number, l: number, yaw: number, color: number, top = color) {
    const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const at = (u: number, v: number, up: number): V3 => [x + rx * u + fx * v, y + up, z + rz * u + fz * v];
    const a = w / 2, b = l / 2;
    this.quad(at(-a, -b, h), at(-a, b, h), at(a, b, h), at(a, -b, h), top);
    this.quad(at(a, -b, 0), at(a, b, 0), at(a, b, h), at(a, -b, h), color, [rx, 0, rz]);
    this.quad(at(-a, b, 0), at(-a, -b, 0), at(-a, -b, h), at(-a, b, h), color, [-rx, 0, -rz]);
    this.quad(at(a, b, 0), at(-a, b, 0), at(-a, b, h), at(a, b, h), color, [fx, 0, fz]);
    this.quad(at(-a, -b, 0), at(a, -b, 0), at(a, -b, h), at(-a, -b, h), color, [-fx, 0, -fz]);
  }

  /** A strut from a to b: a thin square tube. */
  beam(a: V3, b: V3, w: number, color: number) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    const d: V3 = [dx / len, dy / len, dz / len];
    // Two directions across it.
    const ref: V3 = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = cross(d, ref), v = cross(d, u);
    const h = w / 2;
    const corner = (p: V3, i: number, j: number): V3 => [p[0] + u[0] * h * i + v[0] * h * j, p[1] + u[1] * h * i + v[1] * h * j, p[2] + u[2] * h * i + v[2] * h * j];
    for (const [i0, j0, i1, j1, n] of [[1, 1, 1, -1, u], [1, -1, -1, -1, [-v[0], -v[1], -v[2]] as V3], [-1, -1, -1, 1, [-u[0], -u[1], -u[2]] as V3], [-1, 1, 1, 1, v]] as [number, number, number, number, V3][]) {
      this.quad(corner(a, i0, j0), corner(a, i1, j1), corner(b, i1, j1), corner(b, i0, j0), color, n);
    }
  }

  /** A flat polygon (corners [x, z]) at height y (a number, or a height for each point), facing up. */
  flat(ring: [number, number][], y: number | ((x: number, z: number) => number), color: number, uvScale = 0, holes: [number, number][][] = []) {
    const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
    const hs = holes.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
    const all = [...contour, ...hs.flat()];
    const h = typeof y === 'number' ? () => y : y;
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, hs)) {
      const p = [all[i], all[j], all[k]].map((v): V3 => [v.x, h(v.x, v.y), v.y]);
      const t = [all[i], all[j], all[k]].map((v): UV => [v.x * uvScale, v.y * uvScale]);
      this.tri(p[0], p[1], p[2], color, UP, t[0], t[1], t[2]);
    }
  }

  geometry(extraName?: string, extraSize = 1) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (extraName) g.setAttribute(extraName, new THREE.Float32BufferAttribute(this.extra, extraSize));
    return g;
  }
}

const UP: V3 = [0, 1, 0];
const ZERO: UV = [0, 0];
const cross = (a: V3, b: V3): V3 => {
  const c: V3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const l = Math.hypot(c[0], c[1], c[2]) || 1;
  return [c[0] / l, c[1] / l, c[2] / l];
};

/** Which way an outline runs: + for one with positive area in (x, z), whose edge p→q faces out towards (dz, -dx). */
export function ringArea(ring: [number, number][]) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length];
    a += x0 * z1 - x1 * z0;
  }
  return a / 2;
}

/** The sides of an outline from y0 to y1, facing out. UVs: metres round it / `uvW`, up 0..`vTop`. */
export function sides(b: Builder, ring: [number, number][], y0: number, y1: number, color: number, uvW = 0, vTop = 1) {
  const sign = ringArea(ring) >= 0 ? 1 : -1;
  let along = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % ring.length];
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.05) continue;
    const out: V3 = [((z1 - z0) / len) * sign, 0, (-(x1 - x0) / len) * sign];
    // (Text reads left to right from outside: facing a side, its outline runs to your left.)
    const u0 = uvW ? (-sign * along) / uvW : 0, u1 = uvW ? (-sign * (along + len)) / uvW : 0;
    b.quad([x0, y0, z0], [x1, y0, z1], [x1, y1, z1], [x0, y1, z0], color, out, [[u0, 0], [u1, 0], [u1, vTop], [u0, vTop]]);
    along += len;
  }
}

/** Builders by square of ground (and one mesh each), so only what's in view is drawn. */
export class Chunks {
  private map = new Map<string, Builder>();
  private size: number;

  constructor(size = 200) { this.size = size; }

  at(x: number, z: number) {
    const key = `${Math.floor(x / this.size)},${Math.floor(z / this.size)}`;
    let b = this.map.get(key);
    if (!b) this.map.set(key, (b = new Builder()));
    return b;
  }

  /** One mesh per square, all with this material. */
  build(group: THREE.Group, material: THREE.Material, opts: { cast?: boolean; receive?: boolean; extra?: [string, number]; order?: number } = {}) {
    for (const b of this.map.values()) {
      if (b.empty) continue;
      const mesh = new THREE.Mesh(b.geometry(opts.extra?.[0], opts.extra?.[1]), material);
      mesh.castShadow = !!opts.cast;
      mesh.receiveShadow = opts.receive !== false;
      mesh.renderOrder = opts.order ?? 0;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
  }
}
