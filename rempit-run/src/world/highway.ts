import * as THREE from 'three';
import {
  BOOTHS, BOOTH_W, EXITS, FINISH_S, FLYOVERS, FLYOVER_DEPTH, KM_FINISH, LANE_W, ROUTE_LEN, START_PLAZA_S,
  X_IN, X_MEDIAN_RAIL, X_MOTO, X_OUT, X_PLAZA_EDGE, boothX, concreteMedian, edgeAt, frameAt, hash01, plazaAt, sAtKm, sceneryAt, worldAt,
} from '../route/route.ts';
import { ALL_TYPES, colorFor } from '../vehicle/carTypes.ts';
import { ContactShadows, VehicleInstances } from '../vehicle/carMesh.ts';
import { farGeo, vehicleGeo } from '../vehicle/vehicleGeo.ts';
import { Block, FACADE, UNIT_W, buildSkyline, initFacades } from './facades.ts';
import { Flora, type Plant } from './flora.ts';
import { AMBER_RGB, FLOOD_RGB, Glows, Reflectors, STREET_RGB, setGrain } from './glow.ts';
import { GROUND, groundGeo, initLand, levelAt, rampOut, taken, terrainY } from './land.ts';
import { KIT, KIT_SHINY, Kit, STREET, mat, newBuf, pixelTexture, placeAt, ribbon, tileNoise, toGeo, type Buf } from './roadKit.ts';
import { sceneryGeo } from './sceneryModels.ts';
import { ADS, adFace, ledFace, panel, signFace, type SignLine } from './signs.ts';
import { LAMP_ARM, LAMP_H, RNR_S, lampsIn, streetLight } from './streetLights.ts';

export { terrainY } from './land.ts';

// The highway itself, built in 100 m chunks around you as you ride and thrown away behind you:
// the road and its markings, guardrails, the planted median (or a concrete barrier near KL), the
// land on both sides (land.ts), what grows there (flora.ts) and what's built there (facades.ts),
// signs, flyovers, slip roads, street lights, the R&R, the toll plazas and the KL skyline.

const CH = 100;
const BEHIND = 160;
const AHEAD = 1150;
/** Building time a frame (ms). */
const BUDGET = 2.5;

const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const light = (s: number, x: number, y: number, nx: number, ny: number, nz = 0) => streetLight(s, x, y, nx, ny, nz);

// ---------------------------------------------------------------- the road surface

