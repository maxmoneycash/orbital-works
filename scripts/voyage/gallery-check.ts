/** npx tsx scripts/voyage/gallery-check.ts
 * Real gallery and texture ownership, synthetic image delivery and time. */
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { mock } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as THREE from 'three';
import { Voyage } from '../../src/voyage/engine';
import { PLACES } from '../../src/voyage/places';
import { FOUND } from '../../src/voyage/found';
import { HeldControls, IdleTimer, Keys, drag, gamepadReader, thumb } from '../../src/voyage/hands';
import { Line } from '../../src/world/line';
import type { Lead } from '../../src/world/lead';
import { FOUND_IN, LINE, spotOf } from '../../src/world/stops';
import { Ways, type SceneId } from '../../src/world/ways';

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
    stage: 'explore', waiting: 0, chosen: {}, readout: { travelling: false }, fly() {},
    view: { at: [0.2, 0.3, 0.1], az: 0.5, el: 0.2, d: 1, on: null },
    get recoveryView() { return this.view; },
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
  for (const at of [',0,1', '1,,0', '1,2,', ',,', '0,%20,0']) {
    assert.equal(page.viewFrom('?at=' + at), null, 'incomplete coordinates use the regular entrance');
  }
  for (const r of ['', '%20']) assert.equal(page.viewFrom('?at=0,0,0&r=' + r).d, 1, 'blank zoom uses the default');
  assert.equal(page.viewFrom('?at=0,0,0&r=0.002').d, 0.004, 'a real zoom remains bounded');
  assert.equal(page.pictureSearch('tree'), null, 'a preloaded picture cannot inherit a camera');
  const saved = location.href;
  engine.view.d = 1;
  engine.readout.travelling = true;
  page.remember(engine, 3800);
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

{
  // Choose a close-up from far enough away to hide its caption. Browser
  // Back can run before the first camera frame, bypassing place.remember.
  const location = new URL('https://example.test/sky/orion?at=0,0,0&r=3.3&on=trapezium');
  const v: Voyage = Object.assign(Object.create(Voyage.prototype), {
    stage: 'explore', data: {}, ringK: 1, cam: new THREE.PerspectiveCamera(),
    anchor: new THREE.Vector3(), pos: new THREE.Vector3(), readout: { travelling: false },
    now: { d: 3.3, az: 0, el: 0 }, want: { d: 3.3, az: 0, el: 0 },
  });
  const page = exercise([
    part('/** The address is the view', '$effect('),
    part('v.onLap =', 'v.onThrough ='),
    '({ remember, viewFrom })',
  ].join('\n'), {
    v, location, URLSearchParams, performance, chosen: null, pay: 0,
    worldStore: { scene: 'place', shown: { place: true } }, place: { id: 'orion' }, home: '/sky',
    history: { replaceState(_state: unknown, _title: string, url: string) { location.href = new URL(url, location).href; } },
  });
  for (const [n, id] of ['m43', 'filament'].entries()) {
    v.travel({ kind: 'find', id, n, p: new THREE.Vector3(n / 2, 0.1, -0.15), from: 0.08,
      u: 0.5, v: 0.4, deep: 0.15, color: [1, 1, 1] });
    assert.equal(v.view.d, 3.3);
    const expected = v.recoveryView;
    assert.equal(expected.d, 0.08);
    assert.deepEqual(structuredClone(page.viewFrom(location.search)), expected, 'Back, Forward and reload use the selected destination');
    v.readout.travelling = true;
    page.remember(v, performance.now() + 2000);
    assert.deepEqual(structuredClone(page.viewFrom(location.search)), expected, 'never record an intermediate frame');
  }
}
console.log('ok   changing finds twice before arrival saves the last destination immediately');

