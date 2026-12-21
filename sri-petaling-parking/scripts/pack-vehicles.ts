// Packs the Polyfork vehicle models (data/vehicles/*.glb, CC BY 4.0, see the README's
// credits) into one small file the game loads at the start:
//
//   public/models/vehicles.bin        the geometry (positions to the millimetre, a colour per triangle)
//   src/vehicle/vehicles.json         what's where in it, and each model's colours and size
//
// Run from sri-petaling-parking/:  node scripts/pack-vehicles.ts
//
// Per model it:
// - scales it to its length in the game (VEHICLES below: the CarTypes' lengths), centres it
//   and stands it on the ground, nose towards +Z (left = +X);
// - cuts out the head lamps, tail lamps and indicators (by their colour) so they can light up,
//   brake and blink, adding small amber indicators where a model has none, and white reversing
//   lamps on cars;
// - keeps every wheel apart, around its axle, so it can spin (and the front ones steer);
// - notes which colours are the paint (repainted per vehicle) and repaints a few for good
//   (Malaysian number plates, a rubbish truck's green body...).
//
// The raw GLBs aren't in git: get them back with the curl loop in the README.

import { mkdirSync, writeFileSync } from 'node:fs';
import { hex6, readGlb, type GlbTri } from './glb.ts';

interface Def {
  key: string;
  /** data/vehicles/<file>.glb, from https://polyfork.dev/asset/<file>-<id>. */
  file: string;
  slug: string;
  name: string;
  /** Length in the game (m): the model is scaled to it. */
  length: number;
  /** Width in the game (m, the body without its mirrors): the model is then squeezed or widened to it. */
  width?: number;
  /** Colours (sRGB, as in the model) repainted in the vehicle's colour. */
  paint: string[];
  /** A second zone repainted per vehicle in one of `extraColors` (a moped's food box). */
  extra?: string[];
  extraColors?: number[];
  /** Repainted once and for all. */
  fixed?: [string, number][];
  head: string[];
  tail: string[];
  ind?: string[];
  /** Only lamps / indicators below this height count (roof beacons and light bars don't). */
  lampMaxY?: number;
  /** Lamps of the head colour at the back are reversing lamps (white at both ends). */
  headAtBackIsRev?: boolean;
  /** Add tail lamps at the back corners (a model without red ones). */
  addTail?: boolean;
  /** Add reversing lamps next to the tail lamps (cars and vans). */
  addRev?: boolean;
  /** Node subtrees left out, and one kept apart as an optional part (shown on some). */
  skip?: string[];
  optional?: string;
  /** A motorbike (no indicators added on the corners, the lamps are one in the middle). */
  bike?: boolean;
}

const MY_PLATE = 0x17191c; // Malaysian plates are black

