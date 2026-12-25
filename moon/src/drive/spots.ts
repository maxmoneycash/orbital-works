import type * as THREE from 'three';
import type { Terrain } from '../scene/terrain';
import type { ObstacleField } from './obstacles';

export interface Spot {
  x: number;
  z: number;
  /** Compass heading (rad). */
  heading: number;
}

/** Room the rover needs around it to be set down (m). */
const ROOM = 3.4;
/** Dearer than anything else: ground in the shade is taken only where there is no other. */
const IN_SHADE = 100;

/**
 * A good place to begin: level, sunlit, clear ground some way off a site, facing it. Prefers having
 * the Sun behind or beside the camera, so the first view is not into the glare, and not standing far below
 * the site, where the hill hides it.
 */
export function findStart(
  site: { x: number; z: number; extent: number },
  terrain: Terrain,
  obstacles: ObstacleField,
  sunDir: THREE.Vector3,
): Spot {
  const sun = Math.hypot(sunDir.x, sunDir.z);
  let best: Spot = { x: site.x, z: site.z + site.extent + 30, heading: 0 };
  let bestCost = Infinity;
  const height = terrain.heightAt(site.x, site.z, 2);
  for (let ring = 0; ring < 4; ring++) {
    const r = site.extent + 34 + ring * 9;
    for (let k = 0; k < 20; k++) {
      const a = ((k + ring * 0.5) / 20) * Math.PI * 2;
      const dx = Math.sin(a);
      const dz = Math.cos(a);
      const x = site.x + dx * r;
      const z = site.z + dz * r;
      const slope = Math.hypot(
        terrain.heightAt(x + 2, z, 0.5) - terrain.heightAt(x - 2, z, 0.5),
        terrain.heightAt(x, z + 2, 0.5) - terrain.heightAt(x, z - 2, 0.5),
      ) / 4;
      const intoSun = Math.max(0, -(dx * sunDir.x + dz * sunDir.z) / sun);
      const climb = Math.max(0, height - terrain.heightAt(x, z)) / r;
      let cost = (slope + climb) * 4 + intoSun * 1.2 + ring * 0.08;
      if (cost >= bestCost || !isClear(x, z, obstacles)) continue;
      if (terrain.sunVisibility(x, terrain.heightAt(x, z) + 1.2, z) < 0.9) cost += IN_SHADE;
      if (cost >= bestCost) continue;
      bestCost = cost;
      best = { x, z, heading: Math.atan2(-dx, dz) };
    }
  }
  return best;
}

/** The nearest free spot to (x, z), for setting the rover back on its wheels. */
export function findRoom(x: number, z: number, obstacles: ObstacleField): { x: number; z: number } {
  for (let i = 0; i < 90; i++) {
    // Sunflower spiral: evenly spread candidates, nearest first.
    const r = 0.9 * Math.sqrt(i);
    const a = i * 2.39996;
    const px = x + Math.sin(a) * r;
    const pz = z + Math.cos(a) * r;
    if (obstacles.clearanceAt(px, pz, ROOM) >= ROOM * 0.75) return { x: px, z: pz };
  }
  return { x, z };
}

function isClear(x: number, z: number, obstacles: ObstacleField): boolean {
  obstacles.update(x, z);
  return obstacles.clearanceAt(x, z, ROOM) >= ROOM;
}
