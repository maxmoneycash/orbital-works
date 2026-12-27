/** Planet uploads without a browser. Run with npx tsx scripts/world/maps-check.ts.
 * Use the actual WebGL context-loss extension for the visual check in README. */
import assert from 'node:assert/strict';
import * as THREE from 'three';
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
console.log('all good');
