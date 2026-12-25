import * as THREE from 'three';

/** Quads along one side of a patch. */
const PATCH = 32;
/** Smallest quad, in metres. */
export const FINEST_QUAD = 0.125;
/** Half-width of the whole landscape. Beyond it the exaggerated curvature has hidden the ground. */
export const LAND_HALF = 16384;
const MAX_PATCHES = 1200;

/** Uniforms and functions shared by everything that needs the drawn ground in a vertex shader. */
export function patchGeometry(): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry();
  const verts = PATCH + 1;
  const pos = new Float32Array(verts * verts * 3);
  for (let j = 0; j < verts; j++) {
    for (let i = 0; i < verts; i++) {
      pos[(j * verts + i) * 3] = i;
      pos[(j * verts + i) * 3 + 2] = j;
    }
  }
  const index = new Uint16Array(PATCH * PATCH * 6);
  let p = 0;
  for (let j = 0; j < PATCH; j++) {
    for (let i = 0; i < PATCH; i++) {
      const a = j * verts + i;
      const b = a + 1;
      const c = a + verts;
      const d = c + 1;
      // Alternate the diagonal so ridges do not pick up a sawtooth bias.
      const quad = (i + j) % 2 === 0 ? [a, c, b, b, c, d] : [a, c, d, a, d, b];
      for (const v of quad) index[p++] = v;
    }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  const tile = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PATCHES * 4), 4);
  tile.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aTile', tile);
  geo.instanceCount = 0;
  return geo;
}

/**
 * Chooses which square patches to draw: a quadtree that splits wherever a node comes within range of
 * the camera (CDLOD). Vertices morph to the next coarser grid before a level ends, so neighbouring
 * patches always meet without cracks or popping.
 */
export class TileSelector {
  private readonly levels = Math.round(Math.log2((LAND_HALF * 2) / (PATCH * FINEST_QUAD)));
  private readonly heights = new Map<number, number>();
  private readonly frustum = new THREE.Frustum();
  private readonly matrix = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();
  private count = 0;
  private data: Float32Array = new Float32Array(0);
  private cx = 0;
  private cz = 0;
  private alt2 = 0;
  private ratio = 1;

  constructor(private readonly heightAt: (x: number, z: number, scale: number) => number) {}

  /** Draw distance of a level: `ratio` quads. */
  static range(level: number, ratio: number) {
    return FINEST_QUAD * 2 ** level * ratio;
  }

  select(geo: THREE.InstancedBufferGeometry, camera: THREE.Camera, altitude: number, ratio: number) {
    const attr = geo.getAttribute('aTile') as THREE.InstancedBufferAttribute;
    this.data = attr.array as Float32Array;
    this.count = 0;
    this.cx = camera.position.x;
    this.cz = camera.position.z;
    this.alt2 = altitude * altitude;
    this.ratio = ratio;
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix);
    this.visit(-LAND_HALF, -LAND_HALF, this.levels);
    geo.instanceCount = this.count;
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, this.count * 4);
    attr.needsUpdate = true;
  }

  private visit(x: number, z: number, level: number) {
    const size = FINEST_QUAD * PATCH * 2 ** level;
    if (!this.visible(x, z, size, level)) return;
    if (level > 0) {
      const dx = Math.max(x - this.cx, 0, this.cx - x - size);
      const dz = Math.max(z - this.cz, 0, this.cz - z - size);
      const r = TileSelector.range(level - 1, this.ratio);
      if (dx * dx + dz * dz + this.alt2 < r * r) {
        const half = size / 2;
        this.visit(x, z, level - 1);
        this.visit(x + half, z, level - 1);
        this.visit(x, z + half, level - 1);
        this.visit(x + half, z + half, level - 1);
        return;
      }
    }
    if (this.count >= MAX_PATCHES) return;
    this.data.set([x, z, FINEST_QUAD * 2 ** level, level], this.count * 4);
    this.count++;
  }

  private visible(x: number, z: number, size: number, level: number): boolean {
    const mx = x + size / 2;
    const mz = z + size / 2;
    const key = ((mx + LAND_HALF) * 4 * 262144 + (mz + LAND_HALF) * 4) * 1 + level * 1e13;
    let h = this.heights.get(key);
    if (h === undefined) {
      if (this.heights.size > 20000) this.heights.clear();
      h = this.heightAt(mx, mz, size / 8);
      this.heights.set(key, h);
    }
    this.sphere.center.set(mx, h, mz);
    // Half the diagonal, plus room for relief between the centre and the corners.
    this.sphere.radius = size * 0.7072 + Math.min(size * 0.6, 420) + 3;
    return this.frustum.intersectsSphere(this.sphere);
  }
}
