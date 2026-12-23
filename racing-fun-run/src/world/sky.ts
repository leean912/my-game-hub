import * as THREE from 'three';

// The sky: painted once per time of day into a texture (gradient, sun and its haze, clouds lit
// from the sun's side, moon, stars, and the glow of KL over the horizon at night), which the
// dome around you shows. The same picture, with the ground under it, lights the scene and
// reflects in paint, glass, steel and the wet road (scene.environment).

export interface SkyLook {
  /** Overhead, a third of the way up, and at the horizon. */
  top: number;
  mid: number;
  horizon: number;
  /** Which way the sun (or the moon) is, and how it colours the haze around it. */
  sunDir: [number, number, number];
  sun: number;
  haze: number;
  /** Size of the disc (0: hidden behind the clouds). */
  disc: number;
  /** Clouds: how much of the sky (0..1), lit side, shaded side. */
  clouds: number;
  cloudLit: number;
  cloudDark: number;
  stars: number;
  /** The city's glow at the horizon, towards KL (0: none). */
  city: number;
  /** What's under the horizon in reflections. */
  ground: number;
}

const W = 3072, H = 768;
/** The picture runs from a little under the horizon up to straight overhead. */
const LOW = -0.09;

const PAINT = /* glsl */ `
varying vec2 vUv;
uniform vec3 uTop, uMid, uHor, uSunDir, uSun, uLit, uDark, uCity, uCityDir;
uniform float uHaze, uDisc, uClouds, uStars, uGlow;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float hash3(vec3 p) { p = fract(p * vec3(443.897, 441.423, 437.195)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 6; i++) { s += a * noise(p); p = r * p * 2.03 + 17.1; a *= 0.5; }
  return s;
}
// Puffy: rounded tops rather than wisps.
float puff(vec2 p) {
  float a = 0.5, s = 0.0;
  mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 6; i++) { s += a * (1.0 - abs(noise(p) * 2.0 - 1.0)); p = r * p * 2.1 + 9.7; a *= 0.48; }
  return s;
}
float cover(vec2 p) {
  vec2 warp = vec2(fbm(p * 0.7), fbm(p * 0.7 + 31.0)) - 0.5;
  return fbm(p * 0.55 + warp * 0.8) * 0.62 + puff(p * 1.1 + warp) * 0.42;
}
void main() {
  float az = (vUv.x - 0.5) * 6.2831853, el = mix(${LOW.toFixed(3)}, 1.5707963, vUv.y);
  vec3 d = vec3(cos(el) * cos(az), sin(el), cos(el) * sin(az));
  float h = max(d.y, 0.0);
  vec3 c = mix(uHor, uMid, smoothstep(0.0, 0.26, h));
  c = mix(c, uTop, smoothstep(0.14, 0.85, h));
  float s = max(dot(d, uSunDir), 0.0);
  c += uSun * uHaze * (pow(s, 5.0) * 0.28 + pow(s, 26.0) * 0.4) * (1.0 - 0.5 * h);
  // Stars, thinning out into the haze.
  if (uStars > 0.0) {
    vec3 q = d * 260.0;
    vec3 cell = floor(q);
    float r = hash3(cell);
    float star = step(0.9972, r) * smoothstep(0.55, 0.0, length(fract(q) - 0.5));
    c += vec3(0.8, 0.88, 1.0) * star * (0.3 + 0.9 * fract(r * 7919.0)) * uStars * smoothstep(0.05, 0.4, h);
  }
  float ang = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
  float disc = uDisc > 0.0 ? smoothstep(uDisc, uDisc * 0.82, ang) : 0.0;
  c += uSun * (disc * 6.0 + (uDisc > 0.0 ? exp(-ang / (uDisc * 3.5)) * 0.9 : 0.0));
  // KL lights up the haze.
  float city = pow(max(dot(normalize(vec3(d.x, 0.0, d.z)), uCityDir), 0.0), 9.0) * exp(-h * 8.5) * uGlow;
  c = mix(c, uCity, city * 0.8);
  // Clouds, on a flat layer overhead.
  if (d.y > 0.0 && uClouds > 0.0) {
    vec2 p = d.xz / (d.y + 0.11) * 1.15 + 3.7;
    float n = cover(p);
    float lo = mix(0.78, 0.3, uClouds);
    float a = smoothstep(lo, lo + mix(0.13, 0.32, uClouds), n) * smoothstep(0.015, 0.13, d.y);
    if (a > 0.0) {
      vec2 toSun = normalize(uSunDir.xz + 1e-4) * 0.13;
      float lit = clamp(0.62 + (n - cover(p + toSun)) * 3.4, 0.0, 1.0);
      lit = mix(lit, 0.0, smoothstep(lo + 0.12, lo + 0.42, n) * 0.45);
      vec3 cc = mix(uDark, uLit, lit) + uSun * pow(s, 8.0) * uHaze * 0.5 * (1.0 - a * 0.6);
      cc = mix(cc, uCity * 1.25, city * 0.9);
      cc = mix(cc, uHor, (1.0 - smoothstep(0.0, 0.3, d.y)) * 0.6);
      c = mix(c, cc, a * 0.94);
    }
  }
  gl_FragColor = vec4(min(c, vec3(24.0)), 1.0);
}`;

