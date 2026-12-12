import { MAP, frameAt, polylineLength, type MapFile, type Rect } from '../world/mapData.ts';
import type { Game } from '../game/game.ts';
import { noseInHeading } from '../world/bays.ts';

// North-up minimap that follows the player: roads, buildings, free bays,
// traffic. The town is drawn once to an off-screen canvas; each frame copies
// the window around the player and draws the moving things on top.

const SCALE = 1.0; // css pixels per metre

export class Minimap {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private bg: HTMLCanvasElement;
  private dpr: number;
  readonly w: number;
  readonly h: number;
  private x0 = 0;
  private z0 = 0;

  constructor(cssWidth = 230, cssHeight = 200) {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = cssWidth;
    this.h = cssHeight;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'minimap';
    this.canvas.width = this.w * this.dpr;
    this.canvas.height = this.h * this.dpr;
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
    this.ctx = this.canvas.getContext('2d')!;
    this.bg = document.createElement('canvas');
    this.drawStatic();
  }

  /** Redraw the town for the current map (call after switching maps). */
  drawStatic() {
    const b = MAP.ctxBounds;
    this.x0 = b.x0;
    this.z0 = b.z0;
    const k = SCALE * this.dpr;
    this.bg.width = Math.ceil((b.x1 - b.x0) * k);
    this.bg.height = Math.ceil((b.z1 - b.z0) * k);
    drawTown(this.bg.getContext('2d')!, MAP, b, k, true);
  }

