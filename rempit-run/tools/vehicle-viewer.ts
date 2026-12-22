import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildCone } from '../src/game/hazards.ts';
import { buildBikeRig, poseRider } from '../src/vehicle/bikeMesh.ts';
import { BIKES } from '../src/vehicle/bikes.ts';
import { ContactShadows, VEHICLE_NIGHT, addDent, buildBikeMesh, detachMirror, setCarDetail, setLights, type CarMesh } from '../src/vehicle/carMesh.ts';
import {
  BIKE, BUS, CAR_TYPES, COACH, CONTAINER, GARBAGE, LORRY, LORRY_ALU, LORRY_BIG, MIXER, PICKUP, SCOOTER, TANKER, VAN, colorFor, type CarType,
} from '../src/vehicle/carTypes.ts';
import { buildStanding, randomRider } from '../src/vehicle/people.ts';
import { loadVehicleModels } from '../src/vehicle/vehicleGeo.ts';
import { Environment } from '../src/world/env.ts';
import { setGlow } from '../src/world/glow.ts';
import { NightLights } from '../src/world/nightLights.ts';

// Dev only: every vehicle the game has, in rows on a road, with the lamps working, plus your two
// bikes. Open /tools/vehicle-viewer.html on the dev server. Buttons: camera from behind / in front /
// the side / above, the row, night (lights on), brake, mirrors off and dents, far (the box versions),
// your rider's pose. ?view=front&row=1&night=1 (and pose=, kick=, knock=1, far=1) picks them at the start.

const q = new URLSearchParams(location.search);
const num = (k: string, d = 0) => Number(q.get(k) ?? d);
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const env = new Environment(scene, renderer);
const road = new THREE.Mesh(new THREE.PlaneGeometry(300, 200), new THREE.MeshStandardMaterial({ color: 0x55585c, roughness: 0.95 }));
road.rotation.x = -Math.PI / 2;
road.receiveShadow = true;
scene.add(road);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 5000);
const controls = new OrbitControls(camera, renderer.domElement);
await loadVehicleModels(`${import.meta.env.BASE_URL}models/vehicles.bin`);

const GAP = 26;
const rows: CarType[][] = [
  [BIKE, SCOOTER, CAR_TYPES.kompak, CAR_TYPES.hatch, CAR_TYPES.sedan, CAR_TYPES.taxi, CAR_TYPES.mpv, CAR_TYPES.suv, CAR_TYPES.alphard, CAR_TYPES.keivan, PICKUP, VAN],
  [LORRY, LORRY_ALU, GARBAGE, LORRY_BIG, MIXER, TANKER, BUS, COACH, CONTAINER],
];
const cars: CarMesh[] = [];
const widths: number[] = [];
rows.forEach((row, ri) => {
  let x = 0;
  for (const t of row) {
    const m = buildBikeMesh(t, t.key === 'hatch' ? 0xffc928 : colorFor(t), t.bike ? randomRider() : null);
    x += t.width / 2 + 1.0;
    m.root.position.set(-x, 0, ri * -GAP); // left of each other (+X is a vehicle's left; we look from behind)
    m.root.updateMatrix();
    scene.add(m.root);
    cars.push(m);
    x += t.width / 2 + 1.0;
  }
  widths.push(x);
});
// The third row: your bikes, and people.
const rigs = BIKES.map((b, i) => {
  const r = buildBikeRig(b.id, b.color, { skin: 0xc68a5e, shirt: 0xf2c14e, pants: 0x1f2a44, helmet: 0xf2f2f2 });
  r.root.position.set(-1.2 - i * 1.7, 0, -2 * GAP);
  scene.add(r.root);
  return r;
});
[buildStanding(randomRider(), 0x2e6be6), buildStanding(randomRider(), 0xff6a00, 0xf2c400), buildCone()].forEach((o, i) => { o.position.set(-4.6 - i * 0.9, 0, -2 * GAP); scene.add(o); });
widths.push(7.2);
const night = new NightLights();
const shadows = new ContactShadows();
scene.add(night.group, shadows.mesh);

