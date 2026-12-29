/** Live Three buffers and local SGP4 records. No network, GPU or browser required. */
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { epochToGmst, unixToEpoch } from '../../src/astro/epoch';
import { getMapCoordinates } from '../../src/astro/coordinates';
import { defaultConfig } from '../../src/config';
import { DRAW_SCALE, EARTH_RADIUS_KM, MAP_W, satColorGl } from '../../src/constants';
import { orbitOmm } from '../../src/game/sim';
import type { Satellite } from '../../src/types';

const value = <T>(v: T) => v;
Object.assign(globalThis, {
  __DATA_MIRROR__: '', __CELESTRAK_BASE__: '',
  $state: Object.assign(value, { raw: value }), $derived: { by: (fn: () => unknown) => fn() },
});
const { calculatePosition, parseOMM } = await import('../../src/astro/propagator');
const { SatelliteManager } = await import('../../src/scene/satellite-manager');
const { OrbitRenderer } = await import('../../src/scene/orbit-renderer');
const { uiStore } = await import('../../src/stores/ui.svelte');
const noop = () => {};
const ctx = { beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, fill: noop, fillRect: noop };
Object.assign(globalThis, {
  window: { devicePixelRatio: 2, innerWidth: 390, innerHeight: 844 },
  document: { createElement: () => ({ getContext: () => ctx }) },
});

const midnight = Date.UTC(2027, 0, 1) / 1000;
const seam = epochToGmst(unixToEpoch(midnight)) + 180;
function catalogue() {
  return Array.from({ length: 40 }, (_, i) => {
    const orbit = { altKm: 525 + i, incDeg: 51, t0: midnight, raanDeg: seam + i, u0Deg: i * 4 };
    return parseOMM(orbitOmm(orbit, 'Local ' + i, 90001 + i))!;
  });
}
const dots = new SatelliteManager(new THREE.Texture(), 1, 40);
let sats = catalogue();
const selected = new Set<Satellite>();
function step(seconds: number, moving = false, speed = 1) {
  dots.propagatePositions(sats, unixToEpoch(midnight + seconds), null, selected, speed, 1 / 60, 8, moving);
}
function stale(seconds: number) {
  return sats.filter(sat => sat.currentPos.distanceTo(calculatePosition(sat, unixToEpoch(midnight + seconds))) > 0.001).length;
}
step(-30);
const cold = stale(-30);
const x = (seconds: number) => getMapCoordinates(sats[0].currentPos, epochToGmst(unixToEpoch(midnight + seconds)), 0).x;
const before = x(-30);
step(30);
const jump = stale(30), after = x(30);
step(-30);
const reverse = stale(-30);
sats = catalogue();
step(-30);
const replaced = stale(-30);
console.log('Stale dots at load, midnight jump, reversal and catalogue replacement:', cold, jump, reverse, replaced);
assert.deepEqual([cold, jump, reverse, replaced], [0, 0, 0, 0]);
assert(before > MAP_W * 0.49 && after < -MAP_W * 0.49, 'crossed the date line at New Year');

// Count actual SGP4 reads, independently of the draw and clock updates.
let calls = 0;
for (const sat of sats) {
  const rec = sat.satrec;
  Object.defineProperty(sat, 'satrec', { get() { calls++; return rec; } });
}
for (let i = 0; i < 60; i++) step(-30);
const paused = calls;
calls = 0;
for (let i = 1; i <= 8; i++) step(-30 + i / 60);
const live = calls;
step(-30 + 8 / 60);
assert.equal(stale(-30 + 8 / 60), 0, 'settle all dots on the first stopped frame');
for (const speed of [-1, 8, -128, 128]) {
  step(-speed / 30);
  calls = 0;
  const batches = Math.max(1, Math.min(8, Math.floor(60 / Math.abs(speed))));
  for (let i = 1; i <= batches; i++) step((i - 2) * speed / 60, false, speed);
  assert.equal(calls, sats.length, 'retain normal batching through midnight at ' + speed + 'x');
}
selected.add(sats[0]);
calls = 0;
for (let i = 0; i < 8; i++) step(100 * i, true);
const warp = calls;
step(700.1);
const landed = stale(700.1);
console.log('Position samples over 60 paused, eight live and eight warp frames:', paused, live, warp, 'stale on landing:', landed);
assert.deepEqual([paused, live, warp, landed], [0, 40, 47, 0]);