/** Look the sky up by direction. */
const SAMPLE = /* glsl */ `
uniform sampler2D uSky;
vec3 skyAt(vec3 d) {
  float az = atan(d.z, d.x) / 6.2831853 + 0.5, v = (asin(clamp(d.y, -1.0, 1.0)) - (${LOW.toFixed(3)})) / (1.5707963 - (${LOW.toFixed(3)}));
  return texture2D(uSky, vec2(az, max(v, 0.002))).rgb;
}`;

const DOME_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

export class Sky {
  /** The dome: keep it around the camera. */
  readonly dome: THREE.Mesh;
  /** Mist over all of it: its colour as it's shown (0..1, like fog's), and how thick (w, 0..1). */
  readonly mist = { value: new THREE.Vector4() };
  /** For scene.environment (null without a renderer). */
  environment: THREE.Texture | null = null;
  private renderer: THREE.WebGLRenderer | null;
  private rt: THREE.WebGLRenderTarget | null = null;
  private paint: THREE.ShaderMaterial;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envScene = new THREE.Scene();
  private envMat: THREE.ShaderMaterial;

  constructor(renderer: THREE.WebGLRenderer | null) {
    this.renderer = renderer;
    const col = () => ({ value: new THREE.Color() });
    this.paint = new THREE.ShaderMaterial({
      uniforms: {
        uTop: col(), uMid: col(), uHor: col(), uSun: col(), uLit: col(), uDark: col(), uCity: col(),
        uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uCityDir: { value: new THREE.Vector3(0, 0, -1) },
        uHaze: { value: 1 }, uDisc: { value: 0 }, uClouds: { value: 0 }, uStars: { value: 0 }, uGlow: { value: 0 },
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: PAINT,
      depthTest: false, depthWrite: false, toneMapped: false,
    });
    if (renderer) {
      this.rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthBuffer: false });
      this.rt.texture.wrapS = THREE.RepeatWrapping;
    }
    const uSky = { value: this.rt?.texture ?? null };
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(3400, 32, 20), new THREE.ShaderMaterial({
      uniforms: { uSky, uMist: this.mist }, vertexShader: DOME_VERT,
      fragmentShader: `varying vec3 vDir; uniform vec4 uMist; ${SAMPLE} void main() { gl_FragColor = vec4(skyAt(normalize(vDir)), 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, uMist.rgb, uMist.a);\n}`,
      side: THREE.BackSide, depthWrite: false, fog: false,
    }));
    this.dome.renderOrder = -10;
    this.dome.frustumCulled = false;
    // What things reflect: the sky, and the road and land under it.
    this.envMat = new THREE.ShaderMaterial({
      uniforms: { uSky, uGround: col(), uHor: this.paint.uniforms.uHor }, vertexShader: DOME_VERT,
      fragmentShader: `varying vec3 vDir; uniform vec3 uGround, uHor; ${SAMPLE} void main() { vec3 d = normalize(vDir); vec3 g = mix(uHor * 0.45 + uGround * 0.55, uGround, smoothstep(0.0, -0.35, d.y)); gl_FragColor = vec4(mix(g, min(skyAt(d), vec3(5.0)), smoothstep(-0.03, 0.02, d.y)), 1.0); }`,
      side: THREE.BackSide, depthWrite: false, toneMapped: false,
    });
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 20), this.envMat));
  }

  /** Paint it. `cityDir`: which way KL is. */
  set(L: SkyLook, cityDir: THREE.Vector3) {
    const u = this.paint.uniforms;
    u.uTop.value.setHex(L.top);
    u.uMid.value.setHex(L.mid);
    u.uHor.value.setHex(L.horizon);
    u.uSun.value.setHex(L.sun);
    u.uLit.value.setHex(L.cloudLit);
    u.uDark.value.setHex(L.cloudDark);
    u.uCity.value.setHex(L.city);
    u.uSunDir.value.set(...L.sunDir).normalize();
    u.uCityDir.value.copy(cityDir).setY(0).normalize();
    u.uHaze.value = L.haze;
    u.uDisc.value = L.disc;
    u.uClouds.value = L.clouds;
    u.uStars.value = L.stars;
    u.uGlow.value = L.city ? 1 : 0;
    this.envMat.uniforms.uGround.value.setHex(L.ground);
    const r = this.renderer;
    if (!r || !this.rt) return;
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.paint);
    quad.frustumCulled = false;
    const was = r.getRenderTarget(), shadows = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.rt);
    r.render(quad, new THREE.Camera());
    r.setRenderTarget(was);
    quad.geometry.dispose();
    const pm = new THREE.PMREMGenerator(r);
    const env = pm.fromScene(this.envScene, 0.02, 1, 100);
    r.shadowMap.autoUpdate = shadows;
    this.envRT?.dispose();
    this.envRT = env;
    this.environment = env.texture;
    pm.dispose();
  }
}
