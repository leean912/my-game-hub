import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hasDOM } from './facadeKit.ts';
import { drawShopSign, type SignSpec } from './shopSigns.ts';

// Every different signboard is painted once into one big texture and each board's
// quad points at its cell, so hundreds of shop names still cost a single draw call.

const CW = 384, CH = 80, COLS = 8, PAD = 2;

export class ShopAtlas {
  private designs = new Map<string, { spec: SignSpec; cell: number; width: number }>();
  private quads: { cell: number; width: number; g: THREE.PlaneGeometry }[] = [];

  /** A board `w` x `h` metres centred at (x, y, z), facing (faceX, faceZ). */
  add(spec: SignSpec, x: number, y: number, z: number, w: number, h: number, faceX: number, faceZ: number) {
    // Narrow boards are painted narrower, so the lettering isn't squashed; very
    // long ones are trimmed to the widest the texture holds.
    const wide = Math.min(w, h * (CW / CH) * 1.1);
    const width = Math.max(160, Math.min(CW, Math.round(((wide / h) * CH) / 32) * 32));
    const key = `${width}|${spec.name}|${spec.zh ?? ''}|${spec.bg}|${spec.fg}|${spec.accent ?? ''}|${spec.design ?? ''}|${spec.emblem ?? ''}|${spec.tag ?? ''}`;
    let d = this.designs.get(key);
    if (!d) this.designs.set(key, (d = { spec, cell: this.designs.size, width }));
    const g = new THREE.PlaneGeometry(wide, h);
    g.rotateY(Math.atan2(faceX, faceZ));
    g.translate(x, y, z);
    this.quads.push({ cell: d.cell, width: d.width, g });
  }

  get count() {
    return this.designs.size;
  }

  build(group: THREE.Group, glowMats: THREE.MeshStandardMaterial[]) {
    if (!this.quads.length) return;
    const W = CW * COLS, H = CH * Math.max(1, Math.ceil(this.designs.size / COLS));
    let tex: THREE.Texture | null = null;
    if (hasDOM) {
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d')!;
      for (const d of this.designs.values()) drawShopSign(ctx, (d.cell % COLS) * CW, Math.floor(d.cell / COLS) * CH, d.width, CH, d.spec);
      tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
    }
    // Point each quad's UVs at its cell (canvas y runs down; texture v runs up).
    for (const { cell, width, g } of this.quads) {
      const col = cell % COLS, row = Math.floor(cell / COLS);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, (col * CW + PAD + uv.getX(i) * (width - 2 * PAD)) / W, 1 - (row * CH + PAD + (1 - uv.getY(i)) * (CH - 2 * PAD)) / H);
      }
    }
    const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: tex ? 0xffffff : 0x000000, emissiveIntensity: 0.12, roughness: 0.6 });
    if (!tex) mat.color.set('#ddd');
    glowMats.push(mat);
    const m = new THREE.Mesh(mergeGeometries(this.quads.map((q) => q.g), false) ?? new THREE.BufferGeometry(), mat);
    m.matrixAutoUpdate = false;
    group.add(m);
    for (const q of this.quads) q.g.dispose();
  }
}
