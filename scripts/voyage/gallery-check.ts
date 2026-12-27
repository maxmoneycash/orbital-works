/** npx tsx scripts/voyage/gallery-check.ts
 * Real gallery and texture ownership, synthetic image delivery and time. */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import * as THREE from 'three';
import { Line } from '../../src/world/line';
import type { Lead } from '../../src/world/lead';
import { LINE } from '../../src/world/stops';

const textures = new Set<THREE.Texture>();
let uploads = 0, bitmaps = 0, treeRequests = 0;
let missing = false, readback = true;
let fault: 'before' | 'after' | 'depth' | null = null;
let teardown: (() => void) | null = null, held: Promise<void> | null = null;
const events = new EventTarget();
const renderer = {
  getContext: () => ({ isContextLost: () => false }),
  initTexture(t: THREE.Texture) {
    uploads++;
    textures.add(t);
    t.addEventListener('dispose', () => assert(textures.delete(t)));
    if (fault === 'before' || (fault === 'depth' && !t.generateMipmaps)) throw Error('upload failed');
    if (teardown) { teardown(); return; }
    t.onUpdate();
    if (fault === 'after') throw Error('renderer failed after upload');
  },
  setRenderTarget() {}, clear() {}, render() {},
} as unknown as THREE.WebGLRenderer;
const lead = {
  group: new THREE.Group(), ship: { dot: new THREE.Texture() }, draw() {},
} as unknown as Lead;
Object.assign(globalThis, {
  innerWidth: 390, innerHeight: 844,
  addEventListener: events.addEventListener.bind(events),
  Image: class {
    src = '';
    removeAttribute() {}
    async decode() {
      if (!this.src.includes('/tree/')) return;
      treeRequests++;
      if (missing) throw Error('offline');
    }
  },
  createImageBitmap: async () => {
    bitmaps++;
    if (held) await held;
    return { width: 48, height: 32, close() { bitmaps--; } };
  },
  fetch: async () => ({ ok: true, json: async () => ({ aspect: 1.5, ground: { lo: 0, hi: 1 } }) }),
  document: { hidden: false, createElement: () => ({ getContext: () => !readback ? null : ({
    drawImage() {},
    getImageData: () => ({ data: new Uint8ClampedArray(48 * 32 * 4) }),
  }) }) },
});

