import * as THREE from 'three';
import type { HeightField } from '../scene/camera';
import type { AssetManager } from '../scene/assets';
import type { Obstacle } from './physics';

/** Hardware whose lowest part hangs higher than this lets the rover pass underneath. */
const HEADROOM = 2.6;
/** Pads, mats and cables lower than this are driven over. */
const STEP_OVER = 0.55;
/** Wide and flat: a landing pad or a mat, whatever its hull says about its height. */
const PAD_RATIO = 8;
const MAX_CIRCLES = 8;

/** Rocks standing taller than this stop the rover; lower ones are bumps the wheels climb. */
const ROCK_STOP = 0.42;
const ROCK_IGNORE = 0.07;
/** Loose blocks settle into the soil under a wheel, so they feel lower than they look. */
const ROCK_SINK = 0.6;
const ROCK_RANGE = 22;
/** Boulders this far out (m) are known to the autopilot, which has to see them coming at speed. */
const SIGHT = 60;
const ROCK_REFRESH = 6;

interface Solid extends Obstacle {
  /** How far it stands above the ground (m). */
  height: number;
}

/** A circle that belongs to a piece of hardware and moves with it. */
interface HullCircle extends Solid {
  assetId: string;
  mesh: THREE.Mesh;
  local: THREE.Vector3;
}

interface Bump {
  x: number;
  z: number;
  radius: number;
  height: number;
}

/**
 * Everything the rover can bump into, as upright cylinders: hardware (from the pick hulls the models
 * already carry) and boulders. Low rocks become part of the ground instead, see `heightAt`.
 */
export class ObstacleField implements HeightField {
  /** Live list for the physics: the hulls, then the rocks near the rover. */
  readonly solids: Solid[] = [];
  /** The hulls and every boulder in sight, for finding a way. */
  private readonly landmarks: Solid[] = [];
  /** Boulders in sight; the records are used again, so driving on allocates nothing. */
  private readonly boulders: Solid[] = [];
  private readonly bumpPool: Bump[] = [];
  private hulls: HullCircle[] = [];
  private bumps: Bump[] = [];
  private rocksX = Infinity;
  private rocksZ = Infinity;
  private rocksAge = 0;
  private readonly tmp = new THREE.Vector3();

  constructor(
    private readonly ground: HeightField,
    private readonly assets: AssetManager,
    /** Instanced rock meshes; attribute `aPlace` holds x, z, turn, lift and `aShape` the half axes. */
    private readonly rocks: THREE.Group,
  ) {}

  /** Reads the hardware standing on the surface right now. */
  rebuild() {
    this.hulls = [];
    for (const object of this.assets.pickables()) {
      const mesh = object as THREE.Mesh;
      const assetId = mesh.userData.assetId as string | undefined;
      if (!assetId || this.assets.stateOf(assetId) !== 'solid') continue;
      this.addHull(mesh, assetId);
    }
    this.rocksX = Infinity;
  }

  /** Radius around (x, z) that holds every hull of an asset. */
  extentOf(assetId: string, x: number, z: number): number {
    let extent = 0;
    for (const h of this.hulls) {
      if (h.assetId === assetId) extent = Math.max(extent, Math.hypot(h.x - x, h.z - z) + h.radius);
    }
    return extent;
  }

  /** Radius around (x, z) that holds every hull standing within `reach` of it, or 0. */
  extentAround(x: number, z: number, reach: number): number {
    let extent = 0;
    for (const h of this.hulls) {
      const d = Math.hypot(h.x - x, h.z - z);
      if (d < reach) extent = Math.max(extent, d + h.radius);
    }
    return extent;
  }

  /** Call once per frame with the rover's position. */
  update(x: number, z: number) {
    for (const h of this.hulls) this.followHull(h);
    // Also now and then while standing still: rocks around a new spot stream in after the rover arrives.
    if (Math.hypot(x - this.rocksX, z - this.rocksZ) < ROCK_REFRESH && ++this.rocksAge < 30) return;
    this.rocksAge = 0;
    this.rocksX = x;
    this.rocksZ = z;
    this.collectRocks(x, z);
  }

  heightAt(x: number, z: number, scale = 0): number {
    let rise = 0;
    if (scale < 1) {
      for (const b of this.bumps) {
        const q = ((x - b.x) ** 2 + (z - b.z) ** 2) / (b.radius * b.radius);
        if (q < 1) rise = Math.max(rise, b.height * (1 - q) ** 2);
      }
    }
    return this.ground.heightAt(x, z, scale) + rise;
  }

  /** Gap to the nearest solid (m), or `limit` when nothing is closer than that. */
  clearanceAt(x: number, z: number, limit: number): number {
    let gap = limit;
    for (const s of this.solids) gap = Math.min(gap, Math.hypot(s.x - x, s.z - z) - s.radius);
    return gap;
  }

  /** How far a ray across the ground gets before it meets something that would hide the rover. */
  freeDistance(x: number, z: number, dx: number, dz: number, limit: number): number {
    return castAcross(this.solids, x, z, dx, dz, limit, 0.4, 0, 2);
  }

