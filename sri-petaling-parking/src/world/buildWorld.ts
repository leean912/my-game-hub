import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Physics } from '../core/physics.ts';
import { BOUNDS, MAP, MAP_DEF, ROADS, frameAt, polylineLength, type V2 } from './mapData.ts';
import type { Poi, PoiCat } from './maps.ts';
import { addKerbWalls, buildLandscape, DriveArea } from './landscape.ts';
import { FacadeKit, Mesher } from './facadeKit.ts';
import { buildStation, stationBuilding } from './lrt.ts';
import { Daylight, type TimeOfDay } from './daylight.ts';
import { NightLights } from './nightLights.ts';
import { buildRoadway } from './roadway.ts';
import { buildSkyline } from './skyline.ts';
import { hasDOM, surfaceMaterial } from './surface.ts';
import { ShopAtlas } from './shopAtlas.ts';
import { dressTown, type Face, type LotSigns } from './town.ts';
import { VEHICLE_NIGHT } from '../vehicle/carMesh.ts';

// Builds the 3D world from the OpenStreetMap-derived level: road surfaces,
// parking bays and markings, the five-foot ways, every building footprint
// (dressed as shop rows, houses and landmarks by town.ts, with the real
// restaurants and shops from OpenStreetMap on their own lots), one-way /
// no-entry signs at the real street entrances, and the colliders.
// Everything repeated is merged into a few big meshes (one draw call each).

// Real businesses from OpenStreetMap (scripts/osm-pois.ts), per map (MAP_DEF.pois).
// Each goes on the shop lot it's mapped in; a second one in the same lot gets an upstairs sign.

/** First-come order when two businesses share a lot: food gets the shop front. */
const SIGN_PRIORITY: Record<PoiCat, number> = { food: 0, fastfood: 0, cafe: 1, bar: 2, shop: 3, bank: 3, health: 4, hotel: 4, office: 5 };

/** Walls of a footprint that face a road (where shop signboards go). Malls set back behind a driveway reach further. */
function streetFaces(pts: V2[], reach = 7, aiOnly = true) {
  const out: Face[] = [];
  for (let k = 0; k < pts.length; k++) {
    const a = pts[k], c = pts[(k + 1) % pts.length];
    const ex = c[0] - a[0], ez = c[1] - a[1];
    const len = Math.hypot(ex, ez);
    if (len < 3) continue;
    const ox = ez / len, oz = -ex / len; // outward normal (counter-clockwise footprints)
    const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
    const road = ROADS.nearest(mx + ox * 6, mz + oz * 6, aiOnly);
    if (!road || road.dist > road.seg.width / 2 + reach) continue;
    out.push({ ex, ez, len, ox, oz, mx, mz });
  }
  return out;
}

/** Distance from a point to a footprint (0 inside). */
function distToFootprint(x: number, z: number, P: V2[]) {
  let inside = false, best = Infinity;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [ax, az] = P[j], [bx, bz] = P[i];
    if ((bz > z) !== (az > z) && x < ((ax - bx) * (z - bz)) / (az - bz) + bx) inside = !inside;
    const ex = bx - ax, ez = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez || 1)));
    best = Math.min(best, Math.hypot(x - (ax + ex * t), z - (az + ez * t)));
  }
  return inside ? 0 : best;
}

function footprintArea(P: V2[]) {
  let a = 0;
  for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(a / 2);
}

/** Bigger than this with 2+ businesses mapped inside, it's a mall or market hall rather than one shop lot. */
const MALL_AREA = 1000;
/** A shoplot is about this big (m²): there are this many of them in a building the map has as one. */
const LOT_AREA = 150;
/** Width of one shop front along a mall's walls. */
const MALL_SECTION = 9;

/**
 * Big buildings with real businesses in them (within 1 m: mappers drop the pin on the wall line):
 * how many. With 2+ it's a mall (SS15 Courtyard, Subang Square...), with 1 a big
 * single business (a market hall, a hotel). Both are often set back behind a driveway or car park.
 */
