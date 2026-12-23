import './style.css';
import * as THREE from 'three';
import { Input } from './core/input.ts';
import { CameraRig, type CamTarget } from './core/cameraRig.ts';
import { createDebug } from './core/debug.ts';
import type { World, WorldModule } from './world/world.ts';
import { Game } from './game/game.ts';
import { LEVELS } from './game/levels.ts';
import { Lights } from './game/lights.ts';
import { MAPS } from './game/maps.ts';
import { Sharpness } from './core/sharpness.ts';
import { Cockpit } from './vehicle/cockpit.ts';
import { VEHICLES } from './vehicle/vehicles.ts';
import { loadGt3 } from './vehicle/gt3.ts';
import { loadVehicleModels, setVehicleWet } from './vehicle/vehicleGeo.ts';
import { frameAt } from './route/route.ts';
import { MAP_ID } from './route/current.ts';
import { Hud } from './ui/hud.ts';
import { Sfx } from './audio/sfx.ts';
import { SpeechBubbles } from './ui/bubbles.ts';

// Boot and the game loop. The race and the traffic run at a fixed 60 Hz;
// rendering runs at the display's rate and interpolates between steps. One
// scene for the whole game: the map's world (Genting's mountain or Sepang's
// circuit) is built once at the start. Picking the other map on the first
// screen reloads the page with it (route/current.ts).

const FIXED_DT = 1 / 60;
// Saved settings keep the gfr- prefix from when the game was Genting Fun Run, so they carry over the rename.
const VEHICLE_KEY = 'gfr-vehicle';
const MUTE_KEY = 'gfr-muted';

const MAP = MAPS.find((m) => m.id === MAP_ID)!;

