/** Measure actual map highlight arrays without a browser or GPU. */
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
const layers = [map['hlTrack2d'], map['footprint2dMesh'], map['footprint2dBorder']];
const geometries = () => layers.map(layer => layer.geometry);
const bytes = () => geometries().reduce((sum, g) =>
  sum + Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, 0), 0);
function draw(count: number, hover: Satellite | null = null, orbitsToDraw = defaultConfig.orbitsToDraw) {
  map.update({
    epoch: satellites[0].epochDays, gmstDeg: 0, cfg: { ...defaultConfig, orbitsToDraw }, satellites,
    selectedSats: new Set(satellites.slice(0, count)), hoveredSat: hover, cam2dZoom: 1, camera2d,
  });
}
const fill = FP_RINGS * FP_PTS * 6 * 3, border = FP_PTS * 2 * 3;
function checkHighlights(count: number, segments: number) {
  // All fixture footprints are clear of the date line. Only tracks wrap.
  const drawn = layers.map(layer => layer.visible ? layer.geometry.drawRange.count : 0);
  assert(drawn[0] > count * segments * 5 && drawn[0] <= count * segments * 6);
  assert.deepEqual(drawn.slice(1), [count * fill, count * border]);
  for (const [i, geometry] of geometries().entries()) {
    for (const name of ['position', 'color']) {
      const attr = geometry.getAttribute(name) as THREE.BufferAttribute;
      assert(attr.count >= drawn[i]);
      assert.deepEqual(attr.updateRanges, [{ start: 0, count: drawn[i] * 3 }]);
    }
    if (count === 1) {
      const pos = geometry.getAttribute('position');
      assert(Math.abs(pos.getX(drawn[i] / 3) - pos.getX(0) - MAP_W) < 0.001);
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
assert.equal(bytes(), (1200 * 6 + fill + border) * 2 * 3 * 4);
draw(0);
assert(layers.every(layer => !layer.visible));
draw(0, satellites[0]);
draw(1, satellites[0]);
checkHighlights(1, 1200);
assert(geometries().every((g, i) => g === first[i]));
console.log('One default highlight reuses ' + bytes() + ' bytes across hover, deselection and reselection.');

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
