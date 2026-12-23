import './style.css';
import * as THREE from 'three';
import { initRapier, Physics, FIXED_DT } from './core/physics.ts';
import { Input } from './core/input.ts';
import { CameraRig, type CamTarget } from './core/cameraRig.ts';
import { headingFromQuat } from './core/math.ts';
import { createDebug, loadSavedCarParams } from './core/debug.ts';
import { buildWorld, type World } from './world/buildWorld.ts';
import { BayMarkers } from './world/bayMarkers.ts';
import { MAP_DEF, setMap } from './world/mapData.ts';
import { MAPS, mapById } from './world/maps.ts';
import { loadSceneryModels } from './world/sceneryModels.ts';
import { loadVehicleModels } from './vehicle/vehicleGeo.ts';
import { Game } from './game/game.ts';
import { PlayerCar } from './vehicle/playerCar.ts';
import { LEVELS } from './game/levels.ts';
import { Hud } from './ui/hud.ts';
import { Sfx } from './audio/sfx.ts';
import { SpeechBubbles } from './ui/bubbles.ts';

// Boot + game loop. Physics and game rules run at a fixed 60 Hz; rendering runs
// at the display's rate and interpolates between physics steps.
//
// Everything that belongs to one map (scene, physics world, the 3D town, the
// game with its traffic and pedestrians) is a "session". Picking another map on
// the home screen throws the session away and builds a new one; the renderer,
// camera, input, sound and HUD carry on.

const MAP_KEY = 'spp-map';

/** Free the GPU side of everything in a scene (geometries, materials, textures). */
function disposeScene(scene: THREE.Scene) {
  const textures = new Set<THREE.Texture>();
  const materials = new Set<THREE.Material>();
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
    for (const mat of mats) materials.add(mat);
    if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
    if ((o as THREE.Light).isLight) (o as THREE.Light).dispose(); // shadow maps
  });
  for (const mat of materials) {
    for (const v of Object.values(mat)) if (v instanceof THREE.Texture) textures.add(v);
    mat.dispose();
  }
  if (scene.background instanceof THREE.Texture) textures.add(scene.background);
  for (const t of textures) t.dispose();
}

