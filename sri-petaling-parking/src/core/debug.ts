import GUI from 'lil-gui';
import { carParams, defaultCarParams } from '../vehicle/playerCar.ts';
import type { Game } from '../game/game.ts';

// Debug panel (press G). Car values are saved in localStorage so a good tune
// survives a page reload. "Copy car values" puts them on the clipboard so you
// can paste them into carParams in src/vehicle/playerCar.ts.

const KEY = 'spp-car-params';

export function loadSavedCarParams() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (saved && typeof saved === 'object') {
      for (const k of Object.keys(carParams) as (keyof typeof carParams)[]) {
        if (typeof saved[k] === 'number') carParams[k] = saved[k];
      }
    }
  } catch { /* ignore */ }
}

export interface DebugOptions {
  /** The current game (it's replaced when you switch maps). */
  game: () => Game;
  onCarChange(): void;
  setColliders(on: boolean): void;
  stats: { fps: number; aiCars: number; drawCalls: number };
}

export function createDebug(o: DebugOptions) {
  const gui = new GUI({ title: 'Debug · press G to hide' });
  let visible = false;
  gui.hide();

  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(carParams)); } catch { /* ignore */ }
    o.onCarChange();
  };

  const car = gui.addFolder('Car tuning');
  car.add(carParams, 'engineForce', 500, 6000, 50).name('engine force (N)');
  car.add(carParams, 'reverseForce', 300, 4000, 50).name('reverse force');
  car.add(carParams, 'brakeForce', 5, 100, 1).name('brake');
  car.add(carParams, 'handbrakeForce', 10, 200, 1).name('handbrake');
  car.add(carParams, 'maxSteer', 0.2, 0.9, 0.01).name('max steer (rad)');
  car.add(carParams, 'steerFalloff', 4, 40, 1).name('steer falloff');
  car.add(carParams, 'steerSpeed', 0.5, 8, 0.1).name('steer speed');
  car.add(carParams, 'steerReturn', 0.5, 12, 0.1).name('steer return');
  car.add(carParams, 'frictionSlip', 0.5, 6, 0.05).name('grip');
  car.add(carParams, 'rearSlipHandbrake', 0.1, 3, 0.05).name('rear grip (handbrake)');
  car.add(carParams, 'sideFrictionStiffness', 0.2, 3, 0.05).name('side stiffness');
  car.add(carParams, 'suspensionStiffness', 10, 80, 1).name('suspension');
  car.add(carParams, 'suspensionCompression', 0.5, 6, 0.1).name('damping (comp)');
  car.add(carParams, 'suspensionRelaxation', 0.5, 6, 0.1).name('damping (rebound)');
  car.add(carParams, 'maxSpeedKmh', 20, 140, 1).name('top speed km/h');
  car.add(carParams, 'maxReverseKmh', 5, 40, 1).name('reverse km/h');
  car.onChange(save);

  const game = gui.addFolder('Game');
  const live = {
    get infiniteTime() { return o.game().infiniteTime; },
    set infiniteTime(v: boolean) { o.game().infiniteTime = v; },
    get damage() { return o.game().stats.damage; },
    set damage(v: number) { o.game().stats.damage = v; },
  };
  game.add(live, 'infiniteTime').name('stop the clock').listen();
  game.add(live, 'damage', 0, 100, 1).name('damage %').listen();

  const view = { colliders: false };
  gui.add(view, 'colliders').name('show physics colliders').onChange((v: boolean) => o.setColliders(v));
  gui.add(o.stats, 'fps').name('fps').listen().disable();
  gui.add(o.stats, 'aiCars').name('AI cars').listen().disable();
  gui.add(o.stats, 'drawCalls').name('draw calls').listen().disable();

  gui.add({
    copy() {
      const text = JSON.stringify(carParams, null, 2);
      console.log('carParams =', text);
      navigator.clipboard?.writeText(text).catch(() => {});
    },
  }, 'copy').name('📋 copy car values');
  gui.add({
    reset() {
      Object.assign(carParams, defaultCarParams);
      gui.controllersRecursive().forEach((c) => c.updateDisplay());
      save();
    },
  }, 'reset').name('↺ reset car values');

  return {
    toggle() {
      visible = !visible;
      if (visible) gui.show();
      else gui.hide();
    },
    refresh() {
      game.controllersRecursive().forEach((c) => c.updateDisplay());
    },
  };
}