// A motionless camera sees satellites cross Earth's limb during a time edit.
const a = sats[0], b = sats[1];
selected.add(b);
const camera = new THREE.Vector3(0, 0, 8);
const colors = { normal: '#eeeeeea0', selected: '#00ff00ff', highlighted: '#ffff00ff' };
const pair = [a, b];
function draw() {
  dots.update(pair, camera, null, selected, 2, 1, false, colors);
  return dots.points.geometry.getAttribute('alpha').getX(0) > 0;
}
b.currentPos.set(0, 0, 6900);
let wrongSide = 0, hidden = 0;
for (let i = 0; i < 12; i++) {
  a.currentPos.set(0, 0, i % 2 ? -6900 : 6900);
  if (draw() !== (i % 2 === 0)) wrongSide++;
}
a.currentPos.set(0, 0, 6900);
for (let i = 0; i < 12; i++) {
  uiStore.toggleSatVisibility(a.noradId);
  if (draw()) hidden++;
  assert.equal(dots.points.geometry.getAttribute('color').getX(1), Math.fround(satColorGl(1)[0]));
  uiStore.toggleSatVisibility(a.noradId);
  assert(draw());
}
console.log('Wrong limb visibility and hidden dots still drawn:', wrongSide, hidden);
a.decayed = true;
const ghost = draw();
a.decayed = false;
const recovered = draw();
assert.deepEqual([wrongSide, hidden, ghost, recovered], [0, 0, false, true]);
const versions = () => Object.values(dots.points.geometry.attributes).map(a => (a as THREE.BufferAttribute).version);
const idle = versions();
for (let i = 0; i < 60; i++) draw();
assert.deepEqual(versions(), idle, 'no paused point uploads');

// All dots in a frame share one UTC instant, including objects whose
// individual element sets are from different days or years.
const mixed = catalogue();
mixed.push(parseOMM(orbitOmm({
  altKm: 35786, incDeg: 3, t0: midnight - 86400, raanDeg: 0, u0Deg: 180,
}, 'Local GEO', 90100))!);
const globe = new SatelliteManager(new THREE.Texture(), 1);
const bytes = () => Object.values(globe.points.geometry.attributes)
  .reduce((total, attr) => total + attr.array.byteLength, 0);
const startup = bytes();
const clockReads: number[] = [];
const getYear = Date.prototype.getUTCFullYear;
for (const seconds of [-1.731, 0.521, 86400.123, -23.998]) {
  const epoch = unixToEpoch(midnight + seconds);
  let reads = 0;
  try {
    Date.prototype.getUTCFullYear = function () { reads++; return getYear.call(this); };
    globe.propagatePositions(mixed, epoch, null, selected, 1, 1 / 60, 8);
  } finally {
    Date.prototype.getUTCFullYear = getYear;
  }
  clockReads.push(reads);
  for (const sat of mixed) assert.deepEqual(sat.currentPos, calculatePosition(sat, epoch));
}
console.log('Julian date conversions per full sample:', clockReads, 'point buffer bytes at startup:', startup);
assert.deepEqual(clockReads, [1, 1, 1, 1]);
assert.equal(startup, 0);