// A double tap, or impatient presses of Next, must not keep a caption
// from arriving. Advance the real camera on a clock without drawing.
{
  const pictures = [...PLACES, ...FOUND];
  let stalled = 0;
  for (const place of pictures) {
    const finds = place.finds.map(({ id, x, y }, n) => ({
      kind: 'find', id, n, p: new THREE.Vector3(x, y, -0.15), from: 0.1,
    }));
    const v: Voyage = Object.assign(Object.create(Voyage.prototype), {
      place, finds, data: { close: [] }, stage: 'explore', cam: new THREE.PerspectiveCamera(),
      anchor: finds[0].p.clone(), pos: new THREE.Vector3(), ringK: 1, push: 0, attend() {},
      now: { d: 0.1, az: 0, el: 0 }, want: { d: 0.1, az: 0, el: 0 },
      found: new Set([finds[0].id]), chosen: finds[0],
    });
    let frame = 0, lastInput = 0;
    const page = exercise([
      part('v.onLap =', 'v.onThrough ='),
      part('function go(id:', 'function fly()'),
      '({ go, onward, caption() { return chosen?.id } })',
    ].join('\n'), {
      v, engine: v, stage: 'explore', chosen: finds[0], nextFind: finds[1],
      won: null, held: false, p: place, reached() {}, remember() {}, stir() { lastInput = frame; },
    });
    page.onward();
    const frames = Math.ceil(v['trip']!.T * 60) + 1;
    while (frame < frames && v['trip']) {
      if (frame % 30 === 0) page.onward();
      if (frame === 15) page.go(finds[1].id);
      frame++;
      v['circle'](1 / 60);
    }
    if (page.caption() !== finds[1].id) stalled++;
    else assert.equal(lastInput, frame, 'the reading interval begins when the caption arrives');
    page.go(finds[0].id);
    page.go(finds[2].id);
    assert.equal(v.chosen?.id, finds[2].id, 'a different selection can still interrupt');
  }
  assert.equal(stalled, 0, 'Next delayed the caption beyond one trip in ' + stalled + '/' + pictures.length + ' pictures');
}
console.log('ok   repeated Next and dot presses preserve the original camera arrival');

{
  for (const auto of [false, true]) for (const hinted of [false, true]) for (const touch of [false, true]) {
    let over = true, checks = 0;
    const controls = exercise([
      part('let quiet =', 'const HINTED'),
      'now => {', part('remember(v, now);', 'soundStore.voyage(v.thrust)'), 'return quiet; }',
    ].join('\n'), {
      $state: (x: boolean) => x, sheet: false, auto, hinted, touch, stage: auto ? 'fly' : 'explore',
      v: {}, remember() {}, root: { querySelector(selector: string) {
        checks++;
        const state = over ? (touch ? ':active' : ':hover') : (touch ? ':hover' : '');
        return state && selector.includes(state) ? {} : null;
      } },
    });
    for (let i = 0; i < 180; i++) assert.equal(controls(i * 16), false);
    assert.equal(checks, 0, 'no DOM work on ordinary frames');
    assert.equal(controls(17_000), false, 'keep a targeted button visible');
    over = false;
    assert(controls(34_000), 'leaving the control restores the idle view, even with sticky touch hover');
  }
}
console.log('ok   paused on a viewer control, then left the picture unobstructed');

