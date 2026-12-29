/** Real globe geometry and upload sizes, without a GPU or a catalogue. */
import assert from 'node:assert/strict';
import { Mesh, LineLoop, Scene, Vector3, type BufferAttribute } from 'three';
import { WebGLAttributes } from 'three/src/renderers/webgl/WebGLAttributes.js';
import { DRAW_SCALE, EARTH_RADIUS_KM, FP_PTS, FP_RINGS } from '../../src/constants';
import { FootprintRenderer, type FootprintEntry } from '../../src/scene/footprint-renderer';

const scene = new Scene(), renderer = new FootprintRenderer(scene);
const sat: FootprintEntry = { position: new Vector3(), color: [1, 0, 0] };
renderer.update([]);
renderer.update([sat]);
assert.equal(scene.children.length, 0, 'empty or below the surface');
sat.position.set(6900, 0, 0);
renderer.update([sat]);
const [mesh, line] = scene.children;
assert(mesh instanceof Mesh && line instanceof LineLoop);
const index = mesh.geometry.index as BufferAttribute;
const fill = mesh.geometry.getAttribute('position') as BufferAttribute;
const border = line.geometry.getAttribute('position') as BufferAttribute;
const bytes = () => [...new Set(scene.children.flatMap(o => {
  assert(o instanceof Mesh || o instanceof LineLoop);
  const g = o.geometry;
  return [g.getAttribute('position').array.buffer, ...(g.index ? [g.index.array.buffer] : [])];
}))].reduce((n, b) => n + b.byteLength, 0);
assert.equal(bytes(), 36000);
assert.equal(index.count, FP_RINGS * FP_PTS * 6);
assert.equal(border.count, FP_PTS);
let offset = 0;
for (let i = 0; i < FP_RINGS; i++) {
  for (let k = 0; k < FP_PTS; k++) {
    const a = i * FP_PTS + k, b = i * FP_PTS + (k + 1) % FP_PTS;
    for (const vertex of [a, a + FP_PTS, b, b, a + FP_PTS, b + FP_PTS]) {
      assert.equal(index.getX(offset++), vertex, 'same triangles and winding including the seam');
    }
  }
}

let written = 0;
const gl = WebGLAttributes({
  createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
  bufferSubData(_: number, _offset: number, data: Float32Array) { written += data.byteLength; },
} as unknown as WebGL2RenderingContext);
function upload() {
  written = 0;
  for (const attr of [index, fill, border]) gl.update(attr, 0);
  return written;
}
upload();
for (let i = 0; i < 120; i++) {
  if (i % 6 === 0) {
    renderer.clear();
    assert(!mesh.visible && !line.visible);
  }
  sat.position.set(i * 80, 7000, -i * 3);
  renderer.update([sat]);
  assert(mesh.visible && line.visible);
  assert.equal(upload(), 20160);
  const unit = sat.position.clone().normalize(), point = new Vector3();
  const horizon = Math.acos(EARTH_RADIUS_KM / sat.position.length());
  for (let j = 0; j < fill.count; j++) {
    point.fromBufferAttribute(fill, j);
    assert(Math.abs(point.length() * DRAW_SCALE - 1.01 * EARTH_RADIUS_KM) < 0.001);
    const ring = Math.floor(j / FP_PTS);
    assert(Math.abs(point.normalize().dot(unit) - Math.cos(horizon * (ring / FP_RINGS))) < 1e-6);
  }
  assert.deepEqual(border.array, fill.array.subarray(-FP_PTS * 3));
  sat.color = [0, i / 120, 1];
  renderer.update([sat]);
  assert.equal(upload(), 0, 'an unchanged position reuses its vertices');
  assert.deepEqual(line.material.color.toArray(), sat.color);
}
assert.equal(bytes(), 36000);
renderer.update(Array(22).fill(sat));
assert.equal(scene.children.length, 42);
assert.equal(bytes(), 410400, 'one shared index and 21 grids');
renderer.update([{ ...sat, position: new Vector3() }, sat]);
assert.deepEqual(scene.children.filter(o => o.visible), [mesh, line]);
console.log('Globe footprints use 0 B before selection, 36,000 B for one and 410,400 B at capacity.');
