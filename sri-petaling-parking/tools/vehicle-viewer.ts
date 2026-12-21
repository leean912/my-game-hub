import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VEHICLE_NIGHT, buildBikeMesh, randomRider, setLights, setWheels, type CarMesh } from '../src/vehicle/carMesh.ts';
import { BIKE, BUS, CAR_TYPES, CONTAINER, GARBAGE, LORRY, LORRY_ALU, LORRY_BIG, MIXER, PICKUP, SCOOTER, VAN, colorFor, type CarType } from '../src/vehicle/carTypes.ts';
import { loadVehicleModels } from '../src/vehicle/vehicleGeo.ts';
import { NightLights } from '../src/world/nightLights.ts';

// Dev only: every vehicle the game has, in two rows on a road, with the lamps working. Open
// /tools/vehicle-viewer.html on the dev server. Buttons: camera from behind / in front / the
// side / above, night (lights on), brake, indicators. ?view=front&night=1 picks them at the start.

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const hemi = new THREE.HemisphereLight(0xdfefff, 0x4a5a3a, 1.6);
const sun = new THREE.DirectionalLight(0xfff2e0, 2.2);
sun.position.set(20, 30, 15);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 30, bottom: -30 });
scene.add(hemi, sun);
const road = new THREE.Mesh(new THREE.PlaneGeometry(200, 60), new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.95 }));
road.rotation.x = -Math.PI / 2;
road.receiveShadow = true;
scene.add(road);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 500);
const controls = new OrbitControls(camera, renderer.domElement);
await loadVehicleModels(`${import.meta.env.BASE_URL}models/vehicles.bin`);

const rows: CarType[][] = [
  [BIKE, SCOOTER, CAR_TYPES.kompak, CAR_TYPES.hatch, CAR_TYPES.sedan, CAR_TYPES.taxi, CAR_TYPES.mpv, CAR_TYPES.suv, CAR_TYPES.alphard, CAR_TYPES.keivan, PICKUP, VAN],
  [LORRY, LORRY_ALU, GARBAGE, LORRY_BIG, MIXER, BUS, CONTAINER],
];
const cars: CarMesh[] = [];
let widest = 0;
rows.forEach((row, ri) => {
  let x = 0;
  for (const t of row) {
    const m = buildBikeMesh(t, t.key === 'hatch' ? 0xffc928 : colorFor(t), t.bike ? randomRider() : null);
    x += t.width / 2 + 1.0;
    m.root.position.set(-x, 0, ri * -20 + (ri ? -6 : 0)); // left of each other (+X is a vehicle's left; we look from behind)
    scene.add(m.root);
    cars.push(m);
    x += t.width / 2 + 1.0;
  }
  widest = Math.max(widest, x);
});
const mid = -widest / 2;
const night = new NightLights();
scene.add(night.group);

const q = new URLSearchParams(location.search);
const state = { night: q.get('night') === '1', brake: false, ind: true, row: Number(q.get('row') ?? 0), spin: NaN, steer: NaN };
const far = widest * 0.62;
const views: Record<string, () => void> = {
  behind: () => { camera.position.set(mid, 4, -state.row * 26 - far); controls.target.set(mid, 1, -state.row * 26); },
  front: () => { camera.position.set(mid, 4, -state.row * 26 + far); controls.target.set(mid, 1, -state.row * 26); },
  side: () => { camera.position.set(mid + far * 0.9, 6, -state.row * 26 + 8); controls.target.set(mid, 1, -state.row * 26); },
  above: () => { camera.position.set(mid, far * 1.1, -state.row * 26 + 1); controls.target.set(mid, 0, -state.row * 26); },
};
const apply = () => {
  VEHICLE_NIGHT.on = state.night;
  night.set(state.night, 1);
  scene.background = new THREE.Color(state.night ? 0x0a0f24 : 0x9fb8cc);
  hemi.intensity = state.night ? 1.05 : 1.6;
  hemi.color.set(state.night ? 0x7080c0 : 0xdfefff);
  sun.intensity = state.night ? 1.0 : 2.2;
  sun.color.set(state.night ? 0xa8b8ff : 0xfff2e0);
};
const ui = document.getElementById('ui')!;
const button = (label: string, fn: () => void) => {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = () => { fn(); apply(); };
  ui.appendChild(b);
};
for (const v of Object.keys(views)) button(v, views[v]);
button('row', () => { state.row = 1 - state.row; views.behind(); });
button('night', () => { state.night = !state.night; });
button('brake', () => { state.brake = !state.brake; });
button('indicators', () => { state.ind = !state.ind; });
(views[q.get('view') ?? 'behind'] ?? views.behind)();
apply();

let t = 0;
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  t += dt;
  const blink = Math.floor(t * 2.6) % 2 === 0;
  night.begin(camera.position);
  for (const m of cars) {
    setLights(m, { brake: state.brake, left: state.ind && blink, right: state.ind && blink });
    setWheels(m, Number.isNaN(state.spin) ? t * 3 : state.spin, Number.isNaN(state.steer) ? Math.sin(t) * 0.4 : state.steer);
    m.root.updateMatrix();
    night.vehicle({ m: m.root.matrix, spots: m.spots, length: m.type.length, bike: !!m.type.bike, braking: state.brake, pool: true });
  }
  night.end();
  controls.update();
  renderer.render(scene, camera);
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
Object.assign(window, { views, state, apply, camera, controls, cars });