// Grow the point cloud in place when more sources arrive. The old GPU
// buffers must be released and no unused point may enter the draw range.
function resize(list: Satellite[]) {
  globe.update(list, camera, null, selected, 2, 1, false, colors);
  const geo = globe.points.geometry;
  assert.equal(geo.drawRange.count, list.length);
  for (const [i, sat] of list.entries()) {
    const p = sat.currentPos;
    assert.deepEqual(new THREE.Vector3().fromBufferAttribute(geo.getAttribute('position'), i).toArray(),
      [p.x, p.y, p.z].map(v => Math.fround(v / DRAW_SCALE)));
    assert.equal(geo.getAttribute('sizeScale').getX(i), selected.has(sat) ? 1.5 : 1);
  }
}
resize([]);
assert.equal(bytes(), 0);
resize(mixed);
const smallBytes = bytes();
assert(smallBytes >= 36 * mixed.length && smallBytes <= 2 * 36 * mixed.length);
const small = globe.points.geometry;
let disposed = 0;
small.addEventListener('dispose', () => disposed++);
resize([...mixed, ...mixed, a]);
assert.equal(disposed, 1);
const large = globe.points.geometry;
resize(mixed);
resize([]);
resize([b, a]);
assert.equal(globe.points.geometry, large, 'reuse point buffers after shrinking and emptying');
console.log('Point buffer bytes with', mixed.length, 'satellites:', smallBytes);

// With a fixed camera only the current batch can have moved. Leaving the
// globe for the map or moving the camera must still update every stale dot.
const liveSats = catalogue();
const touched = new Set<number>();
for (const [i, sat] of liveSats.entries()) {
  const pos = sat.currentPos;
  Object.defineProperty(sat, 'currentPos', { get() { touched.add(i); return pos; } });
}
const none = new Set<Satellite>();
function sampleFrame(frame: number, hover: Satellite | null = null) {
  globe.propagatePositions(liveSats, unixToEpoch(midnight + frame / 60), hover, none, 1, 1 / 60, 8);
}
function paintFrame(hover: Satellite | null = null) {
  touched.clear();
  globe.update(liveSats, camera, hover, none, 3, 1, false, colors);
  const work = touched.size;
  const attr = globe.points.geometry.getAttribute('position');
  for (const [i, sat] of liveSats.entries()) {
    const pos = sat.currentPos;
    assert.deepEqual(new THREE.Vector3().fromBufferAttribute(attr, i).toArray(),
      [pos.x, pos.y, pos.z].map(v => Math.fround(v / DRAW_SCALE)));
  }
  return work;
}
sampleFrame(0);
paintFrame();
sampleFrame(0);
const stillReads = paintFrame();
let liveReads = 0;
for (let i = 1; i <= 8; i++) { sampleFrame(i); liveReads += paintFrame(); }
console.log('Dots checked during a paused frame and eight live frames:', stillReads, liveReads);
assert.deepEqual([stillReads, liveReads], [0, 40]);
sampleFrame(9);
sampleFrame(10);
paintFrame();
sampleFrame(11);
camera.x++;
assert.equal(paintFrame(), liveSats.length);
camera.x--;
for (let i = 12; i <= 20; i++) { sampleFrame(i, liveSats[0]); paintFrame(liveSats[0]); }

// A nearby pass can stay chosen after removing its satellite from selection.
let now = 100;
Object.defineProperty(globalThis, 'performance', { value: { now: () => now } });
const renderer = new OrbitRenderer(new THREE.Scene());
renderer.showNormalOrbits = false;
uiStore.passesTab = 'nearby';
uiStore.nearbyPasses = [{
  satNoradId: a.noradId, aosEpoch: a.epochDays, losEpoch: a.epochDays + 0.005,
  maxElEpoch: a.epochDays + 0.002, aosAz: 30, losAz: 200, maxEl: 45,
} as typeof uiStore.nearbyPasses[number]];
Object.defineProperty(uiStore, 'selectedPassIdx', { value: 0 });
function tracks(hover: Satellite | null = null) {
  renderer.update(pair, a.epochDays, hover, selected, selected.size, 1, 1, defaultConfig);
}
tracks();
assert(renderer['passArcLine'].visible && uiStore.labels.tca.drawPos);
selected.delete(a);
tracks();
const { aos, los, tca } = uiStore.labels;
const staleLabels = [aos, los, tca].filter(pin => pin.drawPos).length;
uiStore.nearbyPasses[0].maxEl = 55;
tracks(a);
const label = uiStore.labels.tca.text;
uiStore.nearbyPasses[0].maxEl = 60;
tracks(a);
assert.equal(uiStore.labels.tca.text, 'TCA 60°', 'refine the highlighted pass even if AOS and LOS are unchanged');
renderer.clear();
console.log('Stale pass labels after deselection:', staleLabels, 'refined pass on hover:', label);
assert.equal(staleLabels, 0);
assert.equal(label, 'TCA 55°');
assert.equal(uiStore.labels.tca.drawPos, null);

