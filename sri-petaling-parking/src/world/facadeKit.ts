import * as THREE from 'three';
import { frontTextures, windowTextures, type UvRect } from './facadeArt.ts';
import type { V2 } from './mapData.ts';
import { SKY_AT, type Sky } from './sky.ts';
import { LAYERS, shade, stuff, surfaceMaterial } from './surface.ts';

// A reusable kit for Malaysian shoplot walls: a triangle collector that knows about
// facade coordinates (along the wall, up, out from the wall), and the pictures of windows
// and shop fronts from facadeArt.ts, each with its own night-time glow. Everything built
// with it ends up in a few merged meshes (one per material per district), so hundreds of
// different fronts cost only a handful of draw calls.

export type P3 = [number, number, number];
type UV = [number, number];

/** A wall seen from the street: `s` runs along it to the viewer's right, `y` up, `d` out. */
export class Frame {
  readonly len: number;
  readonly ox: number;
  readonly oz: number;
  private x0: number;
  private z0: number;
  private rx: number;
  private rz: number;

  /** `mx, mz`: the middle of the wall; `ox, oz`: unit normal out of it; `len`: its width. */
  constructor(mx: number, mz: number, ox: number, oz: number, len: number) {
    this.len = len;
    this.ox = ox;
    this.oz = oz;
    this.rx = oz;
    this.rz = -ox;
    this.x0 = mx - this.rx * (len / 2);
    this.z0 = mz - this.rz * (len / 2);
  }

  p(s: number, y: number, d: number): P3 {
    return [this.x0 + this.rx * s + this.ox * d, y, this.z0 + this.rz * s + this.oz * d];
  }

  /** The part of this wall from `s0` to `s1`, as a wall of its own (`d` further out). */
  sub(s0: number, s1: number, d = 0) {
    const [x, , z] = this.p((s0 + s1) / 2, 0, d);
    return new Frame(x, z, this.ox, this.oz, s1 - s0);
  }

  /** Heading (rotation about y) of a box laid along the wall. */
  get yaw() {
    return Math.atan2(this.ox, this.oz);
  }
}

/** Collects triangles (with a colour and texture coordinates each) into one mesh. */
export class Mesher {
  private n = 0;
  private cap = 0;
  private pos = new Float32Array(0);
  private nor = new Int8Array(0);
  private col = new Uint16Array(0);
  private uv = new Float32Array(0);
  private static c = new THREE.Color();
  /** Colours already worked out: linear red, green, blue and the pattern's number, 0..65535. */
  private static inks = new Map<string, [number, number, number, number]>();

  get empty() {
    return this.n === 0;
  }

  get triangles() {
    return this.n / 3;
  }

  private grow() {
    const cap = this.cap ? this.cap * 2 : 1536;
    const more = <T extends Float32Array | Int8Array | Uint16Array>(a: T, k: number): T => { const b = new (a.constructor as new (n: number) => T)(cap * k); b.set(a as never); return b; };
    this.pos = more(this.pos, 3);
    this.nor = more(this.nor, 4);
    this.col = more(this.col, 4);
    this.uv = more(this.uv, 2);
    this.cap = cap;
  }

  private static ink(color: string) {
    let c = Mesher.inks.get(color);
    if (!c) {
      const [layer, hex] = stuff(color);
      const { r, g, b } = Mesher.c.set(hex);
      Mesher.inks.set(color, (c = [Math.round(r * 65535), Math.round(g * 65535), Math.round(b * 65535), layer]));
    }
    return c;
  }

