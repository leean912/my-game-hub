import GUI from 'lil-gui';
import { tuning } from '../vehicle/racer.ts';
import { VEHICLES } from '../vehicle/vehicles.ts';
import { LAP, START_S } from '../route/route.ts';
import type { Game } from '../game/game.ts';

// Debug panel (press G): tune the bike and the car live, turn on god mode,
// jump up the road, and watch the frame rate. "Copy values" puts the tuned
// numbers on the clipboard so you can paste them into src/vehicle/vehicles.ts.

export interface DebugOptions {
  game: Game;
  stats: { fps: number; vehicles: number; drawCalls: number; keys: string };
}

export function createDebug(o: DebugOptions) {
  const gui = new GUI({ title: 'Debug · press G to hide' });
  let visible = false;
  gui.hide();
  const g = o.game;

  const veh = gui.addFolder('Tuning');
  for (const v of VEHICLES) {
    const f = veh.addFolder(v.name);
    f.add(v, 'topKmh', 60, 320, 1).name('top km/h');
    f.add(v, 'accel', 1, 14, 0.1).name('accel m/s²');
    f.add(v, 'brake', 2, 16, 0.1).name('brake m/s²');
    f.add(v, 'turnRate', 0.2, 3, 0.05).name('sharpest turn rad/s');
    f.add(v, 'turnG', 2, 15, 0.1).name('cornering grip m/s²');
    f.add(v, 'wobble', 0.2, 2, 0.05).name('knock sensitivity');
    f.close();
  }
  veh.add(tuning, 'steerRamp', 1, 20, 0.5).name('steering build-up /s');
  veh.add(tuning, 'driftTurn', 1, 3, 0.05).name('drift: sharper ×');
  veh.add(tuning, 'driftDrag', 0, 10, 0.1).name('drift: scrubs m/s²');
  veh.add(tuning, 'balanceRecover', 0, 40, 1).name('balance recovery /s');
  veh.add(tuning, 'downTime', 1, 6, 0.1).name('seconds down');

  const game = gui.addFolder('Game');
  game.add(g, 'godMode').name('god mode (no crashes)').listen();
  const jump = {
    km: 9,
    go() {
      const s = Math.min(g.finishS - 30, START_S + jump.km * 1000);
      g.jumpTo(s, g.player.x, Math.max(15, g.player.v));
    },
  };
  if (LAP) jump.km = 0.6;
  // (Round the circuit: up to the longest race's three laps.)
  game.add(jump, 'km', 0, (LAP ? 3 * LAP : g.raceLen) / 1000 - 0.1, 0.1).name('jump to race km');
  game.add(jump, 'go').name('⤳ jump');
  gui.add(o.stats, 'keys').name('keys held').listen().disable();
  gui.add(o.stats, 'fps').name('fps').listen().disable();
  gui.add(o.stats, 'vehicles').name('vehicles').listen().disable();
  gui.add(o.stats, 'drawCalls').name('draw calls').listen().disable();
  gui.add({
    copy() {
      const text = JSON.stringify(VEHICLES.map(({ id, topKmh, accel, brake, turnRate, turnG, wobble }) => ({ id, topKmh, accel, brake, turnRate, turnG, wobble })), null, 2);
      console.log(text);
      navigator.clipboard?.writeText(text).catch(() => {});
    },
  }, 'copy').name('📋 copy values');

  return {
    toggle() {
      visible = !visible;
      if (visible) gui.show();
      else gui.hide();
    },
  };
}
