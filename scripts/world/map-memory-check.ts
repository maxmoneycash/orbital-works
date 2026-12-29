/** Measure actual map arrays without a browser or GPU. */
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { defaultConfig } from '../../src/config';
import { FP_PTS, FP_RINGS, MAP_H, MAP_W, satColorGl } from '../../src/constants';
import { orbitOmm } from '../../src/game/sim';
import type { Satellite } from '../../src/types';

const value = <T>(v: T) => v;
Object.assign(globalThis, {
  __DATA_MIRROR__: '', __CELESTRAK_BASE__: '',
  $state: Object.assign(value, { raw: value }), $derived: { by: (fn: () => unknown) => fn() },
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

const satellites = Array.from({ length: 21 }, (_, i) => {
  const orbit = { altKm: 525 + i, incDeg: 97, t0: Date.UTC(2026, 11, 30, 12) / 1000, raanDeg: 43 + i, u0Deg: 25 };
  const sat = parseOMM(orbitOmm(orbit, 'Local ' + i, 90001 + i))!;
  calculatePosition(sat, sat.epochDays, sat.currentPos);
  return sat;
});
const camera2d = new THREE.OrthographicCamera();
const tex = new THREE.Texture();
const map = new MapRenderer(new THREE.Scene(), {
  dayTex: tex, nightTex: tex, satTex: tex, spriteCount: 1, markerGroups: [], overlay: {} as HTMLElement, cfg: defaultConfig,
});
const dots = map['satPoints2d'];
const dotBytes = () => Object.values(dots.geometry.attributes).reduce((n, a) => n + a.array.byteLength, 0);
const dotStartup = dotBytes();
function drawDots(list: Satellite[]) {
  map.update({
    epoch: satellites[0].epochDays, gmstDeg: 0, cfg: defaultConfig, satellites: list,
    selectedSats: new Set(), hoveredSat: null, cam2dZoom: 1, camera2d,
  });
}
drawDots([]);
const empty = dotBytes();
assert(!dots.visible);
drawDots(satellites);
assert(dots.visible);
console.log('Map dot bytes at startup, empty and with 21 satellites:', dotStartup, empty, dotBytes());
assert.equal(dotStartup, 0);
assert.equal(empty, 0);
assert.equal(dotBytes(), satellites.length * 3 * 26);
const small = dots.geometry;
const attrs = { ...small.attributes };
let released = 0;
small.addEventListener('dispose', () => {
  for (const [key, attr] of Object.entries(attrs)) assert.equal(small.getAttribute(key), attr);
  released++;
});
const expanded = Array.from({ length: 2000 }, (_, i) => satellites[i % satellites.length]);
drawDots(expanded);
assert.equal(released, 1);
assert.equal(dotBytes(), 2000 * 3 * 26);
for (const [key, attr] of Object.entries(attrs)) {
  const grown = dots.geometry.getAttribute(key);
  assert.deepEqual(grown.array.slice(0, attr.array.length), attr.array, 'rewrite old slots on growth');
}
const grown = dots.geometry;
drawDots([]);
assert(!dots.visible);
assert.equal(dots.geometry.drawRange.count, 0);
drawDots(satellites);
assert(dots.visible);
assert.equal(dots.geometry.drawRange.count, satellites.length * 3);
assert.equal(dots.geometry, grown, 'reuse capacity after clearing or shrinking the catalogue');
drawDots(new Array(25001).fill(satellites[0]));
assert.equal(dots.geometry.drawRange.count, 25000 * 3);
assert.equal(dotBytes(), 25000 * 3 * 26);
assert.equal(dots.geometry.getAttribute('sprite').getY(25000 * 3 - 1), 255);

const layers = [map['hlTrack2d'], map['footprint2dMesh'], map['footprint2dBorder']];
const geometries = () => layers.map(layer => layer.geometry);
const bytes = () => geometries().reduce((sum, g) =>
  sum + (g.index?.array.byteLength ?? 0) + Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, 0), 0);
function draw(count: number, hover: Satellite | null = null, orbitsToDraw = defaultConfig.orbitsToDraw) {
  map.update({
    epoch: satellites[0].epochDays, gmstDeg: 0, cfg: { ...defaultConfig, orbitsToDraw }, satellites,
    selectedSats: new Set(satellites.slice(0, count)), hoveredSat: hover, cam2dZoom: 1, camera2d,
  });
}
const fill = FP_RINGS * FP_PTS * 6 * 3, border = FP_PTS * 2 * 3;
const points = (FP_RINGS + 1) * FP_PTS * 3;
function checkHighlights(count: number, segments: number) {
  // All fixture footprints are clear of the date line. Only tracks wrap.
  const drawn = layers.map(layer => layer.visible ? layer.geometry.drawRange.count : 0);
  assert(drawn[0] > count * segments * 5 && drawn[0] <= count * segments * 6);
  assert.deepEqual(drawn.slice(1), [count * fill, count * border]);
  for (const [i, geometry] of geometries().entries()) {
    const vertices = i === 1 ? count * points : drawn[i];
    if (i === 1) {
      const index = geometry.index!;
      assert.deepEqual(index.updateRanges, [{ start: 0, count: drawn[i] }]);
      assert.equal(index.getX(drawn[i] - 1), vertices - FP_PTS, 'last cell wraps on the right map copy');
    }
    for (const name of ['position', 'color']) {
      const attr = geometry.getAttribute(name) as THREE.BufferAttribute;
      assert(attr.count >= vertices);
      assert.deepEqual(attr.updateRanges, [{ start: 0, count: vertices * 3 }]);
    }
    if (count === 1) {
      const pos = geometry.getAttribute('position');
      assert(Math.abs(pos.getX(vertices / 3) - pos.getX(0) - MAP_W) < 0.001);
    }
  }
}

assert.equal(bytes(), 0);
draw(0);
uiStore.hiddenSelectedSats.add(satellites[0].noradId);
draw(1);
assert(layers.every(layer => !layer.visible));
assert.equal(bytes(), 0);
console.log('Map highlights allocate zero bytes at startup, on an empty map and for hidden selections.');

draw(2, null, NaN);
assert(!layers[0].visible && layers[1].visible && layers[2].visible, 'invalid track length still allows footprints');
draw(2);
checkHighlights(1, 1200);
assert.deepEqual([...layers[1].geometry.getAttribute('color').array.slice(0, 3)], satColorGl(1).map(Math.fround));
uiStore.hiddenSelectedSats.clear();
const first = geometries();
assert.equal(bytes(), (1200 * 6 + points + border) * 2 * 3 * 4 + fill * 2);
draw(0);
assert(layers.every(layer => !layer.visible));
draw(0, satellites[0]);
draw(1, satellites[0]);
checkHighlights(1, 1200);
assert(geometries().every((g, i) => g === first[i]));
console.log('One default highlight reuses ' + bytes() + ' bytes across hover, deselection and reselection.');

// The camera moves independently of the paused simulation. All buffers,
// including the clipped index, should stay untouched until inputs change.
const versions = () => geometries().flatMap(g => [
  ...Object.values(g.attributes).map(a => (a as THREE.BufferAttribute).version), g.index?.version,
]);
const paused = versions();
camera2d.left -= 2;
draw(1);
assert.deepEqual(versions(), paused);
const sat = satellites[0], original = sat.currentPos.clone();
sat.currentPos.set(-6900, 0, 0);
draw(1);
assert.notDeepEqual(versions(), paused);
const seam = first[1], x = seam.getAttribute('position');
assert(seam.drawRange.count > fill * 0.8 && seam.drawRange.count < fill);
for (let i = 0; i < seam.drawRange.count; i += 3) {
  const xs = [0, 1, 2].map(j => x.getX(seam.index!.getX(i + j)));
  assert(Math.max(...xs) - Math.min(...xs) < MAP_W * 0.4, 'no triangle across the date line');
}
sat.currentPos.copy(original);
draw(1);
checkHighlights(1, 1200);
console.log('Paused map highlights skip unchanged uploads and refresh across the date line.');

const disposed = [0, 0, 0];
first.forEach((geometry, i) => {
  const { position, color } = geometry.attributes;
  geometry.addEventListener('dispose', () => {
    assert.equal(geometry.getAttribute('position'), position);
    assert.equal(geometry.getAttribute('color'), color);
    disposed[i]++;
  });
});
draw(1, satellites[1]);
checkHighlights(2, 1200);
assert.deepEqual(disposed, [1, 1, 1]);
const pair = geometries();
draw(1, null, 10);
checkHighlights(1, 4000);
assert.notEqual(layers[0].geometry, pair[0]);
assert.equal(layers[1].geometry, pair[1]);
assert.equal(layers[2].geometry, pair[2]);
draw(21, null, 0.5);
checkHighlights(20, 200);
draw(20, satellites[20], 0.5);
checkHighlights(20, 200);
assert.deepEqual(disposed, [1, 1, 1]);
console.log('Growth disposes replaced buffers, keeps the visible map copies and honors the 20-satellite cap.');

// One SGP4 track contains 1,201 samples, plus both apsides. No Date per sample.
const NativeDate = Date;
let dates = 0;
try {
  globalThis.Date = new Proxy(NativeDate, {
    construct(target, args) { dates++; return Reflect.construct(target, args); },
  });
  for (let i = 0; i < 10; i++) draw(1, null, i % 2 ? 3 : 2);
} finally {
  globalThis.Date = NativeDate;
}
assert.equal(dates, 0);

// A dot's hit area is in CSS pixels, independent of zoom, rotation or
// the projection offset used to keep a selected satellite above a sheet.
const { getMapCoordinates } = await import('../../src/astro/coordinates');
const mc = getMapCoordinates(satellites[0].currentPos, 0, defaultConfig.earthRotationOffset);
let hits = 0, misses = 0, cases = 0;
for (const [width, height, sheet, side, fingers] of [
  [568, 320, 238, 0, 1], [844, 390, 0, 388, 1], [320, 568, 265, 0, 1],
  [390, 844, 0, 0, 1], [1280, 720, 0, 0, 0], [2560, 1440, 0, 0, 0],
]) {
  Object.assign(window, { innerWidth: width, innerHeight: height });
  for (const zoom of [0.5, 1, 4]) {
    const perPixel = MAP_H / zoom / height;
    const x = (width - side) / 2, y = (height - sheet) / 2;
    camera2d.left = mc.x - x * perPixel;
    camera2d.right = camera2d.left + width * perPixel;
    camera2d.top = -mc.y + y * perPixel;
    camera2d.bottom = camera2d.top - height * perPixel;
    const pick = (dx: number) => map.detectHover(new THREE.Vector2(x + dx, y), camera2d,
      satellites.slice(0, 1), 0, defaultConfig, false, new Set(), fingers);
    const radius = fingers ? 24 : 12;
    if (pick(radius - 1) === satellites[0]) hits++;
    if (pick(radius + 1) === null) misses++;
    cases++;
  }
}
console.log('Map selections just inside target:', hits, '/', cases, 'rejected outside:', misses, '/', cases);
assert.equal(hits, cases);
assert.equal(misses, cases);