  private put(p: P3, nx: number, ny: number, nz: number, c: [number, number, number, number], age: number, u: number, v: number) {
    if (this.n === this.cap) this.grow();
    const i = this.n++;
    this.pos[i * 3] = p[0]; this.pos[i * 3 + 1] = p[1]; this.pos[i * 3 + 2] = p[2];
    this.nor[i * 4] = Math.round(nx * 127); this.nor[i * 4 + 1] = Math.round(ny * 127); this.nor[i * 4 + 2] = Math.round(nz * 127);
    this.col[i * 4] = c[0]; this.col[i * 4 + 1] = c[1]; this.col[i * 4 + 2] = c[2];
    this.col[i * 4 + 3] = Math.round(((c[3] + 0.02 + 0.94 * age) / LAYERS) * 65535);
    this.uv[i * 2] = u; this.uv[i * 2 + 1] = v;
  }

  /**
   * One triangle, anticlockwise as seen from the side it faces. Without texture
   * coordinates its pattern is laid in metres; `ages`: how stained each corner is.
   */
  tri(a: P3, b: P3, c: P3, color: string, ua?: UV, ub?: UV, uc?: UV, ages?: [number, number, number]) {
    const ink = Mesher.ink(color);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    let A = ua, B = ub, C = uc;
    if (!A || !B || !C) {
      // along the wall and up it; on level ground, east and south
      const h = Math.hypot(nx, nz);
      if (h < 0.2) { A = [a[0], a[2]]; B = [b[0], b[2]]; C = [c[0], c[2]]; } else {
        const tx = nz / h, tz = -nx / h;
        const bx = ny * tz, by = nz * tx - nx * tz, bz = -ny * tx;
        const at = (p: P3): UV => [p[0] * tx + p[2] * tz, p[0] * bx + p[1] * by + p[2] * bz];
        A = at(a); B = at(b); C = at(c);
      }
    }
    this.put(a, nx, ny, nz, ink, ages ? ages[0] : 0, A[0], A[1]);
    this.put(b, nx, ny, nz, ink, ages ? ages[1] : 0, B[0], B[1]);
    this.put(c, nx, ny, nz, ink, ages ? ages[2] : 0, C[0], C[1]);
  }

  /** a bottom-left, b bottom-right, c top-right, d top-left, as seen from the front. `low`, `high`: how stained it is at the bottom and the top. */
  quad(a: P3, b: P3, c: P3, d: P3, color: string, uv?: UvRect, low = 0, high = 0) {
    if (!uv) {
      if (low || high) {
        this.tri(a, b, c, color, undefined, undefined, undefined, [low, low, high]);
        this.tri(a, c, d, color, undefined, undefined, undefined, [low, high, high]);
        return;
      }
      this.tri(a, b, c, color);
      this.tri(a, c, d, color);
      return;
    }
    const [u0, v0, u1, v1] = uv;
    this.tri(a, b, c, color, [u0, v0], [u1, v0], [u1, v1]);
    this.tri(a, c, d, color, [u0, v0], [u1, v1], [u0, v1]);
  }

  /** A picture on the wall, tinted from `low` at its foot to `high` at its top (how much daylight reaches it). */
  picture(F: Frame, s0: number, s1: number, y0: number, y1: number, d: number, [u0, v0, u1, v1]: UvRect, low = '#ffffff', high = low) {
    const a = F.p(s0, y0, d), b = F.p(s1, y0, d), c = F.p(s1, y1, d), e = F.p(s0, y1, d), L = Mesher.ink(low), H = Mesher.ink(high);
    this.put(a, F.ox, 0, F.oz, L, 0, u0, v0); this.put(b, F.ox, 0, F.oz, L, 0, u1, v0); this.put(c, F.ox, 0, F.oz, H, 0, u1, v1);
    this.put(a, F.ox, 0, F.oz, L, 0, u0, v0); this.put(c, F.ox, 0, F.oz, H, 0, u1, v1); this.put(e, F.ox, 0, F.oz, H, 0, u0, v1);
  }

