import * as THREE from 'three';
import type { TerrainFeature } from '../data/types';
import { smoothstep } from './noise';
import { LunarField, type CraterInfo, type PathSegment, type Site } from './terrain/field';
import { FINEST_TEXEL, TerrainMaps } from './terrain/maps';
import { patchTerrainMaterial } from './terrain/shading';
import { SunGates } from './terrain/sun-gate';
import { FINEST_QUAD, patchGeometry, TileSelector } from './terrain/tiles';
import { bakeRegolithTile } from './terrain/tile-texture';

export type { CraterInfo, PathSegment, Site } from './terrain/field';

export interface TerrainOptions {
  seed: number;
  features: TerrainFeature[];
  sites: Site[];
  /** Driven routes between neighbouring assets, worn into the regolith. */
  paths: PathSegment[];
  /** Width of each ground map, in texels. */
  mapSize: number;
  sunDirection: THREE.Vector3;
  earthDirection: THREE.Vector3;
  /** Earthshine irradiance (light colour × intensity), matching the scene's earthshine light. */
  earthIrradiance: THREE.Color;
}

const LEVELS = 11;
const TILE_SIZE = 512;
/** A mesh level reads the map level whose texels match its quads. */
const MAP_OFFSET = Math.round(Math.log2(FINEST_QUAD / FINEST_TEXEL));
/** Farthest up-sun relief that can shade the base. */
const SHADOW_REACH = 12000;
/** Shortest and longest stride of the search for it, as a share of the distance covered. */
const SHADOW_STRIDE = { min: 0.02, max: 0.3 };
/** How steeply the ground is expected to climb toward the sunbeam at most. */
const SHADOW_CLIMB = 0.4;

/**
 * The ground: an analytic height field, GPU maps of it around the camera, and a mesh of square
 * patches that gets finer toward the viewer. `heightAt` is exact everywhere and at any scale, so
 * nothing placed with it can float or sink.
 */
