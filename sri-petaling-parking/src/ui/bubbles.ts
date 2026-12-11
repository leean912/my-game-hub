import * as THREE from 'three';
import type { Speaker } from '../game/game.ts';

// Speech bubbles over whoever is talking: pedestrians, other drivers and you.
// HTML elements positioned each frame by projecting the speaker's head (or
// car roof) into screen space, so the text stays sharp.
//
// A driver who is talking close by but off-screen (the tailgater right behind
// you, say) gets the bubble pinned to the edge of the screen with an arrow
// pointing toward the car, so you still know who's shouting at you.

const MAX_DIST = { ped: 55, car: 80 };
const PIN_DIST = 35;
/** How far out (in normalised screen units) pinned bubbles sit: sides, top, bottom (above the HUD). */
const EDGE_X = 0.84, EDGE_TOP = 0.7, EDGE_BOTTOM = 0.56;

interface Placed { el: HTMLDivElement; d: number; x: number; y: number; scale: number; top: boolean }

export class SpeechBubbles {
  private layer: HTMLDivElement;
  private els = new Map<string, { el: HTMLDivElement; dir: HTMLSpanElement; text: HTMLSpanElement }>();
  private v = new THREE.Vector3();

  constructor(root: HTMLElement) {
    this.layer = document.createElement('div');
    this.layer.className = 'bubbles';
    root.appendChild(this.layer);
  }

  update(speakers: readonly Speaker[], camera: THREE.PerspectiveCamera, show: boolean) {
    const seen = new Set<string>();
    const w = window.innerWidth, h = window.innerHeight;
    camera.updateMatrixWorld();
    const cam = camera.position;
    const placed: Placed[] = [];
    if (show) {
      for (const sp of speakers) {
        const d = Math.hypot(sp.x - cam.x, sp.y - cam.y, sp.z - cam.z);
        if (d > (sp.pin ? MAX_DIST.car : MAX_DIST.ped)) continue;

        // Where is it relative to the camera? (camera looks down -z)
        const v = this.v.set(sp.x, sp.y, sp.z).applyMatrix4(camera.matrixWorldInverse);
        let nx: number, ny: number, onScreen: boolean;
        if (v.z < -0.1) {
          v.applyMatrix4(camera.projectionMatrix);
          nx = v.x;
          ny = v.y;
          onScreen = Math.abs(nx) <= 1 && Math.abs(ny) <= 1;
        } else {
          // Behind the camera: point the way it is (mostly "down / behind you").
          nx = v.x;
          ny = Math.min(v.y, -Math.abs(v.x) * 0.2 - 0.01);
          onScreen = false;
        }
        if (!onScreen && (!sp.pin || d > PIN_DIST)) continue;

        seen.add(sp.key);
        let e = this.els.get(sp.key);
        if (!e) {
          const el = document.createElement('div');
          const dir = document.createElement('span');
          dir.className = 'dir';
          const text = document.createElement('span');
          el.append(dir, text);
          this.layer.appendChild(el);
          e = { el, dir, text };
          this.els.set(sp.key, e);
        }
        if (e.text.textContent !== sp.text) e.text.textContent = sp.text;

        let arrow = '';
        const pl: Placed = { el: e.el, d, x: 0, y: 0, scale: 0.9, top: false };
        if (onScreen) {
          pl.x = (nx * 0.5 + 0.5) * w;
          pl.y = (-ny * 0.5 + 0.5) * h;
          pl.scale = Math.max(0.6, Math.min(1.1, 14 / Math.max(d, 1)));
          pl.top = true; // anchored by the tail, above the speaker
        } else {
          // Slide out from the centre toward the car until it hits the edge band.
          const ey = ny < 0 ? EDGE_BOTTOM : EDGE_TOP;
          const kx = Math.abs(nx) / EDGE_X, ky = Math.abs(ny) / ey;
          const t = 1 / Math.max(kx, ky, 1e-6);
          pl.x = (nx * t * 0.5 + 0.5) * w;
          pl.y = (-ny * t * 0.5 + 0.5) * h;
          arrow = kx > ky ? (nx > 0 ? '▶' : '◀') : ny > 0 ? '▲' : '▼';
        }
        const cls = `bubble ${sp.kind}${onScreen ? '' : ' edge'}`;
        if (e.el.className !== cls) e.el.className = cls;
        if (e.dir.textContent !== arrow) e.dir.textContent = arrow;
        e.el.style.opacity = String(Math.min(1, sp.life / 0.3));
        e.el.style.zIndex = String(1000 - Math.round(d * 10));
        placed.push(pl);
      }
    }

    // Two people talking at once in the same spot (cars queued in a line):
    // the nearer one keeps its place, the others stack up above it.
    placed.sort((a, b) => a.d - b.d);
    const boxes: { x0: number; x1: number; y0: number; y1: number }[] = [];
    for (const pl of placed) {
      const bw = pl.el.offsetWidth * pl.scale, bh = pl.el.offsetHeight * pl.scale;
      let y1 = pl.top ? pl.y : pl.y + bh / 2; // bottom edge
      const x0 = pl.x - bw / 2, x1 = pl.x + bw / 2;
      for (let k = 0; k < 4; k++) {
        const hit = boxes.find((b) => x0 < b.x1 && x1 > b.x0 && y1 - bh < b.y1 && y1 > b.y0);
        if (!hit) break;
        y1 = hit.y0 - 3;
      }
      boxes.push({ x0, x1, y0: y1 - bh, y1 });
      const y = pl.top ? y1 : y1 - bh / 2;
      pl.el.style.transform = `translate(${pl.x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, ${pl.top ? '-100%' : '-50%'}) scale(${pl.scale.toFixed(3)})`;
    }

    for (const [key, e] of this.els) {
      if (seen.has(key)) continue;
      e.el.remove();
      this.els.delete(key);
    }
  }
}