const textures = new Set<THREE.Texture>();
const files: string[] = [];
const stalled = new Map<string, Promise<void>>();
const cancelled: string[] = [];
const meta = (path: string) => JSON.parse(readFileSync('public' + path, 'utf8'));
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
  setRenderTarget() {}, clear() {},
  render(scene: THREE.Scene) {
    for (const mesh of scene.children) {
      if (!(mesh instanceof THREE.Mesh) || !mesh.visible) continue;
      const light = mesh.material.uniforms.uLit;
      if (light) assert.equal(mesh.material.visible, light.value > 0, 'draw every lit preview and no unlit ones');
    }
  },
} as unknown as THREE.WebGLRenderer;
const lead = {
  group: new THREE.Group(), ship: { dot: new THREE.Texture() }, draw() {},
} as unknown as Lead;
Object.assign(globalThis, {
  innerWidth: 390, innerHeight: 844,
  addEventListener: events.addEventListener.bind(events),
  Image: class {
    src = '';
    removeAttribute() { cancelled.push(this.src.split('?')[0]); }
    async decode() {
      const path = this.src.split('?')[0];
      files.push(path);
      if (stalled.has(path)) await stalled.get(path);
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
    const path = url.split('?')[0];
    files.push(path);
    metadata++;
    if (partial && url.includes('/orion/')) {
      if (++oldRequests === 3) return pendingMeta.promise;
      throw Error('offline');
    }
    return { ok: true, json: async () => meta(path) };
  },
  document: { hidden: false, createElement: () => ({ getContext: () => !readback ? null : ({
    drawImage() {},
    getImageData: () => ({ data: new Uint8ClampedArray(48 * 32 * 4) }),
  }) }) },
});

let front: string | null = null, near = 'tree';
const selected = () => front ?? near;
const previewFiles = (ids: string[]) => ids.flatMap(id => {
  const root = '/voyage/' + id + '/';
  return [root + 'card.webp', root + 'place.json', ...(meta(root + 'place.json').ground ? [root + 'relief.webp'] : [])];
});
const all = previewFiles(LINE.map(p => p.id)), found = previewFiles(FOUND_IN).sort();
const previews = all.length - LINE.length;
mock.timers.enable({ apis: ['setTimeout'] });
try {
  const line = new Line(renderer, Promise.resolve(new THREE.Texture()), true, true, {
    onMove() {}, onNear() {},
  }, lead, undefined, 'orion', true);
  await line.ready;
  await turn();
  const bytes = files.reduce((n, path) => n + statSync('public' + path).size, 0);
  console.log('Found initial previews:', files.length, 'files,', textures.size, 'textures,', bytes, 'bytes');
  assert.deepEqual(files.slice().sort(), found, 'Found requests only its own stops');
  assert.equal(textures.size, found.length - FOUND_IN.length);
  assert(line.people);
  const framing = () => [[390, 844], [1440, 900]].flatMap(([w, h]) => {
    line.size(w, h);
    return LINE.map((_, i) => line['poseAt'](i).p);
  });
  const cold = framing();
  line.enter('orion');
  assert.equal(line.next(1), 'carina');
  line.leave();
  await turn();
  files.length = 0;
  line.people = false; // autopilot switches back to the full set directly
  await turn();
  assert.equal(textures.size, previews);
  line.people = true;
  line.people = false;
  await turn();
  assert.deepEqual(files.slice().sort(), all.filter(f => !found.includes(f)).sort(), 'expand once');
  assert.deepEqual(cold, framing(), 'same camera path past omitted stops');
  line.releasePictures();
  files.length = 0;
  line.restorePictures('abell', true);
  await line.ready;
  await turn();
  assert.equal(files[0], '/voyage/abell/card.webp');
  assert.deepEqual(files.slice().sort(), found);
  line.releasePictures();
  assert.equal(textures.size, 0);
  console.log('ok   Found requests only its six pictures, shares them with Sky and restores the requested one first');

  const delay = Promise.withResolvers<void>();
  stalled.set('/voyage/tree/card.webp', delay.promise);
  line.restorePictures('tree', false);
  let firstReady = false, nextReady = false;
  void line.ready.then(() => { firstReady = true; });
  await turn();
  assert(!firstReady);
  line.restorePictures('orion', true);
  void line.ready.then(() => { nextReady = true; });
  await turn();
  assert(nextReady, 'change gallery without waiting for an excluded thumbnail or a timeout');
  stalled.clear();
  delay.resolve();
  await turn();
  line.releasePictures();
  assert.equal(textures.size, 0);
  console.log('ok   a stalled preview cannot hold up a later choice');

  // Back out of a direct visit, then return to Command while the matching
  // thumbnail is stuck. Drive the real fold handoff, fade and flight home.
  async function returnToCommand(calm: boolean, found: boolean, full: 'ready' | 'failed' | 'stalled') {
    const path = found ? '/found/orion' : '/sky/orion', picture = '/voyage/orion/picture.webp';
    const fold = calm ? 10 : 1250, blend = calm ? 220 : 620;
    const card = Promise.withResolvers<void>(), photo = Promise.withResolvers<void>();
    stalled.set('/voyage/orion/card.webp', card.promise);
    stalled.set(picture, photo.promise);
    files.length = 0;
    const gallery = new Line(renderer, Promise.resolve(new THREE.Texture()), true, calm, {
      onMove() {}, onNear() {},
    }, lead, undefined, 'orion', found);
    let address: string = path, released = false, arrived = false, elapsed = 0, handoff = -1, closed = -1;
    const world = new class extends Ways {
      stop = this.start.stop; scene: SceneId = 'place'; near = 'orion'; people = found;
      going = false; riding = false; slow = false; baseless = false;
      shown = { pad: false, base: false, place: true };
    }({
      address: () => address, setAddress: next => { address = next; },
      wake() {}, release() { released = true; },
      storyOn: () => false, openStory() {}, closeStory() {},
    }, spotOf(path), blend);
    world.attach({ ready: Promise.resolve(), put() {}, async fly() {}, halt() {}, async prepare() {} });
    world.wantLine = () => { world.line = gallery; gallery.restorePictures('orion', found); };
    world.place = {
      async open() { return true; }, async sail() { return false; }, halt() {},
      fold: () => new Promise(done => setTimeout(done, fold)), close() { closed = elapsed; },
    };
    world.onArrive = at => { arrived = at.stop === 'earth'; };
    world.go({ stop: 'deep', near: 'orion', people: found });
    await turn();
    for (elapsed = 10; !arrived && elapsed <= 10000; elapsed += 10) {
      mock.timers.tick(10);
      if (elapsed === fold + 120 && full !== 'stalled') {
        if (full === 'failed') fault = 'before';
        photo.resolve();
      }
      if (elapsed === fold + 300 && full === 'failed') card.resolve();
      await turn();
      fault = null;
      if (elapsed === fold) {
        assert(!released && world.shown.place && !gallery.on);
        address = '/command';
        world.go(spotOf(address), false);
        assert(released, 'start Earth before the preview arrives');
      }
      if (gallery.on) {
        if (handoff < 0) {
          handoff = elapsed;
          assert.equal(gallery.nearestId, 'orion');
          const image = gallery['cards'].find(c => c.id === 'orion')!;
          assert.equal(image.mesh.visible, full !== 'stalled');
          assert.equal(image.mesh.material.uniforms.uFine.value, full === 'ready' ? 1 : 0);
        }
        gallery.frame(0.01);
      }
    }
    assert.equal(handoff, full === 'stalled' ? 2500 : fold + (full === 'ready' ? 120 : 300));
    assert(arrived && address === '/command' && !gallery.on && !world.shown.place);
    assert.equal(closed - handoff, 150 + blend, 'complete the fade before closing the picture');
    assert.equal(files.filter(f => f === picture).length, 1, 'one full picture per handoff');
    gallery.releasePictures();
    const sent = uploads;
    stalled.clear();
    card.resolve();
    photo.resolve();
    await turn();
    assert.equal(uploads, sent, 'ignore a thumbnail arriving after release');
    assert.equal(textures.size + bitmaps, 0);
  }
  for (const calm of [false, true]) for (const found of [false, true]) await returnToCommand(calm, found, 'ready');
  await returnToCommand(false, false, 'failed');
  await returnToCommand(true, true, 'stalled');
  console.log('ok   a folded picture hands off to the first working image without delaying Command');

  const decode = Promise.withResolvers<void>();
  const old = '/voyage/orion/picture.webp';
  cancelled.length = 0;
  stalled.set(old, decode.promise);
  line.restorePictures('orion', true);
  await line.ready;
  await turn();
  line.enter('orion');
  const out = line.outOf('orion');
  line.frame(0.1);
  await out;
  const move = line.go('carina');
  line.frame(0.1);
  await move;
  assert(cancelled.includes(old), 'stop decoding the previous full image as soon as it leaves range');
  line.frame(0.1);
  await turn();
  const beforeLate = uploads;
  stalled.clear();
  decode.resolve();
  await turn();
  assert.equal(uploads, beforeLate);
  assert.equal(line.nearestId, 'carina');
  assert.equal(textures.size, found.length - FOUND_IN.length + 1);
  line.leave();
  line.releasePictures();
  assert.equal(textures.size, 0);
  console.log('ok   a late full picture cannot replace the new selection');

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
  gallery.people = true;
  events.dispatchEvent(new Event('online'));
  gallery.frame(0.1);
  await turn();
  assert.deepEqual(rows(), [2, 2], 'a reconnect in Found leaves hidden Sky cards alone');
  gallery.people = false;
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

  // Small trackpad events move the camera continuously. After the hand
  // stops, the view and title must settle together, including across the
  // gap between Orion and Carina in Found.
  const missed: string[] = [];
  const coast = new Line(renderer, Promise.resolve(new THREE.Texture()), true, false, {
    onMove() {}, onNear(id) { front = id; },
  }, lead);
  await coast.ready;
  for (const people of [false, true]) {
    coast.people = people;
    const ids = people ? FOUND_IN : LINE.map(p => p.id);
    for (const hz of [2, 4, 20, 60, 120]) for (const [i, start] of ids.entries()) for (const by of [-1, 1]) {
      const target = ids[i + by];
      if (!target) continue;
      coast.enter('space');
      const ready = coast.go(start);
      for (let n = 0; n < 10; n++) coast.frame(0.5);
      await ready;
      const push = (direction: number) => { for (let n = 0; n < 4; n++) coast.nudge(direction * 20 * 0.0024); };
      const arrived = () => {
        for (let n = 0; n < Math.max(8, hz * 3); n++) coast.frame(1 / hz);
        return front === target && coast.along === LINE.findIndex(p => p.id === target);
      };
      push(by);
      if (!arrived()) missed.push(`${start} → ${target}, ${hz} fps`);
      else if (hz === 60) {
        // Change direction just after the glide starts, before halfway.
        push(-by);
        for (let n = 0; n < 15; n++) coast.frame(1 / hz);
        push(by);
        assert(arrived(), 'a reversal must not skip past ' + target);
      }
    }
  }
  coast.leave();
  coast.releasePictures();
  await turn();
  assert.equal(textures.size + bitmaps, 0);
  assert.equal(missed.length, 0, 'failed trackpad arrivals: ' + missed.slice(0, 3).join(', '));
  console.log('ok   both directions between every Sky and Found picture, 2–120 fps');
} finally {
  mock.timers.reset();
}