/** The asphalt: one lane wide, with the darker, smoother tracks the wheels have worn. Glossy when wet. */
export const ASPHALT = mat(0xffffff, { roughness: 0.95, vertexColors: true });
const MARK = mat(0xe4e2da, { roughness: 0.65, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
/** What time has done to it: patches, sealed cracks, oil, skid marks. */
const WEAR = mat(0xffffff, { roughness: 0.85, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
const RAIL = mat(0xb4b9be, { roughness: 0.38, metalness: 0.7, side: THREE.DoubleSide });
/** Metres of road to one repeat of the texture. */
const TILE = 7.2;

const track = (u: number) => Math.exp(-(((u - 0.26) / 0.085) ** 2)) + Math.exp(-(((u - 0.74) / 0.085) ** 2));

function initRoad() {
  if (ASPHALT.map || typeof document === 'undefined') return;
  const a = tileNoise(4, 8, 11), b = tileNoise(19, 38, 12), c = tileNoise(90, 180, 13);
  ASPHALT.map = pixelTexture(256, 512, (u, v) => {
    const t = track(u), oil = Math.exp(-(((u - 0.5) / 0.07) ** 2)) * (0.6 + 0.4 * a(u, v));
    const r = Math.random(), chip = r < 0.05 ? 16 + Math.random() * 22 : r < 0.1 ? -20 : 0;
    const l = 98 + a(u, v) * 5 + b(u, v) * 5 + (c(u, v) * 8 + (Math.random() - 0.5) * 15 + chip) * (1 - 0.45 * t) - 9 * t - 11 * oil;
    return [l + 5, l + 1, l - 7];
  });
  setGrain(ASPHALT.map);
  // (Smoother in the wheel tracks, and where water would lie.)
  ASPHALT.roughnessMap = pixelTexture(128, 256, (u, v) => {
    const l = 255 * Math.min(1, 0.98 - 0.16 * track(u) - 0.2 * smooth(0.1, 0.7, a(u, v)));
    return [l, l, l];
  }, false);
  WEAR.map = wearTexture();
}

/** Four pictures in one: a patch, a sealed crack, oil, a pair of skid marks (they run along the canvas's height). */
function wearTexture() {
  const N = 256, cv = document.createElement('canvas');
  cv.width = N * 4;
  cv.height = N * 2;
  const g = cv.getContext('2d')!, H = cv.height;
  let k = 1;
  const rnd = () => hash01(k++ * 3.17);
  // Patch: new black asphalt, its edges sealed.
  g.fillStyle = 'rgba(30,29,28,0.32)';
  g.fillRect(10, 10, N - 20, H - 20);
  g.strokeStyle = 'rgba(12,12,13,0.5)';
  g.lineWidth = 5;
  g.strokeRect(11, 11, N - 22, H - 22);
  // Crack: a wandering line of tar, with branches.
  const crack = (x: number, y: number, dx: number, dy: number, n: number, w: number) => {
    g.beginPath();
    g.moveTo(x, y);
    for (let i = 0; i < n; i++) {
      x += dx + (rnd() - 0.5) * 34;
      y += dy;
      x = Math.min(N * 2 - 14, Math.max(N + 14, x));
      g.lineTo(x, y);
      if (w > 4 && rnd() < 0.35) { crack(x, y, (rnd() - 0.5) * 34, 13, 4, 3); g.beginPath(); g.moveTo(x, y); }
      g.lineWidth = w;
      g.strokeStyle = 'rgba(14,14,15,0.7)';
      g.lineJoin = 'round';
      g.stroke();
    }
  };
  crack(N * 1.5, 0, 0, H / 16, 16, 6);
  // Oil.
  for (let i = 0; i < 9; i++) {
    const x = N * 2.5 + (rnd() - 0.5) * 90, y = H * (0.12 + rnd() * 0.76), r = 18 + rnd() * 46;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(10,10,12,0.6)');
    gr.addColorStop(0.6, 'rgba(12,12,14,0.32)');
    gr.addColorStop(1, 'rgba(12,12,14,0)');
    g.fillStyle = gr;
    g.fillRect(N * 2, 0, N, H);
  }
  // Skid marks.
  for (const x of [N * 3.14, N * 3.74]) {
    for (let w = 0; w < 9; w++) {
      const gr = g.createLinearGradient(0, 0, 0, H);
      gr.addColorStop(0, 'rgba(12,12,12,0)');
      gr.addColorStop(0.25 + rnd() * 0.2, `rgba(12,12,12,${0.2 + rnd() * 0.25})`);
      gr.addColorStop(0.85, `rgba(12,12,12,${0.25 + rnd() * 0.25})`);
      gr.addColorStop(1, 'rgba(12,12,12,0)');
      g.fillStyle = gr;
      g.fillRect(x + w * 3.4, 0, 3, H);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Wet road: darker and glossier. */
export function setWet(w: number) {
  ASPHALT.color.setScalar(1 - w * 0.42);
  ASPHALT.roughness = 0.95 - w * 0.66;
  MARK.roughness = 0.65 - w * 0.4;
  MARK.color.setHex(0xe4e2da).multiplyScalar(1 - w * 0.15);
}

/** After dark: how much the street lights show, 0..1. */
export function setNight(k: number) {
  STREET.uStreet.value = k;
}

// ---------------------------------------------------------------- shared shapes

/** A street light: two arms on one pole (its arms reach across the road). */
let lampGeo: THREE.BufferGeometry | null = null;
function streetLamp() {
  if (lampGeo) return lampGeo;
  const src = sceneryGeo('streetLight'), kit = new Kit(), S = LAMP_H / 7.45, POLE = 1.035, LENS = new THREE.Color('#6e5238');
  if (!src) {
    kit.box(0.2, LAMP_H, 0.2, 0, LAMP_H / 2, 0, 0x9aa3a8).box(LAMP_ARM * 2, 0.1, 0.12, 0, LAMP_H, 0, 0x9aa3a8);
    for (const k of [1, -1]) kit.box(0.9, 0.12, 0.36, k * LAMP_ARM, LAMP_H, 0, 0xb9c1c4).box(0.7, 0.03, 0.26, k * LAMP_ARM, LAMP_H - 0.07, 0, 0xffe2b0, { em: 5 });
  } else {
    // The model has one arm, along +z: use it twice, back to back, the second time without the pole.
    const p = src.attributes.position, c = src.attributes.color, tri = new THREE.BufferGeometry(), v = new Float32Array(9);
    tri.setAttribute('position', new THREE.BufferAttribute(v, 3));
    tri.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9), 3));
    for (const k of [1, -1]) {
      for (let i = 0; i < p.count; i += 3) {
        if (k < 0 && Math.max(p.getY(i), p.getY(i + 1), p.getY(i + 2)) < 5) continue;
        for (let j = 0; j < 3; j++) { v[j * 3] = (p.getZ(i + j) + POLE) * S * k; v[j * 3 + 1] = p.getY(i + j) * S; v[j * 3 + 2] = -p.getX(i + j) * S * k; }
        tri.computeVertexNormals();
        const col = new THREE.Color(c.getX(i), c.getY(i), c.getZ(i)), lens = Math.abs(col.r - LENS.r) + Math.abs(col.g - LENS.g) < 0.02;
        kit.solid(tri, [1, 1, 1], [0, 0, 0], lens ? 0xffe2b0 : col.getHex(), lens ? { em: 5 } : {});
      }
    }
  }
  return (lampGeo = kit.build());
}

/** Where the billboards stand (on our side, where there's room), and which advert is on each. */
const BILLBOARDS = (() => {
  const out: [number, number][] = [];
  for (let n = 0, s = 740; s < FINISH_S - 90; s += 870, n++) if (![-8, 0, 8].some((k) => taken(s + k, 1, 15, FLYOVERS)) && levelAt(s, 1) <= 0.3) out.push([s, n]);
  return out;
})();
/** Would a tall tree here, `d` off our edge of the road, hide one of them from you? */
const hidesAdvert = (s: number, d: number) => BILLBOARDS.some(([at]) => s < at + 3 && s > at - 75 && d < 26 - (at - s) * 0.16);
const LOW: Plant[] = ['bush', 'grass', 'flower', 'banana', 'oilPalm'];

const CYL = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
const BALL = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
/** A bank of earth: 1 long (+x) falling from 1 high to nothing, 1 wide on top, wider below. */
const BANK = (() => {
  const v: number[][] = [[0, 1, -0.5], [0, 1, 0.5], [1, 0, 0.5], [1, 0, -0.5], [0, 0, -1.15], [0, 0, 1.15]], g = new THREE.BufferGeometry();
  const f = [[0, 1, 2], [0, 2, 3], [1, 5, 2], [0, 3, 4], [0, 4, 5], [0, 5, 1]];
  g.setAttribute('position', new THREE.Float32BufferAttribute(f.flat().flatMap((i) => v[i]), 3));
  g.computeVertexNormals();
  return g;
})();

/** A four-sided post standing on the road at s, x (or the ground beside it). */
function post(b: Buf, s: number, x: number, y0: number, y1: number, w: number, d: number, color: number[]) {
  const at = (dx: number) => () => x + dx;
  const wall = (s0: number, x0: number, s1: number, x1: number) => {
    const i = b.pos.length / 3, P = { x: 0, y: 0, z: 0 };
    for (const [sa, xa, h] of [[s0, x0, y0], [s1, x1, y0], [s1, x1, y1], [s0, x0, y1]]) {
      worldAt(sa, xa, P);
      b.pos.push(P.x, P.y + h, P.z);
      b.at.push(sa, xa, h);
      b.col!.push(...color);
    }
    b.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  const a = d / 2, c = w / 2;
  wall(s + a, x + c, s - a, x + c);
  wall(s - a, x - c, s + a, x - c);
  wall(s - a, x + c, s - a, x - c);
  wall(s + a, x - c, s + a, x + c);
  ribbon(b, s - a, s + a, d, at(-c), at(c), () => y1, () => y1, undefined, () => color);
}

const C = new THREE.Color();
const rgb = (hex: number) => { C.setHex(hex); return [C.r, C.g, C.b]; };

// ---------------------------------------------------------------- chunks

interface Chunk {
  i: number;
  group: THREE.Group;
  /** What to throw away with it. */
  own: { dispose(): void }[];
  /** Two versions of something at s: the full one when you're near, the simple one from further off. */
  lod?: { s: number; near: THREE.Object3D; far: THREE.Object3D };
}

export class Highway {
  readonly group = new THREE.Group();
  readonly flora: Flora;
  private chunks = new Map<number, Chunk>();
  /** Building work still to be done, a bit each frame. */
  private jobs: { c: Chunk; do: () => void }[] = [];

  constructor(scene: THREE.Scene) {
    initRoad();
    initLand();
    initFacades();
    this.flora = new Flora();
    scene.add(this.group, this.flora.group, buildSkyline());
  }

  /** Build what's ahead, drop what's behind. */
  update(s: number) {
    const lo = Math.max(0, Math.floor((s - BEHIND) / CH));
    const hi = Math.min(Math.ceil(ROUTE_LEN / CH) - 1, Math.floor((s + AHEAD) / CH));
    for (const [i, c] of this.chunks) {
      if (i >= lo && i <= hi) continue;
      c.group.removeFromParent();
      for (const o of c.own) o.dispose();
      this.flora.drop(i);
      this.chunks.delete(i);
    }
    // New chunks, nearest first, built a piece at a time (a kilometre off, so nobody sees) so that no frame takes long.
    for (let i = lo; i <= hi; i++) if (!this.chunks.has(i)) this.startChunk(i);
    this.work(BUDGET);
    for (const { lod } of this.chunks.values()) {
      if (lod) lod.far.visible = !(lod.near.visible = Math.abs(lod.s - s) < 190);
    }
    const f = frameAt(s);
    this.flora.update(f.x, f.z);
  }

  /** Build everything in range now (a new run). */
  prime(s: number) {
    this.update(s);
    this.work(Infinity);
    this.update(s);
  }

  /** Get on with the building for this long (ms), or until it's done. */
  private work(ms: number) {
    const end = performance.now() + ms;
    while (this.jobs.length && performance.now() < end) {
      const j = this.jobs.shift()!;
      if (this.chunks.get(j.c.i) === j.c) j.do(); // (else it's been thrown away since)
    }
  }

  /** Everything is standing up to here (m along the road). */
  get builtTo() { return Math.min(...this.jobs.map((j) => j.c.i * CH), (Math.max(...this.chunks.keys()) + 1) * CH); }

  /** A piece of building work for this chunk, when its turn comes. */
  private later(c: Chunk, job: () => void) {
    this.jobs.push({ c, do: job });
  }

  private add(c: Chunk, g: THREE.BufferGeometry, m: THREE.Material, shadow = false) {
    const mesh = new THREE.Mesh(g, m);
    mesh.receiveShadow = true;
    mesh.castShadow = shadow;
    c.group.add(mesh);
    c.own.push(g);
    return mesh;
  }

  /** A kit of parts, standing on the road at s. */
  private stand(c: Chunk, k: Kit, s: number, m = KIT, shadow = true) {
    if (!k.empty) this.later(c, () => placeAt(this.add(c, k.build(s, light), m, shadow), s, 0));
  }

  /** A picture (sign, billboard) at s, x, `y` up, facing traffic coming up the road, turned by yaw. */
  private picture(c: Chunk, m: THREE.Material, w: number, h: number, s: number, x: number, y: number, yaw = 0) {
    c.group.add(placeAt(panel(m, w, h), s, x, y, yaw));
  }

  private startChunk(i: number) {
    const s0 = i * CH, s1 = Math.min(ROUTE_LEN, s0 + CH);
    const c: Chunk = { i, group: new THREE.Group(), own: [] };
    this.chunks.set(i, c);
    this.group.add(c.group);
    const inside = (s: number) => s >= s0 && s < s1, later = (job: () => void) => this.later(c, job);
    later(() => this.add(c, groundGeo(s0, s1), GROUND));
    later(() => this.road(c, s0, s1));
    later(() => this.rails(c, s0, s1));
    later(() => this.plants(c, s0, s1));
    later(() => this.buildings(c, s0, s1));
    later(() => this.lamps(c, s0, s1));
    for (const fs of FLYOVERS) if (inside(fs)) later(() => this.flyover(c, fs));
    for (const s of [860, 3020, 5180, 7520]) if (inside(s)) later(() => this.pylons(c, s));
    for (const ps of [START_PLAZA_S, FINISH_S]) if (inside(ps)) later(() => this.plaza(c, ps, ps === FINISH_S));
    if (inside(RNR_S)) {
      later(() => this.rnr(c, RNR_S));
      // (Every kind of vehicle is parked there. The shapes of those you haven't met yet are made one by one first, not all in one step.)
      for (const t of ALL_TYPES) for (const make of [vehicleGeo, farGeo]) later(() => make(t));
      later(() => this.carPark(c, RNR_S));
    }
    if (typeof document !== 'undefined') later(() => this.signs(c, inside));
  }

  // -------------------------------------------------------------- the road

  private road(c: Chunk, s0: number, s1: number) {
    const zero = () => 0;
    const uv = (s: number, x: number): [number, number] => [(Math.abs(x) - X_IN) / LANE_W, s / TILE];
    // Older here, newer there, lane by lane; pale concrete at the toll plazas; the emergency lane hardly worn.
    const tone = (s: number, x: number) => {
      const a = Math.abs(x), lane = Math.floor((a - X_IN + 0.01) / LANE_W) + (x < 0 ? 9 : 0);
      const n = Math.sin(s * 0.013 + lane * 2.1) * 0.05 + Math.sin(s * 0.047 + lane * 5.3) * 0.035 + (hash01(Math.round(s / 5) + lane * 31) - 0.5) * 0.05;
      const k = (1 + n + (a > X_OUT + 0.3 ? 0.1 : 0)) * (1 + 0.6 * smooth(0.55, 0.9, plazaAt(s)));
      return [k, k, k * 0.985];
    };
    const wide = Math.max(edgeAt(s0), edgeAt(s1), edgeAt((s0 + s1) / 2)), extra = Math.max(1, Math.ceil((wide - X_OUT) / 5));
    const across: ((s: number) => number)[] = [() => X_MEDIAN_RAIL + 0.05, () => X_IN, () => X_IN + LANE_W, () => X_IN + 2 * LANE_W, () => X_OUT];
    for (let k = 1; k <= extra; k++) across.push((s) => X_OUT + ((edgeAt(s) - X_OUT) * k) / extra);
    const a = newBuf(true, true);
    for (let k = 0; k + 1 < across.length; k++) {
      ribbon(a, s0, s1, 5, across[k], across[k + 1], zero, zero, uv, tone);
      ribbon(a, s0, s1, 5, (s) => -across[k + 1](s), (s) => -across[k](s), zero, zero, uv, tone);
    }
    // The slip roads: off to the left before an interchange, and back on after it (both carriageways).
    const m = newBuf(), slips: [number, number, (s: number) => number][] = [];
    for (const e of EXITS) {
      slips.push([e.s - 170, e.s + 10, (s) => rampOut((s - e.s + 170) / 180)], [e.s + 90, e.s + 250, (s) => rampOut((e.s + 250 - s) / 160)]);
    }
    for (const [from, to, out] of slips) {
      const p = Math.max(s0, from), q = Math.min(s1, to);
      if (q <= p) continue;
      for (const side of [1, -1]) {
        const at = (d: number) => (s: number) => side * (edgeAt(s) - 0.5 + out(s) + d), y = () => 0.006, high = () => 0.02;
        const [n, f] = side > 0 ? [0, 4.8] : [4.8, 0];
        ribbon(a, p, q, 5, at(n), at(f), y, y, uv, tone);
        for (const d of [0.35, 4.35]) ribbon(m, p, q, 5, side > 0 ? at(d) : at(d + 0.12), side > 0 ? at(d + 0.12) : at(d), high, high);
      }
    }
    this.add(c, toGeo(a, light), ASPHALT);
    // Markings.
    const y = () => 0.012;
    const line = (x: number, w: number, from: number, to: number) => {
      if (to - from >= 0.5) ribbon(m, from, to, 5, () => x - w / 2, () => x + w / 2, y, y);
    };
    const open = (s: number) => plazaAt(s) < 0.02;
    for (const side of [1, -1]) {
      // Edge lines, unbroken (they stop where the road fans out into a plaza).
      for (let s = s0; s < s1; s += 10) {
        const e = Math.min(s1, s + 10);
        if (!open(s) || !open(e)) continue;
        line(side * X_IN, 0.15, s, e);
        line(side * X_OUT, 0.2, s, e);
      }
      // Lane dashes: 4.5 m every 12 m.
      for (let s = Math.ceil(s0 / 12) * 12; s < s1; s += 12) {
        if (open(s)) for (let k = 1; k < 3; k++) line(side * (X_IN + LANE_W * k), 0.14, s, Math.min(s + 4.5, s1));
      }
    }
    // Booth lane lines near the plazas.
    for (const ps of [START_PLAZA_S, FINISH_S]) {
      const a0 = Math.max(s0, ps - 45), a1 = Math.min(s1, ps + 25);
      if (a1 > a0) for (const side of [1, -1]) for (let j = 0; j <= BOOTHS + 1; j++) line(side * (X_IN + 1 + BOOTH_W * j), 0.15, a0, a1);
    }
    this.add(c, toGeo(m, light), MARK);
    this.wear(c, s0, s1);
  }

  private wear(c: Chunk, s0: number, s1: number) {
    const b = newBuf(true), y = () => 0.008;
    const mark = (pic: number, s: number, len: number, x: number, w: number) => {
      const e = Math.min(s1, s + len), u = (k: 0 | 1) => (pic + 0.02 + k * 0.96) / 4;
      ribbon(b, s, e, 5, () => x - w / 2, () => x + w / 2, y, y, (t, _x, k) => [u(k), (t - s) / len]);
    };
    for (let k = 0; k < 12; k++) {
      const r = hash01(s0 * 0.71 + k * 17.3), side = k % 5 ? 1 : -1, lane = Math.floor(hash01(s0 + k * 3.1) * 3), mid = side * (X_IN + LANE_W * (lane + 0.5));
      const s = s0 + hash01(s0 * 1.9 + k * 7.7) * (s1 - s0 - 8);
      if (plazaAt(s) > 0.02) continue;
      if (r < 0.18) mark(0, s, 5 + hash01(k + s0) * 20, mid + side * (hash01(k * 5 + s0) < 0.4 ? 0.85 : 0), hash01(k * 5 + s0) < 0.4 ? 1.7 : 3.3);
      else if (r < 0.62) mark(1, s, 9 + hash01(k + s0) * 16, mid + (hash01(k * 9 + s0) - 0.5) * 2.6, 1.3);
      else if (r < 0.82) mark(2, s, 5 + hash01(k + s0) * 5, mid, 2);
      else mark(3, s, 14 + hash01(k + s0) * 20, mid, 2.3);
    }
    if (b.idx.length) this.add(c, toGeo(b, light), WEAR);
  }

  // -------------------------------------------------------------- rails, posts and barriers

  private rails(c: Chunk, s0: number, s1: number) {
    const r = newBuf(), b = newBuf(false, true), glint = new Reflectors();
    const STEEL = rgb(0x8e9499), WHITE = rgb(0xf2f2ee), BLACK = rgb(0x1c1c1e), WALL = rgb(0xbdb9ae), ORANGE = rgb(0xe2571c), RED = rgb(0xb3281e);
    /** A W-beam: [height, how far it stands out towards the road]. */
    const BEAM: [number, number][] = [[0.5, 0], [0.555, 0.055], [0.625, 0.055], [0.67, 0.005], [0.715, 0.055], [0.785, 0.055], [0.84, 0]];
    const beam = (from: number, to: number, at: (s: number) => number, toRoad: number) => {
      for (let k = 0; k + 1 < BEAM.length; k++) {
        const [[y0, o0], [y1, o1]] = toRoad > 0 ? [BEAM[k + 1], BEAM[k]] : [BEAM[k], BEAM[k + 1]]; // (its face to the road)
        ribbon(r, from, to, 5, (s) => at(s) + o0 * toRoad, (s) => at(s) + o1 * toRoad, () => y0, () => y1);
      }
    };
    /** Where a slip road crosses the line of the rail: closed off with plastic barriers instead. */
    const mouth = (s: number) => EXITS.some((e) => {
      const a = rampOut((s - e.s + 170) / 180), z = rampOut((e.s + 250 - s) / 160);
      return (s > e.s - 170 && s < e.s + 10 && a < 5.6) || (s > e.s + 90 && s < e.s + 250 && z < 5.6);
    });
    // The outer rails follow the edge in and out of the plazas (where it narrows, riding straight on runs you into it).
    let from = -1;
    for (let s = s0; s <= s1 + 0.1; s += 5) {
      const ok = s < s1 && !mouth(s + 0.01);
      if (ok && from < 0) from = s;
      if (!ok && from >= 0) {
        if (s > from) for (const side of [1, -1]) beam(from, Math.min(s, s1), (t) => side * (edgeAt(t) + 0.6), -side);
        from = -1;
      }
    }
    for (let s = Math.ceil(s0 / 4) * 4; s < s1; s += 4) {
      for (const side of [1, -1]) {
        if (!mouth(s)) post(b, s, side * (edgeAt(s) + 0.7), 0, 0.88, 0.1, 0.14, STEEL);
        // (Water-filled barriers, orange and white: closed tonight.)
        else for (const d of [-1, 1]) post(b, s + d, side * (edgeAt(s) + 0.6), 0, 0.85, 0.42, 1.8, (s / 4 + (d > 0 ? 1 : 0)) % 2 ? ORANGE : WHITE);
      }
    }
    // The median: guardrails with planting between them, or near KL a concrete barrier (none at the plazas).
    from = -1;
    for (let s = s0; s <= s1 + 0.1; s += 5) {
      const ok = s < s1 && plazaAt(s) < 0.01;
      if (ok && from < 0) from = s;
      if (ok || from < 0) continue;
      const to = Math.min(s, s1);
      if (to > from) {
        if (concreteMedian((from + to) / 2)) {
          // [out from the middle, height], from the road up and over the top.
          const JERSEY: [number, number][] = [[X_MEDIAN_RAIL, 0], [X_MEDIAN_RAIL, 0.08], [X_MEDIAN_RAIL - 0.17, 0.32], [X_MEDIAN_RAIL - 0.25, 0.86], [X_MEDIAN_RAIL - 0.42, 0.86], [X_MEDIAN_RAIL - 0.6, 0]];
          for (const side of [1, -1]) {
            for (let k = 0; k + 1 < JERSEY.length; k++) {
              const p = JERSEY[side > 0 ? k + 1 : k], q = JERSEY[side > 0 ? k : k + 1];
              ribbon(b, from, to, 5, () => side * p[0], () => side * q[0], () => p[1], () => q[1], undefined, (t) => (hash01(Math.round(t / 5)) < 0.3 ? WALL.map((v) => v * 0.86) : WALL));
            }
          }
        } else {
          for (const side of [1, -1]) beam(from, to, () => side * X_MEDIAN_RAIL, side);
          for (let t = Math.ceil(from / 4) * 4; t < to; t += 4) for (const side of [1, -1]) post(b, t, side * (X_MEDIAN_RAIL - 0.1), 0, 0.88, 0.1, 0.14, STEEL);
        }
      }
      from = -1;
    }
    // At the plazas the median is a concrete island, its kerb painted black and white.
    for (let s = s0; s < s1; s += 5) {
      if (plazaAt(s + 2.5) < 0.01) continue;
      ribbon(b, s, Math.min(s1, s + 5), 5, () => 0.1 - X_MEDIAN_RAIL, () => X_MEDIAN_RAIL - 0.1, () => 0.15, () => 0.15, undefined, () => WALL);
      for (let n = 0; n < 5; n++) for (const side of [1, -1]) post(b, s + n + 0.5, side * (X_MEDIAN_RAIL - 0.1), 0, 0.17, 0.22, 1, n % 2 === (s / 5) % 2 ? BLACK : WHITE);
    }
    // Marker posts along both verges, every 20 m, black and white with a reflector; studs along the lanes.
    const P = { x: 0, y: 0, z: 0 };
    const stud = (s: number, x: number, y: number, col: readonly number[], size = 0.16) => { worldAt(s, x, P); glint.add(P.x, P.y + y, P.z, col, size); };
    for (let s = Math.ceil(s0 / 20) * 20; s < s1; s += 20) {
      if (plazaAt(s) > 0.01 || mouth(s)) continue;
      for (const side of [1, -1]) {
        const x = side * (edgeAt(s) + 1.35);
        post(b, s, x, -0.14, 0.66, 0.11, 0.11, WHITE);
        post(b, s, x, 0.66, 0.86, 0.112, 0.112, BLACK);
        post(b, s, x, 0.86, 0.96, 0.11, 0.11, WHITE);
        post(b, s - 0.057, x, 0.7, 0.82, 0.07, 0.012, side > 0 ? RED : WHITE);
        stud(s - 0.1, x, 0.76, side > 0 ? [1, 0.2, 0.1] : [1, 0.97, 0.9], 0.26);
      }
    }
    for (let s = Math.ceil(s0 / 12) * 12; s < s1; s += 12) {
      if (plazaAt(s) > 0.02) continue;
      for (const k of [1, 2]) stud(s + 8.2, X_IN + LANE_W * k, 0.03, [1, 0.98, 0.92]);
      stud(s + 8.2, X_OUT + 0.22, 0.03, [1, 0.16, 0.08]);
      stud(s + 8.2, X_IN - 0.2, 0.03, AMBER_RGB);
      stud(s + 2, X_MEDIAN_RAIL + 0.06, concreteMedian(s) ? 0.7 : 0.67, AMBER_RGB, 0.2);
    }
    this.add(c, toGeo(r, light), RAIL, true);
    this.add(c, toGeo(b, light), KIT, true);
    c.group.add(glint.build());
    c.own.push(glint);
  }

  // -------------------------------------------------------------- what grows here

  private plants(c: Chunk, s0: number, s1: number) {
    const P = { x: 0, y: 0, z: 0 }, len = s1 - s0, scen = sceneryAt((s0 + s1) / 2);
    let k = 0;
    /** The next of this chunk's own random numbers. */
    const rnd = () => hash01(s0 * 0.37 + k++ * 13.13);
    const put = (kind: Plant, s: number, side: number, d: number, size: number, tall = 1) => {
      if (d > 1 && taken(s, side, d, FLYOVERS)) return;
      if (side > 0 && !LOW.includes(kind) && hidesAdvert(s, d)) return;
      const x = side * (edgeAt(s) + d);
      worldAt(s, x, P);
      this.flora.put(c.i, kind, P.x, terrainY(s, x) - 0.12 * size, P.z, size, rnd() * 6.28, streetLight(s, x, 2, 0, 1), tall);
    };
    const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
    for (const side of [1, -1]) {
      if (scen === 'palm') {
        // The estate: rows of oil palms in a triangular grid.
        for (let row = 0; row < 12; row++) {
          for (let s = Math.ceil(s0 / 9) * 9 + (row % 2) * 4.5; s < s1; s += 9) {
            const miss = hash01(s * 1.7 + row * 9 + side) < 0.07, size = 0.92 + hash01(s + row) * 0.32;
            if (!miss) put('oilPalm', s, side, 15 + row * 9.5 + (hash01(s * 3.1 + row) - 0.5) * 1.6, size, 0.9 + hash01(s * 5 + row) * 0.35);
          }
        }
        for (let n = 0; n < 9; n++) put(pick<Plant>(['banana', 'bush', 'bush', 'plane', 'bush', 'banana', 'coconut']), s0 + rnd() * len, side, 5 + rnd() * 5, 0.8 + rnd() * 0.5);
      } else if (scen === 'hills') {
        // Jungle, right down to the road.
        for (let n = 0; n < 84; n++) {
          const d = 10 + rnd() ** 1.7 * 185;
          put(rnd() < 0.5 ? 'fig' : 'plane', s0 + rnd() * len, side, d, 1.05 + rnd() * 0.85, 1 + rnd() * 0.35);
        }
        for (let n = 0; n < 6; n++) put('bamboo', s0 + rnd() * len, side, 8 + rnd() * 16, 1.1 + rnd() * 0.6);
        for (let n = 0; n < 6; n++) put('banana', s0 + rnd() * len, side, 6 + rnd() * 8, 0.8 + rnd() * 0.45);
        for (let n = 0; n < 16; n++) put('bush', s0 + rnd() * len, side, 4.6 + rnd() * 7, 1.6 + rnd() * 2);
      } else {
        const town = scen === 'town', city = scen === 'city';
        for (let n = 0; n < (town ? 20 : city ? 12 : 15); n++) {
          const d = 7 + rnd() ** 1.3 * (town ? 120 : 160);
          put(rnd() < 0.4 ? 'fig' : 'plane', s0 + rnd() * len, side, d, 0.75 + rnd() * 0.55);
        }
        for (let n = 0; n < 8; n++) put('bush', s0 + rnd() * len, side, 4.4 + rnd() * 5, 1.4 + rnd() * 1.6);
        if (town) for (let n = 0; n < 3; n++) put(rnd() < 0.5 ? 'coconut' : 'banana', s0 + rnd() * len, side, 8 + rnd() * 12, 0.9 + rnd() * 0.4);
        // (KL's approach is planted out properly.)
        if (city) for (let s = Math.ceil(s0 / 17) * 17; s < s1; s += 17) put('coconut', s, side, 5.4, 1.15 + rnd() * 0.25);
      }
      // Coconut palms along the plazas' edges.
      for (let s = Math.ceil(s0 / 15) * 15; s < s1; s += 15) if (plazaAt(s) > 0.05) put('coconut', s, side, 6, 1.2 + rnd() * 0.3);
      // Long grass at the foot of the rail.
      for (let s = s0 + rnd(); s < s1; s += 1.5) if (plazaAt(s) < 0.4) put('grass', s, side, 0.85 + rnd() ** 1.6 * 6, 0.7 + rnd() * 0.7);
    }
    // Flower beds along the plazas' median.
    for (let s = Math.ceil(s0 / 6) * 6; s < s1; s += 6) {
      if (plazaAt(s) < 0.01 || Math.abs(s - START_PLAZA_S) < 14 || Math.abs(s - FINISH_S) < 14 || s % 36 < 1) continue;
      worldAt(s, 0, P);
      this.flora.put(c.i, 'flower', P.x, P.y + 0.05, P.z, 0.75 + hash01(s) * 0.3, rnd() * 6.28, streetLight(s, 0.4, 1, 0, 1));
    }
    // Bougainvillea along a planted median.
    if (!concreteMedian((s0 + s1) / 2)) {
      const at = (kind: Plant, s: number, x: number, size: number, y: number) => {
        worldAt(s, x, P);
        this.flora.put(c.i, kind, P.x, P.y - 0.1 + y, P.z, size, rnd() * 6.28, streetLight(s, x, 1, 0, 1));
      };
      for (let s = Math.ceil(s0 / 3) * 3; s < s1; s += 3) {
        if (plazaAt(s) > 0.01) continue;
        const r = hash01(s * 7);
        if (r > 0.12) at(r < 0.72 ? 'flower' : 'bush', s, (hash01(s * 3) - 0.5) * 0.5, r < 0.72 ? 0.85 + hash01(s) * 0.4 : 1.5 + hash01(s) * 0.7, -0.05);
        for (const x of [-1.35, 1.35]) at('grass', s + hash01(s + x) * 3, x * (0.8 + hash01(s * x) * 0.3), 0.6 + hash01(s) * 0.4, 0);
      }
    }
  }

  // -------------------------------------------------------------- what's built here

  private buildings(c: Chunk, s0: number, s1: number) {
    const scen = sceneryAt((s0 + s1) / 2);
    if (scen === 'palm' || scen === 'hills') return;
    const block = new Block(s0 * 3 + 11), P = { x: 0, y: 0, z: 0 };
    const put = (s: number, side: number, d: number, b: Omit<Parameters<Block['add']>[0], 'x' | 'y' | 'z' | 'yaw'>) => {
      if ([-0.5, 0, 0.5].some((k) => taken(s + k * b.l, side, d - b.w / 2, FLYOVERS) || taken(s + k * b.l, side, d, FLYOVERS))) return;
      const x = side * (edgeAt(s) + d), low = Math.min(...[-0.5, 0.5].flatMap((k) => [-0.5, 0.5].map((j) => terrainY(s + k * b.l, x + j * b.w))));
      worldAt(s, x, P);
      block.add({ ...b, x: P.x, y: low - 0.1, z: P.z, yaw: frameAt(s).h });
    };
    const PASTEL = [0xf4ead6, 0xefdcb4, 0xdcebe4, 0xf6d9c8, 0xe9e9e6, 0xe4ecc9, 0xd7e3f0], TILES = [0xa8492a, 0x8f4327, 0x7a3b2a, 0x5d5a56];
    const U = UNIT_W;
    for (const side of [1, -1]) {
      const seed = s0 * 0.13 + side * 7, r = (k: number) => hash01(seed + k * 1.71);
      if (scen === 'town') {
        // Rows of double-storey terrace houses parallel to the road.
        for (let k = 0; k < 4; k++) {
          const d = 27 + k * 23 + r(k) * 5;
          for (let n = 0; n < 3; n++) {
            if (hash01(seed + n * 3.7 + k) < 0.24) continue;
            put(s0 + 18 + n * 32, side, d, { w: 9.6, l: U * 4, h: 6.4, ground: 'terrace0', upper: 'terrace1', wall: PASTEL[Math.floor(hash01(seed + n + k * 9) * PASTEL.length)], roof: 'gable', roofColor: TILES[(k + n) % TILES.length] });
          }
        }
        if (r(9) < 0.4) for (const k of [0, 1]) put(s0 + 28 + k * 44, side, 138 + r(4) * 20, { w: 12.8, l: U * 5, h: 35 + r(5) * 26, ground: 'flat', upper: 'flat', wall: PASTEL[Math.floor(r(6) * 7)], roof: 'flat' }); // a pair of blocks of flats
      } else if (scen === 'industry') {
        for (let k = 0; k < 2; k++) {
          if (r(k * 3) < 0.25) continue;
          put(s0 + 30 + r(k * 5) * 40, side, 46 + k * 74 + r(k) * 16, { w: 38.4 + (k ? 12.8 : 0), l: U * 8, h: 9.6 + (r(k * 2) > 0.5 ? 3.2 : 0), ground: 'factory0', upper: 'factory1', wall: [0xe3e6e8, 0xd3dfe8, 0xeae3d2, 0xdbe6d6][Math.floor(r(k + 7) * 4)], roof: 'gable', roofColor: [0x4a6fa5, 0x8a9096, 0x5f7d5a, 0xa04a34][Math.floor(r(k + 3) * 4)] });
        }
      } else {
        // City: shophouses by the road; condos and offices behind them, taller towards KL.
        const near = smooth(8200, FINISH_S, s0);
        for (let n = 0; n < 3; n++) if (hash01(seed + n * 5.3) > 0.4) put(s0 + 18 + n * 32, side, 26 + r(n) * 4, { w: 12.8, l: U * 4, h: 9.6 + (r(n + 20) > 0.6 ? 3.2 : 0), ground: 'shop0', upper: 'shop1', wall: PASTEL[Math.floor(r(n + 2) * 7)], roof: 'flat' });
        for (let k = 0; k < 4; k++) {
          if (r(k * 11) < 0.2) continue;
          const office = r(k + 31) < 0.3 + near * 0.35, h = 30 + r(k * 7) * (52 + near * 60), s = s0 + 16 + r(k * 3) * 68, d = 58 + k * 52 + r(k) * 22;
          const wall = office ? [0xcfe0ea, 0xbfd3d6, 0xe0e6ea][k % 3] : PASTEL[(k + Math.floor(r(k + 5) * 7)) % 7], kind = office ? 'office' : r(k + 8) < 0.7 ? 'condo' : 'flat';
          put(s, side, d, { w: 25.6, l: U * 5, h: 12.8, ground: 'shop0', upper: office ? 'office' : 'flat', wall, roof: 'none' }); // the podium
          put(s, side, d, { w: 19.2, l: U * 3, h, ground: kind, upper: kind, wall, roof: 'flat' });
        }
      }
    }
    if (!block.empty) this.add(c, block.build(), FACADE, true);
  }

  // -------------------------------------------------------------- lights

  private lamps(c: Chunk, s0: number, s1: number) {
    const list = lampsIn(s0, s1);
    if (!list.length) return;
    const glows = new Glows(list.length, false), poles: number[] = [], P = { x: 0, y: 0, z: 0 };
    for (const l of list) {
      worldAt(l.s, l.x, P);
      const street = l.kind === 'street';
      glows.add(P.x, (l.kind === 'lot' ? terrainY(l.s, l.x) : P.y) + l.h - 0.15, P.z, street ? STREET_RGB : FLOOD_RGB, street ? 1.1 : l.kind === 'canopy' ? 0.55 : 1.5, street ? 3.4 : l.kind === 'canopy' ? 1.6 : 5);
      if (street && l.x > 0) poles.push(l.s);
      if (l.kind === 'mast' || l.kind === 'lot') {
        // (These stand by themselves: a tall pole with a cluster of floodlights.)
        const f = frameAt(l.s), k = new Kit(), wide = l.kind === 'mast' ? 2.4 : 1.1, face = Math.sign(-l.x);
        k.solid(CYL, [0.34, l.h, 0.34], [0, l.h / 2, 0], 0x9aa3a8).box(0.3, 0.3, wide, 0, l.h, 0, 0x7d868b);
        for (let n = 0; n < 4; n++) k.box(0.42, 0.32, wide / 5, face * 0.24, l.h, (n - 1.5) * (wide / 4), 0xf2f6ff, { em: 5, rot: [0, 0, face * -0.5] });
        const m = this.add(c, k.build(), KIT, true);
        m.position.set(P.x, l.kind === 'lot' ? terrainY(l.s, l.x) : f.y, P.z);
        m.rotation.y = f.h;
      }
    }
    if (poles.length) {
      const im = new THREE.InstancedMesh(streetLamp(), KIT, poles.length), o = new THREE.Object3D();
      poles.forEach((s, k) => { placeAt(o, s, 0, -0.1).updateMatrix(); im.setMatrixAt(k, o.matrix); });
      im.castShadow = true;
      im.computeBoundingSphere();
      c.group.add(im);
      c.own.push(im);
    }
    glows.commit();
    c.group.add(glows.points);
    c.own.push(glows.points.geometry);
  }

  // -------------------------------------------------------------- structures

  private flyover(c: Chunk, s: number) {
    const k = new Kit(), edge = edgeAt(s), half = edge + 24, H = 6.4, D = FLYOVER_DEPTH;
    const PALE = 0xc6c2b7, GREY = 0xa19d93, DARK = 0x8b877e;
    k.box(half * 2, 0.35, D, 0, H + 0.55, 0, GREY); // the deck, on its beams
    for (let z = -D / 2 + 1; z <= D / 2 - 0.9; z += (D - 2) / 4) k.box(half * 2, 1.0, 0.75, 0, H - 0.1, z, DARK);
    for (const e of [1, -1]) {
      k.box(half * 2, 1.25, 0.32, 0, H + 1.05, (e * D) / 2, PALE); // parapets with a rail on top
      k.box(half * 2, 0.08, 0.08, 0, H + 2.0, (e * D) / 2, 0x9aa1a6);
      for (let x = -half; x <= half; x += 3) k.box(0.07, 0.4, 0.07, x, H + 1.8, (e * D) / 2, 0x9aa1a6);
    }
    for (const x of [0, edge + 3.5, -edge - 3.5]) {
      k.box(x ? 1.5 : 1.3, 0.8, D - 0.6, x, H - 0.95, 0, PALE); // crossheads on round columns
      for (const z of x ? [-3.6, 0, 3.6] : [-3.2, 3.2]) k.solid(CYL, [x ? 1.1 : 0.95, H - 1.2, x ? 1.1 : 0.95], [x, (H - 1.2) / 2, z], PALE);
      if (!x) k.box(1.6, 0.9, D - 2, 0, 0.45, 0, 0xd0ccc0);
    }
    for (const e of [1, -1]) {
      k.box(0.8, H + 0.6, D + 1, e * half, (H + 0.6) / 2 - 0.4, 0, GREY); // the abutments, and banks of earth down to the ground
      k.solid(BANK, [66, H + 0.9, D], [e * half, -0.2, 0], 0x5a733b, { rot: [0, e > 0 ? 0 : Math.PI, 0] });
      k.box(66.4, 0.12, D - 1.5, e * (half + 33), (H + 0.9) / 2 + 0.02, 0, 0x55565a, { rot: [0, 0, -e * Math.atan((H + 0.9) / 66)] });
      // Scrub on the banks.
      const f = frameAt(s), P = { x: 0, y: 0, z: 0 };
      for (let n = 0; n < 44; n++) {
        const r = (q: number) => hash01(s + n * 3.7 + q * 11.3 + e), along = r(1) ** 1.4 * 0.86, down = 0.12 + r(2) * 0.9, face = n % 2 ? 1 : -1;
        const x = e * (half + along * 66), z = face * D * (0.5 + 0.65 * (1 - along) * down), y = (H + 0.9) * (1 - along) * (1 - down) - 0.35;
        worldAt(s, x, P);
        const kind: Plant = n % 9 === 4 ? 'banana' : n % 3 ? 'bush' : 'grass';
        this.flora.put(c.i, kind, P.x + Math.sin(f.h) * z, P.y + y, P.z + Math.cos(f.h) * z, kind === 'bush' ? 1.3 + r(3) * 1.9 : kind === 'grass' ? 1.6 : 0.8, r(4) * 6.28, streetLight(s + z, x, y + 1, 0, 1));
      }
    }
    this.stand(c, k, s);
  }

  /** High-tension lines striding over the highway: a pylon on each side, and one further out where the wires end. */
  private pylons(c: Chunk, s: number) {
    const H = 33, STEEL = 0x8d9498, wires: number[] = [], f = frameAt(s), P = { x: 0, y: 0, z: 0 };
    const arms: [number, number][] = [[H - 1, 4.4], [H - 6.5, 6], [H - 12, 5.2]];
    const leg = (y: number) => 3.4 * (1 - y / H) ** 1.25 + 0.5, L = [0, 6.5, 12, 16.5, 20.5, 24, 27, 30, H];
    /** The outer one stands on the highest ground there, or well away where it's all much the same. */
    const outer = (side: number) => {
      const good = (x: number) => terrainY(s, side * x) + x * 0.04;
      let best = 258;
      for (let x = 250; x >= 170; x -= 8) if (good(x) > good(best)) best = x;
      return side * best;
    };
    const row = [outer(-1), -62, 62, outer(1)];
    for (const pair of [row.slice(0, 2), row.slice(2)]) {
      const k = new Kit();
      for (const X of pair) {
        const base = terrainY(s, X) - f.y - 0.6;
        const pt = (x: number, y: number, z: number): [number, number, number] => [X + x, base + y, z];
        for (let n = 0; n + 1 < L.length; n++) {
          const a = leg(L[n]), b = leg(L[n + 1]);
          for (const [p, q] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
            k.bar(pt(p * a, L[n], q * a), pt(p * b, L[n + 1], q * b), 0.17, STEEL);
            const [p2, q2] = [q, -p]; // the next corner round
            k.bar(pt(p * a, L[n], q * a), pt(p2 * b, L[n + 1], q2 * b), 0.08, STEEL).bar(pt(p2 * a, L[n], q2 * a), pt(p * b, L[n + 1], q * b), 0.08, STEEL);
          }
        }
        for (const [y, w] of arms) for (const e of [1, -1]) k.bar(pt(0, y + 0.9, e * 0.5), pt(0, y, e * w), 0.12, STEEL).bar(pt(0, y - 0.6, e * 0.5), pt(0, y, e * w), 0.12, STEEL).box(0.16, 1.3, 0.16, X, base + y - 0.7, e * w, 0x4d3a30);
      }
      this.stand(c, k, s);
    }
    // The wires, sagging from one to the next: the longer the way, the deeper.
    for (let i = 0; i + 1 < row.length; i++) for (const [y, w] of arms) for (const z of [w, -w]) {
      const [x0, x1] = [row[i], row[i + 1]], y0 = terrainY(s, x0) + y - 1.9, y1 = terrainY(s, x1) + y - 1.9, sag = 3.4 * ((x1 - x0) / 124) ** 2;
      for (let n = 0; n < 14; n++) for (const t of [n / 14, (n + 1) / 14]) {
        worldAt(s, x0 + (x1 - x0) * t, P);
        wires.push(P.x + Math.sin(f.h) * z, y0 + (y1 - y0) * t - sag * 4 * t * (1 - t), P.z + Math.cos(f.h) * z);
      }
    }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
    c.group.add(new THREE.LineSegments(g, WIRE));
    c.own.push(g);
  }

  /** The toll plaza: a canopy over both carriageways, booths on their islands, barriers up. */
  private plaza(c: Chunk, s: number, finish: boolean) {
    const k = new Kit(), shiny = new Kit(), half = X_PLAZA_EDGE + 1.5, BLUE = 0x1d4f9e, WHITE = 0xeceae4;
    k.box(half * 2, 0.5, 25, 0, 6.75, 0, WHITE).box(half * 2 + 0.6, 1.3, 0.35, 0, 7.15, -12.6, BLUE).box(half * 2 + 0.6, 1.3, 0.35, 0, 7.15, 12.6, BLUE);
    k.box(half * 2 + 0.7, 0.16, 0.4, 0, 6.6, -12.62, 0xf2c61e).box(half * 2 + 0.7, 0.16, 0.4, 0, 6.6, 12.62, 0xf2c61e);
    for (const e of [1, -1]) k.box(0.35, 1.3, 25.5, e * (half + 0.2), 7.15, 0, BLUE);
    k.box(half * 2 - 10, 1.1, 9, 0, 7.8, 0, 0xd6dbe0).box(half * 2 - 8, 0.16, 11, 0, 8.4, 0, BLUE); // a raised middle, to let the heat out
    for (const l of lampsIn(s - 9, s + 9)) if (l.kind === 'canopy') k.box(1.7, 0.08, 0.4, l.x, 6.46, l.s - s, 0xf4f8ff, { em: 4 });
    this.stand(c, k, s);
    for (const side of [1, -1]) for (const part of [0, 1]) {
      const k = new Kit(), half = (BOOTHS + 1) / 2;
      for (let j = part * half; j < (part + 1) * half; j++) {
        const x = side * (X_IN + 1 + BOOTH_W * j);
        k.box(1.5, 0.25, 9, x, 0.125, 0, 0xcac6bb);
        for (const e of [1, -1]) {
          for (let n = 0; n < 5; n++) k.box(1.54, 0.27, 0.32, x, 0.135, e * (4.35 - n * 0.32), n % 2 ? 0x18181a : 0xf2c61e);
          k.solid(CYL, [0.34, 1.05, 0.34], [x, 0.75, e * 4], 0xf2c61e).solid(CYL, [0.35, 0.2, 0.35], [x, 0.95, e * 4], 0x18181a);
        }
        k.box(1.2, 1.15, 2.7, x, 0.82, 0, 0xe4e2dc).box(1.22, 0.2, 2.72, x, 1.2, 0, BLUE).box(1.3, 0.16, 2.9, x, 2.86, 0, 0xf4f3ee);
        shiny.box(1.14, 1.35, 2.6, x, 2.1, 0, 0x33424f);
        k.box(0.7, 0.9, 1.6, x, 2.15, 0, 0xffe9c4, { em: 0.9 });
        for (const [px, pz] of [[0.57, 1.31], [-0.57, 1.31], [0.57, -1.31], [-0.57, -1.31]]) k.box(0.08, 1.4, 0.08, x + px, 2.1, pz, 0xe4e2dc);
        k.solid(CYL, [0.5, 6.4, 0.5], [x, 3.3, 3.5], WHITE);
        if (j < BOOTHS) {
          // Its barrier, up; and the light over the lane.
          k.box(0.3, 1.05, 0.3, x + side * 0.55, 0.75, 2.4, 0xe07a1c);
          for (let n = 0; n < 6; n++) k.box(0.1, 0.5, 0.07, x + side * (0.62 + 0.07 * n), 1.5 + n * 0.49, 2.4, n % 2 ? 0xf4f4f0 : 0xc7261c, { rot: [0, 0, side * -0.14] });
          const lane = side * boothX(j), go = side > 0 ? 0x2bff7a : 0xff3a24;
          k.box(0.62, 0.62, 0.16, lane, 6.05, -11.9 * side, 0x141416).box(0.4, 0.4, 0.04, lane, 6.05, -12.0 * side, go, { em: 2.2 });
        }
      }
      this.stand(c, k, s);
    }
    this.stand(c, shiny, s, KIT_SHINY, false);
    if (typeof document === 'undefined') return;
    const name = finish ? 'PLAZA TOL SUNGAI BESI' : 'PLAZA TOL SEREMBAN';
    this.picture(c, signFace([{ text: name, size: 0.95 }], 22, 1.24, '#17489a'), 22, 1.24, s - 12.8, X_PLAZA_EDGE / 2, 7.15);
    // Lane signs over each booth, and the free motorcycle lane.
    for (let j = 0; j < BOOTHS; j++) this.picture(c, signFace([{ text: j < 3 ? 'RFID · TAG' : 'KAD', size: 0.46 }], 2.6, 0.62, j < 3 ? '#a8211b' : '#1d4fa3'), 2.6, 0.62, s - 12.85, boothX(j) + 0.2, 5.15);
    this.picture(c, signFace([{ text: 'M', size: 0.8, box: true }, { text: 'MOTOSIKAL', size: 0.42 }], 2.4, 1.4), 2.4, 1.4, s - 12.85, X_MOTO, 5.6);
  }

  /** The R&R's car park, and who's in it. */
  private carPark(c: Chunk, s: number) {
    const base = -(edgeAt(s) + 16), a = newBuf(true, true), m = newBuf(), up = () => 0.03, high = () => 0.045, tone = () => [1.05, 1.05, 1.04];
    ribbon(a, s - 96, s + 96, 8, () => base - 66, () => base - 33, up, up, (t, x) => [x / 3.6, t / TILE], tone);
    ribbon(a, s - 96, s + 96, 8, () => base - 33, () => base, up, up, (t, x) => [x / 3.6, t / TILE], tone);
    // Bays, and who's in them.
    const lots = [new VehicleInstances(false), new VehicleInstances(false)], o = new THREE.Object3D(), cars = ALL_TYPES.filter((t) => !t.heavy && !t.bus && !t.bike), big = ALL_TYPES.filter((t) => t.heavy || t.bus);
    // (No real shadows, there are too many of them: a dark patch under each.)
    const shade = new ContactShadows();
    for (const v of [...lots, shade]) v.begin();
    [[base - 8, 0.8], [base - 25, 0.7], [base - 44, 0.75]].forEach(([x, busy], row) => {
      const lorries = row === 0, pitch = lorries ? 5 : 2.9, deep = lorries ? 14 : 5.2;
      for (let t = s - 88, n = 0; t < s + 88; t += pitch, n++) {
        if (!lorries || t < s + 30) ribbon(m, t, t + 0.12, 1, () => x - deep / 2, () => x + deep / 2, high, high);
        if (hash01(t * 1.3 + row) > busy || (lorries && t > s + 26) || t + pitch > s + 88) continue;
        const list = lorries ? big.filter((v) => v.length < 13) : cars, v = list[Math.floor(hash01(t * 3.7 + row) * list.length)];
        placeAt(o, t + pitch / 2 + 0.06, x + (hash01(t) - 0.5) * 0.5, 0.03, (n + row) % 3 ? Math.PI / 2 : -Math.PI / 2).updateMatrix();
        const color = colorFor(v), lit = streetLight(t, x, 1.2);
        lots.forEach((p, far) => p.put(v, color, o.matrix, far ? 1000 : 100, lit));
        shade.put(o.matrix, v);
      }
    });
    for (const v of lots) {
      v.end();
      v.group.traverse((q) => { if (q instanceof THREE.InstancedMesh) { q.computeBoundingSphere(); q.frustumCulled = true; } });
      c.group.add(v.group);
      c.own.push({ dispose: () => v.clear() });
    }
    shade.end();
    c.group.add(shade.mesh);
    c.own.push(shade);
    c.lod = { s, near: lots[0].group, far: lots[1].group };
    this.add(c, toGeo(a, light), ASPHALT);
    this.add(c, toGeo(m, light), MARK);
  }

  /** The R&R across the median (it serves the southbound side): food court, surau and petrol station, behind its car park. */
  private rnr(c: Chunk, s: number) {
    const base = -(edgeAt(s) + 16), k = new Kit(), y0 = -0.1;
    // The food court: open-sided halls under big tiled roofs, lit inside.
    for (let n = 0; n < 3; n++) {
      const z = -52 + n * 38, x = base - 62;
      k.box(17, 0.3, 31, x, y0 + 0.15, z, 0xcfcabd).box(15, 0.2, 29, x, 4.3, z, 0xf2ead8, { em: 0.55 });
      for (const px of [-7.6, 0, 7.6]) for (let q = 0; q < 6; q++) k.solid(CYL, [0.45, 4.4, 0.45], [x + px, 2.1, z - 14.4 + q * 5.76], 0xf0ebdf);
      k.box(4.5, 3.6, 28, x - 5, 1.9, z, 0xf3e2c0).box(0.1, 1.5, 26, x - 2.72, 2.0, z, 0xffe2ae, { em: 1.6 }).box(0.16, 0.6, 26, x - 2.7, 3.1, z, [0xb3281e, 0x1d6b34, 0x17489a][n], { em: 0.6 });
      for (const e of [1, -1]) k.box(11.4, 0.22, 33, x + e * 5, 6.2, z, 0xa8482c, { rot: [0, 0, -e * 0.42] });
      for (let q = 0; q < 8; q++) k.box(0.9, 0.06, 0.9, x + 3 + (q % 2) * 2.6, 0.95, z - 11 + q * 3.1, [0xd8412f, 0x2f7fc0, 0xe8c23a][q % 3]);
    }
    // The surau, with its little dome.
    const sx = base - 60, sz = 58;
    k.box(13, 4.6, 13, sx, 2.2, sz, 0xf3f1e8).box(14, 0.4, 14, sx, 4.7, sz, 0x2f8f6b).solid(BALL, [3.6, 3.8, 3.6], [sx, 4.9, sz], 0x2f8f6b).solid(CYL, [0.14, 1.6, 0.14], [sx, 9.3, sz], 0xd8b23a);
    for (let q = -2; q <= 2; q++) k.box(0.1, 2.3, 1.3, sx + 6.52, 2.2, sz + q * 2.4, 0xffe6b4, { em: 1.1 });
    // Petrol: a canopy on two rows of pumps, and the price board by the road.
    const px = base - 9, pz = 62;
    k.box(15, 0.7, 24, px, 5.6, pz, 0xf1f1ee).box(15.3, 0.75, 24.3, px, 5.72, pz, 0x12833f).box(14, 0.06, 23, px, 5.22, pz, 0xfafcff, { em: 1.7 });
    for (const qx of [-4, 4]) for (const qz of [-7, 0, 7]) k.box(1.3, 0.2, 4, px + qx, 0.1, pz + qz, 0xc8c4b8).box(0.7, 1.7, 0.5, px + qx, 1.05, pz + qz, 0xe8e8e4).box(0.74, 0.5, 0.54, px + qx, 1.6, pz + qz, 0x12833f, { em: 0.5 }).solid(CYL, [0.36, 5.4, 0.36], [px + qx, 2.7, pz + qz + 1.4], 0xdedede);
    this.stand(c, k, s);
    if (typeof document === 'undefined') return;
    // (Each on posts of its own: the road may bend here, and 70 m along a straight line is somewhere else.)
    this.stand(c, new Kit().box(0.35, 7, 0.35, base + 4, 3.5, 0, 0x8f9599).box(0.35, 7, 0.35, base + 9, 3.5, 0, 0x8f9599), s - 70);
    this.stand(c, new Kit().box(0.3, 7.5, 0.3, base + 6, 3.7, 0, 0x8f9599), s + 82);
    this.picture(c, signFace([{ text: 'R&R', size: 1.1, box: true }, { text: 'SEREMBAN', size: 0.9 }], 7, 3.4, '#0b4f8a'), 7, 3.4, s - 70.3, base + 6.5, 6);
    this.picture(c, signFace([{ text: 'RON95  2.05', size: 0.62, color: '#ffe27a' }, { text: 'RON97  3.47', size: 0.62, color: '#ffe27a' }, { text: 'DIESEL', size: 0.62, color: '#ffe27a' }], 3.4, 2.3, '#0d5c2e'), 3.4, 2.3, s + 81.8, base + 6, 6.6);
  }

  // -------------------------------------------------------------- signs

  private signs(c: Chunk, inside: (s: number) => boolean) {
    const STEEL = 0x9aa0a6;
    /** An overhead gantry: two legs and a trussed beam across our carriageway. */
    const gantry = () => {
      const k = new Kit(), x0 = X_MEDIAN_RAIL - 0.7, x1 = X_OUT + 4.1, n = 9, w = (x1 - x0) / n;
      for (const x of [x0, x1]) for (const z of [0, 0.9]) k.box(0.26, 8.4, 0.26, x, 4.2, z, STEEL);
      for (const y of [6.7, 8.2]) for (const z of [0, 0.9]) k.box(x1 - x0, 0.15, 0.15, (x0 + x1) / 2, y, z, STEEL);
      for (let i = 0; i < n; i++) {
        const [a, b] = i % 2 ? [6.7, 8.2] : [8.2, 6.7];
        for (const z of [0, 0.9]) k.bar([x0 + i * w, a, z], [x0 + (i + 1) * w, b, z], 0.09, STEEL);
        k.bar([x0 + i * w, 8.2, i % 2 ? 0 : 0.9], [x0 + (i + 1) * w, 8.2, i % 2 ? 0.9 : 0], 0.07, STEEL);
      }
      return k;
    };
    for (const l of EXITS) {
      for (const at of [l.s - 300, l.s - 70]) {
        if (!inside(at)) continue;
        // Advance sign (1.5 km before an exit) or the exit itself, and KL straight on over the fast lanes.
        const atExit = at === l.s - 70, k = gantry(), names = l.name.split(' · ').map((n) => ({ text: n, size: 0.75 }));
        k.box(6, 3.6, 0.12, X_OUT - 1.5, 7.3, -0.22, 0x8b9196).box(6, 3, 0.12, X_IN + 3.4, 7.3, -0.22, 0x8b9196);
        this.stand(c, k, at);
        const lines: SignLine[] = [{ text: l.exit ? `EXIT ${l.exit}` : 'EXIT', size: 0.55, box: true }, ...names, atExit ? { text: '↖', size: 0.7 } : { text: '1.5 km', size: 0.6 }];
        this.picture(c, signFace(lines, 6, 3.6), 6, 3.6, at - 0.3, X_OUT - 1.5, 7.3);
        const left = Math.max(1, Math.round(KM_FINISH + 8 - l.km));
        this.picture(c, signFace([{ text: '↑', size: 0.7 }, { text: 'Kuala Lumpur', size: 0.75 }, { text: `${left} km`, size: 0.6 }], 6, 3), 6, 3, at - 0.3, X_IN + 3.4, 7.3);
      }
    }
    // The electronic boards.
    for (const [km, a, b] of [[266.9, 'PANDU CERMAT', 'JIWA SELAMAT'], [278.5, 'JARAKKAN', 'KENDERAAN ANDA'], [294.1, 'TRAFIK PERLAHAN', 'BANGI - KAJANG'], [302.4, 'JANGAN GUNA', 'LORONG KECEMASAN']] as [number, string, string][]) {
      const at = sAtKm(km);
      if (!inside(at)) continue;
      this.stand(c, gantry().box(8.4, 2.4, 0.5, X_IN + 5.4, 7.45, -0.35, 0x17181a), at);
      this.picture(c, ledFace(a, b), 8, 2, at - 0.62, X_IN + 5.4, 7.45);
    }
    // KL distance signs every 5 real km, and a small one every km.
    for (let km = 264; km < KM_FINISH; km++) {
      const at = sAtKm(km);
      if (!inside(at) || plazaAt(at) > 0.01) continue;
      const edge = edgeAt(at);
      this.stand(c, new Kit().box(0.1, 1.5, 0.06, edge + 1.9, 0.6, 0.05, 0xd9dbd8).box(0.6, 0.46, 0.04, edge + 1.9, 1.25, 0.02, 0xb9bdc0), at, KIT, false);
      this.picture(c, signFace([{ text: `${km}`, size: 0.34, color: '#111' }], 0.6, 0.46, '#f4f4f4'), 0.6, 0.46, at - 0.02, edge + 1.9, 1.25);
      if (km % 5 || km > KM_FINISH - 2) continue;
      const next = EXITS.find((e) => e.s > at + 50), lines: SignLine[] = [];
      if (next) lines.push({ text: `${next.name.split(' · ')[0]}  ${Math.round(next.km - km)}`, size: 0.6 });
      lines.push({ text: `Kuala Lumpur  ${Math.round(KM_FINISH + 8 - km)}`, size: 0.6 });
      const h = lines.length * 0.72 + 0.5, x = edge + 4.4, s = at + 12;
      if (!inside(s)) continue;
      this.stand(c, new Kit().box(0.16, 3.9, 0.16, x - 1.7, 1.9, 0.1, STEEL).box(0.16, 3.9, 0.16, x + 1.7, 1.9, 0.1, STEEL).box(5, h, 0.08, x, 3.6, 0, 0x8b9196), s);
      this.picture(c, signFace(lines, 5, h), 5, h, s - 0.06, x, 3.6);
    }
    // Speed limits, and billboards for the bored.
    for (let s = 330; s < FINISH_S - 500; s += 870) {
      if (!inside(s) || taken(s, 1, 2.6, FLYOVERS)) continue;
      const x = edgeAt(s) + 2.6;
      this.stand(c, new Kit().box(0.1, 3, 0.1, x, 1.4, 0.05, STEEL), s, KIT, false);
      this.picture(c, LIMIT(), 1.1, 1.1, s - 0.02, x, 2.7);
    }
    for (const [at, n] of BILLBOARDS) {
      if (!inside(at)) continue;
      const x = edgeAt(at) + 15, y = terrainY(at, x) - frameAt(at).y, k = new Kit();
      k.solid(CYL, [0.8, 8, 0.8], [x, y + 3.6, 0.5], 0x7c8388).box(12.3, 4.9, 0.4, x, y + 9.6, 0.25, 0x5c6266).box(12.4, 0.1, 1.2, x, y + 7.1, -0.7, 0x5c6266);
      for (const e of [-4, 0, 4]) k.box(0.5, 0.16, 0.3, x + e, y + 7.25, -1.2, 0xfff4dc, { em: 5 });
      this.stand(c, k, at);
      this.picture(c, adFace(n % ADS.length), 12, 4.6, at + 0.03, x, y + 9.6);
    }
  }
}

const WIRE = new THREE.LineBasicMaterial({ color: 0x33373b });

/** The 110 sign: a red ring on a white disc. */
function LIMIT() {
  return limitFace ??= signRing();
}
let limitFace: THREE.MeshStandardMaterial | null = null;
function signRing() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#c8141c';
  g.beginPath(); g.arc(128, 128, 126, 0, 7); g.fill();
  g.fillStyle = '#f8f8f5';
  g.beginPath(); g.arc(128, 128, 98, 0, 7); g.fill();
  g.fillStyle = '#111';
  g.font = '800 98px "Arial Narrow", Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('110', 128, 134);
  const map = new THREE.CanvasTexture(cv);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.6, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.12 });
}
