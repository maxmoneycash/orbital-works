/** Tracker startup, without a graphics driver or network. */
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { SphereGeometry, type Texture, type WebGLRenderer } from 'three';
import { Atmosphere } from '../../src/scene/atmosphere';
import { DRAW_SCALE, EARTH_RADIUS_KM, MOON_RADIUS_KM } from '../../src/constants';
import { globeGeometry } from '../../src/scene/globe-geometry';
import { slowly } from '../../src/world/maps';

const cases = [
  { memory: 4, lite: true },
  { memory: 2, denied: true, lite: true },
  { memory: 8, lite: false },
  { coarse: true, lite: true },
  { memory: 8, coarse: true, saved: 'false', lite: false },
  { memory: 2, saved: 'false', lite: false },
  { memory: 8, saved: 'true', lite: true },
  { memory: 4, saved: 'invalid', lite: true },
  { memory: 2, saved: 'true', forced: 'full', lite: false },
  { memory: 8, saved: 'false', forced: 'lite', lite: true },
  { lite: false },
];
const html = readFileSync('index.html', 'utf8');
const preload = html.match(/<script id="texture-quality">([\s\S]*?)<\/script>/)?.[1];
assert(preload, 'missing tracker preload');
for (const [i, test] of cases.entries()) {
  const navigator = { deviceMemory: test.memory };
  const matchMedia = () => ({ matches: !!test.coarse });
  const localStorage = { getItem() { if (test.denied) throw Error('denied'); return test.saved ?? null; } };
  const forced = test.forced ?? '';
  Object.defineProperty(globalThis, 'navigator', { value: navigator, configurable: true });
  Object.assign(globalThis, { matchMedia, localStorage, __FORCED_TEXTURE_QUALITY__: forced });
  const { isLite } = await import(`../../src/lite.ts?case=${i}`);
  assert.equal(isLite, test.lite, JSON.stringify(test));

  // A mismatched preload would still download the full Earth on a Lite device.
  const links: string[] = [];
  const document = {
    hidden: false, documentElement: { dataset: { at: 'earth' } }, createElement: () => ({}),
    head: { appendChild(link: { href: string }) { links.push(link.href); } },
  };
  const page = { navigator, matchMedia, localStorage, document, lite: undefined };
  runInNewContext(preload.replaceAll('__OW_TEXTURE_QUALITY__', forced), page);
  assert.equal(page.lite, isLite);
  assert.deepEqual(links.filter(url => url.includes('/textures/earth/color')),
    [isLite ? '/textures/earth/color.lite.webp' : '/textures/earth/color.webp'], JSON.stringify(test));
  links.length = 0;
  document.hidden = true;
  runInNewContext(preload.replaceAll('__OW_TEXTURE_QUALITY__', forced), page);
  assert.deepEqual(links, [], 'hidden tracker should not preload maps');
}
console.log('Tracker preload and texture choices agree for low memory, touch, storage and forced quality.');

// The Moon uses Three's pole UV offsets and triangle fans. Earth has the
// opposite vertical UV direction and keeps both triangles at the poles.
const n = 32, radius = 2;
const reference = new SphereGeometry(radius, n, n);
const moon = globeGeometry('moon', radius, n);
const air = globeGeometry('atmosphere', radius, n);
for (const mesh of [moon, air]) {
  for (const attr of ['position', 'normal']) {
    assert.deepEqual(mesh.getAttribute(attr).array, reference.getAttribute(attr).array);
  }
  assert.deepEqual(mesh.index!.array, reference.index!.array);
}
assert.deepEqual(moon.getAttribute('uv').array, reference.getAttribute('uv').array);
assert(!air.hasAttribute('uv'));
const earth = globeGeometry('earth', radius, n);
const coords = earth.getAttribute('uv'), positions = earth.getAttribute('position');
for (let i = 0; i < coords.count; i++) {
  const u = (i % (n + 1)) / n, v = Math.floor(i / (n + 1)) / n;
  assert.equal(coords.getX(i), u);
  assert.equal(coords.getY(i), v);
  const angle = (u - 0.5) * 2 * Math.PI, ring = Math.sin(v * Math.PI);
  assert.equal(positions.getX(i), Math.fround(radius * Math.cos(angle) * ring));
  assert.equal(positions.getY(i), Math.fround(radius * Math.cos(v * Math.PI)));
  assert.equal(positions.getZ(i), Math.fround(-radius * Math.sin(angle) * ring));
}
assert.deepEqual([...earth.index!.array.slice(0, 6)], [0, n + 1, 1, n + 1, n + 2, 1]);
assert.equal(earth.index!.count, 6 * n * n);

