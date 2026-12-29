/** Exercise real orbit propagation and Three buffers without a browser or GPU. */
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { WebGLAttributes } from 'three/src/renderers/webgl/WebGLAttributes.js';
import { WebGLBindingStates } from 'three/src/renderers/webgl/WebGLBindingStates.js';
import type { WebGLProgram } from 'three/src/renderers/webgl/WebGLProgram.js';
import { latLonToSurface } from '../../src/astro/coordinates';
import { defaultConfig } from '../../src/config';
import { DRAW_SCALE, EARTH_RADIUS_KM, TWO_PI, satColorGl } from '../../src/constants';
import { orbitOmm } from '../../src/game/sim';
import type { Satellite } from '../../src/types';

// Only the renderer reads these stores here. Supply plain values rather than
// mounting the application's controls, and a canvas stub for the pass pins.
const value = <T>(v: T) => v;
Object.assign(globalThis, {
  __DATA_MIRROR__: '', __CELESTRAK_BASE__: '',
  $state: Object.assign(value, { raw: value }), $derived: { by: (fn: () => unknown) => fn() },
});
const { calculatePosition, parseOMM } = await import('../../src/astro/propagator');
const { OrbitRenderer } = await import('../../src/scene/orbit-renderer');
const { uiStore } = await import('../../src/stores/ui.svelte');
const { observerStore } = await import('../../src/stores/observer.svelte');
const noop = () => {};
const ctx = { beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, fill: noop, fillRect: noop };
Object.assign(globalThis, {
  window: { innerWidth: 390, innerHeight: 844 },
  document: { createElement: () => ({ getContext: () => ctx }) },
});
let now = 100;
Object.defineProperty(globalThis, 'performance', { value: { now: () => now } });

function satellite(id: number, altKm: number) {
  const orbit = { altKm, incDeg: 97, t0: Date.UTC(2026, 11, 30, 12) / 1000, raanDeg: 43, u0Deg: 25 };
  return parseOMM(orbitOmm(orbit, 'Local ' + id, id))!;
}
const a = satellite(90001, 525), b = satellite(90002, 650), c = satellite(90003, 750);
const renderer = new OrbitRenderer(new THREE.Scene());
const line = renderer['normalLines'];
const bytes = () => [line.geometry.getAttribute('position')?.array, renderer['precomputedAll'], renderer['perifocalAll']]
  .reduce((n, array) => n + (array?.byteLength ?? 0), 0);
let epoch = a.epochDays;
let selection: Satellite[] = [], selectionVersion = 0;
function draw(sats: Satellite[], selected: Satellite[] = [], hover: Satellite | null = null, fade = 1, orbits = 3) {
  now += 50;
  if (selection.length !== selected.length || selected.some((sat, i) => sat !== selection[i])) {
    selection = selected;
    selectionVersion++;
  }
  renderer.update(sats, epoch, hover, new Set(selected), selectionVersion, fade, orbits, defaultConfig);
}
function checkSGP4(sats: Satellite[], segments: number) {
  assert(line.visible);
  assert.equal(line.geometry.drawRange.count, sats.length * segments * 2);
  const positions = line.geometry.getAttribute('position').array;
  let index = 0;
  for (const sat of sats) {
    const step = TWO_PI / sat.meanMotion / 86400 / segments;
    for (let i = 0; i < segments; i++) {
      for (const endpoint of [i, i + 1]) {
        const point = calculatePosition(sat, epoch + step * endpoint);
        for (const v of point.toArray()) assert.equal(positions[index++], Math.fround(v / DRAW_SCALE));
      }
    }
  }
}

assert.equal(bytes(), 0);
renderer.showNormalOrbits = false;
renderer.setOrbitMode('sgp4');
renderer.setOrbitSegments(90);
const forbidden = new Proxy(b, { get() { throw Error('unexpected propagation of an invisible orbit'); } });
const large: Satellite[] = Array(3000).fill(forbidden);
renderer.precomputeOrbits(large, epoch);
draw(large);
epoch += 0.3;
draw(large);
assert.equal(bytes(), 0);
console.log('No background buffers or propagation for 3,000 hidden orbits, including after a time jump.');