const VEHICLES: Def[] = [
  // ---- cars
  { key: 'kompak', file: 'compact-hatchback', slug: 'compact-hatchback-386417', name: 'Compact Hatchback', length: 3.6, width: 1.62, paint: ['#b58941'], head: ['#edeae3'], tail: ['#b83833'], ind: ['#c25a3d'], addRev: true },
  { key: 'hatch', file: 'small-hatchback-car', slug: 'small-hatchback-car-7e8ab3', name: 'Small Hatchback Car', length: 3.9, width: 1.72, paint: ['#47729b'], head: ['#f8f3ec'], tail: ['#9f553e'], addRev: true },
  { key: 'sedan', file: 'saloon-car', slug: 'saloon-car-06e7d9', name: 'Saloon Car', length: 4.4, width: 1.74, paint: ['#ae714f'], head: ['#f8f3ec'], tail: ['#9f553e'], ind: ['#e3c159'], addRev: true },
  { key: 'mpv', file: 'family-minivan', slug: 'family-minivan-924de0', name: 'Family Minivan', length: 4.9, width: 1.85, paint: ['#c7a87c'], head: ['#cfd6d6'], tail: ['#b9553f'], ind: ['#f0a03c'], addRev: true },
  { key: 'suv', file: 'family-crossover-suv', slug: 'family-crossover-suv-42027f', name: 'Family Crossover SUV', length: 4.6, width: 1.85, paint: ['#55636d'], head: ['#cfd6d6'], tail: ['#b9553f'], fixed: [['#e8e7e1', MY_PLATE]], addRev: true },
  { key: 'alphard', file: 'black-hire-minivan', slug: 'black-hire-minivan-7994f2', name: 'Black Hire Minivan', length: 4.9, width: 1.85, paint: ['#3d3a35'], head: ['#d5c285'], tail: ['#be675c'], addRev: true },
  { key: 'taxi', file: 'city-taxi', slug: 'city-taxi-eefa91', name: 'City Taxi', length: 4.4, width: 1.74, paint: ['#2e3134'], head: ['#8a9197'], tail: ['#b5462f'],
    // A Malaysian budget taxi: red, with a white stripe instead of the green one.
    fixed: [['#2f6b4f', 0xf2f2ee]], addRev: true },
  { key: 'pickup', file: 'suburban-pickup-truck', slug: 'suburban-pickup-truck-d15ea2', name: 'Suburban Pickup Truck', length: 5.3, width: 1.85, paint: ['#3d6b92'], head: ['#f5f1e6'], tail: ['#b9553f'], addRev: true },
  { key: 'keivan', file: 'kei-van', slug: 'kei-van-211ed5', name: 'Kei Van', length: 3.4, width: 1.6, paint: ['#f5f6f7'], head: ['#5b6e8c'], tail: ['#d6452f'], ind: ['#e8853a'], fixed: [['#f0c24b', MY_PLATE]], addRev: true },
  { key: 'van', file: 'delivery-van', slug: 'delivery-van-84f155', name: 'Delivery Van', length: 5.4, width: 1.95, paint: ['#e8e7e4'], head: ['#f8f3ec'], tail: ['#9f553e'], addRev: true },
  // ---- motorbikes
  { key: 'bike', file: 'delivery-moped', slug: 'delivery-moped-1aa2ce', name: 'Delivery Moped', length: 1.9, paint: ['#3f8a5e'], head: ['#e3edf2'], tail: ['#d6452f'], ind: ['#f0c24b'],
    extra: ['#b5462f'], extraColors: [0xd70f64, 0x00a651, 0xee4d2d, 0xb5462f, 0x2b2e33, 0xf2f2f2], skip: ['kickstand'], optional: 'cargo', bike: true },
  { key: 'scooter', file: 'rental-scooter', slug: 'rental-scooter-031ee2', name: 'Rental Scooter', length: 1.9, paint: ['#e1ded8'], head: ['#f8f6ef'], tail: ['#734a2c'], optional: 'top-box', bike: true },
  // ---- lorries and the bus
  { key: 'lorry', file: 'delivery-truck', slug: 'delivery-truck-a9537e', name: 'Delivery Truck', length: 6.0, width: 2.2, paint: ['#ece5d3'], fixed: [['#b5aea0', 0xe2e0d9], ['#b7b0a2', 0xc9c6be]], head: ['#e8a825'], tail: ['#a34a38'], ind: ['#e6a623'] },
  { key: 'lorry-alu', file: 'box-delivery-truck', slug: 'box-delivery-truck-4b4d0a', name: 'Box Delivery Truck', length: 6.0, width: 2.2, paint: ['#f0efee'], head: ['#d5c285'], tail: ['#be675c'] },
  // Alam Flora green and white.
  { key: 'garbage', file: 'garbage-truck', slug: 'garbage-truck-a7ffbf', name: 'Garbage Truck', length: 7.6, width: 2.4, paint: [], fixed: [['#7b8b8f', 0x2f7d4f], ['#45525f', 0x24583a], ['#e4dcd0', 0xf1f0ea]], head: ['#f0ece0'], tail: ['#b63735'], ind: ['#e0a63a'], lampMaxY: 2.0 },
  { key: 'lorry-big', file: 'box-truck', slug: 'box-truck-7ac56a', name: 'Box Truck', length: 8.0, width: 2.45, paint: ['#e8e7e4'], head: ['#f8f3ec'], tail: ['#9f553e'] },
  { key: 'mixer', file: 'concrete-mixer-truck', slug: 'concrete-mixer-truck-4a8d94', name: 'Concrete Mixer Truck', length: 8.6, width: 2.45, paint: [], head: ['#f2f7ff'], tail: [], ind: ['#ffc24a'], lampMaxY: 2.0, headAtBackIsRev: true, addTail: true },
  { key: 'container', file: 'container-truck', slug: 'container-truck-c88f08', name: 'Container Truck', length: 16.3, width: 2.5, paint: ['#47729b'], head: ['#f8f3ec'], tail: ['#643d31'], ind: ['#e3c159'], lampMaxY: 1.6 },
  // A RapidKL-ish city bus: white, the accents red.
  { key: 'bus', file: 'low-floor-city-bus', slug: 'low-floor-city-bus-c64301', name: 'Low-Floor City Bus', length: 11, width: 2.5, paint: [], fixed: [['#aaa664', 0xd2232a], ['#c1b1a0', 0x3a4a8c]], head: ['#f0efee'], tail: ['#be675c'] },
];