// A single jump can start a multi-frame analytical rebuild, then stop.
// The paused frame must match drawing the catalogue at the new epoch.
selected.clear();
renderer.showNormalOrbits = true;
function background(r: InstanceType<typeof OrbitRenderer>, seconds: number) {
  now += 50;
  r.update(sats, unixToEpoch(midnight + seconds), null, selected, 3, 1, 1, defaultConfig);
  return r['normalLines'].geometry.getAttribute('position').array;
}
background(renderer, -3600);
background(renderer, -3600);
background(renderer, 3600);
const settled = background(renderer, 3600);
const expected = background(new OrbitRenderer(new THREE.Scene()), 3600);
const staleOrbits = sats.filter((_, i) => settled[i * 30 * 6] !== expected[i * 30 * 6]).length;
console.log('Stale analytical orbits on settling at midnight + 1h:', staleOrbits);
assert.deepEqual(settled, expected);
// Stop precisely after the final chunk. Each was sampled at a different
// time, so a completed cycle is still different from a settled frame.
for (let i = 1; i <= 16; i++) background(renderer, 3600 - i * 1800);
const end = 3600 - 16 * 1800;
const rewound = background(renderer, end);
const reference = background(new OrbitRenderer(new THREE.Scene()), end);
assert.equal(sats.filter((_, i) => rewound[i * 30 * 6] !== reference[i * 30 * 6]).length, 0);
assert.deepEqual(rewound, reference);

// A short-lived orbit decays inside the normal track refresh interval.
// Going back before decay must recover the line without a mode toggle.
const low = { altKm: 150, incDeg: 51, t0: midnight, raanDeg: 87, u0Deg: 20 };
const falling = parseOMM({ ...orbitOmm(low, 'Local low', 91000), BSTAR: 0.1 })!;
const group = [falling, b];
function decayFrame(seconds: number) {
  const epoch = unixToEpoch(midnight + seconds);
  now += 50;
  dots.propagatePositions(group, epoch, null, selected, 1, 1 / 60, 8);
  renderer.update(group, epoch, null, selected, 4, 1, 1, defaultConfig, camera, 0, 0, dots.decayVersion);
  return renderer['normalLines'].geometry.drawRange.count;
}
assert.deepEqual([decayFrame(0), decayFrame(600), decayFrame(0)], [120, 60, 120]);
selected.add(falling);
decayFrame(0);
const trace = renderer['highlightLine'].geometry;
assert(trace.drawRange.count > 0);
for (let i = 0; i < trace.drawRange.count; i++) {
  const point = new THREE.Vector3().fromBufferAttribute(trace.getAttribute('position'), i);
  assert(point.length() * DRAW_SCALE > EARTH_RADIUS_KM, 'stop before joining to a failed sample at the origin');
}
decayFrame(600);
assert(!renderer['highlightLine'].visible && !renderer['nadirLine'].visible);
assert.equal(renderer.scrubTarget(selected), null);
decayFrame(0);
assert(renderer['highlightLine'].visible && renderer['nadirLine'].visible);
assert.equal(renderer.scrubTarget(selected), falling);