const catalogue = [a, b, c];
renderer.precomputeOrbits(catalogue, epoch);
uiStore.passesTab = 'selected';
uiStore.passes = [{
  satNoradId: a.noradId, aosEpoch: epoch, losEpoch: epoch + 0.005, maxElEpoch: epoch + 0.002,
  aosAz: 40, losAz: 200, maxEl: 45,
} as typeof uiStore.passes[number]];
Object.defineProperty(uiStore, 'selectedPassIdx', { value: 0 });
draw(catalogue, [a], b);
assert(renderer['highlightLine'].visible && renderer['nadirLine'].visible);
assert(renderer['highlightLine'].geometry.drawRange.count > 0);
assert(renderer['passArcLine'].visible && renderer['passTcaMarker'].visible);
assert.equal(uiStore.labels.tca.text, 'TCA 45°');
renderer.showNormalOrbits = true;
draw(catalogue, [a], b, 0);
assert.equal(bytes(), 0);
epoch += 0.2;
draw(catalogue, [a], b);
checkSGP4([c], 90);
assert.equal(bytes(), catalogue.length * (2 * 90 * 6 + 91 * 2) * 4);
draw(catalogue);
checkSGP4(catalogue, 90);
const uploaded = line.geometry.getAttribute('position') as THREE.BufferAttribute;
const revision = uploaded.version;
draw(catalogue);
assert.equal(uploaded.version, revision, 'unchanged frame reuses the upload');
console.log('Highlights and pass arcs work independently of the background tracks.');

// With the clock paused, the settings slider alone must move the end of the track.
const positions = renderer['highlightBuffer'];
draw(catalogue, [a]);
let matches = 0;
for (const orbits of [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]) {
  draw(catalogue, [a], null, 1, orbits);
  const end = renderer['highlightLine'].geometry.drawRange.count - 1;
  const expected = calculatePosition(a, epoch + orbits * TWO_PI / a.meanMotion / 86400);
  const actual = new THREE.Vector3().fromBufferAttribute(positions, end).multiplyScalar(DRAW_SCALE);
  if (actual.distanceTo(expected) < 0.001) matches++;
  const previous = positions.version;
  draw(catalogue, [a], null, 1, orbits);
  assert.equal(positions.version, previous, 'unchanged paused highlight reuses its upload');
}
console.log('Paused trajectory endpoints within one meter:', matches, '/ 10');
assert.equal(matches, 10);

// A jump ends on the same epoch. The next paused frame restores full quality.
epoch += 1 / 86400;
draw(catalogue, [a], null, 1, 0.5);
const fastPoints = renderer['highlightLine'].geometry.drawRange.count;
draw(catalogue, [a], null, 1, 0.5);
assert(renderer['highlightLine'].geometry.drawRange.count > fastPoints, 'restore the full sample count after a jump');

// The first *visible* selected trajectory owns the drag. Hidden passes
// should also release their arc, markers and labels, including when paused.
uiStore.toggleSatVisibility(a.noradId);
draw(catalogue, [a, b, c]);
assert(!renderer['passArcLine'].visible && !renderer['passTcaMarker'].visible, 'hidden pass');
assert.equal(uiStore.labels.tca.drawPos, null);
assert.equal(renderer.scrubTarget(new Set(catalogue)), b);
assert.equal(renderer.scrubTarget(new Set([a])), null);
uiStore.toggleSatVisibility(a.noradId);
draw(catalogue, [a, b, c]);
assert.equal(renderer.scrubTarget(new Set(catalogue)), a);
assert(renderer['passArcLine'].visible && renderer['passTcaMarker'].visible && uiStore.labels.tca.drawPos);
console.log('Hiding a track releases its scrub target and pass arc until restored.');

