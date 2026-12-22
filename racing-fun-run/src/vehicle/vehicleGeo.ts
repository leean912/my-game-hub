import * as THREE from 'three';

// What your bike and its rider are drawn with: one material that paints the painted parts, lights the
// lamps and makes it all shine in the rain, in the shader. Copied from Rempit Run's vehicleGeo.ts (without
// its pack of vehicle models and its street lamps), so bikeParts.ts and sculpt.ts are the same files there.
//
// Attributes on top of position / normal / color:
//   paint  0 = keep the colour (matt trim), 1 = the vehicle's paint, 3 = glass, 4 = keep the colour, but shiny
//   lamp   0 = none, 1 head, 2 tail, 3 reversing, 4 left indicator, 5 right indicator, 6 left mirror, 7 right mirror
//   hub    a wheel's axle (xyz) and w: 0 not a wheel (the bike's wheels are meshes of their own)

export interface LampSpots { head: THREE.Vector3[]; tail: THREE.Vector3[] }

const VERT_PARS = /* glsl */ `
attribute float paint;
attribute float lamp;
attribute vec4 hub;
uniform vec3 uPaint;
uniform vec3 uExtra;
uniform vec4 uLampA;
uniform float uLampB;
uniform vec2 uWheel;
uniform vec2 uSway;
uniform vec2 uMirrors;
varying vec3 vGlow;
varying vec2 vGloss;
varying vec3 vSpot;
mat3 vehWheel(float w) {
  float c = cos(uWheel.x), s = sin(uWheel.x);
  mat3 spin = mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c);
  if (w > 0.0) return spin;
  float c2 = cos(uWheel.y), s2 = sin(uWheel.y);
  return mat3(c2, 0.0, -s2, 0.0, 1.0, 0.0, s2, 0.0, c2) * spin;
}
`;
const FRAG_PARS = /* glsl */ `
uniform mat3 normalMatrix;
uniform vec4 uDents[MAX_DENTS];
uniform int uDentN;
uniform float uWet;
uniform float uFade;
varying vec3 vGlow;
varying vec2 vGloss;
varying vec3 vSpot;
`;
/** A vehicle can take this many dents (more kicks replace the oldest). */
const MAX_DENTS = 4;

/** How wet everything is (0..1, shared by every vehicle): shinier in the rain. */
const WET = { value: 0 };
export const setVehicleWet = (w: number) => { WET.value = w; };

/**
 * A vehicle's material: its paint colour (`paint`), lamps (`lamps`: head, tail, reversing, left,
 * right brightness), wheels (`wheels`: spin and steer, radians), how it leans on its springs
 * (`sway`: nose down +, over to its right +, radians), which mirrors are gone (`dropMirror`) and
 * the dents in its doors (`dent`). On an InstancedMesh the paint is each instance's colour instead.
 */