let front: string | null = null, near = 'tree';
const selected = () => front ?? near;
const previews = LINE.length * 2; // one thumbnail and depth map per picture
mock.timers.enable({ apis: ['setTimeout'] });
try {
  const gallery = new Line(renderer, Promise.resolve(new THREE.Texture()), true, true, {
    onMove() {},
    onNear(id) { if (id) near = id; front = id; },
  }, lead);
  await gallery.ready;
  await turn();
  assert.equal(textures.size, previews);
  gallery.enter('tree');
  gallery.frame(0.1);
  await turn();
  assert.equal(front, 'tree');
  assert.equal(textures.size, previews + 1);
  gallery.leave();
  near = 'abell'; // a direct switch inside the photograph
  assert.equal(selected(), 'abell', 'highlight and autopilot title follow the current destination');
  mock.timers.tick(120_000);
  assert.equal(textures.size, previews, 'no reload while inside a picture');
  console.log('ok   direct handoff to the final stop clears the old gallery selection');

  async function home() {
    const back = gallery.back();
    gallery.frame(0.1);
    await back;
    gallery.leave();
  }
  gallery.enter('abell');
  const exit = gallery.outOf('abell');
  gallery.frame(0.1);
  await exit;
  await turn();
  await home();
  const before = uploads;
  mock.timers.tick(59_999);
  gallery.restorePictures(); // approach begins before the gallery itself is shown
  mock.timers.tick(60_000);
  await turn();
  assert.equal(textures.size, previews);
  assert.equal(uploads, before, 'a quick return keeps all base uploads');

  gallery.enter('space');
  const next = gallery.go('abell');
  gallery.frame(0.1);
  await next;
  await home();
  mock.timers.tick(60_000);
  assert.equal(textures.size, 0, 'release idle gallery after returning to Earth');
  gallery.restorePictures();
  await gallery.ready;
  await turn();
  assert.equal(textures.size, previews, 'preload on the next visit');
  gallery.releasePictures();
  assert.equal(textures.size, 0);
  assert.equal(bitmaps, 0);
  console.log('ok   gallery textures survive quick returns, release on Earth and reload on demand');

  // Offline on the selected card. The rest can still display even if a
  // browser denies the auxiliary 2D canvas used only for reflections.
  readback = false;
  missing = true;
  treeRequests = 0;
  const warn = mock.method(console, 'warn', () => {});
  gallery.restorePictures();
  gallery.enter('tree');
  gallery.frame(0.1);
  await turn();
  for (const delay of [500, 1000]) {
    mock.timers.tick(delay);
    await turn();
  }
  warn.mock.restore();
  const tree = gallery['cards'].find(c => c.id === 'tree')!;
  assert.equal(tree.mesh.visible, false);
  assert.equal(tree.fine, 'missed');
  assert.equal(treeRequests, 6);
  assert.equal(textures.size, previews - 2, 'all other cards and depth maps still upload');
  assert.equal(bitmaps, 0);

  missing = false;
  Object.assign(document, { hidden: true });
  events.dispatchEvent(new Event('online'));
  gallery.frame(0.1);
  await turn();
  assert.equal(treeRequests, 6, 'a reconnect cannot start downloads while hidden');
  Object.assign(document, { hidden: false });
  gallery.frame(0.1);
  await turn();
  assert.equal(tree.mesh.visible, true);
  assert.equal(tree.tint, null);
  assert.equal(tree.fine, 'in');
  assert.equal(treeRequests, 9, 'only the missing preview, depth and full picture');
  assert.equal(textures.size, previews + 1);
  const recovered = uploads;
  events.dispatchEvent(new Event('online'));
  gallery.frame(0.1);
  await turn();
  assert.equal(uploads, recovered, 'healthy gallery images are kept');
  gallery.releasePictures();
  assert.equal(textures.size, 0);
  assert.equal(bitmaps, 0);
  console.log('ok   selected picture recovers on reconnect without a 2D canvas');

  const uploadWarnings = mock.method(console, 'warn', () => {});
  for (const when of ['before', 'after', 'depth'] as const) {
    const n = uploads;
    fault = when;
    gallery.restorePictures();
    await turn();
    assert(uploads > n);
    assert.equal(textures.size, when === 'depth' ? LINE.length + 1 : 0);
    assert.equal(bitmaps, 0, 'close even if the renderer throws ' + when);
    assert.equal(tree.mesh.visible, when === 'depth', 'show only committed textures');
    assert.equal(tree.mesh.material.uniforms.uRows.value, 2, 'flat until a depth map is available');
    gallery.releasePictures();
  }
  fault = null;
  uploadWarnings.mock.restore();
  console.log('ok   failed gallery uploads close bitmaps and preserve valid framing');

  // Teardown during initTexture, then stale decoders arriving after a
  // replacement scene has already claimed the same cards.
  teardown = () => gallery.releasePictures();
  gallery.restorePictures();
  await turn();
  assert.equal(bitmaps, 0);
  assert.equal(textures.size, 0);
  assert.equal(tree.mesh.visible, false);
  teardown = null;
  let resume!: () => void;
  held = new Promise<void>(done => { resume = done; });
  gallery.restorePictures();
  await turn();
  assert(bitmaps > 0);
  gallery.releasePictures();
  held = null;
  gallery.restorePictures();
  await turn();
  const restored = uploads;
  resume();
  await turn();
  assert.equal(bitmaps, 0);
  assert.equal(uploads, restored, 'old images cannot reach the new scene');
  assert.equal(textures.size, previews + 1);
  assert.equal(tree.fine, 'in');
  gallery.releasePictures();
  assert.equal(textures.size, 0);
  console.log('ok   cancellation during upload and late decodes after teardown');
} finally {
  mock.timers.reset();
}