let released = 0;
const old = line.geometry;
old.addEventListener('dispose', () => {
  assert.equal(old.getAttribute('position'), uploaded);
  released++;
});
renderer.showNormalOrbits = false;
assert.equal(released, 1);
assert.equal(bytes(), 0);
assert(!line.visible);
renderer.setOrbitSegments(16);
epoch += 0.1;
renderer.showNormalOrbits = true;
for (const segments of [16, 30, 60, 90, 16]) {
  renderer.setOrbitSegments(segments);
  draw(catalogue);
  checkSGP4(catalogue, segments);
}
catalogue[1] = satellite(b.noradId, 825);
renderer.precomputeOrbits(catalogue, epoch);
assert.equal(bytes(), 0);
draw(catalogue);
checkSGP4(catalogue, 16);
renderer.setOrbitMode('analytical');
draw(catalogue);
const first = () => line.geometry.getAttribute('position').getX(0);
const corrected = first();
renderer.setJ2Enabled(false);
draw(catalogue);
assert.notEqual(first(), corrected);
renderer.setDragEnabled(false);
assert.equal(bytes(), 0);
console.log('Replacement, settings changes and toggling rebuild at the current epoch and dispose the old geometry.');

const capped: Satellite[] = Array(25000).fill(a);
capped[12500] = b;
capped[24999] = c;
capped.push(forbidden);
draw(capped);
assert.equal(line.geometry.drawRange.count, 25000 * 16 * 2);
assert.equal(line.geometry.getAttribute('position').count, line.geometry.drawRange.count);
const precomputed = renderer['precomputedAll']!;
const view = precomputed.subarray.bind(precomputed);
let views = 0;
precomputed.subarray = (start, end) => { views++; return view(start, end); };
draw(capped, [b]);
console.log('Temporary array views to omit one of 25,000 tracks:', views);
assert(views <= 2);
const filtered = line.geometry.getAttribute('position').array;
const floats = 16 * 6;
assert.equal(line.geometry.drawRange.count, 24999 * 16 * 2);
assert.deepEqual(filtered.subarray(0, 12500 * floats), view(0, 12500 * floats));
assert.deepEqual(filtered.subarray(12500 * floats, 24999 * floats), view(12501 * floats));
draw([]);
assert.equal(bytes(), 0);
assert(!line.visible);
console.log('The 25,000-orbit cap applies to propagation, assembly and the draw buffer.');

// Exercise Three's real upload and instancing paths without a GPU. One
// selection on the first frame must not cap every subsequent draw at one.
uiStore.passes = [];
catalogue[1] = b;
observerStore.location.lat = observerStore.location.lon = 0;
renderer.showNormalOrbits = false;
let created = 0, written = 0;
const gl = {
  FLOAT: 5126, createBuffer() { created++; return {}; },
  bindBuffer: noop, bufferData: noop, getParameter: () => 16, createVertexArray: () => ({}),
  bindVertexArray: noop, enableVertexAttribArray: noop, vertexAttribDivisor: noop, vertexAttribPointer: noop,
  bufferSubData(_: number, _offset: number, source: Float32Array, start = 0, count = source.length) {
    assert.equal(start, 0);
    written += count * source.BYTES_PER_ELEMENT;
  },
} as unknown as WebGL2RenderingContext;
const buffers = new WebGLAttributes(gl);
const bindings = new WebGLBindingStates(gl, buffers);
const program = { id: 1, getAttributes: () => ({ instanceStart: { location: 0, locationSize: 1 } }) } as WebGLProgram;
function upload() {
  written = 0;
  buffers.update(positions, 0);
  buffers.update(renderer['highlightColorBuffer'], 0);
  const highlightBytes = written;
  for (const line of [renderer['nadirLine'], renderer['observerLine']]) {
    assert(line.visible);
    const geo = line.geometry;
    for (const [name, attr] of Object.entries(geo.attributes)) {
      if (name.startsWith('instance')) buffers.update(attr, 0);
    }
    bindings.setup(line, line.material, program, geo, geo.index!);
  }
  return highlightBytes;
}
a.currentPos.set(6800, 0, 0);
b.currentPos.set(6900, 100, 0);
c.currentPos.set(-7000, 0, 0);
draw(catalogue, [a]);
upload(); // First uploads allocate storage for the full capacity.
created = 0;
let highlightBytes = 0;
for (let frame = 0; frame < 120; frame++) {
  const sat = Math.floor(frame / 6) % 2 ? a : b;
  if (frame % 6 === 0) renderer.clear();
  epoch += 0.05 / 86400;
  sat.currentPos.z = frame;
  draw(catalogue, [sat]);
  highlightBytes += upload();
  assert.equal(renderer['nadirGeo'].getAttribute('instanceEnd').getZ(0), Math.fround(frame / DRAW_SCALE));
}
console.log('120 single-track frames, highlight bytes and new ground-line buffers:', highlightBytes, created);
draw(catalogue, [a, b], c);
upload();
const nadir = renderer['nadirGeo'], observer = renderer['observerGeo'];
const drawn = (geo: THREE.InstancedBufferGeometry & { _maxInstanceCount?: number }) =>
  Math.min(geo.instanceCount, geo._maxInstanceCount ?? 0);