  /**
   * How far the rover gets from (x, z) in direction (dx, dz) with `margin` metres to spare on both sides, and
   * `spread` more for every metre ahead.
   */
  wayAhead(x: number, z: number, dx: number, dz: number, limit: number, margin: number, spread = 0): number {
    return castAcross(this.landmarks, x, z, dx, dz, limit, margin, spread, 0);
  }

  /** Covers a hull's footprint with circles strung along its longer side. */
  private addHull(mesh: THREE.Mesh, assetId: string) {
    const { geometry } = mesh;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    mesh.updateWorldMatrix(true, false);
    const world = box.clone().applyMatrix4(mesh.matrixWorld);
    const centre = world.getCenter(new THREE.Vector3());
    const floor = this.ground.heightAt(centre.x, centre.z, 1);
    if (world.min.y - floor > HEADROOM || world.max.y - floor < STEP_OVER) return;

    // The two horizontal axes of the hull, in its own frame, longest first.
    const middle = box.getCenter(new THREE.Vector3());
    const axes = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
      .map((v, i) => v.setComponent(i, box.max.getComponent(i) - box.min.getComponent(i)))
      .map((local) => {
        const span = local.clone().transformDirection(mesh.matrixWorld).multiplyScalar(this.worldLength(mesh, local));
        return { local, flat: Math.hypot(span.x, span.z) };
      })
      .sort((a, b) => b.flat - a.flat);
    const [long, short] = axes;
    const radius = Math.max(0.3, short.flat / 2);
    if (radius > PAD_RATIO * (world.max.y - floor)) return;
    const count = Math.min(MAX_CIRCLES, Math.max(1, Math.round(long.flat / Math.max(0.6, short.flat))));
    for (let i = 0; i < count; i++) {
      const share = count === 1 ? 0 : (i / (count - 1) - 0.5) * (1 - Math.min(1, short.flat / long.flat));
      const local = middle.clone().addScaledVector(long.local, share);
      const hull: HullCircle = { x: 0, z: 0, radius, height: world.max.y - floor, assetId, mesh, local };
      this.followHull(hull);
      this.hulls.push(hull);
    }
  }

  private worldLength(mesh: THREE.Mesh, local: THREE.Vector3): number {
    const from = new THREE.Vector3().applyMatrix4(mesh.matrixWorld);
    return local.clone().applyMatrix4(mesh.matrixWorld).distanceTo(from);
  }

  private followHull(h: HullCircle) {
    const p = this.tmp.copy(h.local).applyMatrix4(h.mesh.matrixWorld);
    h.x = p.x;
    h.z = p.z;
  }

  private collectRocks(x: number, z: number) {
    const { solids, landmarks, bumps } = this;
    solids.length = landmarks.length = bumps.length = 0;
    for (const h of this.hulls) {
      solids.push(h);
      landmarks.push(h);
    }
    for (const mesh of this.rocks.children) {
      const geometry = (mesh as THREE.Mesh).geometry as THREE.InstancedBufferGeometry;
      const place = geometry.getAttribute('aPlace');
      const shape = geometry.getAttribute('aShape');
      for (let i = 0; i < geometry.instanceCount; i++) {
        const rx = place.getX(i);
        const rz = place.getY(i);
        const away = Math.max(Math.abs(rx - x), Math.abs(rz - z));
        if (away > SIGHT) continue;
        // The blocks are cut back from their half axes by about a fifth.
        const height = place.getW(i) + shape.getY(i) * 0.8;
        const radius = (shape.getX(i) + shape.getZ(i)) * 0.4;
        if (height > ROCK_STOP) this.addBoulder(rx, rz, radius, height, away <= ROCK_RANGE);
        else if (height > ROCK_IGNORE && away <= ROCK_RANGE) this.addBump(rx, rz, radius * 1.3, height * ROCK_SINK);
      }
    }
  }

  private addBoulder(x: number, z: number, radius: number, height: number, near: boolean) {
    const index = this.landmarks.length - this.hulls.length;
    const boulder = (this.boulders[index] ??= { x, z, radius, height });
    put(boulder, x, z, radius, height);
    this.landmarks.push(boulder);
    if (near) this.solids.push(boulder);
  }

  private addBump(x: number, z: number, radius: number, height: number) {
    const bump = (this.bumpPool[this.bumps.length] ??= { x, z, radius, height });
    put(bump, x, z, radius, height);
    this.bumps.push(bump);
  }
}

function put(rock: Bump, x: number, z: number, radius: number, height: number) {
  rock.x = x;
  rock.z = z;
  rock.radius = radius;
  rock.height = height;
}

/**
 * Distance along a ray (dx, dz) to the first cylinder that is at least `height` tall. They count as wider by
 * `margin`, plus `spread` for every metre along the ray.
 */
function castAcross(
  solids: readonly Solid[],
  x: number,
  z: number,
  dx: number,
  dz: number,
  limit: number,
  margin: number,
  spread: number,
  height: number,
): number {
  let free = limit;
  for (const s of solids) {
    if (s.height < height) continue;
    const ox = s.x - x;
    const oz = s.z - z;
    const along = ox * dx + oz * dz;
    const reach = s.radius + margin + spread * Math.max(0, along);
    const half = reach * reach - (ox * ox + oz * oz - along * along);
    if (along <= 0 || half <= 0) continue;
    free = Math.min(free, Math.max(0, along - Math.sqrt(half)));
  }
  return free;
}
