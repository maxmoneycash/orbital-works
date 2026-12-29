/** Exercise real SGP4 and map draw buffers at midnight, without a browser or GPU. */
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { getMapCoordinates } from '../../src/astro/coordinates';
import { epochToGmst, unixToEpoch } from '../../src/astro/epoch';
import { FP_VERTICES } from '../../src/astro/footprint';
import { defaultConfig } from '../../src/config';
import { MAP_W, MAP_H, TWO_PI, satColorGl } from '../../src/constants';
import { orbitOmm } from '../../src/game/sim';
import type { Satellite } from '../../src/types';

const identity = <T>(v: T) => v;
Object.assign(globalThis, {
  __DATA_MIRROR__: '', __CELESTRAK_BASE__: '',
  $state: Object.assign(identity, { raw: identity }), $derived: { by: (fn: () => unknown) => fn() },
});
const { calculatePosition, parseOMM } = await import('../../src/astro/propagator');
const { MapRenderer } = await import('../../src/scene/map-renderer');
const { uiStore } = await import('../../src/stores/ui.svelte');
const noop = () => {};
const ctx = { arc: noop, beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, fill: noop };
Object.assign(globalThis, {
  window: { devicePixelRatio: 2, innerWidth: 390, innerHeight: 844 },
  document: { createElement: () => ({ getContext: () => ctx }) },
});

const midnight = Date.UTC(2027, 0, 1) / 1000;
function satellite(id: number, incDeg: number, raanDeg: number) {
  const orbit = { altKm: 510, incDeg, t0: midnight - 10, raanDeg, u0Deg: 0 };
  return parseOMM(orbitOmm(orbit, 'Local ' + id, id))!;
}
const a = satellite(90001, 52, 35), b = satellite(90002, 97, 90);
const c = satellite(90003, 70, 155), d = satellite(90004, 52, 245);
const satellites = [a, b, c, d];
const camera2d = new THREE.OrthographicCamera();
const scene = new THREE.Scene();
const tex = new THREE.Texture();
const cfg = { ...defaultConfig };
const init = { dayTex: tex, nightTex: tex, satTex: tex, spriteCount: 1, markerGroups: [], overlay: {} as HTMLElement, cfg };
const map = new MapRenderer(scene, init);
let calls = 0;
a.satrec = new Proxy(a.satrec, {
  set(rec, key, val) {
    if (key === 't') calls++; // satellite.js writes the propagation time once per SGP4 invocation.
    return Reflect.set(rec, key, val);
  },
});
let epoch = unixToEpoch(midnight - 0.5);
const initial = getMapCoordinates(calculatePosition(a, epoch), epochToGmst(epoch), 0);
// Place the satellite immediately west of the date line, traveling east.
cfg.earthRotationOffset = initial.x * 360 / MAP_W - 179.99;
const point = (sat: Satellite, t: number) =>
  getMapCoordinates(calculatePosition(sat, t), epochToGmst(t), cfg.earthRotationOffset);
const fadingInSats = new Set<Satellite>();
function draw(at: number, selection: Satellite[], fade = 1, hover: Satellite | null = null, zoom = 8) {
  epoch = unixToEpoch(at);
  for (const sat of satellites) calculatePosition(sat, epoch, sat.currentPos);
  const before = calls;
  map.update({
    epoch, gmstDeg: epochToGmst(epoch), cfg, satellites, selectedSats: new Set(selection),
    hoveredSat: hover, unselectedFade: fade, fadingInSats, cam2dZoom: zoom, camera2d,
  });
  return calls - before;
}
const track = map['hlTrack2d'], fill = map['footprint2dMesh'], border = map['footprint2dBorder'];
const dots = map['satPoints2d'];
const isAcross = (x: number, y: number) => (x - MAP_W / 2) * (y - MAP_W / 2) < 0;
function inspect(geometry: THREE.BufferGeometry) {
  const pos = geometry.getAttribute('position');
  const step = geometry.index ? 3 : 2;
  const x = (i: number) => pos.getX(geometry.index ? geometry.index.getX(i) : i);
  let crossing = 0;
  for (let i = 0; i < geometry.drawRange.count; i += step) {
    const x0 = x(i), x1 = x(i + 1), x2 = step === 3 ? x(i + 2) : x0;
    assert(Math.max(x0, x1, x2) - Math.min(x0, x1, x2) < MAP_W * 0.4, 'no span across the world');
    if (geometry.index) {
      const group = (j: number) => Math.floor(geometry.index!.getX(j) / (FP_VERTICES * 3));
      assert(group(i) === group(i + 1) && group(i) === group(i + 2), 'no triangle joins two satellites');
    }
    if (isAcross(x0, x1) || isAcross(x0, x2)) crossing++;
  }
  return crossing;
}