console.log('After expanding selection, drawable nadir and above-horizon lines:', drawn(nadir), drawn(observer));
assert.equal(highlightBytes, 120 * 400 * 2 * 3 * 4 * 2);
assert.equal(created, 0);
assert.equal(drawn(nadir), 3);
assert.equal(drawn(observer), 2);
assert.equal(observer.getAttribute('instanceEnd').getX(1), Math.fround(EARTH_RADIUS_KM / DRAW_SCALE));
// Verify the old Three path's bounds, dash continuity, colors and coordinates.
const expected = new LineSegmentsGeometry();
const ground = latLonToSurface(0, 0, 0, 0).toArray();
expected.setPositions([a, b].flatMap(sat => [...sat.currentPos.toArray().map(v => v / DRAW_SCALE), ...ground]));
expected.setColors([0, 1].flatMap(i => [...satColorGl(i), ...satColorGl(i)]));
new LineSegments2(expected).computeLineDistances();
assert.deepEqual(observer.boundingSphere, expected.boundingSphere);
for (const [name, attr] of Object.entries(expected.attributes)) {
  if (!name.startsWith('instance')) continue;
  const actual = observer.getAttribute(name);
  for (let i = 0; i < attr.count; i++) {
    for (let k = 0; k < attr.itemSize; k++) assert.equal(actual.getComponent(i, k), attr.getComponent(i, k), name);
  }
}
uiStore.toggleSatVisibility(a.noradId);
draw(catalogue, [a, b], c);
assert.equal(drawn(nadir), 2);
assert.equal(drawn(observer), 1);
assert.equal(observer.getAttribute('instanceColorStart').getX(0), Math.fround(satColorGl(1)[0]));
assert.equal(observer.getAttribute('instanceDistanceStart').getX(0), 0);
expected.setPositions([...b.currentPos.toArray().map(v => v / DRAW_SCALE), ...ground]);
assert.deepEqual(observer.boundingSphere, expected.boundingSphere, 'hidden satellites leave the sorting bounds');
draw(catalogue, [c]);
assert(!renderer['observerLine'].visible);
draw(catalogue, [a]);
assert(!renderer['highlightLine'].visible && !renderer['nadirLine'].visible && !renderer['observerLine'].visible);
const crowded = Array.from({ length: 21 }, (_, i) => ({ ...b, noradId: 91000 + i }));
draw(crowded, crowded);
assert.equal(upload(), 20 * 400 * 2 * 3 * 4 * 2);
assert.equal(drawn(nadir), 20);
assert.equal(drawn(observer), 20);
assert.equal(created, 0);
