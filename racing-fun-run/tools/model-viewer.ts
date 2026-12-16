import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { randomRider, setLights, type CarMesh } from '../src/vehicle/carMesh.ts';
import { BIKE, BUS, CAR_TYPES, LORRY, LORRY_BIG, PICKUP, SPORTS, TANKER, type CarType } from '../src/vehicle/carTypes.ts';
import { buildGt3Mesh, loadGt3 } from '../src/vehicle/gt3.ts';
import { loadNpcModels, npcCarMesh } from '../src/vehicle/npcModels.ts';

// Dev only: every vehicle the game draws from a model, side by side on a road, with the lamps working. Open
// /tools/model-viewer.html on the dev server. Buttons: camera from behind / in front / the side / above, lights
// (night), brake, indicators.

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fb8cc);
const hemi = new THREE.HemisphereLight(0xdfefff, 0x4a5a3a, 1.6);
const sun = new THREE.DirectionalLight(0xfff2e0, 2.2);
sun.position.set(20, 30, 15);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 30, bottom: -30 });
scene.add(hemi, sun);
const road = new THREE.Mesh(new THREE.PlaneGeometry(160, 40), new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.95 }));
road.rotation.x = -Math.PI / 2;
road.receiveShadow = true;
scene.add(road);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 500);
const controls = new OrbitControls(camera, renderer.domElement);

const models = `${import.meta.env.BASE_URL}models/`;
await Promise.all([loadGt3(`${models}gt3.glb`), loadNpcModels(models)]);

const row: [CarType, number][] = [
  [BIKE, 0x1f4e9c], [CAR_TYPES.kompak, 0xb3202a], [CAR_TYPES.hatch, 0x2e6b46], [CAR_TYPES.sedan, 0xc7cacf], [CAR_TYPES.mpv, 0xf2f2f2],
  [PICKUP, 0x2b2e33], [SPORTS, 0xf2c400], [LORRY, 0x1f4e9c], [LORRY_BIG, 0xf2f2f2], [TANKER, 0xf2f2f2], [BUS, 0x1f4e9c],
];
const cars: CarMesh[] = [];
let x = 0;
for (const [t, color] of row) {
  const m = t.sports ? buildGt3Mesh(color) : npcCarMesh(t, color, t.bike ? randomRider() : null);
  if (!m) { console.warn('no model for', t.key); continue; }
  x += t.width / 2 + 1.2;
  m.root.position.set(-x, 0, 0); // left of each other (+X is a vehicle's left; we look from behind)
  m.root.traverse((o) => { o.castShadow = true; });
  scene.add(m.root);
  cars.push(m);
  x += t.width / 2 + 1.2;
}
const mid = -x / 2;

const state = { night: false, brake: false, ind: true };
const far = x * 0.85;
const views: Record<string, () => void> = {
  behind: () => { camera.position.set(mid, 5, -far); controls.target.set(mid, 1, 0); },
  front: () => { camera.position.set(mid, 5, far); controls.target.set(mid, 1, 0); },
  side: () => { camera.position.set(mid + far, 6, 6); controls.target.set(mid, 1, 0); },
  above: () => { camera.position.set(mid, far, -far * 0.4); controls.target.set(mid, 0, 0); },
  // Close ups, from behind: the first four (the moped and the small cars), and the rest.
  near1: () => { camera.position.set(-6, 2.2, -9); controls.target.set(-6, 0.8, 0); },
  near2: () => { camera.position.set(mid - 8, 3, -16); controls.target.set(mid - 8, 1, 0); },
};
const ui = document.getElementById('ui')!;
const button = (label: string, fn: () => void) => {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = fn;
  ui.appendChild(b);
};
for (const k of Object.keys(views)) button(k, () => { views[k](); controls.update(); });
button('night', () => { state.night = !state.night; hemi.intensity = state.night ? 0.15 : 1.6; sun.intensity = state.night ? 0.05 : 2.2; scene.background = new THREE.Color(state.night ? 0x0c1018 : 0x9fb8cc); });
button('brake', () => { state.brake = !state.brake; });
button('indicators', () => { state.ind = !state.ind; });
views[new URLSearchParams(location.search).get('view') ?? 'behind']();
controls.update();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
renderer.setAnimationLoop((ms) => {
  const blink = state.ind && Math.floor(ms / 385) % 2 === 0;
  cars.forEach((m, i) => setLights(m, { head: state.night ? 2.2 : 0.25, brake: state.brake, night: state.night, left: blink && i % 2 === 0, right: blink && i % 2 === 1 }));
  renderer.render(scene, camera);
});