export class VehicleMaterial extends THREE.MeshStandardMaterial {
  readonly u = {
    uPaint: { value: new THREE.Color(1, 1, 1) },
    uExtra: { value: new THREE.Color(1, 1, 1) },
    uLampA: { value: new THREE.Vector4(0, 0, 0, 0) }, // (a Vector4's w starts at 1)
    uLampB: { value: 0 },
    uWheel: { value: new THREE.Vector2() },
    uSway: { value: new THREE.Vector2() },
    uMirrors: { value: new THREE.Vector2(1, 1) },
    /** Per dent: which side (+1 left, -1 right), height, how far along, radius. */
    uDents: { value: Array.from({ length: MAX_DENTS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uDentN: { value: 0 },
    uWet: WET,
    uFade: { value: 0 },
  };
  private nextDent = 0;

  constructor(paint = 0xffffff) {
    super({ vertexColors: true, roughness: 0.5, metalness: 0.15 });
    this.u.uPaint.value.setHex(paint);
    this.defines = { ...this.defines, MAX_DENTS };
    this.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.u);
      s.vertexShader = s.vertexShader
        .replace('#include <color_pars_vertex>', '#include <color_pars_vertex>\n' + VERT_PARS)
        .replace('#include <color_vertex>', /* glsl */ `#include <color_vertex>
          float vehP = paint < 2.5 ? min(paint, 1.0) : 0.0;
          #ifdef USE_INSTANCING_COLOR
            vColor.rgb = mix(color.rgb, instanceColor.rgb, vehP);
          #else
            vColor.rgb = mix(color.rgb, paint > 1.5 ? uExtra : uPaint, vehP);
          #endif
          // Darker down by the road, where the sky doesn't reach.
          vColor.rgb *= 0.5 + 0.5 * smoothstep(0.05, 0.8, position.y);
          // Roughness, metalness: matt trim, paint, glass.
          vGloss = paint < 0.5 ? vec2(0.78, 0.05) : paint > 2.5 && paint < 3.5 ? vec2(0.07, 0.55) : vec2(0.3, 0.12);
          vGlow = lamp < 0.5 || lamp > 5.5 ? vec3(0.0)
            : lamp < 1.5 ? vec3(1.0, 0.92, 0.78) * uLampA.x
            : lamp < 2.5 ? vec3(1.0, 0.0, 0.0) * uLampA.y
            : lamp < 3.5 ? vec3(1.0) * uLampA.z
            : lamp < 4.5 ? vec3(1.0, 0.5, 0.04) * uLampA.w
            : vec3(1.0, 0.5, 0.04) * uLampB;
          vSpot = hub.w != 0.0 ? vec3(0.0) : position;`)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nif (hub.w != 0.0) objectNormal = vehWheel(hub.w) * objectNormal;')
        .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
          if (hub.w != 0.0) transformed = hub.xyz + vehWheel(hub.w) * (transformed - hub.xyz);
          else {
            // The body leans on its springs (small angles), about axle height; the wheels stay on the road.
            float h = position.y - 0.4;
            transformed += vec3(-uSway.y * h, uSway.y * position.x - uSway.x * position.z, uSway.x * h);
            // A mirror that's been knocked off isn't there.
            if (lamp > 5.5 && (lamp < 6.5 ? uMirrors.x : uMirrors.y) < 0.5) transformed = vec3(0.0, 0.5, 0.0);
          }`);
      s.fragmentShader = s.fragmentShader
        .replace('#include <color_pars_fragment>', '#include <color_pars_fragment>\n' + FRAG_PARS)
        .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
          // See-through: this share of its pixels left out, evenly spread.
          if (uFade > 0.0 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) < uFade) discard;
          // Dents where you kicked it: a crumpled hollow, its walls catching the light, scuffed in the middle.
          vec3 vehTilt = vec3(0.0);
          float vehScuff = 0.0;
          for (int i = 0; i < uDentN; i++) {
            vec4 d = uDents[i];
            if (vSpot.x * d.x <= 0.0) continue;
            vec2 q = (vSpot.zy - d.zy) / vec2(d.w, d.w * 0.7);
            float r = length(q), a = atan(q.y, q.x);
            r *= 1.0 + 0.16 * sin(a * 3.0 + d.z * 7.0) + 0.09 * sin(a * 7.0 + d.y * 40.0);
            if (r >= 1.0) continue;
            vehTilt += vec3(0.0, q.y, q.x) / max(length(q), 0.05) * sin(r * 3.14159) * 1.1;
            vehTilt += vec3(0.0, sin(q.x * 9.0 + d.z * 5.0), cos(q.y * 8.0)) * 0.22 * (1.0 - r);
            vehScuff = max(vehScuff, smoothstep(1.0, 0.35, r));
          }
          diffuseColor.rgb *= 1.0 - 0.45 * vehScuff;`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(vGloss.x, min(vGloss.x, 0.3), uWet * 0.8) + 0.25 * vehScuff;')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vGloss.y;')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (vehScuff > 0.0) normal = normalize(normal - normalMatrix * vehTilt);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vGlow;');
    };
  }

  set paint(hex: number) { this.u.uPaint.value.setHex(hex); }
  get paint() { return this.u.uPaint.value.getHex(); }
  set extra(hex: number) { this.u.uExtra.value.setHex(hex); }

  lamps(head: number, tail: number, rev: number, left: number, right: number) {
    this.u.uLampA.value.set(head, tail, rev, left);
    this.u.uLampB.value = right;
  }

  /** How see-through it is (0 solid .. 1 gone). */
  set fade(k: number) { this.u.uFade.value = k; }
  get fade() { return this.u.uFade.value; }

  wheels(spin: number, steer = 0) { this.u.uWheel.value.set(spin, steer); }

  sway(pitch: number, roll: number) { this.u.uSway.value.set(pitch, roll); }

  dropMirror(i: number) { this.u.uMirrors.value.setComponent(i, 0); }

  /** Dent the side (+1 left, -1 right) at this height and this far along (m from the middle), `r` across. */
  dent(side: number, y: number, z: number, r: number) {
    this.u.uDents.value[this.nextDent].set(side, y, z, r);
    this.nextDent = (this.nextDent + 1) % MAX_DENTS;
    this.u.uDentN.value = Math.min(MAX_DENTS, this.u.uDentN.value + 1);
  }
}
