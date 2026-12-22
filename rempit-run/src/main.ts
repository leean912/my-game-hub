import './style.css';
import * as THREE from 'three';
import { Input } from './core/input.ts';
import { CameraRig, type CamTarget } from './core/cameraRig.ts';
import { Sharpness } from './core/sharpness.ts';
import { createDebug } from './core/debug.ts';
import { Environment } from './world/env.ts';
import { setFacades } from './world/facades.ts';
import { setWind } from './world/flora.ts';
import { Highway, setNight, setWet } from './world/highway.ts';
import { NightLights } from './world/nightLights.ts';
import { setBeam, setGlow } from './world/glow.ts';
import { loadSceneryModels } from './world/sceneryModels.ts';
import { setSigns } from './world/signs.ts';
import { Game } from './game/game.ts';
import { setHazardNight } from './game/hazards.ts';
import { LEVELS } from './game/levels.ts';
import { BIKES } from './vehicle/bikes.ts';
import { VEHICLE_NIGHT } from './vehicle/carMesh.ts';
import { loadVehicleModels, setVehicleWet } from './vehicle/vehicleGeo.ts';
import { START_PLAZA_S, frameAt, laneX } from './route/route.ts';
import { Hud } from './ui/hud.ts';
import { Sfx } from './audio/sfx.ts';
import { SpeechBubbles } from './ui/bubbles.ts';

// Boot and the game loop. The rules and the traffic run at a fixed 60 Hz;
// rendering runs at the display's rate and interpolates between steps. One
// scene for the whole game: the highway streams in around the bike.

const FIXED_DT = 1 / 60;
const BIKE_KEY = 'rr-bike';
const MUTE_KEY = 'rr-muted';

