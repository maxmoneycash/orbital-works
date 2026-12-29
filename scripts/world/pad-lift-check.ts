/** Drive the actual pad camera against a synthetic tab and animation frames. */
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { VisibleFrames } from '../../src/world/visible-frames';

const pad = readFileSync('src/ui/StarshipFilm.svelte', 'utf8');
const source = pad.slice(pad.indexOf('let climb ='), pad.indexOf('function fresh()'));
const js = transformSync(source + '\n({lift, cancel: () => cancelLift?.(), ...worldStore.pad})', { loader: 'ts' }).code;
const page = Object.assign(new EventTarget(), { hidden: false });
const worldStore = { scene: 'pad', stop: 'earth' };
let now = 0, id = 0, height = 0;
const queue = new Map<number, FrameRequestCallback>();
const camera = runInNewContext(js, {
  document: page, performance: { now: () => now }, $state: (value: number) => value,
  still: false, catching: false, site: () => ({ lift: (k: number) => height = k, pause() {} }),
  worldStore, uiStore: { starship: 'pad' }, live: true, quiet: 0, clearTimeout, cancelCountdown() {}, door() {},
  VisibleFrames: class extends VisibleFrames {
    constructor(tab: typeof page) { super(tab, () => now); }
  },
  requestAnimationFrame(fn: FrameRequestCallback) { queue.set(++id, fn); return id; },
  cancelAnimationFrame(token: number) { queue.delete(token); },
}) as { lift(to: number, secs: number): Promise<void>; cancel(): void; up(): Promise<void>; down(): Promise<void> };
function frame(ms: number) {
  now += ms;
  assert.equal(queue.size, 1);
  const [token, step] = queue.entries().next().value!;
  queue.delete(token);
  step(now);
}
function hide(hidden: boolean) {
  page.hidden = hidden;
  page.dispatchEvent(new Event('visibilitychange'));
}
const listeners = () => getEventListeners(page, 'visibilitychange').length;

let handedOff = false;
const rising = camera.lift(1, 1.7).then(() => handedOff = true);
frame(340);
now += 80;
hide(true);
now += 60_000;
hide(false);
frame(90);
assert(Math.abs(height - 0.3 ** 2.2) < 1e-8, 'return to the same spot on the climb');
frame(500);
frame(400);
await Promise.resolve();
assert(!handedOff, 'space waits for 84% of the ascent');
frame(50);
await rising;
assert(height < 1, 'the camera is still rising at handoff');
frame(250);
assert.equal(height, 1);
assert.equal(listeners(), 0);

const descent = camera.lift(0, 2.7);
frame(270);
hide(true);
frame(60_000); // even a pending callback must not advance a hidden camera
assert.equal(queue.size, 0);
hide(false);
frame(270);
assert(Math.abs(height - 0.8 ** 2.7) < 1e-8, 'return to the same spot on the descent');
const from = height;
const redirected = camera.lift(1, 1.7);
await descent;
assert.equal(listeners(), 1, 'only the replacement move observes visibility');
frame(170);
assert(Math.abs(height - (from + (1 - from) * 0.1 ** 2.2)) < 1e-8);
hide(true);
frame(1000);
camera.cancel();
await redirected;
hide(false);
assert.equal(queue.size, 0, 'leaving the pad cancels a parked move');
assert.equal(listeners(), 0);
console.log('ok   pad camera survives hidden tabs, reversals and an interrupted handoff');

// Escape or Back can be requested before the first frame, or just as
// the pad begins to climb. Finish only the descent from the visible height.
const land = camera.down();
while (queue.size) frame(500);
await land;
for (const delay of [0, 100, 500, 1200]) {
  worldStore.stop = 'earth';
  const climb = camera.up().then(() => camera.down());
  for (let t = 0; t < delay; t += 100) frame(100);
  const start = height;
  worldStore.stop = 'pad';
  let peak = start, ms = 0;
  while (queue.size && ms < 5000) {
    frame(10);
    ms += 10;
    peak = Math.max(peak, height);
    await new Promise<void>(done => setImmediate(done));
  }
  await climb;
  console.log(`     reversal at ${delay}ms: ${ms}ms to rest, ${(peak - start).toFixed(4)} further rise`);
  assert.equal(peak, start, 'never climb away after Back');
  assert(ms <= 20 + 2700 * Math.pow(start, 1 / 2.7), 'no full-length wait for a short return');
  assert.equal(height, 0);
  assert.equal(listeners(), 0);
}
