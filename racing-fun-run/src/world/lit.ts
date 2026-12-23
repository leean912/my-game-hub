import * as THREE from 'three';

// Materials that street lights shine on, and textures painted in code. Nothing here knows about the map.
//
// Street lighting is worked out once, when a piece of the world is built, and stored in its geometry:
// attribute `lit` is the light falling on each corner (linear rgb), `em` how much a part glows by itself (a
// lamp's lens, a booth's window). Both only show after dark (STREET.uStreet, 0..1), so hundreds of street
// lights cost nothing. A geometry without the attributes simply isn't lit.

export const STREET = { uStreet: { value: 0 } };

/** How quickly mist swallows light (per metre; 0: clear air). Haze is three.js's own fog, but lamps and beams are drawn without it: they fade by this. */
export const MIST = { uMist: { value: 0 } };

type Shader = THREE.WebGLProgramParametersWithUniforms;

/** Under a street light (this much of it) you hardly notice the moon, or the shadows it throws. */
export const MOONLESS = (lit: string) => `{ vec3 l = ${lit}; reflectedLight.directDiffuse *= 1.0 - 0.8 * min(1.0, (l.r + l.g) * 0.8); }`;

/** Let the street lights fall on a material (geometry attributes `lit`, `em`). `more`: further changes to its shader. */
export function streetLit<T extends THREE.MeshStandardMaterial>(m: T, more?: (sh: Shader) => void): T {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, STREET);
    sh.vertexShader = 'attribute vec3 lit;\nattribute float em;\nvarying vec4 vLit;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvLit = vec4(lit, em);');
    sh.fragmentShader = 'uniform float uStreet;\nvarying vec4 vLit;\n' + sh.fragmentShader
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * (vLit.rgb + vLit.a) * uStreet;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${MOONLESS('vLit.rgb * uStreet')}`);
    more?.(sh);
  };
  m.customProgramCacheKey = () => (more ? `street+${more}` : 'street');
  return m;
}

/** A material of the highway's. */
export const mat = (color: number, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => streetLit(new THREE.MeshStandardMaterial({ color, roughness: 0.9, ...o }));

/** A soft-edged random pattern that tiles: `cells` across, -1..1. */
export function tileNoise(cx: number, cy: number, seed: number) {
  const h = (i: number, j: number) => {
    const v = Math.sin((((i % cx) + cx) % cx) * 127.1 + (((j % cy) + cy) % cy) * 311.7 + seed * 74.7) * 43758.5453;
    return (v - Math.floor(v)) * 2 - 1;
  };
  const s = (t: number) => t * t * (3 - 2 * t);
  /** u, v: 0..1 over the tile. */
  return (u: number, v: number) => {
    const x = u * cx, y = v * cy, i = Math.floor(x), j = Math.floor(y), fx = s(x - i), fy = s(y - j);
    const a = h(i, j) + (h(i + 1, j) - h(i, j)) * fx, b = h(i, j + 1) + (h(i + 1, j + 1) - h(i, j + 1)) * fx;
    return a + (b - a) * fy;
  };
}

/** Paint a texture pixel by pixel (`f(u, v)`: sRGB 0..255), tiling. Null outside a browser. */
export function pixelTexture(w: number, h: number, f: (u: number, v: number) => [number, number, number], srgb = true): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!, img = g.createImageData(w, h);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i += 4) {
      const c = f((x + 0.5) / w, 1 - (y + 0.5) / h);
      img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
