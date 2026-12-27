/** Local decoders and a synthetic clock. No browser, GPU or network needed.
 * npx tsx scripts/voyage/lifecycle-check.ts */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate as turn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { mock } from 'node:test';
import * as THREE from 'three';
import { loadDeadline } from '../../src/voyage/deadline';
import { Voyage } from '../../src/voyage/engine';
import { Ground } from '../../src/voyage/ground';
import { IdleTimer } from '../../src/voyage/hands';
import { loadPlace, type PlaceData } from '../../src/voyage/load';
import type { PlaceDef } from '../../src/voyage/places';

// Both the discovery catalog and the 3D assets get a progress deadline.
const page = Object.assign(new EventTarget(), { hidden: false });
const hide = (hidden: boolean) => {
  page.hidden = hidden;
  page.dispatchEvent(new Event('visibilitychange'));
};
mock.timers.enable({ apis: ['setTimeout'] });
try {
  let failures = 0;
  const fail = () => failures++;
  const pending = loadDeadline(page, fail);
  mock.timers.tick(14_500);
  pending.reset();
  mock.timers.tick(14_500);
  hide(true);
  mock.timers.tick(3_600_000);
  hide(false);
  mock.timers.tick(14_999);
  assert.equal(failures, 0, 'no timeout during a background tab or fresh progress');
  mock.timers.tick(1);
  assert.equal(failures, 1, 'visible stalled load times out');
  assert.equal(pending.stop(), false, 'late data cannot replace a retry');
  hide(true);
  hide(false);
  const next = loadDeadline(page, fail);
  assert.equal(next.stop(), true);
  next.fail();
  mock.timers.tick(60_000);
  assert.equal(failures, 1, 'completed or abandoned loads stay complete');
  const missing = loadDeadline(page, fail);
  missing.fail();
  missing.fail();
  assert.equal(failures, 2, 'a rejected catalog releases navigation exactly once');
} finally {
  mock.timers.reset();
}
console.log('ok   foreground deadlines, failed imports and stale results');

// Exercise the viewer's actual loss and recovery handlers without a canvas.
const viewer = readFileSync('src/ui/VoyageView.svelte', 'utf8');
const handlers = viewer.slice(viewer.indexOf('const recover ='), viewer.indexOf('const loop ='));
const loss = transformSync(handlers + '\nlost(event);', { loader: 'ts', target: 'es2022' }).code;
for (const auto of [false, true]) {
  const tab = Object.assign(new EventTarget(), { hidden: true });
  const idle = new IdleTimer();
  idle.tick(0);
  idle.tick(1200);
  const passage = auto ? { seconds: 26 } : null;
  const state = {
    document: tab, performance, event: new Event('webglcontextlost', { cancelable: true }),
    v: { stage: 'fly' }, stage: 'fly', load: new AbortController(), dead: false,
    lostAt: -Infinity, lostTimes: 0, again: 0,
    auto, passage, resume: !auto, secondsLeft: auto ? 0 : 8, idle,
    releaseControls() { idle.pause(); }, stir() {}, dispose() {},
  };
  runInNewContext(loss, state);
  assert(state.event.defaultPrevented);
  assert.equal(state.again, 0, 'no fresh renderer while hidden');
  assert.equal(state.resume, false, 'the interrupted manual flight cannot resume itself');
  assert.equal(state.secondsLeft, 0, 'no stale countdown over exploration');
  assert.equal(idle.tick(60_000), 0, 'the next flight gets a fresh idle budget');
  assert.equal(state.auto, auto);
  assert.equal(state.passage, passage, 'an active tour still owns its passage');
  tab.hidden = false;
  tab.dispatchEvent(new Event('visibilitychange'));
  assert.equal(state.again, 1);
}
console.log('ok   graphics recovery clears a borrowed flight timer and preserves a tour');

