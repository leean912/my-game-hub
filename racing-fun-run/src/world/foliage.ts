import type * as THREE from 'three';

// What the plants of both maps do in their shaders (from Rempit Run's flora.ts): they sway in the wind, each in its own
// time, the taller the further, and the light comes through their leaves.

const WIND = { uTime: { value: 0 }, uWind: { value: 0.4 } };

/** Every frame: how hard it's blowing (0.4: a calm day, 3 and up: a storm). */
export function blow(dt: number, wind: number) {
  WIND.uTime.value += dt;
  WIND.uWind.value = wind;
}

/** Let the plants drawn with a material sway: instances of a geometry that stands on y = 0. (Call it from onBeforeCompile.) */
export function sway(sh: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(sh.uniforms, WIND);
  sh.vertexShader = 'uniform float uTime, uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
    #ifdef USE_INSTANCING
    {
      float ph = instanceMatrix[3].x * 0.11 + instanceMatrix[3].z * 0.13;
      float k = uWind * max(0.0, position.y - 0.3);
      transformed.x += k * (0.02 * sin(uTime * 1.6 + ph) + 0.012 * sin(uTime * 4.7 + ph * 2.0 + position.z * 1.3));
      transformed.z += k * (0.016 * cos(uTime * 1.3 + ph * 1.4) + 0.012 * sin(uTime * 5.3 + ph + position.x * 1.3));
    }
    #endif`);
}

/** The far side of a leaf: the light comes through it, a bit dimmer (rather than none reaching it). For a double-sided material. */
export function lightThrough(sh: THREE.WebGLProgramParametersWithUniforms) {
  sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nif (!gl_FrontFacing) { normal = -normal; diffuseColor.rgb *= 0.66; }');
}
