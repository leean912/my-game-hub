import * as THREE from 'three';
import {
  AREAS, BANK_AREAS, CIRCUIT, COARSE, FINE, FINE_X1, FINE_Z1, FLAG, PAINT, RINGS, SAMPLES, UP, WAYS, at, boxOf, hash, inFine, inside, onRoad, sample,
} from './data.ts';
import { canvas, detail, texture } from './textures.ts';

// The ground: fine (5 m) cells over the circuit, painted on a canvas from what's really there (grass, the
// hillstands' banks, gravel, run-off, roads and the kart track, the Jalur Gemilang beside K1), and coarse cells
// out to the horizon, coloured by what grows there.

/** Pixels of paint per metre. */
const PPM = 2;

export const RUNOFF_COLORS = [0x8a8c8e, 0x76787b, 0x46648a, 0x2f7069, 0x4f5153];
export const GRAVEL = 0xcdbf9d;
export const GRASS = 0x57792f;

const AREA_PAINT: Record<string, string> = {
  wood: '#3b5a29', orchard: '#47682b', grass: '#5a7c31', dirt: '#97805f', hill: '#628535', water: '#5b7480', paved: '#7c7e80', gravel: '#c8ba98',
};
const AREA_ORDER = ['wood', 'orchard', 'grass', 'dirt', 'hill', 'water', 'paved', 'gravel'];