async function boot() {
  const app = document.getElementById('app')!;
  let startMap = MAPS[0].id;
  try {
    const saved = localStorage.getItem(MAP_KEY);
    if (saved && mapById(saved)) startMap = saved;
  } catch { /* ignore */ }
  app.innerHTML = `<div class="overlay"><h2>Loading ${mapById(startMap)!.name}…</h2></div>`;

  // Physics, the scenery models (trees, street lights) and the vehicles: anything that fails to load gets a simple stand-in.
  const [R] = await Promise.all([
    initRapier(),
    loadSceneryModels(`${import.meta.env.BASE_URL}models/scenery/`),
    loadVehicleModels(`${import.meta.env.BASE_URL}models/vehicles.bin`),
  ]);
  app.innerHTML = '';
  loadSavedCarParams();

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMappingExposure = 1.1;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.domElement.className = 'game';
  app.appendChild(renderer.domElement);

  let scene!: THREE.Scene;
  let physics!: Physics;
  let world!: World;
  let markers!: BayMarkers;
  let game!: Game;
  const rig = new CameraRig(window.innerWidth / window.innerHeight);
  const input = new Input(window);
  const sfx = new Sfx();
  try { sfx.muted = localStorage.getItem('spp-muted') === '1'; } catch { /* ignore */ }

  const camRight = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const spatial = (x: number, z: number) => {
    const p = game.player.object.position;
    const d = Math.hypot(x - p.x, z - p.z);
    camRight.set(1, 0, 0).applyQuaternion(rig.camera.quaternion);
    const pan = d > 1 ? ((x - p.x) * camRight.x + (z - p.z) * camRight.z) / d : 0;
    return { vol: Math.max(0, 1 - d / 80) ** 1.4, pan: pan * 0.8 };
  };

  // Served from the Malaysia Game Hub (at /parking-rush/, not the site root): show the way back to it.
  if (import.meta.env.BASE_URL !== '/') document.body.classList.add('in-hub');
  const bubbles = new SpeechBubbles(app);
  let hud: Hud | null = null;
  const events: ConstructorParameters<typeof Game>[2] = {
    popup: (text, kind, big) => hud?.popup(text, kind, big),
    sound: (name, intensity = 1) => {
      switch (name) {
        case 'crash':
          sfx.crash(intensity);
          if (game.state === 'playing' || game.state === 'countdown') rig.shake(intensity);
          break;
        case 'success': sfx.success(); break;
        case 'fail': sfx.fail(); break;
        case 'count': sfx.count(); break;
        case 'go': sfx.go(); break;
        case 'stolen': sfx.stolen(); break;
        case 'freed': sfx.ping(); break;
      }
    },
    horn: (x, z, duration, pitch) => {
      const { vol, pan } = spatial(x, z);
      sfx.horn(duration, vol, pan, pitch);
    },
    alarm: (x, z) => {
      const { vol, pan } = spatial(x, z);
      sfx.alarm(vol, pan);
    },
    voice: (kind, x, z, pitch, talk) => {
      const { vol, pan } = spatial(x, z);
      // Voices don't carry as far as horns. A recorded line if there is one, else babble.
      if (talk && sfx.speak(talk.text, talk.voice, Math.min(1, vol * vol * 1.6), pan, talk.rate * (kind === 'angry' ? 1.03 : 1), talk.muffled)) return;
      sfx.voice(kind, vol * vol * 1.3, pan, pitch);
    },
    stateChanged: (s) => hud?.showState(s, game),
  };

  // Physics collider wireframes for the debug panel (moved into each new scene).
  const dbgGeo = new THREE.BufferGeometry();
  const dbgLines = new THREE.LineSegments(dbgGeo, new THREE.LineBasicMaterial({ vertexColors: true }));
  dbgLines.visible = false;
  dbgLines.frustumCulled = false;

  /** Build everything for one map; the old session (if any) must be torn down first. */
  const buildSession = (mapId: string) => {
    setMap(mapId);
    scene = new THREE.Scene();
    physics = new Physics(R);
    world = buildWorld(scene, physics);
    markers = new BayMarkers(220);
    scene.add(markers.group);
    scene.add(dbgLines);
    game = new Game(physics, scene, events);
    world.setTimeOfDay('noon');
    game.loadLevel(1, false); // busy street behind the menu
    if (import.meta.env.DEV) Object.assign(window, { game, scene, world, renderer, rig });
    try { localStorage.setItem(MAP_KEY, mapId); } catch { /* ignore */ }
  };
  const destroySession = () => {
    scene.remove(dbgLines);
    disposeScene(scene);
    world.dispose();
    // The old Rapier world is just dropped: its JS wrappers free the WASM side when
    // they're garbage-collected (world.free() refuses while the car's vehicle
    // controller still holds on to the bodies).
    bubbles.update([], rig.camera, false);
  };

  const camTarget = (): CamTarget => {
    const o = game.player.object;
    return { x: o.position.x, y: o.position.y, z: o.position.z, heading: headingFromQuat(o.quaternion), speed: game.player.speed() };
  };

  const play = (i: number) => {
    sfx.unlock();
    world.setTimeOfDay(LEVELS[i].timeOfDay);
    game.loadLevel(i, true);
    game.syncVisuals(1, 0);
    rig.setMode('chase', camTarget());
  };
  const toMenu = () => {
    game.loadLevel(game.levelIndex, false);
    rig.setMode('orbit');
  };

  let switching = false;
  const chooseMap = (id: string) => {
    const def = mapById(id);
    if (!def || switching) return;
    if (def === MAP_DEF) {
      hud!.showLevels();
      return;
    }
    hud!.setLoading(`Loading ${def.name}…`);
    switching = true;
    // Let the loading banner paint before the (blocking) build.
    setTimeout(() => {
      switching = false;
      destroySession();
      buildSession(id);
      hud!.mapChanged();
      rig.setMode('orbit');
      hud!.setLoading(null);
      hud!.showState(game.state, game);
      hud!.showLevels();
    }, 30);
  };

  buildSession(startMap);

  hud = new Hud(app, {
    chooseMap,
    play,
    retry: () => play(game.levelIndex),
    next: () => play(Math.min(game.levelIndex + 1, LEVELS.length - 1)),
    menu: toMenu,
    resume: () => game.resume(),
    toggleMute: () => {
      sfx.unlock();
      sfx.setMuted(!sfx.muted);
      try { localStorage.setItem('spp-muted', sfx.muted ? '1' : '0'); } catch { /* ignore */ }
      return sfx.muted;
    },
  });

  hud.mapChanged();
  hud.showState(game.state, game);

  const stats = { fps: 0, aiCars: 0, drawCalls: 0 };
  const debug = createDebug({
    game: () => game,
    stats,
    onCarChange: () => game.player.applyParams(),
    setColliders: (on) => { dbgLines.visible = on; },
  });

  if (import.meta.env.DEV) Object.assign(window, { rig, renderer, setMapForTest: chooseMap });

  const onResize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    rig.camera.aspect = window.innerWidth / window.innerHeight;
    rig.camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', () => sfx.unlock(), { once: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) game.pause(); });

  let rearDownAt = -1; // when R went down to switch the rear view on (to tell a tap from a hold)
  /** Holding the horn: when it went down (-1 = not held), and when it last counted as a honk. */
  let hornDownAt = -1, lastHonkAt = 0;
  const HONK_REPEAT_MS = 900;
  const handleKeys = () => {
    const s = game.state;
    if (input.wasPressed('KeyG')) debug.toggle();
    if (input.wasPressed('Escape')) {
      if (s === 'playing' || s === 'countdown') game.pause();
      else if (s === 'paused') game.resume();
      else if (s === 'result') toMenu();
    }
    if (input.wasPressed('KeyN') && s === 'result' && game.levelIndex < LEVELS.length - 1) play(game.levelIndex + 1);
    if (input.wasPressed('KeyM') && (s === 'paused' || s === 'result')) toMenu();
    if (s === 'menu' && hud!.screen === 'home') {
      MAPS.forEach((m, i) => { if (input.wasPressed(`Digit${i + 1}`)) chooseMap(m.id); });
      if (input.wasPressed('Enter')) chooseMap(MAP_DEF.id);
    } else if (s === 'menu') {
      LEVELS.forEach((_, i) => { if (input.wasPressed(`Digit${i + 1}`)) play(i); });
      if (input.wasPressed('Enter')) play(0);
      if (input.wasPressed('Escape') || input.wasPressed('Backspace')) hud!.showHome();
    }
    if ((s === 'playing' || s === 'countdown') && input.wasPressed('KeyC')) rig.toggle();
    // Rear view: tap R to switch it on/off, or hold R to glance back and let go to look ahead again.
    if (s === 'playing' || s === 'countdown') {
      if (input.wasPressed('KeyR')) {
        const on = !rig.rear;
        rig.setRear(on, camTarget());
        rearDownAt = on ? performance.now() : -1;
      }
      if (rearDownAt >= 0 && !input.isDown('KeyR')) {
        if (performance.now() - rearDownAt > 350) rig.setRear(false, camTarget());
        rearDownAt = -1;
      }
    } else rearDownAt = -1;
    if (s === 'playing' || s === 'countdown') {
      if (input.wasPressed('KeyQ')) game.player.toggleSignal('L');
      if (input.wasPressed('KeyE')) game.player.toggleSignal('R');
    }
    if ((s === 'playing' || s === 'countdown') && input.wasPressed('KeyF')) {
      sfx.flash();
      game.playerFlash();
    }
    // Horn: sounds for as long as you hold H (a tap is a short beep). Held, it
    // counts as another honk every so often, so leaning on it keeps working on people.
    const horn = s === 'playing' && (input.isDown('KeyH') || input.wasPressed('KeyH'));
    const t = performance.now();
    if (horn && hornDownAt < 0) {
      hornDownAt = lastHonkAt = t;
      sfx.hornStart(1.08);
      game.playerHonk();
    } else if (horn && t - lastHonkAt > HONK_REPEAT_MS) {
      lastHonkAt = t;
      game.playerHonk();
    } else if (!horn && hornDownAt >= 0) {
      hornDownAt = -1;
      sfx.hornStop();
    }
  };

  let acc = 0;
  let last = performance.now();
  let time = 0;
  let fpsT = 0;
  let fpsN = 0;
  let lastBlink = false;

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    time += dt;

    handleKeys();
    const controls = input.controls();
    acc += dt;
    let steps = 0;
    while (acc >= FIXED_DT && steps < 5) {
      game.fixedUpdate(FIXED_DT, controls);
      acc -= FIXED_DT;
      steps++;
    }
    if (steps === 5) acc = 0;
    const alpha = acc / FIXED_DT;

    game.syncVisuals(alpha, time);
    const t = camTarget();
    world.follow(t.x, t.z);
    world.tick(dt);
    const active = game.state === 'playing' || game.state === 'countdown';
    markers.update(game.bays, game.nearestFree, t.x, t.z, time, active && rig.mode === 'top');
    rig.update(dt, t);
    // After dark: the glow of every lamp, and the light the headlights throw on the road.
    world.lights(rig.camera.getWorldPosition(camPos), (n) => game.lamps(n));
    bubbles.update(game.speakers(alpha), rig.camera, game.state !== 'menu');
    sfx.engine(t.speed, game.player.throttle, active, game.player.slipSpeed());
    // Indicator tick-tock, in time with the blinking lamp.
    const lit = PlayerCar.blinkOn(time);
    if (active && game.player.signal && lit !== lastBlink) sfx.tick(lit);
    lastBlink = lit;
    hud!.update(game, time, rig.rear);

    if (dbgLines.visible) {
      const { vertices, colors } = physics.world.debugRender();
      dbgGeo.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
      dbgGeo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
    }

    renderer.render(scene, rig.camera);
    input.endFrame();

    fpsT += dt;
    fpsN++;
    if (fpsT > 0.5) {
      stats.fps = Math.round(fpsN / fpsT);
      stats.aiCars = game.traffic.cars.length;
      stats.drawCalls = renderer.info.render.calls;
      fpsT = 0;
      fpsN = 0;
    }
  };
  requestAnimationFrame(frame);
}

boot().catch((err) => {
  console.error(err);
  document.getElementById('app')!.innerHTML = `<div class="overlay"><div class="small-box"><h2>Could not start</h2><pre>${String(err)}</pre></div></div>`;
});