  /** Level ground (or, from below, a ceiling) in front of the wall from depth d0 to d1, its pattern in line with the wall. */
  floor(F: Frame, s0: number, s1: number, d0: number, d1: number, y: number, color: string, under = false) {
    const a = F.p(s0, y, d1), b = F.p(s1, y, d1), c = F.p(s1, y, d0), e = F.p(s0, y, d0);
    if (under) { this.tri(e, c, b, color, [s0, d0], [s1, d0], [s1, d1]); this.tri(e, b, a, color, [s0, d0], [s1, d1], [s0, d1]); }
    else { this.tri(a, b, c, color, [s0, d1], [s1, d1], [s1, d0]); this.tri(a, c, e, color, [s0, d1], [s1, d0], [s0, d0]); }
  }

  /**
   * An upright slab across the wall, `s0` to `s1` thick: a convex outline in (d, y), either way
   * round. For the fins between shop lots, slanted balcony walls, the ends of roofs.
   */
  fin(F: Frame, s0: number, s1: number, outline: UV[], color: string, age: (y: number) => number = () => 0) {
    let area = 0;
    for (let i = 0; i < outline.length; i++) { const p = outline[i], q = outline[(i + 1) % outline.length]; area += p[0] * q[1] - q[0] * p[1]; }
    const O = area > 0 ? outline : outline.slice().reverse(); // anticlockwise with d to the right: that's how it looks from the left end
    const at = (s: number, [d, y]: UV) => F.p(s, y, d);
    for (let i = 1; i + 1 < O.length; i++) {
      const a = O[0], b = O[i], c = O[i + 1];
      this.tri(at(s0, a), at(s0, b), at(s0, c), color, undefined, undefined, undefined, [age(a[1]), age(b[1]), age(c[1])]);
      this.tri(at(s1, a), at(s1, c), at(s1, b), color, undefined, undefined, undefined, [age(a[1]), age(c[1]), age(b[1])]);
    }
    for (let i = 0; i < O.length; i++) {
      const a = O[i], b = O[(i + 1) % O.length];
      if (Math.abs(a[1] - b[1]) < 0.001 && b[0] > a[0]) continue; // the underside
      this.tri(at(s0, a), at(s1, a), at(s1, b), color, undefined, undefined, undefined, [age(a[1]), age(a[1]), age(b[1])]);
      this.tri(at(s0, a), at(s1, b), at(s0, b), color, undefined, undefined, undefined, [age(a[1]), age(b[1]), age(b[1])]);
    }
  }

  /** A flat rectangle on the wall, `d` out from it. */
  rect(F: Frame, s0: number, s1: number, y0: number, y1: number, d: number, color: string, uv?: UvRect) {
    this.quad(F.p(s0, y0, d), F.p(s1, y0, d), F.p(s1, y1, d), F.p(s0, y1, d), color, uv);
  }

  /** A rectangle of wall that has stood in the rain: dark runs from its top, splashes at its foot if it stands on the ground. */
  worn(F: Frame, s0: number, s1: number, y0: number, y1: number, d: number, color: string, top: number, reach = 2.4) {
    const h = y1 - y0, cut = h > reach * 1.25 && top > 0 ? y1 - reach : y0;
    const strip = (a: number, b: number, low: number, high: number) => this.quad(F.p(s0, a, d), F.p(s1, a, d), F.p(s1, b, d), F.p(s0, b, d), color, undefined, low, high);
    if (cut > y0) {
      if (y0 < 0.3 && cut > 1.2) { strip(y0, 1.1, 0.42, 0); strip(1.1, cut, 0, 0); } else strip(y0, cut, 0, 0);
    }
    strip(cut, y1, cut > y0 ? 0 : top * 0.25, top);
  }

