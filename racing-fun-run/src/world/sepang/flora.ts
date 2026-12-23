import * as THREE from 'three';
import { lightThrough, sway } from '../foliage.ts';
import { AREAS, COARSE, FINE, TREES, boxOf, clearOfTrack, groundAt, hash, inside } from './data.ts';

// Sepang's green: the oil palms that line the banks and fill the estates round it, coconut palms, and broad-leaved
// trees. (Shapes from the hub's graphics kit, flora.ts.) Drawn by square of ground, the further the simpler.

type V3 = [number, number, number];

/** Triangles with their own colours and normals. */
class Leaves {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private c = new THREE.Color();
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private n = new THREE.Vector3();
  private seed = 7;

  rnd() { const x = Math.sin(this.seed++ * 91.7) * 43758.5453; return x - Math.floor(x); }

  /** `k`: brightness; `n`: a normal per corner (else flat). */
  tri(p: V3, q: V3, r: V3, color: number, k: number | V3 = 1, n?: V3[]) {
    this.a.set(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    this.b.set(r[0] - p[0], r[1] - p[1], r[2] - p[2]);
    this.n.crossVectors(this.a, this.b).normalize();
    [p, q, r].forEach((v, i) => {
      this.pos.push(...v);
      const m = n?.[i];
      if (m) { const l = Math.hypot(...m); this.nor.push(m[0] / l, m[1] / l, m[2] / l); } else this.nor.push(this.n.x, this.n.y, this.n.z);
      this.c.setHex(color).multiplyScalar(typeof k === 'number' ? k : k[i]);
      this.col.push(this.c.r, this.c.g, this.c.b);
    });
  }

  /** A tapered trunk or stem through these points: [x, y, z, radius]. */
  stem(pts: [number, number, number, number][], sides: number, colors: number[]) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [x0, y0, z0, r0] = pts[i], [x1, y1, z1, r1] = pts[i + 1];
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * 6.2832, b = ((k + 1) / sides) * 6.2832;
        const p: V3 = [x0 + Math.sin(a) * r0, y0, z0 + Math.cos(a) * r0], q: V3 = [x0 + Math.sin(b) * r0, y0, z0 + Math.cos(b) * r0];
        const u: V3 = [x1 + Math.sin(a) * r1, y1, z1 + Math.cos(a) * r1], v: V3 = [x1 + Math.sin(b) * r1, y1, z1 + Math.cos(b) * r1];
        const col = colors[i % colors.length], s = 0.85 + this.rnd() * 0.3;
        this.tri(p, q, v, col, s);
        this.tri(p, v, u, col, s);
      }
    }
  }

  /** A rough ball of leaves (20 triangles), darker underneath. */
  blob(at: V3, r: V3, colors: number[], rough = 0.12) {
    const g = new THREE.IcosahedronGeometry(1, 0), p = g.attributes.position;
    const bump = new Map<string, number>();
    const corner = (i: number): V3 => {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), key = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
      if (!bump.has(key)) bump.set(key, 1 + (this.rnd() - 0.5) * 2 * rough);
      const k = bump.get(key)!;
      return [at[0] + x * r[0] * k, at[1] + y * r[1] * k, at[2] + z * r[2] * k];
    };
    for (let i = 0; i < p.count; i += 3) {
      const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      this.tri(corner(i), corner(i + 1), corner(i + 2), colors[Math.floor(this.rnd() * colors.length)], 0.78 + 0.26 * y + this.rnd() * 0.12);
    }
    g.dispose();
  }

  /** A frond: leaflets either side of a drooping spine from `o`, heading `az`, `pitch` up. */
  frond(o: V3, az: number, pitch: number, len: number, droop: number, width: number, segs: number, base: number, tip: number) {
    const sa = Math.sin(az), ca = Math.cos(az), step = len / segs;
    const at: { p: V3; a: number }[] = [{ p: [...o], a: pitch }];
    let along = 0, y = 0;
    for (let i = 1; i <= segs; i++) {
      const a = pitch - (droop * (i - 0.5)) / segs;
      along += Math.cos(a) * step;
      y += Math.sin(a) * step;
      at.push({ p: [o[0] + sa * along, o[1] + y, o[2] + ca * along], a });
    }
    for (let i = 0; i < segs; i++) {
      const t = (i + 0.75) / segs, w = width * Math.sin(Math.PI * Math.min(0.96, 0.2 + 0.78 * t)) ** 0.8;
      const s = at[i], e = at[i + 1], up: V3 = [-sa * Math.sin(e.a), Math.cos(e.a), -ca * Math.sin(e.a)];
      for (const side of [1, -1]) {
        const q: V3 = [e.p[0] + ca * side * w + sa * step * 0.35, e.p[1] - w * 0.42, e.p[2] - sa * side * w + ca * step * 0.35];
        const out: V3 = [up[0] + ca * side * 0.45, up[1], up[2] - sa * side * 0.45];
        const cols = i < segs * 0.45 ? base : tip;
        if (side > 0) this.tri(s.p, q, e.p, cols, [0.72, 1.06, 0.86], [up, out, up]); else this.tri(s.p, e.p, q, cols, [0.72, 0.86, 1.06], [up, up, out]);
      }
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    return g;
  }
}