function findBigShops(): Map<number, number> {
  const out = new Map<number, number>();
  MAP.buildings.forEach((b, i) => {
    if (!b.play || footprintArea(b.pts) < MALL_AREA) return;
    let n = 0;
    for (const p of MAP_DEF.pois) if (distToFootprint(p.x, p.z, b.pts) <= 1) n++;
    if (n) out.set(i, n);
  });
  return out;
}
const mallsOf = (big: Map<number, number>) => new Set([...big].filter(([, n]) => n >= 2).map(([i]) => i));

/** Street-facing walls of every building in play (big shops reach further, over their driveways and car parks). */
function buildingFaces(big: Map<number, number>) {
  return MAP.buildings.map((b, i) => (!b.play ? [] : big.has(i) ? streetFaces(b.pts, 16, false) : streetFaces(b.pts)));
}

/** A mall's walls cut into shop-wide sections, longest wall first: one tenant's board each. */
function mallSections(faces: Face[]): Face[] {
  const out: Face[] = [];
  for (const f of faces.slice().sort((a, b) => b.len - a.len)) {
    const n = Math.max(1, Math.floor(f.len / MALL_SECTION));
    for (let k = 0; k < n; k++) {
      const off = ((k + 0.5) / n - 0.5) * f.len;
      out.push({ ...f, mx: f.mx + (f.ex / f.len) * off, mz: f.mz + (f.ez / f.len) * off, len: f.len / n });
    }
  }
  return out;
}

/**
 * Which real business goes on which building: the one it's mapped inside, or
 * failing that the nearest shop lot within 15 m. Food goes first; if every shop of its
 * building is taken, a business gets an upstairs sign, then a shop next door.
 * In a mall every business inside gets its own board along the walls (and upstairs once those run out).
 */
function placeBusinesses(faces: Face[][], malls: Set<number>) {
  const placed = new Map<number, LotSigns>();
  const shopsIn = MAP.buildings.map((b) => Math.max(1, Math.round(footprintArea(b.pts) / LOT_AREA)));
  const room = (i: number) => { const sl = placed.get(i); return !sl?.main || 1 + (sl.more?.length ?? 0) < shopsIn[i]; };
  const order = MAP_DEF.pois.slice().sort((a, b) => SIGN_PRIORITY[a.cat] - SIGN_PRIORITY[b.cat]);
  for (const p of order) {
    const cands: { i: number; d: number }[] = [];
    MAP.buildings.forEach((b, i) => {
      if (!b.play || faces[i].length === 0) return;
      const d = distToFootprint(p.x, p.z, b.pts);
      // Any building it's actually in; otherwise only shop lots nearby.
      if (d === 0 || (d < 15 && (b.kind === 'commercial' || b.kind === 'retail'))) cands.push({ i, d });
    });
    cands.sort((a, b) => a.d - b.d);
    if (!cands.length) continue;
    const slot = (i: number) => {
      let sl = placed.get(i);
      if (!sl) placed.set(i, (sl = {}));
      return sl;
    };
    if (malls.has(cands[0].i) && cands[0].d <= 1) {
      const sl = slot(cands[0].i);
      const room = mallSections(faces[cands[0].i]).length * 2; // a board along the front, then upstairs
      sl.tenants ??= [];
      if (sl.tenants.length < room) {
        if (p.mall) sl.tenants.unshift(p);
        else sl.tenants.push(p);
      }
      continue;
    }
    const open = (i: number) => {
      const sl = slot(i);
      if (sl.main) (sl.more ??= []).push(p); else sl.main = p;
    };
    const freeFront = cands.find((c) => room(c.i));
    const freeUpstairs = cands.find((c) => !placed.get(c.i)?.upper);
    const own = slot(cands[0].i);
    const eatery = p.cat === 'food' || p.cat === 'fastfood' || p.cat === 'cafe' || p.cat === 'bar';
    if (eatery) {
      // Restaurants are on the ground floor: the lot next door rather than upstairs.
      if (freeFront) open(freeFront.i);
      else if (freeUpstairs) slot(freeUpstairs.i).upper = p;
    } else if (room(cands[0].i)) open(cands[0].i);
    else if (!own.upper) own.upper = p; // clinic, spa, tuition, office: upstairs is normal
    else if (freeFront) open(freeFront.i);
    else if (freeUpstairs) slot(freeUpstairs.i).upper = p;
  }
  for (const [i, sl] of placed) if (!sl.main && !sl.upper && !sl.tenants?.length) placed.delete(i);
  return placed;
}