async function boot() {
  const app = document.getElementById('app')!;
  app.innerHTML = '<div class="overlay"><h2>Loading…</h2></div>';
  // The vehicles, trees and lamp posts (simple shapes stand in for any that don't load).
  const models = `${import.meta.env.BASE_URL}models/`;
  await Promise.all([loadVehicleModels(`${models}vehicles.bin`), loadSceneryModels(`${models}scenery.bin`)]);
  app.innerHTML = '';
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
  const env = new Environment(scene, renderer);
  const highway = new Highway(scene);
  // Your headlight: lights the road ahead at night and in the storm (and flares when you flash).
  const headLight = new THREE.SpotLight(0xfff0d6, 0, 150, 0.5, 0.75, 0.9);
  scene.add(headLight, headLight.target);
  const aim = new THREE.Vector3();
  // At night everyone's lights are on: lamp glows and headlight pools on the road.
  const nightLights = new NightLights();
  scene.add(nightLights.group);
  const rig = new CameraRig(window.innerWidth / window.innerHeight);
  const input = new Input(window);
  const sfx = new Sfx();
  try { sfx.muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* ignore */ }

  let bikeIndex = 0;
  try { bikeIndex = Math.max(0, BIKES.findIndex((b) => b.id === localStorage.getItem(BIKE_KEY))); } catch { /* ignore */ }

  // Served from the Malaysia Game Hub (at /rempit-run/, not the site root): show the way back to it.
  if (import.meta.env.BASE_URL !== '/') document.body.classList.add('in-hub');
  const bubbles = new SpeechBubbles(app);
  let hud: Hud | null = null;
  let game!: Game;

  const camRight = new THREE.Vector3();
  const spatial = (x: number, z: number) => {
    const p = game.player.rig.root.position;
    const d = Math.hypot(x - p.x, z - p.z);
    camRight.set(1, 0, 0).applyQuaternion(rig.camera.quaternion);
    const pan = d > 1 ? ((x - p.x) * camRight.x + (z - p.z) * camRight.z) / d : 0;
    return { vol: Math.max(0, 1 - d / 110) ** 1.4, pan: pan * 0.8 };
  };
  const live = () => game.state === 'playing' || game.state === 'countdown';

  game = new Game(scene, {
    popup: (text, kind, big) => hud?.popup(text, kind, big),
    score: (points, label) => hud?.score(points, label),
    sound: (name, intensity = 1) => {
      switch (name) {
        case 'crash':
          sfx.crash(intensity);
          if (live()) rig.shake(intensity);
          break;
        case 'count': sfx.count(); break;
        case 'go': sfx.go(); break;
        case 'success': sfx.success(); break;
        case 'fail': sfx.fail(); break;
        case 'kick': sfx.kick(); rig.shake(0.1); break;
        case 'mirror': sfx.mirror(); break;
        case 'scrape': sfx.scrape(); rig.shake(intensity * 0.3); break;
        case 'thud': sfx.thud(); rig.shake(intensity * 0.4); break;
        case 'cone': sfx.cone(); break;
        case 'bounce': sfx.bounce(); rig.shake(0.5); break;
        case 'combo': sfx.combo(Math.round(intensity * 8)); break;
        case 'whoosh': sfx.whoosh(intensity, (Math.random() - 0.5) * 0.6); break;
      }
    },
    horn: (x, z, duration, pitch) => {
      const { vol, pan } = spatial(x, z);
      sfx.horn(duration, vol, pan, pitch);
    },
    voice: (kind, x, z, pitch, talk) => {
      const { vol, pan } = spatial(x, z);
      // Over the wind, people have to be close to be heard. A recorded line if there is one, else babble.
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
  env.onLightning = (delay) => sfx.thunder(Math.min(1, (delay - 0.4) / 1.6));

  /** How brightly the street lights, signs and windows burn (0..1). */
  let street = 0;
  const applyLook = () => {
    const tod = game.level.timeOfDay;
    // How much everyone's lights show: fully at night, less in the gloom of a storm, not at all by day.
    const lights = tod === 'night' ? 1 : tod === 'storm' ? 0.55 : 0;
    env.setTimeOfDay(tod);
    // Street lights, signs and windows (they come on in a dark storm too).
    street = tod === 'night' ? 1 : tod === 'storm' ? 0.3 : 0;
    setNight(street);
    setSigns(street);
    setFacades(street, env.haze.color, env.haze.k);
    setHazardNight(lights > 0);
    VEHICLE_NIGHT.on = lights > 0;
    setGlow(lights, tod === 'storm' ? 650 : 1100);
    nightLights.setOn(lights > 0);
  };

  /** The scene behind the menu: your bike waiting at the Seremban toll plaza. */
  const showcase = () => {
    game.loadRun(game.levelIndex, BIKES[bikeIndex], false);
    // Just past the toll booths, on the shoulder of the slow lane, traffic going by.
    game.jumpTo(START_PLAZA_S + 85, laneX(0) + 2.6, 0);
    applyLook();
    highway.prime(game.player.s);
    rig.setMode('orbit');
  };

  const camTarget = (): CamTarget => {
    const p = game.player;
    const r = p.rig.root;
    if (p.state === 'down') {
      // Watch the rider tumble down the road.
      const h = p.riderWorld(new THREE.Vector3());
      return { x: h.x, y: h.y - 0.8, z: h.z, heading: frameAt(p.s).h, speed: p.v, lean: 0, head: 1.4 };
    }
    let eye: CamTarget['eye'];
    if (rig.mode === 'helmet' && !rig.rear) {
      r.updateMatrixWorld(true);
      eye = p.rig.head.getWorldPosition(eyePos);
      eye.y += 0.05;
    }
    return { x: r.position.x, y: r.position.y, z: r.position.z, heading: r.rotation.y, speed: p.v, lean: p.lean, head: 1.5 - p.superAmt * 0.6, eye };
  };
  const eyePos = new THREE.Vector3();

  const play = (i: number) => {
    sfx.unlock();
    game.loadRun(i, BIKES[bikeIndex], true);
    applyLook();
    highway.prime(game.player.s);
    game.syncVisuals(1, 0);
    rig.setMode('chase', camTarget());
  };
  const chooseBike = (i: number) => {
    sfx.unlock();
    bikeIndex = i;
    try { localStorage.setItem(BIKE_KEY, BIKES[i].id); } catch { /* ignore */ }
    game.player.setSpec(BIKES[i]);
    game.bike = BIKES[i];
    game.syncVisuals(1, 0);
    hud!.showLevels(BIKES[i]);
  };
  const toMenu = () => {
    showcase();
    hud!.showLevels(BIKES[bikeIndex]);
  };

  hud = new Hud(app, {
    chooseBike,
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
  hud.showState(game.state, game);

  const stats = { fps: 0, vehicles: 0, drawCalls: 0 };
  const debug = createDebug({ game, stats });
  if (import.meta.env.DEV) Object.assign(window, { game, rig, renderer, scene, highway, env, play, chooseBike });

  const onResize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    rig.camera.aspect = window.innerWidth / window.innerHeight;
    rig.camera.updateProjectionMatrix();
  };
  window.addEventListener('resize', onResize);
  window.addEventListener('keydown', () => sfx.unlock(), { once: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) game.pause(); });

  let rearDownAt = -1; // when R went down to look back (to tell a tap from a hold)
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
    if (s === 'result') {
      if (input.wasPressed('KeyN') && game.levelIndex < LEVELS.length - 1) play(game.levelIndex + 1);
      if (input.wasPressed('KeyR') || input.wasPressed('Enter')) play(game.levelIndex);
    }
    if (input.wasPressed('KeyM') && (s === 'paused' || s === 'result')) toMenu();
    if (s === 'menu' && hud!.screen === 'bikes') {
      BIKES.forEach((_, i) => { if (input.wasPressed(`Digit${i + 1}`)) chooseBike(i); });
      if (input.wasPressed('Enter')) chooseBike(bikeIndex);
    } else if (s === 'menu') {
      LEVELS.forEach((_, i) => { if (input.wasPressed(`Digit${i + 1}`)) play(i); });
      if (input.wasPressed('Enter')) play(0);
      if (input.wasPressed('Escape') || input.wasPressed('Backspace')) hud!.showBikes();
    }
    const riding = s === 'playing' || s === 'countdown';
    if (riding && input.wasPressed('KeyC')) rig.toggle();
    // Look back: tap R to switch it on/off, or hold R to glance and let go to look ahead again.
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
      if (input.wasPressed('KeyQ')) game.playerKick(1);
      if (input.wasPressed('KeyE')) game.playerKick(-1);
      if (input.wasPressed('Space')) game.playerSuperman();
      if (input.wasPressed('KeyT')) game.playerShout();
    }
    // Horn: sounds for as long as you hold H. Held, it counts as another honk every so often.
    const horn = s === 'playing' && (input.isDown('KeyH') || input.wasPressed('KeyH'));
    const t = performance.now();
    if (horn && hornDownAt < 0) {
      hornDownAt = lastHonkAt = t;
      sfx.hornStart(game.bike.hornPitch);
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
  let wet = 0;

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
    highway.update(p.s);
    {
      const r = p.rig.root, h = r.rotation.y;
      const tod = game.level.timeOfDay;
      // (Not too strong: the pool on the road, nightLights.ts, does most of the work, and a white van ahead shouldn't bleach.)
      const base = tod === 'night' ? 13 : tod === 'storm' ? 7 : 0;
      headLight.intensity = p.state === 'riding' ? base * (game.flashing ? 2.6 : 1) + (game.flashing && !base ? 25 : 0) : 0;
      headLight.position.set(r.position.x + Math.sin(h) * 0.9, r.position.y + 1.0, r.position.z + Math.cos(h) * 0.9);
      // (Down the road in front of you, uphill and down.)
      const up = Math.tan(-r.rotation.x) * 36;
      headLight.target.position.set(r.position.x + Math.sin(h) * 36, r.position.y + up, r.position.z + Math.cos(h) * 36);
      // It shines back at you from the studs in the road and the marker posts.
      setBeam(headLight.position, aim.set(Math.sin(h), up / 36, Math.cos(h)), Math.min(1.3, headLight.intensity / 11));
    }
    // In the helmet cam you don't see your own head (or the back of your helmet).
    p.rig.head.visible = !(rig.mode === 'helmet' && !rig.rear && p.state === 'riding');
    const t = camTarget();
    rig.update(dt, t);
    game.traffic.clearView(rig.camera.position, p.rig.root.position, p.s, dt);
    nightLights.update(rig.camera.position, game.traffic, game.player, game.playerBraking, wet, street);
    env.update(dt, rig.camera, t.x, t.y, t.z, game.rain);
    setWind(time, env.wind * (1 + game.rain));
    // The road stays wet for a while after the rain stops.
    wet += ((game.rain > 0.05 ? 1 : 0) - wet) * Math.min(1, dt * (game.rain > 0.05 ? 0.5 : 0.05));
    setWet(wet);
    setVehicleWet(wet);
    bubbles.update(game.speakers(), rig.camera, game.state !== 'menu');
    const active = live() && game.state !== 'countdown' ? p.state === 'riding' : game.state === 'countdown';
    sfx.engine(p.v, p.throttle, active, game.bike.engine, 0);
    sfx.rain(game.state === 'menu' || game.state === 'paused' ? 0 : game.rain);
    hud!.update(game, time, rig.rear);

    renderer.render(scene, rig.camera);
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

boot().catch((err) => {
  console.error(err);
  document.getElementById('app')!.innerHTML = `<div class="overlay"><div class="small-box"><h2>Could not start</h2><pre>${String(err)}</pre></div></div>`;
});
