import type { RaceControls } from '../vehicle/racer.ts';

// Keyboard input. Held keys drive (Space or Shift held is the drift); one-shot
// presses (H, F, T, Esc...) are read with wasPressed() once per frame.
//
// Drift has two keys because W + A + Space (or W + D + Space) is a combination
// many cheap and laptop keyboards can't send at once ("ghosting": the third key
// never arrives). Shift is usually wired apart from the letters, so W + A + Shift
// gets through where Space doesn't. The debug panel (G) shows the keys the game
// is getting, to check.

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

  /** Every key held right now (the debug panel shows them). */
  held() { return [...this.down].map((c) => c.replace(/^Key|^Digit/, '')).join(' + ') || '-'; }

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

  controls(): RaceControls {
    const left = this.isDown('KeyA', 'ArrowLeft');
    const right = this.isDown('KeyD', 'ArrowRight');
    return {
      throttle: this.isDown('KeyW', 'ArrowUp') ? 1 : 0,
      brake: this.isDown('KeyS', 'ArrowDown') ? 1 : 0,
      steer: (left ? 1 : 0) - (right ? 1 : 0),
      drift: this.isDown('Space', 'ShiftLeft', 'ShiftRight'),
    };
  }
}