/** An oil palm: a stout trunk and a great round crown of arching fronds. */
function oilPalm(tier: number) {
  const b = new Leaves(), top = 4.1;
  if (tier === 0) {
    b.stem([[0, 0, 0, 0.42], [0, 0.9, 0, 0.36], [0, 1.8, 0, 0.44], [0, 2.7, 0, 0.38], [0, 3.6, 0, 0.52], [0, top + 0.2, 0, 0.3]], 6, [0x4b453a, 0x625a4a, 0x544d40]);
    const ring = (n: number, off: number, pitch: number, len: number, droop: number, base: number, tip: number, w = 0.62) => {
      for (let k = 0; k < n; k++) b.frond([0, top, 0], ((k + off) / n) * 6.2832 + (b.rnd() - 0.5) * 0.3, pitch + (b.rnd() - 0.5) * 0.2, len * (0.92 + b.rnd() * 0.16), droop, w, 6, base, tip);
    };
    ring(5, 0, 1.15, 4.6, 1.5, 0x4a7a2f, 0x6a9a3f);
    ring(8, 0.3, 0.72, 5.3, 1.75, 0x3b692a, 0x55872f);
    ring(8, 0.8, 0.26, 5.2, 1.6, 0x2f5a25, 0x44742c);
  } else if (tier === 1) {
    b.stem([[0, 0, 0, 0.42], [0, top, 0, 0.42]], 4, [0x575043]);
    for (let k = 0; k < 5; k++) b.frond([0, top, 0], (k / 5) * 6.2832, 1.0, 4.8, 1.6, 1.05, 2, 0x4a7a2f, 0x65953c);
    for (let k = 0; k < 7; k++) b.frond([0, top, 0], ((k + 0.5) / 7) * 6.2832, 0.42, 5.2, 1.7, 1.05, 2, 0x33602a, 0x48792e);
  } else {
    b.stem([[0, 0, 0, 0.4], [0, top, 0, 0.4]], 3, [0x514a3e]);
    for (let k = 0; k < 6; k++) b.frond([0, top + 0.5, 0], (k / 6) * 6.2832, 0.35, 5, 1.1, 2.2, 1, 0x3b692a, 0x3f6f2b);
  }
  return b.build();
}

/** A tall coconut palm, leaning a little. */
function coconut(tier: number) {
  const b = new Leaves();
  b.stem([[0, 0, 0, 0.22], [0.12, 3, 0, 0.16], [0.1, 6.4, 0, 0.13]], tier > 1 ? 3 : 5, [0x7a6248, 0x6d563f]);
  const n = tier > 1 ? 6 : 9;
  for (let k = 0; k < n; k++) b.frond([0.1, 6.4, 0], (k / n) * 6.2832, k % 2 ? 0.7 : 0.25, 2.9, 1.6, tier > 1 ? 0.9 : 0.55, tier > 1 ? 1 : 3, 0x3b6b2c, 0x5f963d);
  return b.build();
}

/** A broad-leaved tree. */
function broadleaf(tier: number) {
  const b = new Leaves(), C = [0x3f6b2a, 0x4c7a32, 0x35602a];
  if (tier > 1) { b.blob([0, 4.2, 0], [3.8, 3.2, 3.8], C); return b.build(); }
  b.stem([[0, 0, 0, 0.4], [0, 3.6, 0, 0.26]], tier ? 4 : 6, [0x75675a]);
  for (const [at, r] of [[[0, 4.8, 0], [3, 1.9, 3]], [[-1.7, 4.2, 0.8], [2, 1.4, 2]], [[1.6, 4.3, -1], [2, 1.4, 2]], [[0.3, 5.9, 0.2], [2, 1.3, 2]]] as [V3, V3][]) b.blob(at, r, C, tier ? 0.1 : 0.2);
  return b.build();
}

