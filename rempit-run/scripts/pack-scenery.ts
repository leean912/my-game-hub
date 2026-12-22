// Packs the roadside models (trees, bamboo, bananas, bushes, street lights) into one small file:
//
//   public/models/scenery.bin         the geometry (positions to the millimetre, a colour per triangle)
//   src/world/scenery.json            what's where in it, and each model's colours
//
// Run from rempit-run/:  node scripts/pack-scenery.ts
//
// They're the Polyfork models (https://polyfork.dev, CC BY 4.0, see the README's credits) Parking
// Rush and Racing Fun Run already use, read from those games' folders, repainted for a wet green
// country and stood on the ground. The oil palms are our own (src/world/flora.ts).

import { mkdirSync, writeFileSync } from 'node:fs';
import { hex6, readGlb } from './glb.ts';

const PARKING = '../sri-petaling-parking/public/models/scenery/';
const RACING = '../racing-fun-run/public/models/scenery/';

interface Def {
  file: string;
  slug: string;
  name: string;
  /** Colours to repaint: [as in the model, to]. */
  paint?: [string, number][];
  /** Meshes to leave out. */
  skip?: string[];
}

const DEFS: Record<string, Def> = {
  // A rain tree: a wide dome on a short buttressed trunk. Tropical green, darker bark, no figs.
  fig: { file: PARKING + 'sycamore-fig-tree', slug: 'sycamore-fig-tree-f57765', name: 'Sycamore Fig Tree', paint: [['#a1a56c', 0x4c7a32], ['#c1b2a1', 0x75675a]], skip: ['figs-mesh'] },
  plane: { file: PARKING + 'plane-tree', slug: 'plane-tree-01be2e', name: 'Plane Tree', paint: [['#f1ede5', 0x85786a], ['#a2978a', 0x5d5347], ['#5d8636', 0x44722c]] },
  coconut: { file: PARKING + 'palm-tree', slug: 'palm-tree-a307da', name: 'Palm Tree', paint: [['#6b4526', 0x7b6b58], ['#4a2e1b', 0x5c4f41], ['#a88458', 0x8f7e68]] },
  bush: { file: PARKING + 'round-bush', slug: 'round-bush-cd2ac0', name: 'Round Bush' },
  bamboo: { file: RACING + 'bamboo-clump', slug: 'bamboo-grove-clump-7c747d', name: 'Bamboo Grove Clump' },
  banana: { file: RACING + 'banana-plant', slug: 'banana-plant-978d7f', name: 'Banana Plant', paint: [['#867626', 0x5d8a2c], ['#a38e24', 0x7fa83a], ['#aa7649', 0x8a8a4a]] },
  streetLight: { file: PARKING + 'cobra-head-street-light', slug: 'cobra-head-street-light-3e25b8', name: 'Cobra-Head Street Light' },
};

const near = (a: number, b: number) => [16, 8, 0].every((k) => Math.abs(((a >> k) & 255) - ((b >> k) & 255)) < 6);

const chunks: Buffer[] = [];
let offset = 0;
const push = (b: Buffer) => {
  const pad = (4 - (b.length % 4)) % 4, at = offset;
  chunks.push(b, Buffer.alloc(pad));
  offset += b.length + pad;
  return at;
};

const models: Record<string, unknown> = {};
for (const [key, def] of Object.entries(DEFS)) {
  const { tris: all } = readGlb(def.file + '.glb');
  const tris = all.filter((t) => !t.path.some((n) => def.skip?.includes(n)));
  const low = Math.min(...tris.flatMap((t) => [t.p[1], t.p[4], t.p[7]]));
  const seen = new Map<string, number>(), verts: number[] = [], index: number[] = [], palette: number[] = [], colors: number[] = [];
  for (const t of tris) {
    for (let k = 0; k < 9; k += 3) {
      const q = [t.p[k], t.p[k + 1] - low, t.p[k + 2]].map((v) => Math.round(v * 1000)), s = q.join(',');
      let i = seen.get(s);
      if (i === undefined) { i = verts.length / 3; seen.set(s, i); verts.push(...q); }
      index.push(i);
    }
    const c = def.paint?.find(([from]) => near(t.color, parseInt(from.slice(1), 16)))?.[1] ?? t.color;
    let i = palette.indexOf(c);
    if (i < 0) { i = palette.length; palette.push(c); }
    colors.push(i);
  }
  if (verts.some((v) => Math.abs(v) > 32767) || verts.length / 3 > 65535 || palette.length > 256) throw new Error(`${key}: too big for the format`);
  const v = push(Buffer.from(new Int16Array(verts).buffer)), i = push(Buffer.from(new Uint16Array(index).buffer)), c = push(Buffer.from(new Uint8Array(colors).buffer));
  models[key] = { name: def.name, slug: def.slug, palette: palette.map(hex6), v, nv: verts.length / 3, i, ni: index.length, c };
  console.log(`${key.padEnd(12)} ${tris.length} triangles`);
}

mkdirSync('public/models', { recursive: true });
const bin = Buffer.concat(chunks);
writeFileSync('public/models/scenery.bin', bin);
writeFileSync('src/world/scenery.json', JSON.stringify({
  note: 'Made by scripts/pack-scenery.ts from Polyfork models (CC BY 4.0): geometry in public/models/scenery.bin (int16 mm corners, uint16 indices, a uint8 palette colour per triangle).',
  bytes: bin.length,
  models,
}));
console.log(`${(bin.length / 1024).toFixed(0)} KB`);
