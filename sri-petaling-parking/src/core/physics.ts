import RAPIER from '@dimforge/rapier3d-compat';
import { quatFromHeading } from './math.ts';

export type Rapier = typeof RAPIER;

let ready: Promise<Rapier> | null = null;

/** Load the Rapier WASM module once. */
export function initRapier(): Promise<Rapier> {
  if (!ready) ready = RAPIER.init().then(() => RAPIER);
  return ready;
}

export const FIXED_DT = 1 / 60;

/** What a collider is, so collision events can be described ("you hit a pillar"). */
export type ColliderTag = 'ground' | 'building' | 'pillar' | 'kerb' | 'wall' | 'prop' | 'parked' | 'car' | 'player';

/**
 * Thin wrapper around the Rapier world: fixed 60 Hz timestep, an event queue
 * for collision forces, and helpers for static boxes.
 */
export class Physics {
  readonly R: Rapier;
  readonly world: RAPIER.World;
  readonly queue: RAPIER.EventQueue;
  private tags = new Map<number, ColliderTag>();

  constructor(R: Rapier) {
    this.R = R;
    this.world = new R.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;
    this.queue = new R.EventQueue(true);
  }

  tag(c: RAPIER.Collider, tag: ColliderTag) {
    this.tags.set(c.handle, tag);
  }

  tagOf(handle: number): ColliderTag | undefined {
    return this.tags.get(handle);
  }

  /** Static axis-aligned (optionally yawed) box. Centre + half extents. */
  addStaticBox(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, tag: ColliderTag, heading = 0) {
    const desc = this.R.ColliderDesc.cuboid(hx, hy, hz)
      .setTranslation(cx, cy, cz)
      .setRotation(quatFromHeading(heading))
      .setFriction(0.7);
    const c = this.world.createCollider(desc);
    this.tag(c, tag);
    return c;
  }

  /** Static convex prism from a 2D footprint (x, z), from y0 up to y1. */
  addStaticPrism(pts: [number, number][], y0: number, y1: number, tag: ColliderTag) {
    const arr = new Float32Array(pts.length * 6);
    pts.forEach(([x, z], i) => arr.set([x, y0, z, x, y1, z], i * 6));
    const desc = this.R.ColliderDesc.convexHull(arr);
    if (!desc) return null;
    const c = this.world.createCollider(desc.setFriction(0.7));
    this.tag(c, tag);
    return c;
  }

  /** Static triangle mesh (e.g. thin walls), from flat xyz vertices and triangle indices. */
  addStaticTrimesh(vertices: Float32Array, indices: Uint32Array, tag: ColliderTag, friction = 0.7) {
    const c = this.world.createCollider(this.R.ColliderDesc.trimesh(vertices, indices).setFriction(friction));
    this.tag(c, tag);
    return c;
  }

  removeCollider(handle: number) {
    const c = this.world.getCollider(handle);
    if (c) this.world.removeCollider(c, true);
    this.tags.delete(handle);
  }

  removeBody(body: RAPIER.RigidBody) {
    for (let i = 0; i < body.numColliders(); i++) this.tags.delete(body.collider(i).handle);
    this.world.removeRigidBody(body);
  }

  step() {
    this.world.step(this.queue);
  }
}