export class Terrain {
  readonly mesh: THREE.Mesh;
  readonly field: LunarField;
  /** Shared with anything else that stands on the drawn ground (rocks, for example). */
  readonly uniforms;
  readonly defines: Record<string, number>;
  /** Terrain shadows for hardware. */
  readonly gates: SunGates;
  /** Mesh fineness: a patch level reaches this many of its own quads from the camera. */
  detail = 140;
  /** How much of a ground map may be re-baked per frame; one map takes 16 strips. */
  stripsPerFrame = 2;
  private readonly maps: TerrainMaps;
  private readonly tiles: TileSelector;
  private readonly geometry = patchGeometry();
  private readonly sun: { dx: number; dz: number; tan: number };
  private lastX = 0;
  private lastZ = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    opts: TerrainOptions,
  ) {
    const clear = [opts.sunDirection, opts.earthDirection].map((d) => {
      const l = Math.hypot(d.x, d.z);
      return { x: d.x / l, z: d.z / l };
    });
    this.field = new LunarField(opts.seed, opts.features, opts.sites, opts.paths, clear);
    this.maps = new TerrainMaps(
      this.field,
      opts.sunDirection,
      opts.mapSize,
      LEVELS,
      Math.min(10, renderer.capabilities.getMaxAnisotropy()),
    );
    this.tiles = new TileSelector((x, z, scale) => this.field.height(x, z, scale));
    const s = opts.sunDirection;
    const flat = Math.hypot(s.x, s.z);
    this.sun = { dx: s.x / flat, dz: s.z / flat, tan: s.y / flat };
    this.gates = new SunGates(renderer, this.field, this.sun);
    this.uniforms = {
      uGrid: { value: 0 },
      uTile: { value: bakeRegolithTile(renderer, TILE_SIZE).texture },
      uHeights: { value: this.maps.heights.texture },
      uSurface: { value: this.maps.surface.texture },
      uCenters: { value: this.maps.centers },
      uLayers: { value: this.maps.layers },
      uHalf: { value: this.maps.half },
      uMapOffset: { value: MAP_OFFSET },
      uEye: { value: new THREE.Vector3() },
      uRatio: { value: this.detail },
      uSunTan: { value: this.sun.tan },
      uSunDirW: { value: s.clone().normalize() },
      uEarthDirW: { value: opts.earthDirection.clone().normalize() },
      uEarthIrr: { value: opts.earthIrradiance.clone() },
    };
    this.defines = { LEVELS, MAP_SIZE: opts.mapSize, TILE_SIZE, FINEST_TEXEL };

    const material = new THREE.MeshLambertMaterial();
    material.defines = { ...this.defines };
    patchTerrainMaterial(material, this.uniforms);
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.name = 'terrain';
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
  }

  /** Meshes whose shaders should be compiled ahead of the first frame, besides `mesh` itself. */
  get bakeMeshes(): THREE.Mesh[] {
    return [...this.maps.warmUpMeshes(), this.gates.layers];
  }

  /**
   * Call once per frame before rendering. Pass `cut` when the camera has jumped, to refresh every map
   * at once instead of a few strips per frame.
   */
  update(camera: THREE.PerspectiveCamera, dt: number, cut = false) {
    this.gates.flush();
    const { x, y, z } = camera.position;
    const altitude = Math.max(0.5, y - this.field.height(x, z, 1));
    const speed = cut || dt <= 0 ? 0 : Math.hypot(x - this.lastX, z - this.lastZ) / dt;
    this.lastX = x;
    this.lastZ = z;
    // The finest maps are only worth baking when they reach well past the ground straight below, and
    // when the camera will still be over them once they are finished.
    const width = this.maps.size * FINEST_TEXEL;
    const finest = Math.floor(Math.log2(Math.max(altitude, speed * 1.2, width) / width));
    this.maps.update(this.renderer, x, z, finest, cut ? Infinity : this.stripsPerFrame, dt);
    if (cut) this.maps.settle();
    this.uniforms.uEye.value.set(x, altitude, z);
    this.uniforms.uRatio.value = this.detail;
    this.tiles.select(this.geometry, camera, altitude, this.detail);
  }

  /** Ground height. `scale` = smallest relief that matters (pass the sample spacing for coarse work). */
  heightAt(x: number, z: number, scale = 0): number {
    return this.field.height(x, z, scale);
  }

  /** Share of the Sun visible from a point, 0 to 1, given the relief around it. */
  sunVisibility(x: number, y: number, z: number): number {
    const { dx, dz, tan } = this.sun;
    let horizon = -1;
    let d = 1.5;
    while (d < SHADOW_REACH) {
      const rise = this.field.height(x + dx * d, z + dz * d, d * SHADOW_STRIDE.min) - y;
      horizon = Math.max(horizon, rise / d);
      if (horizon > tan + 0.006) return 0;
      // Long strides while the ground is far below the sunbeam, short ones where it comes close.
      const gap = d * tan - rise;
      d += Math.min(d * SHADOW_STRIDE.max, Math.max(d * SHADOW_STRIDE.min, gap / SHADOW_CLIMB));
    }
    return smoothstep(-0.0047, 0.0047, tan - horizon);
  }

  /** Where a ray meets the ground, or null. */
  raycast(ray: THREE.Ray, target = new THREE.Vector3()): THREE.Vector3 | null {
    let t = 0;
    let before = 0;
    for (let i = 0; i < 300 && t < 30000; i++) {
      ray.at(t, target);
      const above = target.y - this.field.height(target.x, target.z, t * 0.002);
      if (above <= 0) {
        for (let k = 0; k < 14; k++) {
          const mid = (before + t) / 2;
          ray.at(mid, target);
          if (target.y > this.field.height(target.x, target.z)) before = mid;
          else t = mid;
        }
        ray.at(t, target);
        target.y = this.field.height(target.x, target.z);
        return target;
      }
      before = t;
      t += Math.max(0.25 + t * 0.004, above * 0.5);
    }
    return null;
  }

  listCraters(extent: number, minRadius: number, maxRadius: number): CraterInfo[] {
    return this.field.listCraters(extent, minRadius, maxRadius);
  }
}
