import * as THREE from 'three';
import type { Part } from '../../data/spacecraft';
import { assemble, buildPart } from '../../data/spacecraft-geometry';

interface Piece {
  group: THREE.Group;
  base: THREE.Vector3;
  offset: THREE.Vector3;
  wing: boolean;
  local: THREE.Box3;
  bounds: THREE.Box3;
}

/** Geometry shared by Anatomy and Designer. Cache each part's own bounds once.
 * The sliders move whole parts, so framing never needs to walk the meshes. */
export class SpacecraftView {
  readonly camera = new THREE.PerspectiveCamera(38, 1, 0.05, 3000);
  readonly model = new THREE.Group();
  readonly bounds = new THREE.Box3();
  readonly center = new THREE.Vector3();
  private pieces: Piece[] = [];
  private surfaces: THREE.Mesh[] = [];
  private pointer = new THREE.Vector2();
  private ray = new THREE.Raycaster();
  private frame?: { phi: number; aspect: number; exploded: number; deployed: number; distance: number };

  clear() {
    const resources = new Set<THREE.BufferGeometry | THREE.Material>();
    this.model.traverse(object => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) resources.add(mesh.geometry);
      if (mesh.material) {
        const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const material of list) resources.add(material);
      }
    });
    for (const resource of resources) resource.dispose();
    this.model.clear();
    this.pieces.length = this.surfaces.length = 0;
    this.frame = undefined;
    this.bounds.makeEmpty();
  }

  build(parts: Part[]) {
    this.clear();
    const { placed, bg } = assemble(parts);
    for (const pl of placed) {
      const group = buildPart(pl.part, bg);
      this.model.add(group);
      group.userData.partId = pl.part.id;
      // Decorative edges use Three's default one-metre hit tolerance. On a
      // CubeSat that can turn the entire empty canvas into a selectable part.
      group.traverse(object => {
        if (object instanceof THREE.Mesh && !object.userData.plume) this.surfaces.push(object);
      });
      const local = new THREE.Box3().setFromObject(group);
      const bounds = local.clone().translate(pl.pos);
      this.bounds.union(bounds);
      this.pieces.push({
        group, local, bounds, base: pl.pos, wing: pl.part.geom?.kind === 'wing',
        offset: new THREE.Vector3().fromArray(pl.dir).multiplyScalar(0.55 + pl.rank * 0.42),
      });
    }
    const size = this.bounds.getSize(new THREE.Vector3());
    // Space small buses proportionally too. A fixed separation in metres
    // used to send SuperDove's avionics past the camera.
    const scale = Math.max(size.x, size.y, size.z) * 0.16;
    for (const piece of this.pieces) piece.offset.multiplyScalar(scale);
    return size;
  }

  pose({ theta, phi, zoom, exploded, deployed }: {
    theta: number; phi: number; zoom: number; exploded: number; deployed: number;
  }) {
    // While spinning, only the camera moves.
    const { camera, center } = this;
    const aspect = camera.aspect;
    let frame = this.frame;
    if (!frame || frame.phi !== phi || frame.aspect !== aspect ||
      frame.exploded !== exploded || frame.deployed !== deployed) {
      frame = { phi, aspect, exploded, deployed, distance: this.fit(phi, exploded, deployed) };
      this.frame = frame;
    }
    camera.position.setFromSphericalCoords(frame.distance * zoom, phi, theta).add(center);
    camera.lookAt(center);
  }

  private fit(phi: number, exploded: number, deployed: number) {
    this.bounds.makeEmpty();
    for (const { group, local, bounds, wing, base, offset } of this.pieces) {
      group.position.copy(base).addScaledVector(offset, exploded);
      bounds.copy(local);
      if (wing) {
        group.scale.x = 0.05 + 0.95 * deployed;
        bounds.min.x *= group.scale.x;
        bounds.max.x *= group.scale.x;
      }
      this.bounds.union(bounds.translate(group.position));
    }
    // A single wing can put the bus far off centre. Aim at the whole assembly.
    this.bounds.getCenter(this.center);
    const { camera, center } = this;
    const sin = Math.sin(phi), cos = Math.cos(phi);
    const vertical = 1.1 / Math.tan(camera.fov * Math.PI / 360);
    const side = Math.hypot(sin, vertical / camera.aspect);
    let fit = 0.1;
    for (const { bounds: { min, max } } of this.pieces) {
      // During a turn each corner sweeps a circle. Fit its widest projected
      // point and its front/back heights so the spin never pumps the zoom.
      const r = Math.hypot(
        Math.max(max.x - center.x, center.x - min.x),
        Math.max(max.z - center.z, center.z - min.z),
      );
      for (const y of [min.y - center.y, max.y - center.y]) {
        const height = y * sin, depth = y * cos;
        fit = Math.max(fit, depth + side * r,
          depth + sin * r + vertical * Math.abs(height - cos * r),
          depth - sin * r + vertical * Math.abs(height + cos * r));
      }
    }
    return fit;
  }

  pick(x: number, y: number): string | null {
    this.ray.setFromCamera(this.pointer.set(x, y), this.camera);
    let hit: THREE.Object3D | null = this.ray.intersectObjects(this.surfaces, false)[0]?.object;
    while (hit && !hit.userData.partId) hit = hit.parent;
    return hit?.userData.partId ?? null;
  }
}
