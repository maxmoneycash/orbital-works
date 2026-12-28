/** Planet uploads without a browser. Run with npx tsx scripts/world/maps-check.ts.
 * Use the actual WebGL context-loss extension for the visual check in README. */
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { mock } from 'node:test';
import * as THREE from 'three';
import { Ship } from '../../src/voyage/ship';
import { Lead } from '../../src/world/lead';
import { Out } from '../../src/world/out';
import { Ball } from '../../src/world/ball';
import { slowly } from '../../src/world/maps';

let lost = false, uploads = 0, allocated = 0, disposed = 0, open = 0;
const gl = {
  isContextLost: () => lost,
  pixelStorei() {},
  texSubImage2D() { uploads++; },
  generateMipmap() {},
};
const renderer = {
  capabilities: { maxTextureSize: 4096 },
  getContext: () => gl,
  initTexture(t: THREE.Texture) {
    allocated++;
    t.addEventListener('dispose', () => { disposed++; });
  },
  properties: { get: () => ({ __webglTexture: {} }) },
  state: { bindTexture() {}, unbindTexture() {} },
} as unknown as THREE.WebGLRenderer;

let interrupt: (() => void) | undefined;
let clouds: AbortSignal | undefined;
Object.assign(globalThis, {
  requestAnimationFrame(fn: FrameRequestCallback) {
    return setTimeout(() => {
      const action = interrupt;
      interrupt = undefined;
      action?.();
      fn(0);
    }, 0);
  },
  cancelAnimationFrame: clearTimeout,
  async createImageBitmap() {
    open++;
    let closed = false;
    return { width: 2048, height: 1024, close() { assert(!closed); closed = true; open--; } };
  },
  async fetch(url: string, { signal }: { signal: AbortSignal }) {
    if (url === 'clouds') {
      clouds = signal;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }
    return new Response('map');
  },
});

const request = new AbortController();
interrupt = () => request.abort();
await assert.rejects(slowly(renderer, 'color', 4096, request.signal), { name: 'AbortError' });
assert.equal(uploads, 0);
assert.equal(open, 0);
assert.equal(disposed, allocated);
console.log('ok   aborted upload frees the texture, image and current strip');

interrupt = () => { lost = true; };
await assert.rejects(slowly(renderer, 'color', 4096, new AbortController().signal), /Graphics interrupted/);
assert.equal(uploads, 0);
assert.equal(disposed, allocated);
assert.equal(open, 0);
console.log('ok   no uploads after context loss');

const ball = new Ball({ kind: 'earth', map: 'color', cloud: 'clouds' }, new THREE.Vector3(0, 1, 0), false);
const map = ball.mesh.material.uniforms.tMap, blank = map.value;
await ball.load(renderer);
assert.equal(map.value, blank);
lost = false;
for (let i = 0; i < 3; i++) {
  await ball.load(renderer);
  assert.notEqual(map.value, blank);
  assert.equal(clouds?.aborted, false);
  assert.equal(allocated - disposed, 1);
  ball.drop();
  assert.equal(clouds?.aborted, true);
  assert.equal(map.value, blank);
  assert.equal(disposed, allocated);
  assert.equal(open, 0);
}
ball.dispose();
assert.equal(uploads, 6);
console.log('ok   a stalled cloud layer cannot block the planet or survive leaving');

