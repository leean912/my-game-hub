import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Mesher } from './facadeKit.ts';
import { MAP } from './mapData.ts';
import { hasDOM, of, surfaceMaterial } from './surface.ts';

// What lies beyond the streets round the play area: the suburb going on, in rows of roofs and
// trees (you see those from above), and blocks of flats on the horizon with their windows
// lit at night. Made up, and in the haze.

function seeded(seed: number) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Windows on one of these pictures, each way; a window and the wall round it is 3.2 m. */
const WINDOWS = 16, PITCH = 3.2;

/** A wall of flats: windows, balconies and the lines of the floors, and which windows are lit at night. */
function flatsTextures() {
  if (!hasDOM) return null;
  const px = 32, size = WINDOWS * px, rnd = seeded(808);
  const paint = (draw: (g: CanvasRenderingContext2D) => void) => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    draw(c.getContext('2d')!);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  };
  const map = paint((g) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, size, size);
    for (let j = 0; j < WINDOWS; j++) {
      g.fillStyle = 'rgba(0,0,0,0.13)';
      g.fillRect(0, j * px, size, 3);
      for (let i = 0; i < WINDOWS; i++) {
        const x = i * px, y = j * px, deep = i % 4 === 1; // every fourth bay is balconies
        g.fillStyle = deep ? '#4b5258' : ['#5d6f7e', '#4f6171', '#6c7f8d'][Math.floor(rnd() * 3)];
        g.fillRect(x + (deep ? 1 : 7), y + 8, deep ? px - 2 : px - 14, deep ? px - 12 : 15);
        if (deep) { g.fillStyle = '#d9d9d4'; g.fillRect(x + 1, y + 20, px - 2, 8); }
      }
    }
  });
  const glow = paint((g) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, size, size);
    for (let j = 0; j < WINDOWS; j++) for (let i = 0; i < WINDOWS; i++) {
      if (rnd() > 0.42) continue;
      const deep = i % 4 === 1;
      g.fillStyle = ['#ffd9a0', '#ffe9c4', '#e8f1ff', '#ffc77d'][Math.floor(rnd() * 4)];
      g.fillRect(i * px + (deep ? 1 : 7), j * px + 8, deep ? px - 2 : px - 14, deep ? 12 : 15);
    }
  });
  return { map, glow };
}