// ---------------------------------------------------------------------------------------------

type V3 = [number, number, number];
interface Tri { p: number[]; c: number }
interface PartOut { name: string; at?: V3; front?: boolean; tris: Tri[] }

/** Close enough to one of these colours (the GLB stores them in linear float, so allow a little). */
const isOne = (c: number, list: string[]) => list.some((h) => {
  const x = parseInt(h.slice(1), 16);
  return Math.abs(((c >> 16) & 255) - ((x >> 16) & 255)) <= 2 && Math.abs(((c >> 8) & 255) - ((x >> 8) & 255)) <= 2 && Math.abs((c & 255) - (x & 255)) <= 2;
});

/** A box (centre, size) as 12 triangles of one colour. */
function box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, c: number): Tri[] {
  const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
  const q = (a: V3, b: V3, d: V3, e: V3): Tri[] => [{ p: [...a, ...b, ...d], c }, { p: [...a, ...d, ...e], c }];
  return [
    ...q([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]), // +x
    ...q([x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0]), // -x
    ...q([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]), // +y
    ...q([x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]), // -y
    ...q([x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [x0, y0, z1]), // +z
    ...q([x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]), // -z
  ];
}

function bounds(tris: Tri[]) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const t of tris) for (let k = 0; k < 9; k++) { b[k % 3] = Math.min(b[k % 3], t.p[k]); b[3 + (k % 3)] = Math.max(b[3 + (k % 3)], t.p[k]); }
  return b;
}
const cx = (t: Tri) => (t.p[0] + t.p[3] + t.p[6]) / 3;
const cy = (t: Tri) => (t.p[1] + t.p[4] + t.p[7]) / 3;
const cz = (t: Tri) => (t.p[2] + t.p[5] + t.p[8]) / 3;

/**
 * Lamps of one kind on one side (+1 left, -1 right) at one end: the cluster's bounds, and its outer and inner
 * edge (the last 0.15 m of it): how far out, how high the middle of that bit is, and where its face is.
 */