let propagated = 0;
let crossings: number[] = [];
for (let i = 0; i < 60; i++) {
  propagated += draw(midnight - 0.5 + i / 60, [a]);
  if (i === 0) crossings = [track, fill, border].map(layer => inspect(layer.geometry));
}
const planes = scene.children.filter(node => node instanceof THREE.Mesh && node.material === map.mapMaterial);
let ground = 0;
for (const seam of [-MAP_W / 2, MAP_W / 2]) {
  for (let p = -16; p < 16; p++) {
    const x = seam + (p + 0.5) * 4;
    if (planes.some(plane => new THREE.Box3().setFromObject(plane).containsPoint(new THREE.Vector3(x, 0, 0)))) ground++;
  }
}
console.log('Map SGP4 calls over 60 frames including apsides:', propagated,
  'date-line ground coverage:', ground, '/ 64, crossing track/fill/border primitives:', crossings);

uiStore.hiddenSelectedSats.add(a.noradId);
c.decayed = true;
draw(midnight, [a, b], 0, a);
const count = dots.geometry.drawRange.count;
const spot = getMapCoordinates(a.currentPos, epochToGmst(epoch), cfg.earthRotationOffset);
const zoom = 8, halfH = MAP_H / 2 / zoom, halfW = halfH * window.innerWidth / window.innerHeight;
Object.assign(camera2d, { left: spot.x - halfW, right: spot.x + halfW, top: -spot.y + halfH, bottom: -spot.y - halfH });
const pick = () => map.detectHover(new THREE.Vector2(window.innerWidth / 2, window.innerHeight / 2),
  camera2d, satellites, epochToGmst(epoch), cfg, true, new Set([a, b]), 1);
console.log('Visible sprites (three copies, one visible selection):', count, 'hidden satellite picked:', !!pick());

assert.equal(ground, 64);
assert(crossings.every(n => n > 0));
assert(propagated >= 1200 && propagated < 1500, 'live map reuses interior samples');
assert.equal(count, 3);
assert.equal(pick(), null);
assert.deepEqual([...dots.geometry.getAttribute('color').array.slice(0, 3)], satColorGl(1).map(Math.fround));
uiStore.hiddenSelectedSats.clear();
assert.equal(pick(), a);
draw(midnight, [b], 0.5);
assert.equal(dots.geometry.drawRange.count, 9, 'decayed dot stays out during fade');
assert.equal(dots.geometry.getAttribute('sprite').getY(0), 128);
assert.equal(dots.geometry.getAttribute('sprite').getY(3), 255);
fadingInSats.add(b);
draw(midnight, [], 0);
assert.equal(dots.geometry.drawRange.count, 3, 'previous selection stays visible as Spotlight clears');
fadingInSats.clear();
c.decayed = false;

// Compare against independent SGP4 samples at both live ends and interior
// timestamps, across UTC New Year, rewind, jumps, a new orbit and map scale.
let samples = 0, maxError = 0;
const replacement = satellite(a.noradId, 52, 165);
for (const [sat, seconds, orbits, scale] of [
  [a, -0.25, 3, 1], [a, 0.25, 3, 16], [a, 900, 3, 8], [a, -3, 3, 16],
  [a, -86401, 3, 1], [replacement, -86401, 3, 8], [b, 63, 0.5, 16], [b, -6, 5, 16],
] as const) {
  satellites[0] = sat === replacement ? replacement : a;
  const at = midnight + seconds;
  cfg.orbitsToDraw = orbits;
  cfg.earthRotationOffset += 3;
  draw(at, [sat], 1, null, scale);
  const position = track.geometry.getAttribute('position');
  const segments = orbits * 400;
  assert.equal(track.geometry.drawRange.count, segments * 6);
  const duration = TWO_PI / sat.meanMotion * orbits;
  const step = duration / (segments - 1);
  for (const j of [0, 1, segments / 2, segments - 1, segments]) {
    const t = j === 0 ? at : j === segments ? at + duration : (Math.floor(at / step) + j) * step;
    const expected = point(sat, unixToEpoch(t));
    const i = segments * 2 + (j === segments ? segments * 2 - 1 : j * 2);
    const dx = Math.abs(position.getX(i) - expected.x);
    const dy = position.getY(i) + expected.y;
    const error = Math.hypot(Math.min(dx, Math.abs(MAP_W - dx)), dy) * window.innerHeight * scale / MAP_H;
    maxError = Math.max(maxError, error);
    samples++;
  }
}
console.log(samples, 'fresh samples vs cached track, maximum pixel error:', maxError.toFixed(4));
assert(maxError < 0.05);

const polar = satellite(90005, 90, 23);
satellites.push(polar);
for (const sign of [-1, 1]) {
  draw(midnight - 10 + sign * TWO_PI / polar.meanMotion / 4, [polar, b]);
  assert(Math.abs(polar.currentPos.y / polar.currentPos.length()) > 0.999);
  for (const layer of [track, fill, border]) inspect(layer.geometry);
}

