import * as THREE from 'three';
import type { Frame } from './facadeKit.ts';
import { drawShopSign, type SignShape, type SignSpec } from './shopSigns.ts';
import { hasDOM } from './surface.ts';

// Every different sign is painted once into one big texture and each sign's surface
// points at its place there, so hundreds of shop names still cost a single draw call.

/** Sharpness by size: big boards are read from further off, small ones are seen up close. */
const dotsPerMetre = (shape: SignShape, h: number) => (shape === 'round' ? 104 : shape === 'upright' ? 84 : h > 0.85 && h < 1.05 ? 56 : 60);
/**
 * How wide a board is painted: in small steps, so nearly the same widths share a painting. Made-up names
 * turn up all over town: theirs come in a few widths, and are stretched a little to fit.
 */
const paintedWidth = (dots: number, common?: boolean) => (common ? Math.round(384 * 1.3 ** Math.round(Math.log(dots / 384) / Math.log(1.3))) : Math.round(dots / 24) * 24);
const PAD = 2;
/** Widest texture every phone can take. */
const MAX = 4096;

interface Design { spec: SignSpec; shape: SignShape; w: number; h: number; x: number; y: number }
type P3 = [number, number, number];

export class ShopAtlas {
  private designs = new Map<string, Design>();
  private pos: number[] = [];
  private nor: number[] = [];
  /** Where each corner is on its own sign (0..1), and which sign. */
  private at: number[] = [];
  private of: Design[] = [];

  private design(spec: SignSpec, shape: SignShape, wide: number, high: number) {
    const k = dotsPerMetre(shape, high);
    const w = Math.min(640, Math.max(48, paintedWidth(wide * k, shape === 'board' && spec.common))), h = Math.max(36, Math.round((high * k) / 6) * 6);
    const key = [shape, w, h, spec.name, spec.zh, spec.bg, spec.fg, spec.accent, spec.design, spec.emblem, spec.tag].join('|');
    let d = this.designs.get(key);
    if (!d) this.designs.set(key, (d = { spec, shape, w, h, x: 0, y: 0 }));
    return d;
  }

  private corner(d: Design, p: P3, nx: number, nz: number, u: number, v: number) {
    this.pos.push(...p);
    this.nor.push(nx, 0, nz);
    this.at.push(u, v);
    this.of.push(d);
  }

  private quad(d: Design, a: P3, b: P3, c: P3, e: P3, nx: number, nz: number) {
    this.corner(d, a, nx, nz, 0, 0); this.corner(d, b, nx, nz, 1, 0); this.corner(d, c, nx, nz, 1, 1);
    this.corner(d, a, nx, nz, 0, 0); this.corner(d, c, nx, nz, 1, 1); this.corner(d, e, nx, nz, 0, 1);
  }

  /** A board `w` x `h` metres centred at (x, y, z), facing (faceX, faceZ). */
  add(spec: SignSpec, x: number, y: number, z: number, w: number, h: number, faceX: number, faceZ: number) {
    const d = this.design(spec, 'board', w, h), rx = faceZ * (w / 2), rz = -faceX * (w / 2), t = h / 2;
    this.quad(d, [x - rx, y - t, z - rz], [x + rx, y - t, z + rz], [x + rx, y + t, z + rz], [x - rx, y + t, z - rz], faceX, faceZ);
  }

  /** A sign standing out from the wall, read from both sides: from depth d0 to d1, `h` high. */
  blade(spec: SignSpec, shape: 'round' | 'upright', F: Frame, s: number, y: number, d0: number, d1: number, h: number, thick = 0.12) {
    const D = this.design(spec, shape, d1 - d0, h), y0 = y - h / 2, y1 = y + h / 2, t = thick / 2;
    // seen from the left end of the wall, then from the right
    for (const side of [-1, 1]) {
      const at = s + side * t, near = side < 0 ? d0 : d1, far = side < 0 ? d1 : d0, nx = F.oz * side, nz = -F.ox * side;
      if (shape === 'upright') { this.quad(D, F.p(at, y0, near), F.p(at, y0, far), F.p(at, y1, far), F.p(at, y1, near), nx, nz); continue; }
      const n = 18, cd = (d0 + d1) / 2, r = (d1 - d0) / 2;
      // anticlockwise as whoever is on this side sees it
      const rim = (i: number): [P3, number, number] => {
        const a = (i / n) * Math.PI * 2, u = Math.cos(a), v = Math.sin(a);
        return [F.p(at, y + v * r, cd - side * u * r), 0.5 + u / 2, 0.5 + v / 2];
      };
      for (let i = 0; i < n; i++) {
        const [p, pu, pv] = rim(i), [q, qu, qv] = rim(i + 1);
        this.corner(D, F.p(at, y, cd), nx, nz, 0.5, 0.5); this.corner(D, p, nx, nz, pu, pv); this.corner(D, q, nx, nz, qu, qv);
      }
    }
  }

  get count() {
    return this.designs.size;
  }

  /** Lays the signs out in rows, tallest first, each in the first row with room left for it. Returns the texture's size. */
  private pack() {
    const list = [...this.designs.values()].sort((a, b) => b.h - a.h || b.w - a.w);
    const area = list.reduce((a, d) => a + d.w * d.h, 0);
    const W = Math.min(MAX, Math.max(1024, Math.ceil(Math.sqrt(area * 1.06) / 256) * 256));
    const rows: { x: number; y: number }[] = [];
    let H = 0;
    for (const d of list) {
      let row = rows.find((r) => r.x + d.w <= W);
      if (!row) { rows.push((row = { x: 0, y: H })); H += d.h; }
      d.x = row.x; d.y = row.y;
      row.x += d.w;
    }
    return [W, Math.ceil(H / 4) * 4];
  }

  build(group: THREE.Group, glowMats: THREE.MeshStandardMaterial[]) {
    if (!this.of.length) return;
    const [W, H] = this.pack();
    let tex: THREE.Texture | null = null;
    if (hasDOM) {
      // (Too many for one texture: paint them all a little smaller rather than lose any.)
      const k = Math.min(1, MAX / H), canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = Math.round(H * k);
      const ctx = canvas.getContext('2d')!;
      ctx.scale(1, k);
      for (const d of this.designs.values()) drawShopSign(ctx, d.x, d.y, d.w, d.h, d.spec, d.shape);
      tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
    }
    const uv = new Float32Array(this.of.length * 2);
    this.of.forEach((d, i) => {
      // (canvas y runs down; texture v runs up)
      uv[i * 2] = (d.x + PAD + this.at[i * 2] * (d.w - 2 * PAD)) / W;
      uv[i * 2 + 1] = 1 - (d.y + PAD + (1 - this.at[i * 2 + 1]) * (d.h - 2 * PAD)) / H;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.computeBoundingSphere();
    this.pos = []; this.nor = []; this.at = []; this.of = [];
    const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: tex ? 0xffffff : 0x000000, emissiveIntensity: 0.12, roughness: 0.6 });
    if (!tex) mat.color.set('#ddd');
    glowMats.push(mat);
    const m = new THREE.Mesh(g, mat);
    m.matrixAutoUpdate = false;
    group.add(m);
  }
}