  /** A box standing out from the wall, from depth d0 to d1 (no back face). `top`: how stained its upper edge is. */
  box(F: Frame, s0: number, s1: number, y0: number, y1: number, d0: number, d1: number, color: string, top = 0) {
    const low = y1 - y0 > 2 ? 0 : top * 0.4;
    this.quad(F.p(s0, y0, d1), F.p(s1, y0, d1), F.p(s1, y1, d1), F.p(s0, y1, d1), color, undefined, low, top);
    this.quad(F.p(s0, y0, d0), F.p(s0, y0, d1), F.p(s0, y1, d1), F.p(s0, y1, d0), color, undefined, low, top);
    this.quad(F.p(s1, y0, d1), F.p(s1, y0, d0), F.p(s1, y1, d0), F.p(s1, y1, d1), color, undefined, low, top);
    this.quad(F.p(s0, y1, d1), F.p(s1, y1, d1), F.p(s1, y1, d0), F.p(s0, y1, d0), color, undefined, top * 0.8, top * 0.8);
    this.quad(F.p(s0, y0, d0), F.p(s1, y0, d0), F.p(s1, y0, d1), F.p(s0, y0, d1), color);
  }

  /** Just the front, the top and the underside of such a box, for long thin ones whose ends nobody sees. */
  ledge(F: Frame, s0: number, s1: number, y0: number, y1: number, d0: number, d1: number, color: string, top = 0) {
    this.quad(F.p(s0, y0, d1), F.p(s1, y0, d1), F.p(s1, y1, d1), F.p(s0, y1, d1), color, undefined, top * 0.5, top);
    this.quad(F.p(s0, y1, d1), F.p(s1, y1, d1), F.p(s1, y1, d0), F.p(s0, y1, d0), color, undefined, top, top);
    this.quad(F.p(s0, y0, d0), F.p(s1, y0, d0), F.p(s1, y0, d1), F.p(s0, y0, d1), color);
  }

  /** A sloping strip: its lower edge at (ya, da), its upper edge at (yb, db). */
  slope(F: Frame, s0: number, s1: number, ya: number, da: number, yb: number, db: number, color: string) {
    this.quad(F.p(s0, ya, da), F.p(s1, ya, da), F.p(s1, yb, db), F.p(s0, yb, db), color);
  }

  /** A sloping roof strip of tiles, its lip a little proud, its two triangular ends closed back to the wall. */
  tiles(F: Frame, s0: number, s1: number, ya: number, da: number, yb: number, db: number, color: string) {
    const t = `tile${color.slice(color.indexOf('#'))}`, dark = shade(color, 0.7);
    this.slope(F, s0, s1, ya - 0.05, da, ya + 0.03, da + 0.02, shade(color, 0.55));
    this.slope(F, s0, s1, ya + 0.03, da + 0.02, yb, db, t);
    this.tri(F.p(s0, ya, db), F.p(s0, ya, da), F.p(s0, yb, db), dark);
    this.tri(F.p(s1, ya, da), F.p(s1, ya, db), F.p(s1, yb, db), dark);
    this.quad(F.p(s0, ya - 0.05, db), F.p(s1, ya - 0.05, db), F.p(s1, ya - 0.05, da), F.p(s0, ya - 0.05, da), '#cbc4b8'); // soffit
  }

