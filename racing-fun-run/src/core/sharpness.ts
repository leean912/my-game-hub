/**
 * How sharp to draw (device pixels per CSS pixel). A slow graphics card gets a coarser picture rather
 * than a jerky ride: after two seconds of slow frames it steps down, and again if need be. If a step
 * doesn't help (something else is the limit: a display that only runs at 30, say) the sharp picture
 * comes back and that's the end of it. It never climbs back by itself, or it would flicker between two.
 */
export class Sharpness {
  ratio: number;
  private slow: number[] = [];
  private before: { ratio: number; fps: number } | null = null;
  private settled = false;
  readonly min: number;

  constructor(max: number, min = 0.7) {
    this.ratio = max;
    this.min = Math.min(max, min);
  }

  /** Tell it the frame rate every half a second of riding; true when `ratio` has just changed. */
  sample(fps: number): boolean {
    if (this.settled) return false;
    if (fps >= 45) { this.slow.length = 0; return false; }
    if (this.slow.push(fps) < 4) return false;
    const mean = this.slow.reduce((a, b) => a + b, 0) / this.slow.length;
    this.slow.length = 0;
    if (this.before && mean < this.before.fps * 1.1) {
      this.ratio = this.before.ratio;
      this.settled = true;
      return true;
    }
    if (this.ratio <= this.min) { this.settled = true; return false; }
    this.before = { ratio: this.ratio, fps: mean };
    this.ratio = Math.max(this.min, this.ratio * 0.8);
    return true;
  }
}