let disposed = 0;
earth.addEventListener('dispose', () => disposed++);
assert.equal(globeGeometry('earth', radius, n, earth), earth);
assert.equal(disposed, 0);
const large = globeGeometry('earth', radius, 512, earth);
assert.equal(disposed, 1);
assert.equal(large.index!.array.at(-2), 513 * 513 - 1, 'no 16-bit index overflow');
assert.equal(globeGeometry('earth', radius, 512, large), large);
assert.equal(globeGeometry('earth', radius, 1e8, large).getAttribute('position').count, 65 * 65);
console.log('Globe geometry preserves UVs, seams and winding, reuses the selected detail and bounds invalid settings.');

// The two radii differ but both globes have exactly the same normals and triangles.
// The CPU data are immutable. GL handles must still be independently disposable.
const moonRadius = MOON_RADIUS_KM / DRAW_SCALE, airRadius = (EARTH_RADIUS_KM + 80) / DRAW_SCALE;
let lunar = globeGeometry('moon', moonRadius, 512);
const atmosphere = new Atmosphere(512, lunar);
for (const segments of [512, 64, 256, 32]) {
  const old = atmosphere.mesh.geometry;
  let releases = 0;
  old.addEventListener('dispose', () => releases++);
  lunar = globeGeometry('moon', moonRadius, segments, lunar);
  atmosphere.setSphereDetail(segments, lunar);
  const shell = atmosphere.mesh.geometry;
  assert.equal(releases, segments === 512 ? 0 : 1);
  const independent = globeGeometry('atmosphere', airRadius, segments);
  const arrays = [lunar, shell].flatMap(g => [g.index!.array, ...Object.values(g.attributes).map(a => a.array)]);
  const bytes = [...new Set(arrays)].reduce((n, a) => n + a.byteLength, 0);
  if (segments === 512) console.log('Moon and atmosphere CPU array bytes at default detail:', bytes);
  assert.deepEqual(shell.getAttribute('position').array, independent.getAttribute('position').array);
  for (const key of ['normal', 'index']) {
    const source = key === 'index' ? lunar.index! : lunar.getAttribute(key);
    const copy = key === 'index' ? shell.index! : shell.getAttribute(key);
    const expected = key === 'index' ? independent.index! : independent.getAttribute(key);
    assert.deepEqual(copy.array, expected.array);
    assert.notEqual(copy, source);
    assert(copy.array === source.array, 'share only the immutable CPU array');
  }
  assert.equal(bytes, (segments + 1) ** 2 * 44 + lunar.index!.array.byteLength);
}

// Hold both rAF and its fallback, so a visibility change can interrupt an
// upload at a known strip, even in a tab that never receives another frame.
const page = Object.assign(new EventTarget(), { hidden: true });
const frames = new Set<() => void>(), timers = new Set<() => void>();
let requests = 0, bitmaps = 0, textures = 0, uploads = 0, mips = 0;
const gl = {
  isContextLost: () => false, pixelStorei() {},
  texSubImage2D() { uploads++; }, generateMipmap() { mips++; },
};
const renderer = {
  getContext: () => gl, capabilities: { maxTextureSize: 4096 },
  initTexture(t: Texture) { textures++; t.addEventListener('dispose', () => textures--); },
  properties: { get: () => ({ __webglTexture: {} }) },
  state: { bindTexture() {}, unbindTexture() {} },
} as unknown as WebGLRenderer;
Object.assign(globalThis, {
  document: page,
  async fetch() { requests++; return { ok: true, blob: async () => new Blob() }; },
  async createImageBitmap() { bitmaps++; return { width: 1024, height: 512, close() { bitmaps--; } }; },
  requestAnimationFrame(fn: () => void) { frames.add(fn); return fn; },
  cancelAnimationFrame(fn: () => void) { frames.delete(fn); },
  setTimeout(fn: () => void) { timers.add(fn); return fn; },
  clearTimeout(fn: () => void) { timers.delete(fn); },
});
const settle = () => new Promise<void>(done => setImmediate(done));
function hide(hidden: boolean) {
  page.hidden = hidden;
  page.dispatchEvent(new Event('visibilitychange'));
}
for (const cancel of [true, false]) {
  const controller = new AbortController();
  const before = requests;
  const job = slowly(renderer, 'fixture', 4096, controller.signal);
  await settle();
  assert.equal(requests, before);
  hide(false);
  await settle();
  assert.deepEqual([requests, bitmaps, textures], [before + 1, 2, 1]);
  hide(true);
  for (const tick of timers) tick();
  await settle();
  assert.deepEqual([uploads, mips, frames.size, timers.size], [0, 0, 0, 0]);
  if (cancel) {
    controller.abort();
    await assert.rejects(job, { name: 'AbortError' });
  } else {
    hide(false);
    await settle();
    assert.deepEqual([uploads, mips, frames.size], [1, 0, 1]);
    for (const frame of frames) frame();
    (await job).dispose();
    assert.deepEqual([uploads, mips], [1, 1]);
  }
  assert.deepEqual([bitmaps, textures, frames.size, timers.size], [0, 0, 0, 0]);
  assert.equal(getEventListeners(page, 'visibilitychange').length, 0);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
}
console.log('Hidden flyby maps wait without timers, resume once and release paused uploads on cancellation.');