const decoded = new Map<string, number>();
const waiting = new Map<Picture, { done: () => void; fail: (e: Error) => void }>();
let hold = '', cancelled = 0;
class Picture {
  src = '';
  decode() {
    if (!hold || !this.src.includes(hold)) return Promise.resolve();
    return new Promise<void>((done, fail) => waiting.set(this, { done, fail }));
  }
  removeAttribute() {
    if (!waiting.has(this)) return;
    cancelled++;
    waiting.get(this)!.fail(new Error('cancelled'));
    waiting.delete(this);
  }
}
let finishRows: (bytes: ArrayBuffer) => void, failRows: (e: Error) => void;
const data = {
  aspect: 1, finds: [], ground: { grid: [1, 1], lo: 0, hi: 1, lift: 1, sheet: [1, 1] },
  free: { px: 2, py: 2, ox: 0, turn: [0, 0], lo: 0, hi: 1, span: 1 },
};
Object.assign(globalThis, {
  Image: Picture,
  createImageBitmap: async (image: Picture) => {
    const name = image.src.split('?')[0].split('/').pop()!;
    decoded.set(name, 0);
    return { width: 2, height: 8, close: () => decoded.set(name, decoded.get(name)! + 1) };
  },
  fetch: async () => ({
    ok: true, json: async () => data,
    arrayBuffer: () => new Promise<ArrayBuffer>((done, fail) => { finishRows = done; failRows = fail; }),
  }),
  document: { createElement: () => ({
    getContext: () => ({
      drawImage() {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    }),
  }) },
});
function allClosed(n: number) {
  assert.equal(decoded.size, n);
  for (const [file, count] of decoded) assert.equal(count, 1, file + ' must be closed once');
  decoded.clear();
}
const renderer = { capabilities: { getMaxAnisotropy: () => 8 } } as THREE.WebGLRenderer;
hold = 'free.webp';
const interrupted = loadPlace('tree', renderer);
await turn();
failRows!(new Error('missing star data'));
await assert.rejects(interrupted, /missing star data/);
allClosed(3);
assert.equal(waiting.size, 1);
for (const p of waiting.values()) p.done();
waiting.clear();
await turn();
allClosed(1);
console.log('ok   companion request failure and late decode');

hold = '';
const entered = loadPlace('tree', renderer);
await turn();
finishRows!(new ArrayBuffer(40));
const place = await entered;
assert.equal(decoded.get('relief.webp'), 1);
assert.equal(decoded.get('free.webp'), 1);
assert.equal(decoded.get('ground.webp'), 0);
assert.equal(decoded.get('lift.webp'), 0);
place.picture.onUpdate();
place.picture.dispose();
place.cuts!.sheet.dispose(); // dismounted before the first upload
allClosed(4);
console.log('ok   map ownership before and after GPU upload');

// Slow first visit. The maps finish quickly, then the model loader makes
// real progress across three windows before the shader's first draw.
const readPlace = globalThis.fetch;
Object.assign(globalThis, { fetch: async () => ({
  ok: true, json: async () => ({ aspect: 1, finds: [] }),
}) });
mock.timers.enable({ apis: ['setTimeout'] });
try {
  let failures = 0, drawn = false;
  const deadline = loadDeadline(page, () => failures++);
  const steps: number[] = [];
  const sky: Voyage = Object.create(Voyage.prototype);
  Object.assign(sky, {
    found: new Set(), sun: new THREE.Vector3(), renderer, scene: {}, onStage() {}, clear() {},
    u: { uOpen: {}, uFade: {} }, ring: { setFrame() {} }, look() {},
    ship: {
      group: {}, surround: () => ({}),
      async load(_: AbortSignal, progress: (fraction: number) => void) {
        await turn();
        for (const k of [1 / 3, 2 / 3, 1]) {
          mock.timers.tick(14_500);
          progress(k);
        }
      },
    },
    draw() { assert(steps[steps.length - 1]! < 1); drawn = true; },
    restore() { sky['fade'] = 0; },
  });
  const demo = { id: 'test', look: { sun: [0, 1, 0] }, finds: [] } as unknown as PlaceDef;
  const view = { at: [0, 0, 0] as [number, number, number], d: 1, az: 0, el: 0, on: null };
  await sky.enter(demo, view, k => {
    assert(k >= (steps[steps.length - 1] ?? 0) && (k < 1 || drawn));
    steps.push(k);
    deadline.reset();
  }, false, true);
  assert.equal(steps[steps.length - 1], 1);
  assert.equal(sky['fade'], 1, 'a restored camera behind About is visible immediately');
  assert(deadline.stop());
  assert.equal(failures, 0);
  sky['ground']!.dispose();
  sky['data']!.picture.dispose();
  allClosed(1);
} finally {
  mock.timers.reset();
  globalThis.fetch = readPlace;
}
console.log('ok   model progress extends a slow visit and the first draw completes it');

function tiles(p: PlaceData) {
  const g = new Ground(p, {}, false);
  for (let i = 0; i < 6; i++) g.bring(String(i), 0.5, 0.5, 0.01);
  return g;
}
const queued = tiles(place);
await turn();
assert.equal(queued.settled, false);
queued.dispose();
assert.equal(queued.settled, true);
allClosed(6);

hold = '-true.webp';
const outgoing = tiles(place);
await turn();
assert.equal(waiting.size, 6);
outgoing.dispose();
await turn();
assert.equal(waiting.size, 0);
assert.equal(cancelled, 6);
assert.equal(outgoing.settled, true);
allClosed(0);
console.log('ok   queued tiles released and pending requests cancelled on departure');

// The renderer temporarily adopts the size of the photograph. A mobile
// device can deny the second canvas after the first resize has succeeded.
const output = { width: 0, height: 0, getContext: () => null };
Object.assign(globalThis, { document: { createElement: () => output } });
let restored = 0;
const scene = {
  w: 390, h: 844, ringK: 0.8, frameK: 0.1, cam: { aspect: 390 / 844 },
  renderer: { setPixelRatio() {}, setSize() {}, getContext: () => ({ isContextLost: () => false }) },
  look() {}, halo() {}, draw() {}, fit() { restored++; },
};
assert.throws(() => Voyage.prototype.photo.call(scene as unknown as Voyage, 1080, 1350), /No canvas/);
assert.deepEqual([scene.w, scene.h, scene.cam.aspect, scene.ringK, scene.frameK], [390, 844, 390 / 844, 0.8, 0.1]);
assert.deepEqual([output.width, output.height, restored], [0, 0, 1]);
console.log('ok   flight viewport restored after a failed capture');