/**
 * The town over the map's footprints, by town.ts: real businesses (OpenStreetMap) go on the building
 * they're in, the other shops get what the street photos show there, or made-up names.
 */
function buildTown(kit: FacadeKit, signs: ShopAtlas, drive: DriveArea | null, skip: number) {
  const big = findBigShops(), faces = buildingFaces(big);
  return dressTown({ kit, signs, drive, faces, businesses: placeBusinesses(faces, mallsOf(big)), sections: mallSections, skip: new Set([skip]) });
}

/** Which real businesses get a signboard, and which don't (for tests and debugging). */
export function shopSignPlan() {
  const { signed } = buildTown(new FacadeKit(), new ShopAtlas(), MAP_DEF.land ? new DriveArea(MAP_DEF.land) : null, stationBuilding());
  const onSign = new Set([...signed.street, ...signed.upstairs]);
  // (Not counting places inside scenery buildings outside the streets you play in, like a petrol station at the edge.)
  const inPoly = (P: [number, number][], x: number, z: number) => {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      if ((P[i][1] > z) !== (P[j][1] > z) && x < ((P[j][0] - P[i][0]) * (z - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) c = !c;
    }
    return c;
  };
  const scenery = (p: Poi) => MAP.buildings.some((b) => !b.play && inPoly(b.pts, p.x, p.z));
  const inArea = MAP_DEF.pois.filter((p) => p.x > BOUNDS.x0 && p.x < BOUNDS.x1 && p.z > BOUNDS.z0 && p.z < BOUNDS.z1 && !scenery(p));
  return {
    inArea: inArea.length,
    placed: inArea.filter((p) => onSign.has(p)),
    missing: inArea.filter((p) => !onSign.has(p)),
    upstairs: [...signed.upstairs],
  };
}

/** Draw a signboard (board, border, centred text lines) into a canvas region. */
function drawSign(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, lines: string[], bg: string, fg: string, fontPx: number) {
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = 6;
  ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lh = h / lines.length;
  lines.forEach((line, i) => {
    let size = fontPx / Math.max(1, lines.length * 0.75);
    const font = (px: number) => `900 ${px}px "Arial Black", "Helvetica Neue", Arial, "PingFang SC", "Hiragino Sans GB", sans-serif`;
    ctx.font = font(size);
    while (ctx.measureText(line).width > w - 30 && size > 10) ctx.font = font((size -= 2));
    ctx.fillText(line, x + w / 2, y + lh * (i + 0.5) + 2);
  });
}

function textTexture(lines: string[], bg: string, fg: string, w = 512, h = 96, fontPx = 46) {
  if (!hasDOM) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  drawSign(canvas.getContext('2d')!, 0, 0, w, h, lines, bg, fg, fontPx);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Vertical textured quads (signs) grouped by texture into one mesh each. */
class SignBatch {
  private groups = new Map<THREE.Texture | null, THREE.BufferGeometry[]>();
  add(tex: THREE.Texture | null, x: number, y: number, z: number, w: number, h: number, faceX: number, faceZ: number) {
    const g = new THREE.PlaneGeometry(w, h);
    g.rotateY(Math.atan2(faceX, faceZ));
    g.translate(x, y, z);
    if (!this.groups.has(tex)) this.groups.set(tex, []);
    this.groups.get(tex)!.push(g);
  }
  build(group: THREE.Group, glowMats: THREE.MeshStandardMaterial[], doubleSided = false) {
    for (const [tex, parts] of this.groups) {
      const mat = new THREE.MeshStandardMaterial({
        map: tex, emissiveMap: tex, emissive: tex ? 0xffffff : 0x000000, emissiveIntensity: 0.12, roughness: 0.6,
        side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
      });
      if (!tex) mat.color.set('#ddd');
      glowMats.push(mat);
      const m = new THREE.Mesh(mergeGeometries(parts, false) ?? new THREE.BufferGeometry(), mat);
      m.matrixAutoUpdate = false;
      group.add(m);
      for (const p of parts) p.dispose();
    }
  }
}

export interface World {
  group: THREE.Group;
  sun: THREE.DirectionalLight;
  /** Street lights and the vehicles' lamps after dark. */
  night: NightLights;
  /** Keep the shadow camera centred on the player. */
  follow(x: number, z: number): void;
  /** Per-frame animation (motorway traffic). */
  tick(dt: number): void;
  /** After dark, once a frame when everything has moved: the glow of every lamp seen from `cam`; `more` adds the game's vehicles. */
  lights(cam: THREE.Vector3, more: (n: NightLights) => void): void;
  setTimeOfDay(t: TimeOfDay): void;
  /** Free what disposing the scene's own objects doesn't. */
  dispose(): void;
}

export function buildWorld(scene: THREE.Scene, physics: Physics): World {
  const group = new THREE.Group();
  scene.add(group);
  const glowMats: THREE.MeshStandardMaterial[] = [];
  const props = new Mesher();
  const shopSigns = new ShopAtlas();
  const roadSigns = new SignBatch();

  // ---- daylight ---------------------------------------------------------------------
  // KLCC, from where this map is: the city glows on that side at night.
  const KLCC = { lat: 3.1579, lon: 101.7117 };
  const daylight = new Daylight(scene, new THREE.Vector3(KLCC.lon - MAP.meta.lon0, 0, MAP.meta.lat0 - KLCC.lat));

  // ---- ground, streets, parking bays, pavements ---------------------------------
  const land = MAP_DEF.land;
  physics.addStaticBox(0, -0.5, 0, 1500, 0.5, 1500, 'ground');
  buildRoadway(group, !!land);

  // ---- buildings --------------------------------------------------------------
  // The colliders come straight from the footprints. How each building looks is town.ts's business.
  for (const b of MAP.buildings) if (b.play) physics.addStaticPrism(b.pts, 0, 6, 'building');
  const kit = new FacadeKit();
  // The LRT station is drawn on its own, over the same footprint (and the same collider).
  const station = stationBuilding();
  const drive = land ? new DriveArea(land) : null;
  if (station >= 0 && drive) buildStation({ group, kit, signs: shopSigns, drive, footprint: MAP.buildings[station].pts, glowMats });
  const town = buildTown(kit, shopSigns, drive, station);

  // ---- one-way / no-entry signs at real street entrances ------------------------
  const oneWayTex = textTexture(['⬆', 'SEHALA'], '#1d4fa3', '#ffffff', 192, 192, 70);
  const noEntryTex = hasDOM ? (() => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 192;
    const ctx = cv.getContext('2d')!;
    ctx.fillStyle = '#d32020';
    ctx.beginPath(); ctx.arc(96, 96, 92, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillRect(28, 80, 136, 32);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })() : null;
  const signPost = (x: number, z: number, faceX: number, faceZ: number, tex: THREE.Texture | null) => {
    props.block(x, 1.35, z, 0.08, 2.7, 0.08, '#5d646b');
    roadSigns.add(tex, x + faceX * 0.06, 2.3, z + faceZ * 0.06, 0.8, 0.8, faceX, faceZ);
  };
  const oneways = MAP.segments.filter((s) => s.ai && s.oneway);
  for (const s of oneways) {
    const L = polylineLength(s.pts);
    if (L < 12) continue;
    const continues = (node: string, end: 'a' | 'b') => oneways.some((o) => o !== s && o.name === s.name && s.name !== '' && o[end] === node);
    if (!MAP.nodes[s.a].terminal && !continues(s.a, 'b')) {
      // entrance: SEHALA on the driver's left, facing them
      const f = frameAt(s.pts, 3);
      signPost(f.x + f.tz * (s.width / 2 + 0.6), f.z - f.tx * (s.width / 2 + 0.6), -f.tx, -f.tz, oneWayTex);
    }
    if (!MAP.nodes[s.b].terminal && !continues(s.b, 'a')) {
      // exit: no-entry, facing anyone trying to drive in from this end
      const f = frameAt(s.pts, L - 3);
      signPost(f.x - f.tz * (s.width / 2 + 0.6), f.z + f.tx * (s.width / 2 + 0.6), f.tx, f.tz, noEntryTex);
    }
  }

  // ---- map edge: barriers across roads leaving the play area, invisible walls ----
  for (const s of MAP.segments) {
    for (const [id, at] of [[s.a, 0.6], [s.b, polylineLength(s.pts) - 0.6]] as const) {
      if (!MAP.nodes[id].terminal) continue;
      const f = frameAt(s.pts, at);
      const n = Math.max(2, Math.round(s.width / 1.5));
      for (let k = 0; k < n; k++) {
        const o = (k - (n - 1) / 2) * 1.5;
        props.block(f.x + f.tz * o, 0.55, f.z - f.tx * o, 1.5, 0.3, 0.25, k % 2 ? '#f2f2f2' : '#d8342b', Math.atan2(f.tx, f.tz) + Math.PI / 2);
      }
    }
  }
  // The kerb along every road edge is a wall: no cutting across verges, car parks or pavements.
  if (land) addKerbWalls(physics, land, BOUNDS);
  const T = 1;
  const cx = (BOUNDS.x0 + BOUNDS.x1) / 2, cz = (BOUNDS.z0 + BOUNDS.z1) / 2;
  const hx = (BOUNDS.x1 - BOUNDS.x0) / 2, hz = (BOUNDS.z1 - BOUNDS.z0) / 2;
  physics.addStaticBox(cx, 3, BOUNDS.z0 - T, hx + 2, 3, T, 'wall');
  physics.addStaticBox(cx, 3, BOUNDS.z1 + T, hx + 2, 3, T, 'wall');
  physics.addStaticBox(BOUNDS.x0 - T, 3, cz, T, 3, hz + 2, 'wall');
  physics.addStaticBox(BOUNDS.x1 + T, 3, cz, T, 3, hz + 2, 'wall');

  group.add(props.build(surfaceMaterial(), { receive: true, cast: true }, true));
  kit.build(group, glowMats, daylight.sky);
  shopSigns.build(group, glowMats);
  roadSigns.build(group, [], true);
  buildSkyline(group, glowMats);
  const landscape = land ? buildLandscape(group, land, BOUNDS, town.covered) : null;
  const night = new NightLights();
  night.setStreetLamps(landscape?.lampHeads ?? []);
  scene.add(night.group);

  return {
    group,
    sun: daylight.sun,
    night,
    follow(x, z) {
      daylight.follow(x, z);
      landscape?.follow(x, z);
    },
    tick: (dt) => landscape?.tick(dt),
    lights(cam, more) {
      if (!night.on) return;
      night.begin(cam);
      landscape?.lights(night);
      more(night);
      night.end();
    },
    setTimeOfDay(t) {
      // After dark (dusk too) the street lights come on, and everything on the road drives with its lights on.
      VEHICLE_NIGHT.on = t === 'dusk' || t === 'night';
      night.set(VEHICLE_NIGHT.on, t === 'night' ? 1 : 0.55);
      daylight.set(t);
      for (const m of glowMats) m.emissiveIntensity = daylight.glow * (m.userData.glow ?? 1);
    },
    dispose: () => daylight.dispose(),
  };
}