  /** A convex outline on the wall (s, y points, anticlockwise), textured across its bounding box. */
  poly(F: Frame, pts: UV[], d: number, color: string, uv?: UvRect) {
    let s0 = Infinity, s1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    if (uv) for (const [s, y] of pts) {
      s0 = Math.min(s0, s); s1 = Math.max(s1, s);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const map = ([s, y]: UV): UV | undefined => (uv
      ? [uv[0] + ((s - s0) / (s1 - s0 || 1)) * (uv[2] - uv[0]), uv[1] + ((y - y0) / (y1 - y0 || 1)) * (uv[3] - uv[1])]
      : undefined);
    for (let i = 1; i + 1 < pts.length; i++) {
      const a = pts[0], b = pts[i], c = pts[i + 1];
      this.tri(F.p(a[0], a[1], d), F.p(b[0], b[1], d), F.p(c[0], c[1], d), color, map(a), map(b), map(c));
    }
  }

  /** The strip between two outlines with the same number of points (a frame round an arch); `inner` may lie at another depth (a reveal). */
  ring(F: Frame, outer: UV[], inner: UV[], d: number, color: string, d1 = d) {
    for (let i = 0; i + 1 < outer.length; i++) {
      this.quad(F.p(outer[i][0], outer[i][1], d), F.p(outer[i + 1][0], outer[i + 1][1], d), F.p(inner[i + 1][0], inner[i + 1][1], d1), F.p(inner[i][0], inner[i][1], d1), color);
    }
  }

  /** A block anywhere (not tied to a wall): centre, size, turned by `yaw`. */
  block(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, color: string, yaw = 0, top = 0) {
    const F = new Frame(cx + Math.sin(yaw) * (sz / 2), cz + Math.cos(yaw) * (sz / 2), Math.sin(yaw), Math.cos(yaw), sx);
    this.box(F, 0, sx, cy - sy / 2, cy + sy / 2, -sz, 0, color, top);
    this.quad(F.p(sx, cy - sy / 2, -sz), F.p(0, cy - sy / 2, -sz), F.p(0, cy + sy / 2, -sz), F.p(sx, cy + sy / 2, -sz), color);
  }

  /** A flat polygon (x, z points) at height y, facing up, or down if `under`. */
  slab(pts: V2[], y: number, color: string, under = false) {
    const tris = THREE.ShapeUtils.triangulateShape(pts.map(([x, z]) => new THREE.Vector2(x, z)), []);
    for (const [a, b, c] of tris) {
      const A = pts[a], B = pts[b], C = pts[c];
      const up = (B[1] - A[1]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[1] - A[1]) > 0;
      const [q, r] = up !== under ? [B, C] : [C, B];
      this.tri([A[0], y, A[1]], [q[0], y, q[1]], [r[0], y, r[1]], color);
    }
  }

  /** Level ground: a polygon with holes, each ring a flat list of x, z, x, z... `turn`: which way its pattern lies (radians). */
  ground(rings: number[][], y: number, color: string, turn = 0) {
    const [outer, ...holes] = rings.map((r) => Array.from({ length: r.length / 2 }, (_, k) => new THREE.Vector2(r[2 * k], r[2 * k + 1])));
    const tris = THREE.ShapeUtils.triangulateShape(outer, holes), P = [outer, ...holes].flat();
    const c = Math.cos(turn), k = Math.sin(turn), uv = (p: THREE.Vector2): UV => [p.x * c + p.y * k, p.y * c - p.x * k];
    for (const [i, j, l] of tris) {
      const a = P[i], up = (P[j].y - a.y) * (P[l].x - a.x) - (P[j].x - a.x) * (P[l].y - a.y) > 0, b = up ? P[j] : P[l], d = up ? P[l] : P[j];
      this.tri([a.x, y, a.y], [b.x, y, b.y], [d.x, y, d.y], color, uv(a), uv(b), uv(d));
    }
  }

  /** A round piece of level ground. */
  disc(x: number, z: number, r: number, y: number, color: string, sides = 14) {
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2, b = ((k + 1) / sides) * Math.PI * 2;
      this.tri([x, y, z], [x + Math.cos(b) * r, y, z + Math.sin(b) * r], [x + Math.cos(a) * r, y, z + Math.sin(a) * r], color);
    }
  }

  /** A footprint's walls from y0 to y1, stained from the top by `top`, and its roof. */
  prism(pts: V2[], y0: number, y1: number, color: string, top = 0, roof: string | null = color) {
    let area = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; }
    const k = area > 0 ? 1 : -1;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], ex = b[0] - a[0], ez = b[1] - a[1], len = Math.hypot(ex, ez);
      if (len < 0.02) continue;
      this.worn(new Frame((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (k * ez) / len, (-k * ex) / len, len), 0, len, y0, y1, 0, color, top);
    }
    if (roof) this.slab(pts, y1, roof);
    if (y0 > 0.5) this.slab(pts, y0, shade(color, 0.8), true);
  }

  /** `detail`: for the surface material, which reads the pattern and the stains; any other gets plain colours. */
  build(mat: THREE.Material, shadows: { cast?: boolean; receive?: boolean } = {}, detail = false) {
    const g = new THREE.BufferGeometry(), n = this.n;
    if (!detail) for (let i = 0; i < n; i++) this.col[i * 4 + 3] = 65535;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(0, n * 4), 4, true));
    g.setAttribute('color', new THREE.BufferAttribute(this.col.slice(0, n * 4), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, n * 2), 2));
    g.computeBoundingSphere();
    this.n = this.cap = 0;
    this.pos = new Float32Array(0);
    this.nor = new Int8Array(0);
    this.col = new Uint16Array(0);
    this.uv = new Float32Array(0);
    const m = new THREE.Mesh(g, mat);
    m.castShadow = !!shadows.cast;
    m.receiveShadow = !!shadows.receive;
    m.matrixAutoUpdate = false;
    return m;
  }
}