// A cached Earth can still be missing clouds, and the Moon ahead can have
// no map at all. Recover both on the same leg, including a late failure.
const page = Object.assign(new EventTarget(), { hidden: false });
const requests: string[] = [];
const night = Promise.withResolvers<Response>();
let offline = true;
Object.assign(globalThis, {
  document: page, innerWidth: 390, innerHeight: 844,
  addEventListener: page.addEventListener.bind(page),
  removeEventListener: page.removeEventListener.bind(page),
  requestAnimationFrame: (fn: FrameRequestCallback) => queueMicrotask(() => fn(0)),
  async fetch(url: string) {
    requests.push(url);
    if (offline) {
      if (url.endsWith('/night.lite.webp')) return night.promise;
      if (url.endsWith('/clouds.lite.webp') || url.includes('/moon/')) throw Error('offline');
    }
    return new Response('map');
  },
});
const turn = () => new Promise<void>(done => setImmediate(done));
const online = () => page.dispatchEvent(new Event('online'));
const lead = { group: new THREE.Group(), ready: Promise.resolve(), in() {}, update() {} } as unknown as Lead;
const warn = mock.method(console, 'warn', () => {});
try {
  const out = new Out(renderer, Promise.resolve(new THREE.Texture()), lead, new THREE.Quaternion(), true, false,
    { onPass() {}, onMove() {} });
  out['draw'] = () => {};
  await out.ready;
  out.enter();
  await turn();
  const earth = out['balls'].get('earth')!.mesh.material.uniforms;
  const moon = out['balls'].get('moon')!.mesh.material.uniforms;
  const color = earth.tMap.value;
  assert.notEqual(color, blank);
  assert.equal(earth.tCloud.value, blank);
  assert.equal(moon.tMap.value, blank);
  requests.length = 0;
  for (let i = 0; i < 20; i++) out.frame(0.05);
  await turn();
  assert.deepEqual(requests, [], 'no per-frame retries');
  offline = false;
  page.hidden = true;
  online(); online();
  out.frame(0.05);
  await turn();
  assert.deepEqual(requests, [], 'defer recovery in a hidden tab');
  page.hidden = false;
  out.frame(0.05);
  await turn();
  assert.equal(earth.tMap.value, color, 'keep the working base texture');
  assert.notEqual(earth.tCloud.value, blank, 'recover a failed optional layer');
  assert.notEqual(moon.tMap.value, blank, 'recover the next planet before passing it');
  assert.deepEqual(requests.sort(), ['/textures/earth/clouds.lite.webp', '/textures/moon/color.lite.webp']);
  night.reject(Error('previous network'));
  await turn();
  assert.notEqual(earth.tNight.value, blank, 'recover an earlier request that failed after reconnect');
  assert.equal(requests.length, 3);
  online();
  out.frame(0.05);
  await turn();
  assert.equal(requests.length, 3, 'no reload of healthy maps');
  out.leave();
  assert.equal(getEventListeners(page, 'online').length, 0);
  assert.equal(disposed, allocated);
  assert.equal(open, 0);
} finally { warn.mock.restore(); }
console.log('ok   reconnect recovers missing planets and layers only during an active, visible flight');

// The same ship flies past the planets and the photographs. A failed
// model download must not leave both scenes without it until a reload.
Object.assign(page, { createElement: () => ({ getContext: () => ({
  createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
}) }) });
const stalled = Promise.withResolvers<void>();
let attempts = 0;
const model = mock.method(Ship.prototype, 'load', async function (this: Ship) {
  attempts++;
  if (attempts <= 2) throw Error('offline');
  if (attempts === 3) await stalled.promise;
  this.ready = true;
});
const warning = mock.method(console, 'warn', () => {});
try {
  const shared = new Lead(renderer), cam = new THREE.PerspectiveCamera();
  await shared.ready;
  const frames = async () => {
    for (let i = 0; i < 10; i++) { shared.draw(cam); await turn(); }
  };
  await frames();
  online(); online();
  await turn();
  assert.equal(attempts, 1, 'no ship retries offscreen');
  page.hidden = true;
  await frames();
  assert.equal(attempts, 1, 'no ship retries while hidden');
  page.hidden = false;
  await frames();
  assert.equal(attempts, 2, 'one new ship load for a visible reconnect, even if it fails');
  online();
  await frames();
  assert.equal(attempts, 3);
  online();
  await frames();
  assert.equal(attempts, 3, 'never start overlapping model decodes');
  stalled.reject(Error('previous network'));
  await turn();
  assert.equal(attempts, 3, 'wait for a visible frame after a late failure');
  await frames();
  assert.equal(shared.ship.ready, true);
  assert.equal(attempts, 4);
  online();
  await frames();
  assert.equal(attempts, 4, 'keep the working model');
  assert.equal(getEventListeners(page, 'online').length, 0);
} finally { model.mock.restore(); warning.mock.restore(); }
console.log('ok   the shared Starship model retries only when the flight is visible after reconnect');
console.log('all good');