function paint() {
  const W = (FINE_X1 - FINE.x0) * PPM, H = (FINE_Z1 - FINE.z0) * PPM;
  const [c, g] = canvas(W, H);
  const X = (x: number) => (x - FINE.x0) * PPM, Z = (z: number) => (z - FINE.z0) * PPM;
  const path = (ring: [number, number][], close = true) => {
    ring.forEach(([x, z], i) => (i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z))));
    if (close) g.closePath();
  };
  const patches = (n: number, rMin: number, rMax: number, cols: string[], seed: number) => {
    for (let i = 0; i < n; i++) {
      g.fillStyle = cols[Math.floor(hash(i, seed) * cols.length)];
      g.beginPath();
      g.ellipse(hash(i, seed + 1) * W, hash(i, seed + 2) * H, rMin + hash(i, seed + 3) * (rMax - rMin), rMin + hash(i, seed + 4) * (rMax - rMin), hash(i, seed + 5) * 3, 0, 6.2832);
      g.fill();
    }
  };

  // Grass, mottled.
  g.fillStyle = '#56782f';
  g.fillRect(0, 0, W, H);
  patches(5200, 8, 46, ['rgba(108,132,52,0.22)', 'rgba(62,90,34,0.22)', 'rgba(140,128,70,0.12)', 'rgba(80,110,40,0.2)'], 1);

  for (const k of AREA_ORDER) {
    for (const a of AREAS) {
      if (a.k !== k) continue;
      g.fillStyle = AREA_PAINT[k];
      g.beginPath();
      for (const r of [...a.o, ...a.i]) path(r);
      g.fill('evenodd');
      // Oil palms from above, in their rows; the banks mown in stripes.
      if (k === 'orchard' || k === 'wood' || k === 'hill') {
        g.save();
        g.beginPath();
        for (const r of [...a.o, ...a.i]) path(r);
        g.clip('evenodd');
        const b = boxOf(a.o[0]);
        if (k === 'hill') {
          g.fillStyle = 'rgba(40,66,22,0.14)';
          for (let z = b.z0; z < b.z1; z += 6) g.fillRect(X(b.x0), Z(z), b.w * PPM, 2.5 * PPM);
        } else {
          g.fillStyle = k === 'orchard' ? 'rgba(34,62,24,0.75)' : 'rgba(30,48,20,0.65)';
          let row = 0;
          for (let z = Math.max(b.z0, FINE.z0); z < Math.min(b.z1, FINE_Z1); z += 8, row++) {
            for (let x = Math.max(b.x0, FINE.x0) + (row % 2) * 4.5; x < Math.min(b.x1, FINE_X1); x += 9) {
              g.beginPath();
              g.arc(X(x + (hash(x, z) - 0.5) * 2), Z(z + (hash(z, x) - 0.5) * 2), (2.8 + hash(x, z + 1) * 1.4) * PPM, 0, 6.2832);
              g.fill();
            }
          }
        }
        g.restore();
      }
    }
  }

  // The roads, paths, drains and the kart track.
  const way = (p: [number, number][], w: number, col: string, dash?: number[]) => {
    g.strokeStyle = col;
    g.lineWidth = Math.max(1, w * PPM);
    g.lineJoin = g.lineCap = 'round';
    g.setLineDash(dash ?? []);
    g.beginPath();
    path(p, false);
    g.stroke();
    g.setLineDash([]);
  };
  const WAY_STYLE: Record<string, [string, number]> = {
    drain: ['#6d7a73', 0], water: ['#5b7480', 0], track: ['#8e7b5c', 0], path: ['#a9a597', 0], service: ['#828386', 0], road: ['#6e7073', 0], circuit: ['#5e6063', 1], kart: ['#54565a', 1],
  };
  for (const k of ['water', 'drain', 'track', 'path', 'service', 'road', 'circuit', 'kart']) {
    const [col, edged] = WAY_STYLE[k];
    for (const w of WAYS) {
      if (w.k !== k) continue;
      if (edged) way(w.p, w.w + 1.2, '#e8e8e4');
      way(w.p, w.w, col);
      if (k === 'road' && w.w >= 7) way(w.p, 0.3, '#d8d8d2', [4 * PPM, 6 * PPM]);
    }
  }

  // Run-off beside the track, from the survey: asphalt first (some painted), then the gravel traps.
  const c2 = CIRCUIT!;
  const band = (i: number, side: 1 | -1, from: (j: number) => number, to: (j: number) => number, col: string) => {
    const j = (i + 1) % SAMPLES, w = side > 0 ? c2.widthL : c2.widthR;
    const q = [[i, from(i)], [j, from(j)], [j, to(j)], [i, to(i)]].map(([s, d]) => onRoad(s * UP.ds, side * (w[s] + d)));
    g.fillStyle = g.strokeStyle = col;
    g.lineWidth = 1.5;
    g.beginPath();
    q.forEach((p, n) => (n ? g.lineTo(X(p[0]), Z(p[2])) : g.moveTo(X(p[0]), Z(p[2]))));
    g.closePath();
    g.fill();
    g.stroke();
  };
  const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
  for (const side of [1, -1] as const) {
    const data = side > 0 ? c2.left : c2.right;
    for (let i = 0; i < SAMPLES; i++) {
      if (at(data.paved, i) > 0.3) band(i, side, () => 0, (j) => at(data.paved, j), hex(RUNOFF_COLORS[at(data.col, i) & 7] ?? RUNOFF_COLORS[1]));
      if (at(data.g1, i) > 0) band(i, side, (j) => at(data.g0, j), (j) => at(data.g1, j) || at(data.g0, j), hex(GRAVEL));
    }
  }
  // Gravel is grainy.
  patches(9000, 0.6, 1.4, ['rgba(255,250,230,0.18)', 'rgba(90,80,60,0.12)'], 21);

  // The painted ground: the flag beside K1 and the rings on the mall.
  for (const p of PAINT) {
    g.fillStyle = p.c;
    g.beginPath();
    path(p.p);
    g.fill();
  }
  // The banks are grass all the way up, mown in stripes.
  g.save();
  g.beginPath();
  for (const ring of BANK_AREAS) path(ring);
  g.clip();
  g.fillStyle = '#56782f';
  g.fillRect(0, 0, W, H);
  patches(5200, 8, 46, ['rgba(108,132,52,0.22)', 'rgba(62,90,34,0.22)', 'rgba(140,128,70,0.12)', 'rgba(80,110,40,0.2)'], 1);
  g.restore();
  if (FLAG) {
    const [sx, sz, sr] = FLAG.star, [mx, mz, mr] = FLAG.moon;
    g.fillStyle = '#ffcc00';
    g.beginPath(); g.arc(X(mx), Z(mz), mr * PPM, 0, 6.2832); g.fill();
    g.fillStyle = '#2a3570';
    g.beginPath(); g.arc(X(mx + mr * 0.25), Z(mz), mr * 0.85 * PPM, 0, 6.2832); g.fill();
    g.fillStyle = '#ffcc00';
    g.beginPath();
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2, r = (i % 2 ? 0.45 : 1) * sr * PPM;
      const x = X(sx) + Math.cos(a) * r, y = Z(sz) + Math.sin(a) * r;
      if (i) g.lineTo(x, y); else g.moveTo(x, y);
    }
    g.closePath(); g.fill();
  }
  for (const r of RINGS) {
    // Thick dark rings, as seen from above.
    g.strokeStyle = 'rgba(78,74,72,0.92)';
    g.lineWidth = r.r * 0.24 * PPM;
    g.beginPath();
    g.arc(X(r.x), Z(r.z), r.r * 0.86 * PPM, 0, 6.2832);
    g.stroke();
  }
  return c;
}

