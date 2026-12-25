import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface PartOptions {
  /** Fine detail: hidden when the camera is far from the asset. Default false. */
  detail?: boolean;
  /** Whether the part casts a shadow. Defaults to true for hull-scale parts and false for detail. */
  cast?: boolean;
}

interface Bucket {
  material: THREE.Material;
  detail: boolean;
  cast: boolean;
  geos: THREE.BufferGeometry[];
}

/** Shared by every pick proxy: never drawn, but still hit by raycasts. */
const PROXY_MATERIAL = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });

/** Reduces a geometry to indexed position/normal/uv so any two parts can be merged. */
function normalise(src: THREE.BufferGeometry, matrix: THREE.Matrix4, group?: { start: number; count: number }) {
  const geo = new THREE.BufferGeometry();
  const position = src.getAttribute('position').clone();
  geo.setAttribute('position', position);
  const normal = src.getAttribute('normal');
  if (normal) geo.setAttribute('normal', normal.clone());
  const uv = src.getAttribute('uv');
  geo.setAttribute(
    'uv',
    uv ? uv.clone() : new THREE.BufferAttribute(new Float32Array(position.count * 2), 2),
  );

  let index: number[];
  if (src.index) {
    const arr = src.index.array;
    const start = group ? group.start : 0;
    const end = group ? Math.min(arr.length, group.start + group.count) : arr.length;
    index = Array.from(arr.slice(start, end));
  } else {
    const start = group ? group.start : 0;
    const end = group ? Math.min(position.count, group.start + group.count) : position.count;
    index = [];
    for (let i = start; i < end; i++) index.push(i);
  }
  // A mirrored transform flips the winding; flip it back so faces are not culled.
  if (matrix.determinant() < 0) {
    for (let i = 0; i + 2 < index.length; i += 3) {
      const t = index[i + 1];
      index[i + 1] = index[i + 2];
      index[i + 2] = t;
    }
  }
  geo.setIndex(index);
  if (!normal) geo.computeVertexNormals();
  geo.applyMatrix4(matrix);
  return geo;
}

/**
 * Collects the parts of a procedural model and emits as few draw calls as possible:
 *
 * - `add()` bakes static meshes into one merged mesh per material,
 * - `instances()` draws repeated parts (grousers, fins, posts, pad lights) as one InstancedMesh,
 * - `child()` creates a sub-assembly with its own transform for anything that animates,
 * - `attach()` keeps an object as-is (sprites, lines, beacons),
 * - `proxy()` registers an invisible low-poly hull so picking never touches merged geometry.
 *
 * Parts flagged `detail` are grouped separately so the asset manager can hide them at distance.
 * Only hull-scale parts cast shadows; detail parts receive only.
 */
export class PartBuilder {
  readonly root = new THREE.Group();
  /** Holds every `detail` part of this builder (not of its children). */
  readonly detail = new THREE.Group();
  private buckets = new Map<string, Bucket>();
  private children: PartBuilder[] = [];
  private built = false;

  constructor(name = '') {
    this.root.name = name;
    this.detail.name = `${name}:detail`;
  }

  /** Bakes a static mesh, or every mesh inside a group, into the merged geometry. */
  add(obj: THREE.Object3D, opts: PartOptions = {}): this {
    const detail = opts.detail ?? false;
    const cast = opts.cast ?? !detail;
    obj.updateMatrixWorld(true);
    obj.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : null;
      if (mats && mesh.geometry.groups.length) {
        for (const g of mesh.geometry.groups) {
          const m = mats[g.materialIndex ?? 0];
          if (m) this.push(m, detail, cast, normalise(mesh.geometry, mesh.matrixWorld, g));
        }
      } else {
        const m = mats ? mats[0] : (mesh.material as THREE.Material);
        this.push(m, detail, cast, normalise(mesh.geometry, mesh.matrixWorld));
      }
      mesh.geometry.dispose();
    });
    return this;
  }

  private push(material: THREE.Material, detail: boolean, cast: boolean, geo: THREE.BufferGeometry) {
    const key = `${material.uuid}|${detail ? 1 : 0}|${cast ? 1 : 0}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = { material, detail, cast, geos: [] };
      this.buckets.set(key, b);
    }
    b.geos.push(geo);
  }

  /** Draws `matrices.length` copies of one geometry in a single call. */
  instances(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    matrices: THREE.Matrix4[],
    opts: PartOptions = {},
  ): THREE.InstancedMesh {
    const detail = opts.detail ?? false;
    const cast = opts.cast ?? !detail;
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.computeBoundingBox();
    mesh.userData.cast = cast;
    mesh.userData.noPick = true;
    (detail ? this.detail : this.root).add(mesh);
    return mesh;
  }

  /** Keeps an object as-is: sprites, lines, beacons, or a mesh you animate yourself. */
  attach<T extends THREE.Object3D>(obj: T, opts: PartOptions = {}): T {
    const detail = opts.detail ?? false;
    const cast = opts.cast ?? !detail;
    obj.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && o.userData.cast === undefined) o.userData.cast = cast;
    });
    (detail ? this.detail : this.root).add(obj);
    return obj;
  }

  /** Sub-assembly with its own transform (set `child.root.position` / `.rotation` to animate it). */
  child(name = ''): PartBuilder {
    const c = new PartBuilder(name);
    this.root.add(c.root);
    this.children.push(c);
    return c;
  }

  /**
   * Registers an invisible pick hull. Pass any low-poly mesh positioned in this builder's frame
   * (its material is replaced). Give each asset, and each moving vehicle, at least one.
   */
  proxy(mesh: THREE.Mesh): THREE.Mesh {
    mesh.material = PROXY_MATERIAL;
    mesh.userData.pickProxy = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.root.add(mesh);
    return mesh;
  }

  /** Emits the merged meshes. Call once, on the top-level builder, after all parts are added. */
  build(): { root: THREE.Group; detail: THREE.Object3D[] } {
    const details: THREE.Object3D[] = [];
    this.emit(details);
    return { root: this.root, detail: details };
  }

  private emit(details: THREE.Object3D[]) {
    if (this.built) return;
    this.built = true;
    for (const b of this.buckets.values()) {
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (!merged) continue;
      if (b.geos.length > 1) for (const g of b.geos) g.dispose();
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, b.material);
      mesh.userData.cast = b.cast;
      mesh.castShadow = b.cast;
      mesh.receiveShadow = true;
      (b.detail ? this.detail : this.root).add(mesh);
    }
    this.buckets.clear();
    if (this.detail.children.length) {
      this.root.add(this.detail);
      details.push(this.detail);
    }
    for (const c of this.children) c.emit(details);
  }
}

/** Convenience for `PartBuilder.instances`: composes a matrix from position, Euler rotation and scale. */
export function matrixAt(
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = sx,
  sz = sx,
): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );
}