// Drag the same pin back and forth across the date line. Keep a single
// readable label through map changes and a mission marker group replacement.
const labels = new Set<HTMLDivElement>();
let created = 0;
Object.assign(document, { createElement: () => ({
  style: {}, dataset: {}, remove(this: HTMLDivElement) { labels.delete(this); },
}) });
const overlay = { appendChild(el: HTMLDivElement) { labels.add(el); created++; } } as unknown as HTMLElement;
uiStore.markerVisibility = { observer: true, 'game-stations': true };
Object.assign(camera2d, { left: MAP_W / 2 - halfW, right: MAP_W / 2 + halfW, top: halfH, bottom: -halfH });
for (let i = 0; i < 60; i++) {
  const lon = i % 2 ? -179.99 : 179.99;
  map.updateGroupMarkers('observer', [{ name: 'Site ' + i, lat: 0, lon }], '#ff8800', overlay);
  draw(midnight, []);
  assert.equal(labels.size, 1);
  const [label] = labels;
  assert.equal(label.textContent, 'Site ' + i);
  assert.equal(label.style.display, 'block');
  assert(Math.abs(+label.dataset.sx! - 8 - window.innerWidth / 2) < 1, 'label follows nearest map copy');
}
console.log('Observer label nodes over 60 pin moves:', created);
assert.equal(created, 1);
const [observer] = labels;
const nearRight = -180 + halfW * 0.99 * 360 / MAP_W;
map.updateGroupMarkers('observer', [{ name: 'Near the edge', lat: 0, lon: nearRight }], '#ff8800', overlay);
draw(midnight, []);
assert.equal(observer.dataset.transformExtra, ' translateX(-100%)');
assert(+observer.dataset.sx! < window.innerWidth - 8);
const pins = map['markerPoints2d'];
let disposed = 0;
pins.geometry.addEventListener('dispose', () => disposed++);
const stations = Array.from({ length: 5 }, (_, i) => ({ name: 'Station ' + i, lat: i, lon: 179 }));
map.updateGroupMarkers('game-stations', stations, '#66aaff', overlay);
draw(midnight, []);
assert.equal(disposed, 1, 'release old buffers on growth');
assert.equal(pins.geometry.drawRange.count, 18);
map.hideMarkerLabels();
assert([...labels].every(label => label.style.display === 'none'));
draw(midnight, [], 1, null, 0.4);
assert([...labels].every(label => label.style.display === 'none'));
draw(midnight, []);
assert([...labels].every(label => label.style.display === 'block'));
uiStore.markerVisibility['game-stations'] = false;
draw(midnight, []);
assert.equal(pins.geometry.drawRange.count, 3);
map.updateGroupMarkers('game-stations', [], '#66aaff', overlay);
assert.equal(labels.size, 1);
map.updateGroupMarkers('observer', [], '#ff8800', overlay);
draw(midnight, []);
assert.equal(labels.size, 0);
assert.equal(pins.geometry.drawRange.count, 0);

// A forecast can stop propagating before the satellite itself disappears.
const falling = parseOMM({
  ...orbitOmm({ altKm: 150, incDeg: 51, t0: midnight, raanDeg: 87, u0Deg: 20 }, 'Falling', 90006),
  BSTAR: 0.1,
})!;
satellites.push(falling);
assert(calculatePosition(falling, unixToEpoch(midnight)).lengthSq() > 0);
assert.equal(calculatePosition(falling, unixToEpoch(midnight + 600)).lengthSq(), 0);
draw(midnight, [falling]);
assert(track.visible);
for (const layer of [track, map['apsisPoints2d']]) {
  const g = layer.geometry;
  assert(g.getAttribute('position').array.slice(0, g.drawRange.count * 3).every(Number.isFinite));
}

// Count only the ranges Three would upload after the first draw.
const catalog = Array.from({ length: 2000 }, (_, i) => ({
  ...a, noradId: 91000 + i, currentPos: new THREE.Vector3(6700, i, i - 1000),
}));
function refresh(at: number) {
  const attrs = Object.values(dots.geometry.attributes) as THREE.BufferAttribute[];
  const versions = attrs.map(attr => attr.version);
  const epoch = unixToEpoch(at);
  map.update({ epoch, gmstDeg: epochToGmst(epoch), cfg, camera2d, cam2dZoom: 8,
    satellites: catalog, selectedSats: new Set(), hoveredSat: null });
  return attrs.reduce((sum, attr, i) => sum + (attr.version === versions[i] ? 0 :
    attr.updateRanges.reduce((n, range) => n + range.count * attr.array.BYTES_PER_ELEMENT, 0)), 0);
}
refresh(midnight);
let paused = 0, live = 0;
for (let i = 1; i <= 60; i++) {
  camera2d.left += 0.25;
  camera2d.right += 0.25;
  paused += refresh(midnight);
}
for (let i = 1; i <= 60; i++) live += refresh(midnight + i / 60);
console.log('Map dot update bytes, 2,000 satellites over 60 frames:', { paused, live });
assert.equal(paused, 0);
assert.equal(live, 2000 * 3 * 3 * 4 * 60);
