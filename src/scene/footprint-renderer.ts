import * as THREE from 'three';
import { DRAW_SCALE, FP_PTS } from '../constants';
import { FP_INDICES, FP_VERTICES, computeFootprintGrid, writeFootprintIndices } from '../astro/footprint';

export interface FootprintEntry {
  position: THREE.Vector3;
  color: [number, number, number]; // RGB 0-1
}

const POOL_SIZE = 21; // 20 selected + 1 hovered

/** Create a slot on first use, then retain it across selections and map trips. */
function createSlot(scene: THREE.Scene, index: THREE.BufferAttribute) {
  const positions = new Float32Array(FP_VERTICES * 3);
  const fill = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const mesh = new THREE.Mesh(
    new THREE.BufferGeometry().setIndex(index).setAttribute('position', fill),
    new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false }),
  );
  // The last ring is also the border. Keep its separate bounds for transparent sorting.
  const border = new THREE.BufferAttribute(positions.subarray(-FP_PTS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const line = new THREE.LineLoop(
    new THREE.BufferGeometry().setAttribute('position', border),
    new THREE.LineBasicMaterial({ transparent: true }),
  );
  mesh.frustumCulled = line.frustumCulled = false;
  scene.add(mesh, line);
  return { positions, fill, mesh, border, line, last: new THREE.Vector3() };
}

export class FootprintRenderer {
  private pool: ReturnType<typeof createSlot>[] = [];
  private index?: THREE.BufferAttribute;

  constructor(private scene: THREE.Scene) {}

  update(entries: FootprintEntry[], baseOpacity = 0.13, borderOpacity = 0.53) {
    let used = 0;
    for (const { position, color } of entries) {
      if (used >= POOL_SIZE) break;
      let slot = this.pool[used];
      if (!slot || !slot.last.equals(position)) {
        const grid = computeFootprintGrid(position);
        if (!grid) continue;
        if (!this.index) {
          const indices = new Uint16Array(FP_INDICES);
          writeFootprintIndices(indices, 0, 0);
          this.index = new THREE.BufferAttribute(indices, 1);
        }
        if (!slot) {
          slot = createSlot(this.scene, this.index);
          this.pool.push(slot);
        }
        const scale = 1.01 / DRAW_SCALE;
        let offset = 0;
        for (const ring of grid) {
          for (const point of ring) {
            slot.positions[offset++] = point.x * scale;
            slot.positions[offset++] = point.y * scale;
            slot.positions[offset++] = point.z * scale;
          }
        }
        slot.fill.needsUpdate = slot.border.needsUpdate = true;
        slot.last.copy(position);
      }

      slot.mesh.material.color.setRGB(...color);
      slot.mesh.material.opacity = baseOpacity;
      slot.line.material.color.setRGB(...color);
      slot.line.material.opacity = borderOpacity;
      slot.mesh.visible = slot.line.visible = true;
      used++;
    }
    this.hideFrom(used);
  }

  private hideFrom(used: number) {
    for (let i = used; i < this.pool.length; i++) {
      const slot = this.pool[i];
      slot.mesh.visible = slot.line.visible = false;
    }
  }

  clear() {
    this.hideFrom(0);
  }
}
