import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VEHICLE_NIGHT, buildBikeMesh, buildCarMesh, setLights, type CarMesh } from '../src/vehicle/carMesh.ts';
import { ALL_TYPES, SPORTS, colorFor } from '../src/vehicle/carTypes.ts';
import { buildSportsCar, loadGt3 } from '../src/vehicle/gt3.ts';
import { randomRider } from '../src/vehicle/people.ts';
import { loadVehicleModels } from '../src/vehicle/vehicleGeo.ts';

// Dev only: every vehicle in the game (and a container lorry, which it leaves out), in rows, with the lamps working.
// Open /tools/model-viewer.html on the dev server. Buttons: all of them from behind / in front / above, each row close
// up, lights (night), brake, indicators.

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
Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: -60, far: 160 });
scene.add(hemi, sun);
const road = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.95 }));
road.rotation.x = -Math.PI / 2;
road.receiveShadow = true;
scene.add(road);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 500);
const controls = new OrbitControls(camera, renderer.domElement);

const models = `${import.meta.env.BASE_URL}models/`;
await Promise.all([loadGt3(`${models}gt3.glb`), loadVehicleModels(`${models}vehicles.bin`)]);

/** Room for a row (m), and from one to the next. */
const ROW = 24, GAP = 42;
const cars: CarMesh[] = [], rows: CarMesh[][] = [];
let x = Infinity;
for (const t of [SPORTS, ...ALL_TYPES]) {
  if (x > ROW) { rows.push([]); x = 0; }
  const color = colorFor(t), m = t.sports ? buildSportsCar(color) : t.bike ? buildBikeMesh(t, color, randomRider()) : buildCarMesh(t, color);
  // Left of each other (+X is a vehicle's left; we look from behind), the row round the middle.
  const w = t.width + 1.6;
  for (const o of rows.at(-1)!) o.root.position.x += w / 2;
  m.root.position.set(-x / 2, 0, (rows.length - 1) * GAP);
  x += w;
  scene.add(m.root);
  rows.at(-1)!.push(m);
  cars.push(m);
}

const state = { night: false, brake: false, ind: true };
const mid = ((rows.length - 1) * GAP) / 2;
sun.position.z += mid;
sun.target.position.set(0, 0, mid);
scene.add(sun.target);
/** How far back to stand to see a whole row (m), however narrow the window. */
const back = () => (ROW / 2 + 2) / (Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect) + 3;
const views: Record<string, () => void> = {
  behind: () => { camera.position.set(0, 22, -back()); controls.target.set(0, 0, mid * 0.5); },
  front: () => { camera.position.set(0, 22, mid * 2 + back()); controls.target.set(0, 0, mid * 1.5); },
  above: () => { camera.position.set(0, 140, mid - 30); controls.target.set(0, 0, mid); },
};
rows.forEach((_, i) => {
  views[`row ${i + 1}`] = () => { camera.position.set(0, back() * 0.25, i * GAP - back()); controls.target.set(0, 0.8, i * GAP); };
  views[`row ${i + 1} front`] = () => { camera.position.set(0, back() * 0.25, i * GAP + back()); controls.target.set(0, 0.8, i * GAP); };
});
const ui = document.getElementById('ui')!;
const button = (label: string, fn: () => void) => {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = fn;
  ui.appendChild(b);
};
for (const k of Object.keys(views)) button(k, () => { views[k](); controls.update(); });
button('night', () => { VEHICLE_NIGHT.on = state.night = !state.night; hemi.intensity = state.night ? 0.15 : 1.6; sun.intensity = state.night ? 0.05 : 2.2; scene.background = new THREE.Color(state.night ? 0x0c1018 : 0x9fb8cc); });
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
  cars.forEach((m, i) => setLights(m, { brake: state.brake, left: blink && i % 2 === 0, right: blink && i % 2 === 1 }));
  renderer.render(scene, camera);
});
