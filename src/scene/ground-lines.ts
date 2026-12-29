import * as THREE from 'three';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';

const WHITE = [1, 1, 1] as const;

/** Ground lines move every frame. Three's setPositions, setColors and
 * computeLineDistances each replace their GPU attributes. Keep one buffer
 * per layer instead, with both endpoints sharing the satellite color. */
export class GroundLines extends LineSegmentsGeometry {
  private readonly instances: THREE.InstancedInterleavedBuffer;

  constructor(capacity: number, private readonly dashed = false) {
    super();
    const stride = dashed ? 11 : 9; // start xyz, end xyz, rgb, optional dash start/end
    this.instances = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * stride), stride);
    this.instances.setUsage(THREE.DynamicDrawUsage);
    const field = (name: string, offset: number, size = 3) =>
      this.setAttribute(name, new THREE.InterleavedBufferAttribute(this.instances, size, offset));
    field('instanceStart', 0);
    field('instanceEnd', 3);
    field('instanceColorStart', 6);
    field('instanceColorEnd', 6);
    if (dashed) {
      field('instanceDistanceStart', 9, 1);
      field('instanceDistanceEnd', 10, 1);
    }
    this.instanceCount = 0;
  }

  write(index: number, sx: number, sy: number, sz: number, ex: number, ey: number, ez: number,
        color: readonly [number, number, number] = WHITE) {
    const { array: a, stride } = this.instances;
    const i = index * stride;
    a[i] = sx; a[i+1] = sy; a[i+2] = sz;
    a[i+3] = ex; a[i+4] = ey; a[i+5] = ez;
    a[i+6] = color[0]; a[i+7] = color[1]; a[i+8] = color[2];
    if (this.dashed) {
      // Match LineSegments2's cumulative distance from the float32 endpoints.
      const dx = a[i] - a[i+3], dy = a[i+1] - a[i+4], dz = a[i+2] - a[i+5];
      a[i+9] = i ? a[i-1] : 0;
      a[i+10] = a[i+9] + Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
  }

  finish(count: number) {
    this.instanceCount = count;
    if (!count) return false;
    // Only active lines contribute to transparent sorting. Restore capacity
    // before Three caches its instance limit on the first draw.
    const data = this.instances;
    const capacity = data.count;
    data.count = count;
    this.computeBoundingBox();
    this.computeBoundingSphere();
    data.count = capacity;
    data.clearUpdateRanges();
    data.addUpdateRange(0, count * data.stride);
    data.needsUpdate = true;
    return true;
  }
}
