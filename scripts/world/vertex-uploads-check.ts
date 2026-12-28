/** Exercise Three's actual buffer updates against a local GL stub. */
import assert from 'node:assert/strict';
import { BufferAttribute } from 'three';
import { WebGLAttributes } from 'three/src/renderers/webgl/WebGLAttributes.js';
import { uploadVertices } from '../../src/scene/upload-vertices';

for (const width of [1, 3]) {
  const capacity = 75_000;
  const data = new Float32Array(capacity * width);
  const attr = new BufferAttribute(data, width);
  let gpu: Float32Array;
  const writes: number[] = [];
  const buffers = WebGLAttributes({
    createBuffer: () => ({}), bindBuffer() {},
    bufferData(_: number, initial: Float32Array) { gpu = initial.slice(); },
    bufferSubData(_: number, offset: number, source: Float32Array, first = 0, count = source.length) {
      assert(first + count <= source.length);
      gpu.set(source.subarray(first, first + count), offset / source.BYTES_PER_ELEMENT);
      writes.push(count * source.BYTES_PER_ELEMENT);
    },
  } as unknown as WebGL2RenderingContext);
  buffers.update(attr, 0);
  for (const n of [300, 1, 0, 42, capacity, capacity + 1]) {
    const used = Math.min(capacity, n) * width;
    data.fill(n, 0, used);
    if (n) uploadVertices(attr, capacity); // superseded before the render
    uploadVertices(attr, n);
    assert(attr.updateRanges.length <= 1);
    buffers.update(attr, 0);
    assert.deepEqual(writes.splice(0), used ? [used * data.BYTES_PER_ELEMENT] : []);
    assert.deepEqual(gpu!.subarray(0, used), data.subarray(0, used));
  }
}
console.log('Map and globe uploads cover only the active vertices, including empty, growing and capped lists.');
