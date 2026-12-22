import { readFileSync } from 'node:fs';
import * as THREE from 'three';

// A small reader for the Polyfork GLBs (no textures, no skins, no animation): every mesh
// primitive as triangles in the model's own frame, with the names of the nodes above it.
// Enough for the offline packer (pack-vehicles.ts), which shouldn't need a browser.

export interface GlbTri {
  /** Corners in the model's frame (x, y, z) x 3. */
  p: number[];
  /** Its colour (sRGB hex), from its first corner. */
  color: number;
  /** Names of the nodes it hangs under, nearest first. */
  path: string[];
}

export interface GlbNode {
  name: string;
  /** Where the node's origin is, in the model's frame. */
  at: THREE.Vector3;
  path: string[];
}

interface Gltf {
  nodes: { name?: string; mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes: { primitives: { attributes: Record<string, number>; indices?: number; mode?: number; material?: number }[] }[];
  accessors: { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }[];
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
  materials?: { pbrMetallicRoughness?: { baseColorFactor?: number[] } }[];
  scenes?: { nodes: number[] }[];
  scene?: number;
}

const SIZE: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const C = new THREE.Color();

export function readGlb(path: string): { tris: GlbTri[]; nodes: GlbNode[] } {
  const buf = readFileSync(path);
  if (buf.toString('latin1', 0, 4) !== 'glTF') throw new Error(`${path}: not a GLB`);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen)) as Gltf;
  const binAt = 20 + jsonLen;
  const bin = buf.subarray(binAt + 8, binAt + 8 + buf.readUInt32LE(binAt));
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);

  const read = (i: number): number[] => {
    const a = gltf.accessors[i];
    const v = gltf.bufferViews[a.bufferView ?? 0];
    const n = SIZE[a.type];
    const bytes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[a.componentType as 5126]!;
    const stride = v.byteStride ?? n * bytes;
    const base = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out: number[] = [];
    for (let k = 0; k < a.count; k++) {
      for (let c = 0; c < n; c++) {
        const o = base + k * stride + c * bytes;
        let x: number;
        switch (a.componentType) {
          case 5126: x = dv.getFloat32(o, true); break;
          case 5125: x = dv.getUint32(o, true); break;
          case 5123: x = dv.getUint16(o, true); if (a.normalized) x /= 65535; break;
          case 5122: x = dv.getInt16(o, true); if (a.normalized) x = Math.max(x / 32767, -1); break;
          case 5121: x = dv.getUint8(o); if (a.normalized) x /= 255; break;
          default: x = dv.getInt8(o); if (a.normalized) x = Math.max(x / 127, -1);
        }
        out.push(x);
      }
    }
    return out;
  };

  const tris: GlbTri[] = [];
  const nodes: GlbNode[] = [];
  const visit = (i: number, parent: THREE.Matrix4, path: string[]) => {
    const nd = gltf.nodes[i];
    const local = new THREE.Matrix4();
    if (nd.matrix) local.fromArray(nd.matrix);
    else {
      local.compose(
        new THREE.Vector3(...((nd.translation ?? [0, 0, 0]) as [number, number, number])),
        new THREE.Quaternion(...((nd.rotation ?? [0, 0, 0, 1]) as [number, number, number, number])),
        new THREE.Vector3(...((nd.scale ?? [1, 1, 1]) as [number, number, number])),
      );
    }
    const world = parent.clone().multiply(local);
    const here = nd.name ? [nd.name, ...path] : path;
    if (nd.name) nodes.push({ name: nd.name, at: new THREE.Vector3().setFromMatrixPosition(world), path: here });
    if (nd.mesh !== undefined) {
      for (const prim of gltf.meshes[nd.mesh].primitives) {
        if ((prim.mode ?? 4) !== 4) continue; // triangles only
        const pos = read(prim.attributes.POSITION);
        const col = prim.attributes.COLOR_0 !== undefined ? read(prim.attributes.COLOR_0) : null;
        const csize = col ? SIZE[gltf.accessors[prim.attributes.COLOR_0].type] : 0;
        const base = gltf.materials?.[prim.material ?? -1]?.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
        const idx = prim.indices !== undefined ? read(prim.indices) : [...Array(pos.length / 3).keys()];
        const v = new THREE.Vector3();
        for (let t = 0; t + 2 < idx.length; t += 3) {
          const p: number[] = [];
          for (let k = 0; k < 3; k++) {
            const j = idx[t + k];
            v.set(pos[j * 3], pos[j * 3 + 1], pos[j * 3 + 2]).applyMatrix4(world);
            p.push(v.x, v.y, v.z);
          }
          const j = idx[t];
          if (col) C.setRGB(col[j * csize] * base[0], col[j * csize + 1] * base[1], col[j * csize + 2] * base[2], THREE.LinearSRGBColorSpace);
          else C.setRGB(base[0], base[1], base[2], THREE.LinearSRGBColorSpace);
          tris.push({ p, color: C.getHex(), path: here });
        }
      }
    }
    for (const c of nd.children ?? []) visit(c, world, here);
  };
  const roots = gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? gltf.nodes.map((_, i) => i);
  for (const r of roots) visit(r, new THREE.Matrix4(), []);
  return { tris, nodes };
}

export const hex6 = (c: number) => '#' + c.toString(16).padStart(6, '0');
