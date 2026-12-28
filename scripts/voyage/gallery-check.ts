/** npx tsx scripts/voyage/gallery-check.ts
 * Real gallery and texture ownership, synthetic image delivery and time. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as THREE from 'three';
import { HeldControls, IdleTimer, Keys, drag, gamepadReader, thumb } from '../../src/voyage/hands';
import { Line } from '../../src/world/line';
import type { Lead } from '../../src/world/lead';
import { LINE } from '../../src/world/stops';

// Run the picture's own input and address handlers, without a DOM or GPU.
const viewer = readFileSync('src/ui/VoyageView.svelte', 'utf8');
const part = (from: string, to: string) => viewer.slice(viewer.indexOf(from), viewer.indexOf(to, viewer.indexOf(from)));
const exercise = (code: string, fixture: object) => runInNewContext(transformSync(code, { loader: 'ts', target: 'es2022' }).code, fixture);
for (const end of ['pointercancel', 'lostpointercapture', 'pointerup', 'resize']) {
  const engine = { stage: 'fly', take(temporary: boolean) { assert(temporary); } };
  const flight = exercise([
    part('function take(', 'function give('),
    part('const input = new HeldControls()', '/** Pulled back'),
    '({ down, move, up, releasePointers, input, frame() { hands(engine, 1 / 60); return engine.steer; } })',
  ].join('\n'), {
    engine, auto: true, open: true, sheet: false, still: false, stage: 'fly', stick: null, boosting: false,
    HeldControls, Keys, drag, gamepadReader, thumb, idle: new IdleTimer(), navigator: {}, document: { hasFocus: () => false },
    stir() {}, put() {}, cross: null, worldStore: { rest() {} },
  });
  const press = { pointerType: 'mouse', pointerId: 5, button: 0, clientX: 240, clientY: 90, currentTarget: { setPointerCapture() {} } };
  flight.down(press);
  assert.equal(flight.frame().to.x, 240);
  assert(flight.frame().boost);
  flight.up({ ...press, pointerId: 6, type: 'pointercancel' });
  assert.equal(flight.frame().to.y, 90, 'another pointer must not cancel mouse steering');
  flight.input.press({ code: 'Space', repeat: false });
  if (end === 'resize') {
    flight.releasePointers();
    for (const clientX of [170, 200]) flight.move({ ...press, clientX, buttons: 1 });
  } else flight.up({ ...press, type: end });
  flight.up({ ...press, type: 'lostpointercapture' });
  assert(flight.frame().boost, 'Space still owns thrust');
  flight.input.keys.clear();
  const next = flight.frame();
  assert(!next.boost);
  assert.equal(!!next.to, end === 'pointerup', end + ' must leave only deliberate mouse aim');
}
console.log('ok   interrupted mouse takeover releases aim without dropping independent controls');

{
  const location = new URL('https://example.test/sky/orion');
  const worldStore = { scene: 'place', shown: { place: true }, going: false, riding: false, ride() {} };
  const engine = {
    stage: 'explore', waiting: 0, readout: { travelling: false }, fly() {},
    view: { at: [0.2, 0.3, 0.1], az: 0.5, el: 0.2, d: 1, on: null },
  };
  const page = exercise([
    part('worldStore.place = {', '// ── By herself'),
    part('function give(', 'function togglePilot('),
    part('/** The address is the view', '$effect('),
    part('function fly()', '/** A star'),
    '({ remember, give, fly, visibilityChanged, pictureSearch, viewFrom, place: worldStore.place })',
  ].join('\n'), {
    engine, location, URLSearchParams, worldStore, performance: { now: () => 2100 }, document: { hidden: true },
    history: { replaceState(_state: unknown, _title: string, url: string) { location.href = new URL(url, location).href; } },
    stage: 'explore', mode: 'orion', place: { id: 'orion' }, home: '/sky', chosen: {}, people: false, open: true,
    auto: false, failed: false, won: null, stir() {}, line() {}, tried() {}, releaseControls() {},
  });
  page.remember(engine, 2000);
  engine.view.d = 0.41;
  page.remember(engine, 2050);
  assert.equal(location.searchParams.get('r'), '1', 'ordinary frames are throttled');
  page.fly();
  assert.equal(location.searchParams.get('r'), '0.41', 'Fly keeps the final zoom');
  engine.view.az = 0.67;
  page.give();
  assert.equal(location.searchParams.get('az'), '0.67', 'Autopilot keeps the final drag');
  engine.view.at[0] = 0.55;
  page.place.remember();
  assert.equal(location.searchParams.get('at'), '0.55,0.3,0.1', 'Back out keeps the final pan');
  engine.view.el = -0.35;
  page.visibilityChanged();
  const restored = page.viewFrom(page.pictureSearch('orion'));
  assert.equal(restored.el, -0.35, 'a phone can discard the tab before the next frame');
  assert.equal(page.pictureSearch('tree'), null, 'a preloaded picture cannot inherit a camera');
  const saved = location.href;
  engine.view.d = 1;
  engine.readout.travelling = true;
  page.place.remember();
  engine.readout.travelling = false;
  worldStore.riding = true;
  page.place.remember();
  worldStore.riding = false;
  worldStore.going = true;
  page.remember(engine, 4000);
  worldStore.going = false;
  worldStore.scene = 'line';
  page.remember(engine, 6000);
  assert.equal(location.href, saved, 'a departing canvas cannot publish a new view');
  worldStore.scene = 'place';
  location.pathname = '/found/orion';
  page.remember(engine, 8000);
  assert.equal(location.pathname, '/found/orion', 'a late frame cannot overwrite a different visit');
  location.search = '?lap=other';
  assert.equal(page.pictureSearch('orion'), null, 'a lap from a different collection is ignored');
}
console.log('ok   save the last settled camera on departure without overwriting the new address');

const textures = new Set<THREE.Texture>();
let uploads = 0, bitmaps = 0, treeRequests = 0;
let missing = false, readback = true;
let partial = false, metadata = 0, oldRequests = 0;
const pendingMeta = Promise.withResolvers<Response>();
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
      if (missing || (partial && this.src.includes('/relief.webp'))) throw Error('offline');
    }
  },
  createImageBitmap: async () => {
    bitmaps++;
    if (held) await held;
    return { width: 48, height: 32, close() { bitmaps--; } };
  },
  fetch: async (url: string) => {
    metadata++;
    if (partial && url.includes('/orion/')) {
      if (++oldRequests === 3) return pendingMeta.promise;
      throw Error('offline');
    }
    return { ok: true, json: async () => ({ aspect: 1.5, ground: { lo: 0, hi: 1 } }) };
  },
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
  // Both cards are cached. Only Orion lacks its metadata, while Tree
  // already has its framing and lacks just the relief image.
  partial = true;
  gallery.restorePictures();
  await turn();
  for (const delay of [500, 1000]) {
    mock.timers.tick(delay);
    await turn();
  }
  const orion = gallery['cards'].find(c => c.id === 'orion')!;
  const rows = () => [tree, orion].map(c => c.mesh.material.uniforms.uRows.value);
  assert.deepEqual(rows(), [2, 2]);
  assert(tree.mesh.visible && orion.mesh.visible);
  const flat = uploads, reads = metadata;
  partial = false;
  gallery.frame(0.1);
  await turn();
  assert.equal(uploads, flat, 'no depth retries per frame');
  events.dispatchEvent(new Event('online'));
  gallery.frame(0.1);
  await turn();
  assert.deepEqual(rows(), [32, 2], 'wait for an existing request without duplicating it');
  pendingMeta.reject(Error('previous network'));
  await turn();
  assert.equal(metadata, reads, 'defer even late failures until the next visible frame');
  gallery.frame(0.1);
  await turn();
  assert.deepEqual(rows(), [32, 32], 'cached cards regain depth after a late offline error');
  assert.equal(uploads, flat + 2, 'only the two missing relief textures');
  assert.equal(metadata, reads + 1, 'keep any existing metadata');
  gallery.releasePictures();
  assert.equal(textures.size, 0);
  assert.equal(bitmaps, 0);
  console.log('ok   partial offline cards recover metadata and depth without reloading photographs');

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
