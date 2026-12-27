/** npx tsx scripts/voyage/retry-check.ts
 * Synthetic image delivery, connectivity and foreground time. No network. */
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import * as THREE from 'three';
import { Ground } from '../../src/voyage/ground';
import type { PlaceData } from '../../src/voyage/load';

const page = new EventTarget(), state = { hidden: false }, network = { onLine: true };
const requests: { file: string; attempt: number; frame: number }[] = [];
let frame = 0, peak = 0, concurrent = 0, active = 0;
let fail: (file: string) => boolean = () => false;
class Picture {
  src = '';
  async decode() {
    const u = new URL(this.src, 'https://x.test');
    assert(u.searchParams.has('v'));
    const file = u.pathname.split('/test/')[1];
    const attempt = Number(u.searchParams.get('try'));
    requests.push({ file, attempt, frame });
    peak = Math.max(peak, ++concurrent);
    await Promise.resolve();
    concurrent--;
    if (fail(file)) throw Error('missing');
  }
}
Object.defineProperty(globalThis, 'navigator', { value: network, configurable: true });
Object.assign(globalThis, {
  document: state,
  addEventListener: page.addEventListener.bind(page),
  Image: Picture,
  createImageBitmap: async (picture: Picture) => {
    active++;
    return { width: 1024, height: 1024, sharp: picture.src.includes('/hd/'), close() { active--; } };
  },
});
function scene(cols: number, upload: (t: THREE.Texture) => void = t => t.onUpdate()) {
  frame = peak = 0;
  requests.length = 0;
  const nx = cols * 2, n = (nx + 1) * 3;
  const data = {
    id: 'test', aspect: 1, grid: [cols, 1], picture: new THREE.Texture(),
    relief: { nx, ny: 2, edge: new Float32Array(n).fill(1), deep: new Float32Array(n) },
  } as PlaceData;
  const ground = new Ground(data, {}, true);
  const renderer = { initTexture: upload } as THREE.WebGLRenderer;
  const camera = new THREE.PerspectiveCamera();
  async function draw(count: number, seen = true, d = 0.25) {
    for (let i = 0; i < count; i++) {
      frame++;
      ground.update(1 / 60, renderer, camera, 252, null, q => ({ seen, d: d + q.r * 0.8 }));
      await turn();
    }
  }
  function leave() {
    ground.dispose();
    data.picture.dispose();
    assert.equal(active, 0);
    assert(peak <= 6, 'six decoders at most, including close-ups');
  }
  return { ground, draw, leave };
}

// Permanently missing foreground files must not monopolize either the
// request slots or the phone's 12-square detail budget.
const broken = scene(16);
fail = file => /^hd\/[0-5]_/.test(file);
await broken.draw(60 * 60);
for (let i = 0; i < 6; i++) {
  const attempts = requests.filter(q => q.file === 'hd/' + i + '_0.webp');
  assert.deepEqual(attempts.map(q => q.attempt), [0, 1, 2]);
  assert(attempts[1].frame - attempts[0].frame >= 60);
  assert(attempts[2].frame - attempts[1].frame >= 240);
}
const retries = requests.filter(q => q.attempt);
for (const q of retries) assert(retries.filter(t => t.frame === q.frame).length <= 2);
assert(requests.some(q => q.file === 'hd/6_0.webp' && q.frame < 60));
assert(broken.ground.pieces.slice(0, 6).every(q => q.half && !q.full));
assert(broken.ground.pieces.slice(6).every(q => q.full));
assert(broken.ground.settled);
fail = () => false;
page.dispatchEvent(new Event('online'));
await broken.draw(60);
assert(broken.ground.pieces.slice(0, 6).every(q => q.full), 'reconnect clears exhausted budgets');
broken.leave();
console.log('ok   missing HD tiles back off and yield slots and sharpness to healthy tiles');

const offline = scene(6);
network.onLine = false;
fail = file => file !== 'md/0_0.webp';
offline.ground.bring('star', 0.5, 0.5, 0.1);
await offline.draw(600);
assert.equal(requests.length, 7);
assert(requests.every(q => !q.attempt && !q.file.startsWith('hd/')));
assert(offline.ground.pieces[0].half, 'use a cached preview offline');
state.hidden = true;
network.onLine = true;
fail = () => false;
page.dispatchEvent(new Event('online'));
await offline.draw(60);
assert.equal(requests.length, 7, 'no new requests while hidden');
state.hidden = false;
await offline.draw(60);
assert(offline.ground.pieces.every(q => q.full), 'recover previews and close-ups');
offline.leave();
console.log('ok   offline previews, no hidden retries, visible recovery including close-ups');

const moving = scene(1);
fail = file => file.startsWith('hd/');
await moving.draw(1);
await moving.draw(600, false);
assert.equal(requests.length, 1, 'no retries after leaving the field of view');
fail = () => false;
await moving.draw(12);
assert(moving.ground.pieces[0].full);
moving.leave();
console.log('ok   retries follow the camera');

// A successful decode does not imply that a renderer accepted the image.
// Exhaust the same budget as a failed fetch and keep the preview intact.
let faults = 0, discarded = 0;
const denied = scene(1, t => {
  if (!t.image.sharp) { t.onUpdate(); return; }
  t.addEventListener('dispose', () => discarded++);
  if (++faults === 2) t.onUpdate();
  throw Error('GPU refused the full texture');
});
await denied.draw(1200);
assert.equal(faults, 3);
assert.equal(discarded, 3);
assert.equal(active, 0);
assert(denied.ground.pieces[0].half && !denied.ground.pieces[0].full);
assert(denied.ground.settled);
denied.leave();
console.log('ok   rejected uploads are released, bounded and fall back to medium detail');