function corner(lamps: Tri[], side: number, front: boolean) {
  const mine = lamps.filter((t) => Math.sign(cx(t)) === side && (cz(t) > 0) === front);
  if (!mine.length) return null;
  const b = bounds(mine);
  const out = side > 0 ? b[3] : -b[0], inn = side > 0 ? b[0] : -b[3];
  const edge = (near: (x: number) => boolean) => {
    let y = 0, n = 0, z = front ? -Infinity : Infinity;
    for (const t of mine) for (let k = 0; k < 9; k += 3) {
      if (!near(t.p[k] * side)) continue;
      y += t.p[k + 1];
      n++;
      z = front ? Math.max(z, t.p[k + 2]) : Math.min(z, t.p[k + 2]);
    }
    return { y: y / Math.max(1, n), z };
  };
  return { b, outer: out, inner: inn, out: edge((x) => x > out - 0.15), in: edge((x) => x < inn + 0.12) };
}

function pack(def: Def) {
  const { tris: raw, nodes } = readGlb(`data/vehicles/${def.file}.glb`);
  const under = (t: GlbTri, names: string[] | undefined) => !!names && t.path.some((p) => names.includes(p));
  /** The outermost wheel-* node a triangle hangs under (a wheel's tyre and rim are one wheel). */
  const wheelOf = (t: GlbTri) => {
    let w: string | null = null;
    for (const p of t.path) if (/^wheel-/.test(p) || /^(front|rear)-wheel$/.test(p)) w = p;
    return w;
  };
  const kept = raw.filter((t) => !under(t, def.skip));

  // Fit: scaled to the game's length, centred, on the ground.
  const all = bounds(kept.map((t) => ({ p: t.p, c: t.color })));
  const S = def.length / (all[5] - all[2]);
  const ox = (all[0] + all[3]) / 2, oz = (all[2] + all[5]) / 2, oy = all[1];
  // The body's width, below the mirrors (the lower 45% of it, wheels left out), to squeeze it to the game's width.
  let SX = S;
  if (def.width) {
    const H = all[4] - oy;
    let w = 0;
    for (const t of kept) {
      if (wheelOf(t)) continue;
      if (t.p[1] - oy > 0.45 * H || t.p[4] - oy > 0.45 * H || t.p[7] - oy > 0.45 * H) continue;
      for (let k = 0; k < 9; k += 3) w = Math.max(w, Math.abs(t.p[k] - ox));
    }
    SX = def.width / (2 * w);
  }
  const fit = (p: number[]) => p.map((v, k) => (k % 3 === 0 ? (v - ox) * SX : k % 3 === 1 ? (v - oy) * S : (v - oz) * S));
  const fitPt = (v: { x: number; y: number; z: number }): V3 => [(v.x - ox) * SX, (v.y - oy) * S, (v.z - oz) * S];

  // Repaint the fixed colours, split into wheels, the optional part and the rest.
  const recolour = (c: number) => {
    for (const [from, to] of def.fixed ?? []) if (isOne(c, [from])) return to;
    return c;
  };
  const wheels = new Map<string, Tri[]>();
  const optional: Tri[] = [];
  const rest: Tri[] = [];
  for (const t of kept) {
    const tri: Tri = { p: fit(t.p), c: recolour(t.color) };
    const w = wheelOf(t);
    if (w) {
      if (!wheels.has(w)) wheels.set(w, []);
      wheels.get(w)!.push(tri);
    } else if (def.optional && under(t, [def.optional])) optional.push(tri);
    else rest.push(tri);
  }

  // The lamps, cut out of the body by colour.
  const lowEnough = (t: Tri) => def.lampMaxY === undefined || cy(t) < def.lampMaxY;
  const body: Tri[] = [], head: Tri[] = [], tail: Tri[] = [], rev: Tri[] = [], ind: Tri[] = [];
  for (const t of rest) {
    if (isOne(t.c, def.head) && lowEnough(t)) (def.headAtBackIsRev && cz(t) < 0 ? rev : head).push(t);
    else if (isOne(t.c, def.tail) && lowEnough(t)) tail.push(t);
    else if (def.ind && isOne(t.c, def.ind) && lowEnough(t)) ind.push(t);
    else body.push(t);
  }
  const bb = bounds(body);
  const halfW = Math.min(bb[3], -bb[0]);
  if (def.addTail) {
    // Red lamps on the back corners, at bumper height.
    const z = bb[2] - 0.005;
    for (const s of [1, -1]) tail.push(...box(s * (halfW - 0.28), 0.95, z + 0.02, 0.3, 0.14, 0.05, 0xa83a30));
  }
  // Indicators: the model's own (by side and end), else a small amber lens on the outer bottom corner of each lamp cluster.
  const indL: Tri[] = [], indR: Tri[] = [];
  for (const side of [1, -1]) {
    const out = side > 0 ? indL : indR;
    for (const front of [true, false]) {
      const own = ind.filter((t) => Math.sign(cx(t)) === side && (cz(t) > 0) === front);
      if (own.length) { out.push(...own); continue; }
      if (def.bike) continue;
      // (On the outer end of the lamp, just proud of its face.)
      const k = corner(front ? head : tail, side, front);
      if (!k) continue;
      out.push(...box(side * Math.max(0.05, k.outer - 0.06), k.out.y, k.out.z + (front ? 0.005 : -0.005), 0.1, 0.07, 0.04, 0xc98a1c));
    }
  }
  for (const t of ind) if (!indL.includes(t) && !indR.includes(t)) body.push(t); // (a middle one: just body)
  if (def.addRev && !rev.length) {
    // A small white lens on the inner bottom corner of each tail lamp.
    for (const side of [1, -1]) {
      const k = corner(tail, side, false);
      if (!k) continue;
      rev.push(...box(side * Math.max(0.08, k.inner + 0.06), k.in.y, k.in.z - 0.005, 0.09, 0.06, 0.04, 0xd8d8d4));
    }
  }

  const parts: PartOut[] = [{ name: 'body', tris: body }];
  if (optional.length) parts.push({ name: 'optional', tris: optional });
  parts.push({ name: 'head', tris: head }, { name: 'tail', tris: tail }, { name: 'rev', tris: rev }, { name: 'indL', tris: indL }, { name: 'indR', tris: indR });
  for (const [name, tris] of wheels) {
    const node = nodes.find((n) => n.name === name)!;
    const at = fitPt(node.at);
    parts.push({ name: 'wheel', at, front: at[2] > 0, tris: tris.map((t) => ({ p: t.p.map((v, k) => v - at[k % 3]), c: t.c })) });
  }

  // Lamp spots (for the glow at night): each side's middle, at the very front / back of the lens.
  const spots = (lamps: Tri[], front: boolean): V3[] => {
    if (!lamps.length) return [];
    const b = bounds(lamps);
    const sides = b[3] - b[0] < 0.35 ? [0] : [1, -1];
    return sides.map((s) => {
      const mine = lamps.filter((t) => s === 0 || Math.sign(cx(t)) === s);
      const m = bounds(mine);
      return [r3((m[0] + m[3]) / 2), r3((m[1] + m[4]) / 2), r3(front ? m[5] : m[2])] as V3;
    });
  };
  const full = bounds([...body, ...optional, ...[...wheels.values()].flat()]);
  const wheelR = wheels.size ? Math.max(...parts.filter((p) => p.name === 'wheel').map((p) => p.at![1])) : 0;
  return {
    def, parts,
    meta: {
      size: [r3(full[3] - full[0]), r3(full[4] - full[1]), r3(full[5] - full[2])],
      /** Body width without the mirrors, roughly: the paint's (or the body's) width at its widest below the windows. */
      bodyW: r3(2 * halfW),
      wheelR: r3(wheelR),
      spots: { head: spots(head, true), tail: spots(tail, false) },
    },
  };
}
const r3 = (v: number) => Math.round(v * 1000) / 1000;