/** Districts of CELL x CELL metres, so what's behind you isn't drawn. */
const CELL = 200;

/** One district's meshes in the making. `bold` is for what throws a shadow: walls, roofs, anything standing out; `solid` for the small stuff. */
export interface Cell { solid: Mesher; bold: Mesher; win: Mesher; front: Mesher }

/**
 * The sky in the window panes: more of it the more slantwise you look, none on their
 * frames (they're the pale parts of the picture). Low down a pane mirrors the houses
 * across the street rather than the sky.
 */
function mirrorSky(m: THREE.MeshStandardMaterial, sky: Sky) {
  m.onBeforeCompile = (s) => {
    s.uniforms.uSky = sky.picture;
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${SKY_AT}`)
      .replace('#include <opaque_fragment>', `{
  float pane = 1.0 - smoothstep(0.36, 0.5, dot(sampledDiffuseColor.rgb, vec3(0.3333)));
  vec3 eye = normalize(vViewPosition), seen = inverseTransformDirection(reflect(-eye, normal), viewMatrix);
  float much = 0.06 + 0.94 * pow(1.0 - clamp(dot(normal, eye), 0.0, 1.0), 5.0);
  outgoingLight += min(skyAt(seen), vec3(6.0)) * much * pane * mix(0.22, 1.0, smoothstep(0.02, 0.3, seen.y));
}
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => 'panes';
}

export class FacadeKit {
  private cells = new Map<string, Cell>();

  at(x: number, z: number): Cell {
    const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    let c = this.cells.get(key);
    if (!c) this.cells.set(key, (c = { solid: new Mesher(), bold: new Mesher(), win: new Mesher(), front: new Mesher() }));
    return c;
  }

  /** `glow`: materials whose emissiveIntensity the time of day sets (userData.glow scales it). */
  build(group: THREE.Group, glow: THREE.MeshStandardMaterial[], sky: Sky) {
    const surface = surfaceMaterial();
    const textured = (map: THREE.Texture | null, emissive: THREE.Texture | null, night: number, roughness: number) => {
      const m = new THREE.MeshStandardMaterial({ vertexColors: true, map, emissiveMap: emissive, emissive: emissive ? 0xffffff : 0x000000, emissiveIntensity: 0.05, roughness });
      if (!map) m.color.set('#33414e');
      m.userData.glow = night;
      glow.push(m);
      return m;
    };
    const win = windowTextures();
    const front = frontTextures();
    const winMat = textured(win?.map ?? null, win?.glow ?? null, 0.62, 0.35);
    if (win) mirrorSky(winMat, sky);
    const frontMat = textured(front?.map ?? null, front?.glow ?? null, 0.46, 0.55);
    for (const c of this.cells.values()) {
      if (!c.bold.empty) group.add(c.bold.build(surface, { cast: true, receive: true }, true));
      if (!c.solid.empty) group.add(c.solid.build(surface, { receive: true }, true));
      if (!c.win.empty) group.add(c.win.build(winMat, { receive: true }));
      if (!c.front.empty) group.add(c.front.build(frontMat, { receive: true }));
    }
  }
}
