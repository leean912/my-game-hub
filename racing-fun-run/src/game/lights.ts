import * as THREE from 'three';
import { Traffic } from '../ai/traffic.ts';
import { damp } from '../core/math.ts';
import { LOOP, curvatureAt, frameAt, gapAlong, heightAt, type Frame } from '../route/route.ts';
import { setStreetLight } from '../vehicle/carMesh.ts';
import { SPORTS } from '../vehicle/carTypes.ts';
import { vehicleGeo, type LampSpots } from '../vehicle/vehicleGeo.ts';
import { FLOOD_RGB, setBeam, setGlow } from '../world/glow.ts';
import { STREET } from '../world/lit.ts';
import { NightLights } from '../world/nightLights.ts';
import type { World } from '../world/world.ts';
import type { Game } from './game.ts';

// Everyone's lights, in the mist up the mountain and in the storm at Sepang (it's always day, so they're there to be
// seen by): the glow and the pool of light on the road of every vehicle, its reflection when the road's wet, the
// floodlights', and your own headlight, which is the one real light among them and also works when you flash it.

/** How strong they are against the daylight: lamps' glow, their pools on the road, street light, and your own headlight. */
const GLOW = 0.62, POOLS = 0.3, STREET_LIGHT = 0.4, BEAM = 9, FLASH = 26;
/** The rivals' and your big bikes, for the size of the pool ahead. */
const BIKE = { length: 2.1, width: 0.86 };

const F: Frame = { x: 0, y: 0, z: 0, h: 0, k: 0, grade: 0 };
/** Half the width of asphalt that lies wet and shiny (m): the road, or the track with its run-off. */
const HALF = LOOP ? 11 : 7;
/** How far x, z is off the side of the road at s (m; below 0: on it). */
const offRoad = (s: number, x: number, z: number) => { frameAt(s, F); return Math.hypot(F.x - x, F.z - z) - HALF; };
/** How far a beam reaches from s before the road has bent away from under it (m). */
const reachAt = (s: number) => Math.sqrt(6 / Math.max(1e-4, Math.abs(curvatureAt(s + 5)), Math.abs(curvatureAt(s + 16))));

export class Lights {
  private lamps = new NightLights(heightAt, offRoad);
  private beam = new THREE.SpotLight(0xfff0d6, 0, 150, 0.5, 0.75, 0.9);
  private aim = new THREE.Vector3();
  /** 0..1: eased, so they come up and die down. */
  private k = 0;

  constructor(scene: THREE.Scene) {
    scene.add(this.lamps.group, this.beam, this.beam.target);
  }

  /** How many lamps glow, pools are lit and streaks shine on the road right now (debugging). */
  get counts() { return this.lamps.counts; }

  /** Once everything is where it'll be drawn, the camera (`cam`) too. */
  update(dt: number, time: number, game: Game, cam: THREE.Vector3, wet: number, world: World) {
    const you = game.player, on = game.lightsOn, riding = you.state === 'riding';
    this.k = damp(this.k, on ? 1 : 0, 2.5, dt);
    if (!on && this.k < 0.01) this.k = 0;
    STREET.uStreet.value = STREET_LIGHT * this.k;
    setGlow(GLOW * this.k, 650, POOLS * this.k);

    // Yours.
    const r = you.root, h = r.rotation.y, nose = you.isBike ? 0.9 : 2.1, slope = frameAt(you.s, F).grade;
    const beam = !riding ? 0 : BEAM * this.k * (game.flashing ? 2.6 : 1) + (game.flashing && !on ? FLASH : 0);
    this.beam.intensity = beam;
    this.beam.position.set(r.position.x + Math.sin(h) * nose, r.position.y + (you.isBike ? 1 : 0.75), r.position.z + Math.cos(h) * nose);
    this.beam.target.position.set(r.position.x + Math.sin(h) * 36, r.position.y + slope * 36, r.position.z + Math.cos(h) * 36);
    setBeam(this.beam.position, this.aim.set(Math.sin(h), slope, Math.cos(h)), Math.min(1.3, beam / 9));

    // Everyone's.
    const L = this.lamps;
    L.setOn(this.k > 0);
    if (!L.on) return;
    const road = F.h, camS = you.s + (cam.x - r.position.x) * Math.sin(road) + (cam.z - r.position.z) * Math.cos(road);
    const show = (m: THREE.Matrix4, s: number, spots: LampSpots, size: { length: number; width: number; bike?: boolean; heavy?: boolean }, o: { braking?: boolean; flash?: boolean; signal?: number; you?: boolean }) => L.vehicle({
      m, s: camS + gapAlong(s, camS), spots, length: size.length, width: size.width, bike: size.bike, heavy: size.heavy, pool: true, reach: reachAt(s), ...o,
    });
    const street = (o: THREE.Object3D) => world.streetLight?.(o.position.x, o.position.y + 1.2, o.position.z);
    L.begin(cam, camS, wet);
    for (const q of game.racers) {
      if (q.state !== 'riding' || !q.root.visible) continue;
      const mine = q === you, lit = street(q.root);
      if (q.rig) {
        show(q.root.matrix, q.s, q.rig.spots, { ...BIKE, bike: true }, { braking: q.braking, flash: mine && game.flashing, you: mine });
        if (lit) q.rig.mat.lit(lit);
      } else if (q.car) {
        show(q.root.matrix, q.s, q.car.spots, SPORTS, { braking: q.braking, flash: mine && game.flashing, you: mine });
        if (lit) setStreetLight(q.car, lit);
      }
    }
    const blink = Math.floor(time * 2.6) % 2 === 0, flicker = Math.floor(time * 12) % 2 === 0;
    for (const c of game.traffic.cars) {
      if (!c.mesh.root.visible) continue;
      show(c.mesh.root.matrix, c.s, c.mesh.spots, c.type, { braking: Traffic.braking(c), flash: c.flashT > 0 && flicker, signal: blink ? c.signal : 0 });
      const lit = street(c.mesh.root);
      if (lit) setStreetLight(c.mesh, lit);
    }
    for (const o of game.traffic.oncoming) if (o.shown) show(o.m, o.upS, vehicleGeo(o.type).spots, o.type, {});
    world.floodlights?.((x, y, z) => L.lamp(x, y, z, camS + (x - cam.x) * Math.sin(road) + (z - cam.z) * Math.cos(road), FLOOD_RGB, 0.8, 1.6));
    L.end();
  }
}
