/** Exercise real orbit propagation and Three buffers without a browser or GPU. */
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { defaultConfig } from '../../src/config';
import { DRAW_SCALE, TWO_PI } from '../../src/constants';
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
function draw(sats: Satellite[], selected: Satellite[] = [], hover: Satellite | null = null, fade = 1, orbits = 3) {
  now += 50;
  renderer.update(sats, epoch, hover, new Set(selected), selected.length, fade, orbits, defaultConfig);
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
capped.push(forbidden);
draw(capped);
assert.equal(line.geometry.drawRange.count, 25000 * 16 * 2);
assert.equal(line.geometry.getAttribute('position').count, line.geometry.drawRange.count);
draw([]);
assert.equal(bytes(), 0);
assert(!line.visible);
console.log('The 25,000-orbit cap applies to propagation, assembly and the draw buffer.');