interface Plant { kind: 0 | 1 | 2; x: number; y: number; z: number; s: number; r: number }

const MAKE = [oilPalm, coconut, broadleaf];
/** Cells of this size (m) are drawn at one level of detail. */
const CELL = 160;
/** How close (m, to a cell's middle) for the full plant, and the simple one. */
const NEAR = 170, MID = 420;

/** Where everything grows: the mapped trees, the estates and the woods. */
function plants() {
  const out: Plant[] = [];
  const add = (kind: 0 | 1 | 2, x: number, z: number, s: number) => out.push({ kind, x, y: groundAt(x, z) - 0.1, z, s, r: hash(x, z + 3) * 6.2832 });
  for (const [x, z] of TREES) {
    if (!clearOfTrack(x, z, 3)) continue;
    add(hash(x, z) > 0.82 ? 1 : 0, x, z, 0.9 + hash(z, x) * 0.35);
  }
  // Rows of oil palm in the estates near the circuit, and scattered trees in the woods.
  const near = (x: number, z: number) => x > FINE.x0 - 500 && x < FINE.x0 + 2300 && z > FINE.z0 - 500 && z < FINE.z0 + 2000;
  for (const a of AREAS) {
    if (a.k !== 'orchard' && a.k !== 'wood') continue;
    const b = boxOf(a.o[0]);
    const step = a.k === 'orchard' ? 11 : 14;
    let row = 0;
    for (let z = Math.max(b.z0, COARSE.z0); z < Math.min(b.z1, -COARSE.z0); z += step, row++) {
      for (let x = Math.max(b.x0, COARSE.x0) + (row % 2) * step * 0.5; x < Math.min(b.x1, -COARSE.x0); x += step) {
        const jx = x + (hash(x, z) - 0.5) * 3, jz = z + (hash(z, x) - 0.5) * 3;
        if (!near(jx, jz) || !inside(a.o[0], jx, jz) || a.i.some((h) => inside(h, jx, jz)) || !clearOfTrack(jx, jz, 6)) continue;
        add(a.k === 'orchard' ? 0 : 2, jx, jz, 0.85 + hash(jx, jz) * 0.35);
      }
    }
  }
  return out;
}

export function buildFlora() {
  const group = new THREE.Group();
  const geos = MAKE.map((make) => [make(0), make(1), make(2)]);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => { sway(sh); lightThrough(sh); };
  const cells = new Map<string, Plant[]>();
  for (const p of plants()) {
    const key = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`;
    let c = cells.get(key);
    if (!c) cells.set(key, (c = []));
    c.push(p);
  }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const drawn: { x: number; z: number; tiers: THREE.InstancedMesh[][] }[] = [];
  for (const [key, list] of cells) {
    const [cx, cz] = key.split(',').map(Number);
    const tiers: THREE.InstancedMesh[][] = [[], [], []];
    for (let kind = 0; kind < 3; kind++) {
      const of = list.filter((p) => p.kind === kind);
      if (!of.length) continue;
      for (let t = 0; t < 3; t++) {
        const im = new THREE.InstancedMesh(geos[kind][t], mat, of.length);
        of.forEach((p, i) => im.setMatrixAt(i, m.compose(v.set(p.x, p.y, p.z), q.setFromAxisAngle(up, p.r), s.setScalar(p.s))));
        im.castShadow = t === 0;
        im.receiveShadow = t === 0;
        im.computeBoundingSphere();
        im.visible = false;
        tiers[t].push(im);
        group.add(im);
      }
    }
    drawn.push({ x: (cx + 0.5) * CELL, z: (cz + 0.5) * CELL, tiers });
  }

  let lastX = Infinity, lastZ = Infinity;
  return {
    group,
    count: drawn.length,
    update(x: number, z: number) {
      if (Math.hypot(x - lastX, z - lastZ) < 12) return;
      lastX = x; lastZ = z;
      for (const c of drawn) {
        const d = Math.hypot(c.x - x, c.z - z);
        const tier = d < NEAR ? 0 : d < MID ? 1 : 2;
        c.tiers.forEach((ms, t) => { for (const im of ms) im.visible = t === tier; });
      }
    },
  };
}