/** Multiplies the painted colour by grey noise at two scales, so it isn't blurry up close. */
function grained(m: THREE.MeshStandardMaterial) {
  const uDetail = { value: detail() };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uDetail = uDetail;
    sh.vertexShader = 'varying vec2 vGround;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = (modelMatrix * vec4(transformed, 1.0)).xz;');
    sh.fragmentShader = 'varying vec2 vGround;\nuniform sampler2D uDetail;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      float grain = texture2D(uDetail, vGround / 5.0).r + texture2D(uDetail, vGround / 41.0).r - 0.5;
      diffuseColor.rgb *= 0.35 + 1.3 * clamp(grain, 0.2, 0.8);`);
  };
  return m;
}

/** A grid's patch of cells [c0, c1) × [r0, r1): positions, smooth normals and, from `color` or `uv`, its look. */
function patch(g: typeof FINE, c0: number, r0: number, c1: number, r1: number, opts: {
  uv?: (x: number, z: number) => [number, number];
  color?: (x: number, z: number) => THREE.Color;
  lower?: (x: number, z: number) => number;
  skip?: (c: number, r: number) => boolean;
}) {
  const nx = c1 - c0 + 1;
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const H = (c: number, r: number) => g.h[Math.max(0, Math.min(g.nz - 1, r)) * g.nx + Math.max(0, Math.min(g.nx - 1, c))];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const x = g.x0 + c * g.cell, z = g.z0 + r * g.cell;
      pos.push(x, H(c, r) - (opts.lower?.(x, z) ?? 0), z);
      const n = new THREE.Vector3(H(c - 1, r) - H(c + 1, r), 2 * g.cell, H(c, r - 1) - H(c, r + 1)).normalize();
      nor.push(n.x, n.y, n.z);
      if (opts.uv) uv.push(...opts.uv(x, z));
      if (opts.color) { const k = opts.color(x, z); col.push(k.r, k.g, k.b); }
    }
  }
  for (let r = r0; r < r1; r++) {
    for (let c = c0; c < c1; c++) {
      if (opts.skip?.(c, r)) continue;
      const a = (r - r0) * nx + (c - c0), b = a + 1, d = a + nx, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
  }
  if (!idx.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  if (uv.length) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (col.length) geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  return geo;
}

export function buildGround() {
  const group = new THREE.Group();
  const paintTex = texture(paint(), { aniso: 8 });
  const uvFine = (x: number, z: number): [number, number] => [(x - FINE.x0) / (FINE_X1 - FINE.x0), 1 - (z - FINE.z0) / (FINE_Z1 - FINE.z0)];
  const ground = grained(new THREE.MeshStandardMaterial({ map: paintTex, roughness: 0.96 }));
  const add = (geo: THREE.BufferGeometry | null, m: THREE.Material) => {
    if (!geo) return;
    const mesh = new THREE.Mesh(geo, m);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  };
  // Fine cells in 150 m patches, so what's behind you isn't drawn.
  const STEP = 30;
  for (let r = 0; r < FINE.nz - 1; r += STEP) {
    for (let c = 0; c < FINE.nx - 1; c += STEP) {
      add(patch(FINE, c, r, Math.min(FINE.nx - 1, c + STEP), Math.min(FINE.nz - 1, r + STEP), { uv: uvFine }), ground);
    }
  }
  // A skirt round the fine edge, so the coarse ground (lowered underneath) never shows a gap.
  const skirt: number[] = [], suv: number[] = [];
  const edge = (x0: number, z0: number, x1: number, z1: number) => {
    const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / FINE.cell);
    for (let i = 0; i < n; i++) {
      const a = i / n, b = (i + 1) / n;
      const p = [x0 + (x1 - x0) * a, z0 + (z1 - z0) * a], q = [x0 + (x1 - x0) * b, z0 + (z1 - z0) * b];
      const yp = sample(FINE, p[0], p[1]), yq = sample(FINE, q[0], q[1]);
      for (const [x, y, z] of [[p[0], yp, p[1]], [q[0], yq, q[1]], [q[0], yq - 3, q[1]], [p[0], yp, p[1]], [q[0], yq - 3, q[1]], [p[0], yp - 3, p[1]]]) { skirt.push(x, y, z); suv.push(...uvFine(x, z)); }
    }
  };
  edge(FINE.x0, FINE.z0, FINE_X1, FINE.z0);
  edge(FINE_X1, FINE.z0, FINE_X1, FINE_Z1);
  edge(FINE_X1, FINE_Z1, FINE.x0, FINE_Z1);
  edge(FINE.x0, FINE_Z1, FINE.x0, FINE.z0);
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(skirt, 3));
  sg.setAttribute('normal', new THREE.Float32BufferAttribute(skirt.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  sg.setAttribute('uv', new THREE.Float32BufferAttribute(suv, 2));
  add(sg, grained(new THREE.MeshStandardMaterial({ map: paintTex, roughness: 0.96, side: THREE.DoubleSide })));

  // Coarse cells out to the horizon, coloured by what's there.
  const boxes = AREAS.map((a) => ({ a, b: boxOf(a.o[0]) }));
  const colors: Record<string, number> = { wood: 0x35522a, orchard: 0x3f5e28, grass: GRASS, dirt: 0x93805f, hill: 0x5c8032, water: 0x5b7480, paved: 0x84868a, gravel: GRAVEL };
  const tmp = new THREE.Color(), other = new THREE.Color(0x4d6b2c);
  const colorAt = (x: number, z: number) => {
    let k = '';
    for (const { a, b } of boxes) if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && inside(a.o[0], x, z)) k = a.k;
    // Beyond the mapped land: oil palm estates and scrub, patchwork.
    tmp.setHex(k ? colors[k] : hash(Math.floor(x / 220), Math.floor(z / 220)) > 0.5 ? 0x42622a : GRASS);
    if (!k) tmp.lerp(other, hash(Math.floor(x / 90), Math.floor(z / 90)));
    return tmp.multiplyScalar(0.9 + hash(x, z) * 0.2);
  };
  const coarseMat = grained(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
  // (Three.js only runs the grain where there's a map: give it a plain white one.)
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  white.needsUpdate = true;
  coarseMat.map = white;
  const C = COARSE.cell;
  const covered = (c: number, r: number) => {
    const x = COARSE.x0 + c * C, z = COARSE.z0 + r * C;
    return x >= FINE.x0 && z >= FINE.z0 && x + C <= FINE_X1 && z + C <= FINE_Z1;
  };
  const CSTEP = 35;
  for (let r = 0; r < COARSE.nz - 1; r += CSTEP) {
    for (let c = 0; c < COARSE.nx - 1; c += CSTEP) {
      add(patch(COARSE, c, r, Math.min(COARSE.nx - 1, c + CSTEP), Math.min(COARSE.nz - 1, r + CSTEP), {
        color: colorAt,
        uv: () => [0, 0],
        lower: (x, z) => (inFine(x, z) && x > FINE.x0 && x < FINE_X1 && z > FINE.z0 && z < FINE_Z1 ? 2.5 : 0),
        skip: covered,
      }), coarseMat);
    }
  }
  return { group, material: ground };
}
