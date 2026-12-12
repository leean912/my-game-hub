import GUI from 'lil-gui';
import { bikeTuning } from '../vehicle/playerBike.ts';
import { BIKES } from '../vehicle/bikes.ts';
import { FINISH_S, sAtKm } from '../route/route.ts';
import type { Game } from '../game/game.ts';

// Debug panel (press G): tune the bikes live, turn on god mode, jump down the
// road, and watch the frame rate. "Copy bike values" puts the tuned numbers on
// the clipboard so you can paste them into src/vehicle/bikes.ts.

export interface DebugOptions {
  game: Game;
  stats: { fps: number; vehicles: number; drawCalls: number };
}

export function createDebug(o: DebugOptions) {
  const gui = new GUI({ title: 'Debug · press G to hide' });
  let visible = false;
  gui.hide();
  const g = o.game;

  const bikes = gui.addFolder('Bike tuning');
  for (const b of BIKES) {
    const f = bikes.addFolder(b.name);
    f.add(b, 'topKmh', 60, 300, 1).name('top km/h');
    f.add(b, 'accel', 1, 12, 0.1).name('accel m/s²');
    f.add(b, 'brake', 2, 14, 0.1).name('brake m/s²');
    f.add(b, 'turnRate', 0.2, 3, 0.05).name('sharpest turn rad/s');
    f.add(b, 'turnG', 2, 15, 0.1).name('cornering grip m/s²');
    f.add(b, 'wobble', 0.3, 2, 0.05).name('knock sensitivity');
    f.close();
  }
  bikes.add(bikeTuning, 'steerRamp', 1, 20, 0.5).name('steering build-up /s');
  bikes.add(bikeTuning, 'supermanKmh', 0, 40, 1).name('superman extra km/h');
  bikes.add(bikeTuning, 'supermanSteer', 0.1, 1, 0.05).name('superman steering left');
  bikes.add(bikeTuning, 'balanceRecover', 0, 40, 1).name('balance recovery /s');
  bikes.add(bikeTuning, 'downTime', 1, 6, 0.1).name('seconds on the ground');

  const game = gui.addFolder('Game');
  game.add(g, 'godMode').name('god mode (no crashes)').listen();
  const jump = {
    km: 280,
    go() {
      const s = Math.min(FINISH_S - 30, sAtKm(jump.km));
      g.jumpTo(s, g.player.x, Math.max(20, g.player.v));
    },
    lives() { g.lives = 3; },
  };
  game.add(jump, 'km', 263.5, 309.5, 0.5).name('jump to KM');
  game.add(jump, 'go').name('⤳ jump');
  game.add(jump, 'lives').name('♥ refill lives');
  gui.add(o.stats, 'fps').name('fps').listen().disable();
  gui.add(o.stats, 'vehicles').name('vehicles').listen().disable();
  gui.add(o.stats, 'drawCalls').name('draw calls').listen().disable();
  gui.add({
    copy() {
      const text = JSON.stringify(BIKES.map(({ id, topKmh, accel, brake, turnRate, turnG, wobble }) => ({ id, topKmh, accel, brake, turnRate, turnG, wobble })), null, 2);
      console.log(text);
      navigator.clipboard?.writeText(text).catch(() => {});
    },
  }, 'copy').name('📋 copy bike values');

  return {
    toggle() {
      visible = !visible;
      if (visible) gui.show();
      else gui.hide();
    },
  };
}