function boot(build: WorldModule['buildWorld']) {
  const app = document.getElementById('app')!;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const sharp = new Sharpness(Math.min(window.devicePixelRatio, 2));
  renderer.setPixelRatio(sharp.ratio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.domElement.className = 'game';
  app.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const t0 = performance.now();
  const world: World = build(scene, renderer);
  console.info(`World built in ${Math.round(performance.now() - t0)} ms`);
  const lights = new Lights(scene), cockpit = new Cockpit();
  const rig = new CameraRig(window.innerWidth / window.innerHeight);
  const input = new Input(window);
  const sfx = new Sfx();
  try { sfx.muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* ignore */ }

  let vIndex = 0;
  try { vIndex = Math.max(0, VEHICLES.findIndex((v) => v.id === localStorage.getItem(VEHICLE_KEY))); } catch { /* ignore */ }

  if (import.meta.env.BASE_URL !== '/') document.body.classList.add('in-hub');
  const bubbles = new SpeechBubbles(app);
  let hud: Hud | null = null;
  let game!: Game;

  const camRight = new THREE.Vector3();
  const spatial = (x: number, z: number) => {
    const p = game.player.root.position;
    const d = Math.hypot(x - p.x, z - p.z);
    camRight.set(1, 0, 0).applyQuaternion(rig.camera.quaternion);
    const pan = d > 1 ? ((x - p.x) * camRight.x + (z - p.z) * camRight.z) / d : 0;
    return { vol: Math.max(0, 1 - d / 110) ** 1.4, pan: pan * 0.8 };
  };
  const live = () => game.state === 'playing' || game.state === 'countdown';

  game = new Game(scene, {
    popup: (text, kind, big) => hud?.popup(text, kind, big),
    sound: (name, intensity = 1) => {
      // The camera only shakes for what really hits you. For knocks, `intensity` is how hard (0: heard,
      // not felt); someone else's crash is only heard.
      switch (name) {
        case 'crash':
          sfx.crash(intensity);
          if (live() && intensity >= 1) rig.shake(1);
          break;
        case 'count': sfx.count(); break;
        case 'go': sfx.go(); break;
        case 'success': sfx.success(); break;
        case 'fail': sfx.fail(); break;
        case 'scrape': sfx.scrape(); rig.shake(intensity); break;
        case 'thud': sfx.thud(); rig.shake(intensity); break;
        case 'bump': sfx.thud(); sfx.scrape(); rig.shake(intensity); break;
        case 'place': sfx.combo(4); break;
        case 'whoosh': sfx.whoosh(intensity, (Math.random() - 0.5) * 0.6); break;
      }
    },
    horn: (x, z, duration, pitch) => {
      const { vol, pan } = spatial(x, z);
      sfx.horn(duration, vol, pan, pitch);
    },
    voice: (kind, x, z, pitch, talk) => {
      const { vol, pan } = spatial(x, z);
      const v = talk?.voice === 'p' ? 1 : Math.min(1, vol * vol * 1.8);
      if (talk && sfx.speak(talk.text, talk.voice, v, pan, talk.rate * (kind === 'angry' ? 1.03 : 1), talk.muffled)) return;
      sfx.voice(kind, v * 0.8, pan, pitch);
    },
    stateChanged: (s) => {
      hud?.showState(s, game);
      if (s !== 'playing' && s !== 'countdown') sfx.hush();
      if (s !== 'playing') sfx.hornStop(true);
    },
  });

  /** How wet the road is (0..1). It takes a minute to dry after a shower, but a race starts with its own weather. */
  let wet = 0;
  const load = (level: number, race: boolean) => {
    game.loadRun(level, VEHICLES[vIndex], race);
    wet = game.rain;
  };
  /** The scene behind the menu: everyone on the grid. */
  const showcase = () => {
    load(game.levelIndex, false);
    rig.setMode('orbit');
  };

  const eyePos = new THREE.Vector3();
  const camTarget = (): CamTarget => {
    const p = game.player;
    const r = p.root;
    const size = p.isBike ? 1 : 1.45;
    if (p.state === 'down' && p.isBike) {
      const h = p.headWorld(new THREE.Vector3());
      return { x: h.x, y: h.y - 0.8, z: h.z, heading: frameAt(p.s).h, speed: p.v, lean: 0, head: 1.4, size };
    }
    let eye: CamTarget['eye'];
    if (rig.mode === 'helmet' && !rig.rear) {
      if (p.rig) {
        r.updateMatrixWorld(true);
        eye = p.rig.head.getWorldPosition(eyePos);
        eye.y += 0.05;
      } else {
        // Behind the wheel (on the right: Malaysia drives on the left).
        const h = r.rotation.y;
        eye = eyePos.set(r.position.x - Math.cos(h) * 0.38 - Math.sin(h) * 0.15, r.position.y + 1.2, r.position.z + Math.sin(h) * 0.38 - Math.cos(h) * 0.15);
      }
    }
    const heading = p.state === 'down' ? frameAt(p.s).h + p.yaw : r.rotation.y - p.drawnSlip * 0.6;
    return { x: r.position.x, y: r.position.y, z: r.position.z, heading, speed: p.v, lean: p.isBike ? p.lean : 0, head: p.isBike ? 1.5 : 1.1, eye, size, outside: !p.isBike && p.state === 'down' };
  };

  const play = (i: number) => {
    sfx.unlock();
    load(i, true);
    game.syncVisuals(1, 0);
    rig.setMode('chase', camTarget());
  };
  /** The map already built goes on to the rides; another one reloads the page with it. */
  const chooseMap = (i: number) => {
    const m = MAPS[i];
    if (!m?.ready) return;
    sfx.unlock();
    if (m.id === MAP_ID) hud!.showVehicles();
    else location.search = `?map=${m.id}`;
  };
  const chooseVehicle = (i: number) => {
    sfx.unlock();
    vIndex = i;
    try { localStorage.setItem(VEHICLE_KEY, VEHICLES[i].id); } catch { /* ignore */ }
    showcase();
    hud!.showLevels(VEHICLES[i]);
  };
  const toMenu = () => {
    showcase();
    hud!.showLevels(VEHICLES[vIndex]);
  };

  hud = new Hud(app, {
    chooseMap,
    chooseVehicle,
    play,
    retry: () => play(game.levelIndex),
    next: () => play(Math.min(game.levelIndex + 1, LEVELS.length - 1)),
    menu: toMenu,
    resume: () => game.resume(),
    toggleMute: () => {
      sfx.unlock();
      sfx.setMuted(!sfx.muted);
      try { localStorage.setItem(MUTE_KEY, sfx.muted ? '1' : '0'); } catch { /* ignore */ }
      return sfx.muted;
    },
  });
  hud.setMuted(sfx.muted);
  showcase();
  // (Picked on the map screen, which reloaded with it: on to the rides.)
  if (new URLSearchParams(location.search).has('map')) hud.showVehicles();
  hud.showState(game.state, game);

  const stats = { fps: 0, vehicles: 0, drawCalls: 0, keys: '-' };
  const debug = createDebug({ game, stats });
  if (import.meta.env.DEV) Object.assign(window, { game, rig, renderer, scene, world, play, chooseMap, chooseVehicle, snapCam: () => rig.snap(camTarget()) });

  const onResize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    rig.camera.aspect = window.innerWidth / window.innerHeight;
    rig.camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', () => sfx.unlock(), { once: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) game.pause(); });

  let rearDownAt = -1;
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
    if (s === 'result') {
      if (input.wasPressed('KeyN') && game.levelIndex < LEVELS.length - 1) play(game.levelIndex + 1);
      if (input.wasPressed('KeyR') || input.wasPressed('Enter')) play(game.levelIndex);
    }
    if (input.wasPressed('KeyM') && (s === 'paused' || s === 'result')) toMenu();
    if (s === 'menu' && hud!.screen === 'maps') {
      MAPS.forEach((_, i) => { if (input.wasPressed(`Digit${i + 1}`)) chooseMap(i); });
      if (input.wasPressed('Enter')) chooseMap(MAPS.indexOf(MAP));
    } else if (s === 'menu' && hud!.screen === 'vehicles') {
      VEHICLES.forEach((_, i) => { if (input.wasPressed(`Digit${i + 1}`)) chooseVehicle(i); });
      if (input.wasPressed('Enter')) chooseVehicle(vIndex);
      if (input.wasPressed('Escape') || input.wasPressed('Backspace')) hud!.showMaps();
    } else if (s === 'menu') {
      LEVELS.forEach((_, i) => { if (input.wasPressed(`Digit${i + 1}`)) play(i); });
      if (input.wasPressed('Enter')) play(0);
      if (input.wasPressed('Escape') || input.wasPressed('Backspace')) hud!.showVehicles();
    }
    const riding = s === 'playing' || s === 'countdown';
    if (riding && input.wasPressed('KeyC')) rig.toggle();
    if (riding) {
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
    if (s === 'playing') {
      if (input.wasPressed('KeyF')) {
        sfx.flash();
        game.playerFlash();
      }
      if (input.wasPressed('KeyT')) game.playerShout();
    }
    const horn = s === 'playing' && (input.isDown('KeyH') || input.wasPressed('KeyH'));
    const t = performance.now();
    if (horn && hornDownAt < 0) {
      hornDownAt = lastHonkAt = t;
      sfx.hornStart(game.spec.hornPitch);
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
  let wasDown = false;
  const rivalSounds: { speed: number; throttle: number; vol: number; pan: number }[] = [];

  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const gone = (now - last) / 1000, dt = Math.min(0.1, gone);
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
    const p = game.player;
    const inside = rig.mode === 'helmet' && !rig.rear;
    if (p.rig) p.rig.head.visible = !(inside && p.state === 'riding');
    cockpit.update(inside && p.state === 'riding' ? p.car : null);
    // Back on after a crash, at the spot where it happened: the camera jumps back there with you.
    if (p.state === 'riding' && wasDown) rig.snap(camTarget());
    wasDown = p.state === 'down';
    const t = camTarget();
    rig.update(dt, t);
    lights.update(dt, time, game, rig.camera.position, wet, world);
    world.update(dt, rig.camera, t, game.level.sky, game.rain, game.fog, game.lightsOn);
    wet += ((game.rain > 0.05 ? 1 : 0) - wet) * Math.min(1, dt * (game.rain > 0.05 ? 0.5 : 0.05));
    world.setWet(wet);
    setVehicleWet(wet);
    bubbles.update(game.speakers(), rig.camera, game.state !== 'menu');
    const active = live() && game.state !== 'countdown' ? p.state === 'riding' : game.state === 'countdown';
    const skid = p.drifting ? Math.min(1, p.v / 25) : 0;
    sfx.engine(p.v, p.throttle, active, game.spec.engine, skid);
    // The three rivals nearest you.
    rivalSounds.length = 0;
    if (live()) {
      const near = game.rivals.filter((r) => r.state === 'riding').map((r) => ({ r, d: r.root.position.distanceTo(p.root.position) })).sort((a, b) => a.d - b.d).slice(0, 3);
      for (const { r } of near) {
        const sp = spatial(r.root.position.x, r.root.position.z);
        rivalSounds.push({ speed: r.v, throttle: r.throttle, vol: sp.vol, pan: sp.pan });
      }
    }
    sfx.rivals(rivalSounds, game.spec.engine);
    sfx.rain(game.state === 'menu' || game.state === 'paused' ? 0 : game.rain);
    hud!.update(game, rig.rear);

    renderer.render(scene, rig.camera);
    stats.keys = input.held();
    input.endFrame();

    fpsT += gone;
    fpsN++;
    if (fpsT > 0.5) {
      stats.fps = Math.round(fpsN / fpsT);
      stats.vehicles = game.traffic.cars.length;
      stats.drawCalls = renderer.info.render.calls;
      if (game.state === 'playing' && sharp.sample(fpsN / fpsT)) renderer.setPixelRatio(sharp.ratio);
      fpsT = 0;
      fpsN = 0;
    }
  };
  requestAnimationFrame(frame);
}

// Building the world takes a moment: show something first.
const app = document.getElementById('app')!;
app.innerHTML = `<div class="overlay loading"><div class="small-box"><h2>Racing Fun Run</h2><p class="tag">${MAP.loading}</p></div></div>`;
// The map's world (only its code is fetched), then the vehicle and scenery models (a moment at most). Without the
// racers' car they get the box one, and so does the traffic without its pack of models (none round the circuit).
// Scenery models that aren't in by then are left to their stand-ins (the world is built once).
const models = `${import.meta.env.BASE_URL}models/`;
const worldModule: Promise<WorldModule> = MAP_ID === 'sepang' ? import('./world/sepang/world.ts') : import('./world/genting.ts');
const ready = Promise.race([
  Promise.all([
    loadGt3(`${models}gt3.glb`).catch((err) => console.warn('Car model not loaded, using the box car:', err)),
    MAP_ID === 'genting' ? loadVehicleModels(`${models}vehicles.bin`) : null,
    worldModule.then((w) => w.loadModels(models)),
  ]),
  new Promise((done) => setTimeout(done, 8000)),
]);
setTimeout(async () => {
  try {
    await ready;
    const w = await worldModule;
    app.innerHTML = '';
    boot(w.buildWorld);
  } catch (err) {
    console.error(err);
    app.innerHTML = `<div class="overlay"><div class="small-box"><h2>Could not start</h2><pre>${String(err)}</pre></div></div>`;
  }
}, 30);