/** Upright walls of a block, their windows counted in whole ones, tinted. */
function blockOfFlats(x: number, z: number, w: number, d: number, h: number, yaw: number, tint: THREE.Color, slip: number) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, cols = [d, d, w, w], c = new Float32Array(uv.count * 3);
  for (let f = 0; f < 4; f++) {
    const face = f < 2 ? f : f + 2; // left, right, (top, bottom,) front, back
    for (let k = 0; k < 4; k++) {
      const i = face * 4 + k;
      uv.setXY(i, (uv.getX(i) * Math.round(cols[f] / PITCH)) / WINDOWS + (slip + f * 3) / WINDOWS, (uv.getY(i) * Math.round(h / PITCH)) / WINDOWS);
    }
  }
  for (let k = 8; k < 16; k++) uv.setXY(k, 0.002, 0.002); // the roof: plain wall
  for (let i = 0; i < uv.count; i++) c.set([tint.r, tint.g, tint.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g.rotateY(yaw).translate(x, h / 2, z);
}

const WALLS = ['#d8d3c8', '#cfd4d6', '#e2dccf', '#c4c9cc', '#dcc9b4', '#c9d2c6', '#d9c3bb', '#b9c3cc'];
const ROOFS = ['#a4553d', '#93503f', '#b0674a', '#7d5a50', '#8d8a84', '#9c5a48'];

/** Build it into `group`; `glowMats`: materials whose brightness the time of day sets. */
export function buildSkyline(group: THREE.Group, glowMats: THREE.MeshStandardMaterial[]) {
  const rnd = seeded(4242), cb = MAP.ctxBounds;

  // The suburb: rows of terrace houses back to back, trees in between, out to where the haze has them.
  const town = new Mesher();
  const out = (x: number, z: number, pad: number) => x > cb.x1 + pad || x < cb.x0 - pad || z > cb.z1 + pad || z < cb.z0 - pad;
  const step = 96;
  for (let i = -9; i <= 9; i++) for (let j = -9; j <= 9; j++) {
    const cx = i * step + (rnd() - 0.5) * 20, cz = j * step + (rnd() - 0.5) * 20, far = Math.hypot(cx, cz);
    if (!out(cx, cz, 58) || far > 900) continue;
    const yaw = (Math.floor(rnd() * 4) * Math.PI) / 4 + (rnd() - 0.5) * 0.2, sin = Math.sin(yaw), cos = Math.cos(yaw);
    if (rnd() < 0.14) continue; // a field, a school's grounds
    const wall = WALLS[Math.floor(rnd() * WALLS.length)], roof = of('tile', ROOFS[Math.floor(rnd() * ROOFS.length)]);
    for (let r = -1; r <= 1; r++) {
      const long = 56 + rnd() * 18, off = r * 27, x = cx + sin * off, z = cz + cos * off, h = 5.6 + rnd(), D = 6.4;
      town.block(x, h / 2, z, long, h, D * 2, wall, yaw);
      const at = (a: number, y: number, b: number): [number, number, number] => [x + cos * a + sin * b, y, z - sin * a + cos * b];
      const e = long / 2 + 0.4, ridge = h + 2.6;
      town.quad(at(-e, h, D + 0.7), at(e, h, D + 0.7), at(e, ridge, 0), at(-e, ridge, 0), roof);
      town.quad(at(e, h, -D - 0.7), at(-e, h, -D - 0.7), at(-e, ridge, 0), at(e, ridge, 0), roof);
      town.tri(at(e, h, D), at(e, h, -D), at(e, ridge, 0), wall);
      town.tri(at(-e, h, -D), at(-e, h, D), at(-e, ridge, 0), wall);
    }
  }
  group.add(town.build(surfaceMaterial(), {}, true));

  const bush = new THREE.IcosahedronGeometry(1, 0), n = 900;
  const trees = new THREE.InstancedMesh(bush, new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true }), n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  let k = 0;
  for (let i = 0; i < n * 4 && k < n; i++) {
    const a = rnd() * Math.PI * 2, r = 330 + Math.sqrt(rnd()) * 560, x = Math.cos(a) * r, z = Math.sin(a) * r, s = 2.5 + rnd() * 3.5;
    if (!out(x, z, 8)) continue;
    m.compose(new THREE.Vector3(x, s * 0.9, z), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6), new THREE.Vector3(s, s * (0.8 + rnd() * 0.4), s));
    trees.setMatrixAt(k, m);
    trees.setColorAt(k++, c.set(['#3f6b2f', '#4a7a34', '#557f3a', '#5b8a3c', '#3b5f2c'][Math.floor(rnd() * 5)]));
  }
  trees.count = k;
  trees.computeBoundingSphere();
  group.add(trees);

  // Flats and offices on the horizon, some in pairs or groups.
  const parts: THREE.BufferGeometry[] = [];
  const tint = new THREE.Color();
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * Math.PI * 2 + (rnd() - 0.5) * 0.12, r = 560 + rnd() * 330, x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (!out(x, z, 40)) continue;
    const h = 32 + rnd() ** 1.5 * 95, w = 18 + rnd() * 26, d = 14 + rnd() * 8, yaw = rnd() * Math.PI, twins = rnd() < 0.4 ? 2 : 1;
    tint.set(WALLS[Math.floor(rnd() * WALLS.length)]);
    for (let t = 0; t < twins; t++) {
      const px = x + Math.cos(yaw) * t * (w + 14), pz = z - Math.sin(yaw) * t * (w + 14), slip = Math.floor(rnd() * WINDOWS);
      parts.push(blockOfFlats(px, pz, w, d, h, yaw, tint, slip));
      parts.push(blockOfFlats(px, pz, w * 0.3, d * 0.6, h + 5, yaw, tint, slip)); // the lift house on top
      if (rnd() < 0.5) parts.push(blockOfFlats(px, pz, w + 16, d + 14, 12, yaw, tint, slip)); // its car park
    }
  }
  const pictures = flatsTextures();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, map: pictures?.map ?? null, emissiveMap: pictures?.glow ?? null, emissive: pictures ? 0xffffff : 0x000000, roughness: 0.8 });
  mat.userData.glow = 0.5;
  glowMats.push(mat);
  const flats = new THREE.Mesh(mergeGeometries(parts.map((p) => { const f = p.toNonIndexed(); p.dispose(); return f; }), false)!, mat);
  flats.matrixAutoUpdate = false;
  group.add(flats);
}