const state = { night: q.get('night') === '1', brake: q.get('brake') === '1', ind: true, row: num('row'), pose: num('pose'), kick: num('kick'), far: q.get('far') === '1', steer: num('steer') };
const at = () => ({ x: -widths[state.row] / 2, z: -state.row * GAP, far: widths[state.row] * 0.66 * num('zoom', 1) });
const views: Record<string, () => void> = {
  behind: () => { const a = at(); camera.position.set(a.x, 1.2 + a.far * 0.16, a.z - a.far); controls.target.set(a.x, 1, a.z); },
  front: () => { const a = at(); camera.position.set(a.x, 1.2 + a.far * 0.16, a.z + a.far); controls.target.set(a.x, 1, a.z); },
  side: () => { const a = at(); camera.position.set(a.x + a.far * 0.9, 1.4 + a.far * 0.25, a.z + a.far * 0.45); controls.target.set(a.x, 0.9, a.z); },
  three: () => { const a = at(); camera.position.set(a.x - a.far * 0.5, 1.4 + a.far * 0.25, a.z - a.far * 0.8); controls.target.set(a.x, 0.9, a.z); },
  above: () => { const a = at(); camera.position.set(a.x, a.far * 1.2, a.z + 1); controls.target.set(a.x, 0, a.z); },
};
const apply = () => {
  VEHICLE_NIGHT.on = state.night;
  setGlow(state.night ? 1 : 0, 1100);
  night.setOn(state.night);
  env.setTimeOfDay(state.night ? 'night' : (q.get('tod') as 'noon') ?? 'morning');
  for (const m of cars) setCarDetail(m, state.far ? 900 : 0);
};
const knock = () => {
  for (const m of cars) {
    for (const i of [0, 1]) {
      const loose = detachMirror(m, i);
      if (loose) { loose.position.x += i ? -0.35 : 0.35; loose.position.y = 0.2; scene.add(loose); }
    }
    if (!m.type.heavy && !m.type.bike) { addDent(m, 1, 0.2); addDent(m, -1, 0.1); addDent(m, 1, -0.9); }
  }
};
if (q.get('knock') === '1') knock();
const ui = document.getElementById('ui')!;
const button = (label: string, fn: () => void) => {
  const b = document.createElement('button');
  b.textContent = label;
  b.onclick = () => { fn(); apply(); };
  ui.appendChild(b);
};
for (const v of Object.keys(views)) button(v, views[v]);
button('row', () => { state.row = (state.row + 1) % 3; views.behind(); });
button('night', () => { state.night = !state.night; });
button('brake', () => { state.brake = !state.brake; });
button('mirrors off, dents', knock);
button('far', () => { state.far = !state.far; });
button('superman', () => { state.pose = state.pose ? 0 : 1; });
button('kick', () => { state.kick = state.kick ? 0 : 1; });
(views[q.get('view') ?? 'behind'] ?? views.behind)();
apply();

let t = 0;
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  t += dt;
  const blink = Math.floor(t * 2.6) % 2 === 0;
  night.begin(camera.position, 0, 0);
  shadows.begin();
  for (const m of cars) {
    setLights(m, { brake: state.brake, left: state.ind && blink, right: state.ind && blink });
    m.mat.wheels(t * 3, Math.sin(t) * 0.3);
    const c = m.type;
    night.vehicle({ m: m.root.matrix, s: 0, spots: m.spots, length: c.length, width: c.width, bike: c.bike, heavy: c.heavy, braking: state.brake, pool: true });
    shadows.put(m.root.matrix, c);
  }
  rigs.forEach((r, i) => {
    r.fork.rotation.y = state.steer;
    poseRider(r, i ? 0.84 : 0.2, state.kick, Math.abs(state.kick), 0, state.pose);
    r.mat.lamps(state.night ? 2.4 : 1.3, state.brake ? 1.5 : 0.7, 0, 0, 0);
    r.root.updateMatrixWorld();
    shadows.put(r.root.matrix, { width: 0.5, length: 1.75 });
    night.vehicle({ m: r.root.matrix, s: 0, spots: r.spots, length: 2, width: 0.6, bike: true, braking: state.brake, pool: true });
  });
  night.end();
  shadows.end();
  controls.update();
  const a = at();
  env.update(dt, camera, a.x, 0, a.z, 0);
  renderer.render(scene, camera);
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
Object.assign(window, { views, state, apply, camera, controls, cars, rigs, scene });