// ---------------------------------------------------------------------------------------------

const chunks: Buffer[] = [];
let offset = 0;
const push = (b: Buffer) => {
  const pad = (4 - (b.length % 4)) % 4;
  const at = offset;
  chunks.push(b, Buffer.alloc(pad));
  offset += b.length + pad;
  return at;
};

const models: Record<string, unknown> = {};
let totalTris = 0;
for (const def of VEHICLES) {
  const { parts, meta } = pack(def);
  // One palette per model: the colours its body and wheels use.
  const palette: number[] = [];
  const idx = (c: number) => {
    let i = palette.indexOf(c);
    if (i < 0) { i = palette.length; palette.push(c); }
    return i;
  };
  const partsOut = parts.filter((p) => p.tris.length).map((p) => {
    // Shared corners once (to the millimetre), then three of them per triangle, and its colour.
    const key = new Map<string, number>();
    const verts: number[] = [];
    const index: number[] = [];
    for (const t of p.tris) {
      for (let k = 0; k < 3; k++) {
        const q = [Math.round(t.p[k * 3] * 1000), Math.round(t.p[k * 3 + 1] * 1000), Math.round(t.p[k * 3 + 2] * 1000)];
        const s = q.join(',');
        let i = key.get(s);
        if (i === undefined) { i = verts.length / 3; key.set(s, i); verts.push(...q); }
        index.push(i);
      }
    }
    if (verts.some((v) => Math.abs(v) > 32767)) throw new Error(`${def.key}: too big for 16-bit millimetres`);
    if (verts.length / 3 > 65535) throw new Error(`${def.key}: too many corners`);
    const v = push(Buffer.from(new Int16Array(verts).buffer));
    const i = push(Buffer.from(new Uint16Array(index).buffer));
    const lamp = p.name !== 'body' && p.name !== 'optional' && p.name !== 'wheel';
    const c = lamp ? -1 : push(Buffer.from(new Uint8Array(p.tris.map((t) => idx(t.c))).buffer));
    totalTris += p.tris.length;
    return { name: p.name, ...(p.at ? { at: p.at.map(r3), front: p.front } : {}), v, nv: verts.length / 3, i, ni: index.length, ...(c >= 0 ? { c } : {}) };
  });
  if (palette.length > 256) throw new Error(`${def.key}: more than 256 colours`);
  const paintIdx = palette.map((c, i) => (isOne(c, def.paint) ? i : -1)).filter((i) => i >= 0);
  const extraIdx = def.extra ? palette.map((c, i) => (isOne(c, def.extra!) ? i : -1)).filter((i) => i >= 0) : [];
  if (def.paint.length && !paintIdx.length) throw new Error(`${def.key}: paint colour not found`);
  for (const n of ['head', 'tail']) if (!partsOut.some((p) => p.name === n)) console.warn(`${def.key}: no ${n} lamps`);
  models[def.key] = {
    name: def.name, slug: def.slug, ...meta,
    palette: palette.map(hex6), paint: paintIdx, ...(extraIdx.length ? { extra: extraIdx, extraColors: def.extraColors } : {}),
    parts: partsOut,
  };
  const p = partsOut.map((q) => `${q.name}${q.name === 'wheel' ? (q.front ? 'F' : 'R') : ''} ${q.ni / 3}`).join(', ');
  console.log(`${def.key.padEnd(10)} ${(meta.size as number[]).join(' x ')} m, body ${meta.bodyW} m wide, wheels r ${meta.wheelR}: ${p}`);
}

mkdirSync('public/models', { recursive: true });
const bin = Buffer.concat(chunks);
writeFileSync('public/models/vehicles.bin', bin);
writeFileSync('src/vehicle/vehicles.json', JSON.stringify({
  note: 'Made by scripts/pack-vehicles.ts from Polyfork models (CC BY 4.0): geometry in public/models/vehicles.bin (int16 mm corners, uint16 indices, a uint8 palette colour per triangle).',
  bytes: bin.length,
  models,
}, null, 0));
console.log(`${Object.keys(models).length} models, ${totalTris} triangles, ${(bin.length / 1024).toFixed(0)} KB`);