  draw(game: Game, time: number) {
    const ctx = this.ctx;
    const p = game.player;
    const cx = p.x, cz = p.z;
    // copy the window around the player
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#1b1f24';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const k = SCALE * this.dpr;
    ctx.drawImage(this.bg, (cx - this.w / 2 / SCALE - this.x0) * k, (cz - this.h / 2 / SCALE - this.z0) * k, this.w * this.dpr, this.h * this.dpr, 0, 0, this.w * this.dpr, this.h * this.dpr);
    ctx.scale(this.dpr, this.dpr);
    const X = (x: number) => (x - cx) * SCALE + this.w / 2;
    const Z = (z: number) => (z - cz) * SCALE + this.h / 2;
    const visible = (x: number, z: number, pad = 6) => Math.abs(x - cx) * SCALE < this.w / 2 + pad && Math.abs(z - cz) * SCALE < this.h / 2 + pad;

    for (const b of game.bays) {
      if (b.occupied || !visible(b.x, b.z)) continue;
      ctx.fillStyle = b.blocked ? 'rgba(61,255,122,0.35)' : b.saver >= 0 ? '#ffd23f' : b.reservedBy >= 0 ? '#ff8a1f' : '#3dff7a';
      this.rect(X(b.x), Z(b.z), noseInHeading(b), 2.2 * SCALE, 4.4 * SCALE);
    }
    const blink = Math.floor(time * 3) % 2 === 0;
    for (const dp of game.doubleParkers) {
      const o = dp.obstacle;
      if (!visible(o.x, o.z)) continue;
      ctx.fillStyle = blink ? '#ffb000' : '#7a5a10';
      this.rect(X(o.x), Z(o.z), o.heading, o.halfW * 2 * SCALE, o.halfL * 2 * SCALE);
    }
    for (const c of game.traffic.cars) {
      if (!visible(c.x, c.z)) continue;
      ctx.fillStyle =
        c.role === 'wrongway' ? (blink ? '#ff2bd6' : '#7a1466') : c.tailing ? '#ff7a00' : c.state === 'signal' || c.state === 'park' ? '#ff3b3b' : c.state === 'leave-wait' || c.state === 'leave-out' ? '#fff27a' : '#e6e6e6';
      this.rect(X(c.x), Z(c.z), c.heading, Math.max(2, c.type.width * SCALE), Math.max(3.5, c.type.length * SCALE));
    }

    // traffic jams: the blockers in red, and a warning sign over the spot
    for (const j of game.jams.active) {
      for (const b of j.blockers) {
        const o = b.obstacle;
        if (!visible(o.x, o.z)) continue;
        ctx.fillStyle = blink ? '#ff3030' : '#8a1a1a';
        this.rect(X(o.x), Z(o.z), o.heading, o.halfW * 2 * SCALE, o.halfL * 2 * SCALE);
      }
      if (!visible(j.x, j.z, 10)) continue;
      const jx = X(j.x), jz = Z(j.z) - 9;
      ctx.fillStyle = '#ffcc00';
      ctx.strokeStyle = '#111';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(jx, jz - 7);
      ctx.lineTo(jx + 7, jz + 5);
      ctx.lineTo(jx - 7, jz + 5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#111';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('!', jx, jz + 4);
    }

    // nearest free bay: ring if on screen, edge arrow + distance if not
    const nb = game.nearestFree;
    if (nb) {
      if (visible(nb.x, nb.z, -8)) {
        ctx.strokeStyle = '#3dff7a';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(X(nb.x), Z(nb.z), 6 + 2 * Math.sin(time * 6), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        const dx = nb.x - cx, dz = nb.z - cz;
        const f = Math.min((this.w / 2 - 14) / Math.abs(dx * SCALE || 1e-6), (this.h / 2 - 14) / Math.abs(dz * SCALE || 1e-6));
        const ex = this.w / 2 + dx * SCALE * f, ez = this.h / 2 + dz * SCALE * f;
        ctx.save();
        ctx.translate(ex, ez);
        ctx.rotate(Math.atan2(dz, dx));
        ctx.fillStyle = '#3dff7a';
        ctx.beginPath();
        ctx.moveTo(8, 0);
        ctx.lineTo(-5, -6);
        ctx.lineTo(-5, 6);
        ctx.fill();
        ctx.restore();
        ctx.fillStyle = '#3dff7a';
        ctx.font = 'bold 10px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${Math.round(Math.hypot(dx, dz))} m`, Math.min(this.w - 18, Math.max(18, ex)), Math.min(this.h - 4, Math.max(10, ez + (ez > this.h / 2 ? -10 : 16))));
      }
    }

    // player arrow
    ctx.save();
    ctx.translate(this.w / 2, this.h / 2);
    ctx.rotate(-p.heading);
    ctx.fillStyle = '#ffd400';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 8);
    ctx.lineTo(5, -4.5);
    ctx.lineTo(0, -1.5);
    ctx.lineTo(-5, -4.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private rect(x: number, z: number, heading: number, w: number, l: number) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, z);
    ctx.rotate(-heading);
    ctx.fillRect(-w / 2, -l / 2, w, l);
    ctx.restore();
  }
}

/**
 * Draw a map's roads and buildings (north up) into a canvas, `k` pixels per
 * metre from the corner of `view`. Also used for the map cards on the home screen.
 */
export function drawTown(ctx: CanvasRenderingContext2D, map: MapFile, view: Rect, k: number, arrows: boolean) {
  const X = (x: number) => (x - view.x0) * k, Z = (z: number) => (z - view.z0) * k;
  ctx.fillStyle = '#1b1f24';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const road = (pts: [number, number][], w: number, color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w * k;
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Z(p[1])) : ctx.moveTo(X(p[0]), Z(p[1]))));
    ctx.stroke();
  };
  for (const r of map.ctxRoads) road(r.pts, r.width, '#3d4148');
  for (const s of map.segments) road(s.pts, s.width, s.ai ? '#5a5f68' : '#454950');
  for (const bl of map.buildings) {
    ctx.fillStyle = bl.kind === 'commercial' || bl.kind === 'retail' ? '#b9ab90' : '#7d786e';
    ctx.beginPath();
    bl.pts.forEach((p, i) => (i ? ctx.lineTo(X(p[0]), Z(p[1])) : ctx.moveTo(X(p[0]), Z(p[1]))));
    ctx.closePath();
    ctx.fill();
  }
  if (!arrows) return;
  // one-way arrows
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  for (const s of map.segments) {
    if (!s.ai || !s.oneway) continue;
    const L = polylineLength(s.pts);
    for (let at = 10; at < L - 6; at += 28) {
      const f = frameAt(s.pts, at);
      const px = X(f.x), pz = Z(f.z), d = 3.2 * k;
      ctx.beginPath();
      ctx.moveTo(px + f.tx * d, pz + f.tz * d);
      ctx.lineTo(px - f.tx * d * 0.6 + f.tz * d * 0.6, pz - f.tz * d * 0.6 - f.tx * d * 0.6);
      ctx.lineTo(px - f.tx * d * 0.6 - f.tz * d * 0.6, pz - f.tz * d * 0.6 + f.tx * d * 0.6);
      ctx.fill();
    }
  }
}
