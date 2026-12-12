import type { BikeControls } from '../vehicle/playerBike.ts';

// Keyboard input. Held keys ride the bike; one-shot presses (H, F, Q, E,
// Space, Esc...) are read with wasPressed() once per frame.

const GAME_KEYS = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight',
]);

export class Input {
  private down = new Set<string>();
  private pressed = new Set<string>();

  constructor(target: Window) {
    target.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (!e.repeat) this.pressed.add(e.code);
      this.down.add(e.code);
      if (GAME_KEYS.has(e.code)) e.preventDefault();
    });
    target.addEventListener('keyup', (e) => this.down.delete(e.code));
    target.addEventListener('blur', () => this.down.clear());
  }

  isDown(...codes: string[]) {
    return codes.some((c) => this.down.has(c));
  }

  wasPressed(code: string) {
    return this.pressed.has(code);
  }

  /** Call at the end of each rendered frame. */
  endFrame() {
    this.pressed.clear();
  }

  controls(): BikeControls {
    const left = this.isDown('KeyA', 'ArrowLeft');
    const right = this.isDown('KeyD', 'ArrowRight');
    return {
      throttle: this.isDown('KeyW', 'ArrowUp') ? 1 : 0,
      brake: this.isDown('KeyS', 'ArrowDown') ? 1 : 0,
      steer: (left ? 1 : 0) - (right ? 1 : 0),
      tuck: this.isDown('ShiftLeft', 'ShiftRight'),
    };
  }
}
