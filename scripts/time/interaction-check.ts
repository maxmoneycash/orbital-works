/** Run with npx tsx scripts/time/interaction-check.ts. Real Command and Time
 * stores, simulated pointer capture, and a manually advanced clock. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, transform } from 'esbuild';
import { compileModule } from 'svelte/compiler';

const { outputFiles } = await build({
  stdin: { contents: `
    export { timeScrub } from './ui/shared/time-scrub';
    export { gameStore } from './stores/game.svelte';
    export { timeStore } from './stores/time.svelte';
    export { epochToUnix } from './astro/epoch';
  `, resolveDir: 'src' },
  platform: 'node', format: 'esm', bundle: true, write: false,
  define: { __DATA_MIRROR__: '""', __CELESTRAK_BASE__: '""' },
  plugins: [{ name: 'compiled-stores', setup(b) {
    b.onLoad({ filter: /ui\.svelte\.ts$/ }, () => ({ contents: 'export const uiStore = { isMobile: false };' }));
    b.onLoad({ filter: /settings\.svelte\.ts$/ }, () => ({ contents: "export const settingsStore = { timezone: 'UTC' };" }));
    b.onLoad({ filter: /feedback\.svelte\.ts$/ }, () => ({ contents: 'export const feedbackStore = { fire() {}, fireDynamic() {} };' }));
    b.onLoad({ filter: /roman\.svelte\.ts$/ }, () => ({ contents: 'export const romanStore = { leave() {} };' }));
    b.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
      const js = await transform(readFileSync(path, 'utf8'), { loader: 'ts' });
      return { contents: compileModule(js.code, { filename: path, generate: 'client' }).js.code };
    });
  } }],
});
let ms = 0;
Object.defineProperty(globalThis, 'performance', { value: { now: () => ms } });
const page = Object.assign(new EventTarget(), { hidden: false });
const view = new EventTarget();
Object.assign(globalThis, {
  localStorage: { getItem: () => null, setItem() {} },
  window: view,
  document: page,
});
const { timeStore: t, gameStore: g, timeScrub, epochToUnix } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

class Strip extends EventTarget {
  pointer: number | null = null;
  setPointerCapture(id: number) { this.pointer = id; }
  hasPointerCapture(id: number) { return this.pointer === id; }
  releasePointerCapture() { this.pointer = null; }
  getBoundingClientRect() { return { width: 100, left: 0 }; }
  send(type: string, pointerId = 1, clientX = 100) {
    this.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
      pointerId, clientX, button: 0, isPrimary: pointerId === 1,
    }));
  }
}
for (const stop of ['pointercancel', 'pointerup', 'lostpointercapture', 'blur', 'visibilitychange', 'pagehide', 'deactivate', 'destroy']) {
  t.multiplier = -4;
  t.paused = true;
  const strip = new Strip();
  const action = timeScrub(strip, true);
  strip.send('pointerdown');
  assert.equal(t.multiplier, 131072);
  strip.send('pointerdown', 2, 0);
  strip.send('pointermove', 2, 0);
  strip.send('pointerup', 2);
  assert.equal(t.multiplier, 131072);
  assert.equal(strip.pointer, 1);
  if (stop === 'visibilitychange') {
    page.hidden = true;
    page.dispatchEvent(new Event(stop));
    page.hidden = false;
  } else if (stop === 'blur' || stop === 'pagehide') view.dispatchEvent(new Event(stop));
  else if (stop === 'deactivate') action.update(false);
  else if (stop === 'destroy') action.destroy();
  else strip.send(stop);
  assert.equal(strip.pointer, null);
  assert.equal(t.scrubActive, false);
  assert.equal(t.paused, true);
  assert.equal(t.multiplier, -4);
  strip.send('pointermove');
  strip.send('pointerup');
  assert.equal(t.multiplier, -4);
  action.destroy();
  strip.send('pointerdown');
  assert.equal(t.scrubActive, false);
}
console.log('ok   cancel, blur, hidden page, detached window and second pointer restore the prior clock');

for (const [control, speed, paused] of [
  ['stepForward', 8, false], ['stepBackward', 2, false], ['resetSpeed', 1, false], ['togglePause', 4, true],
]) {
  t.multiplier = 4;
  t.paused = false;
  const strip = new Strip();
  const action = timeScrub(strip, true);
  strip.send('pointerdown');
  t[control]();
  strip.send('pointermove', 1, 0);
  strip.send('pointerup');
  assert.equal(t.scrubActive, false);
  assert.equal(t.multiplier, speed);
  assert.equal(t.paused, paused);
  action.destroy();
}
console.log('ok   manual speed, reset and play/pause choices survive a late pointer release');

t.epoch = 26360.5;
t.multiplier = 2;
t.paused = false;
t.warpToEpoch(26361, 2);
g.open('refuel');
assert.ok(t.paused && !t.warping);
g.launch();
assert.equal(g.phase, 'ops');
g.skip();
assert.ok(t.warping);
ms += 400;
t.tickWarp();
g.abandon();
assert.equal(g.phase, 'build');
assert.ok(t.paused && !t.warping);
const plan = g.buildT0;
ms += 6 * 3600_000;
if (t.warping) t.tickWarp();
assert.ok(t.paused && !t.warping);
assert.ok(Math.abs(epochToUnix(t.epoch) - plan) < 0.002);
g.launch();
assert.ok(Math.abs(epochToUnix(t.epoch) - g.sim.t) < 0.002);
assert.equal(g.sim.t, plan);
assert.equal(t.multiplier, 60);
assert.equal(t.paused, false);
g.skip();
assert.ok(t.warping);
g.close();
assert.equal(g.phase, 'off');
assert.equal(t.warping, false);
assert.equal(t.multiplier, 2);
assert.equal(t.paused, false);
console.log('ok   abandon during Next event, wait six hours, relaunch and leave during another jump');
