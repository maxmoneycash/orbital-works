/** Run with npx tsx scripts/time/check.ts. No browser or real-time delays. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, transform } from 'esbuild';
import { compileModule } from 'svelte/compiler';

const filename = 'src/stores/time.svelte.ts';
const js = await transform(readFileSync(filename, 'utf8'), { loader: 'ts' });
const { outputFiles } = await build({
  stdin: { contents: compileModule(js.code, { filename, generate: 'client' }).js.code, resolveDir: 'src/stores' },
  platform: 'node', format: 'esm', bundle: true, write: false,
  plugins: [{ name: 'clock-only', setup(b) {
    b.onLoad({ filter: /settings\.svelte\.ts$/ }, () => ({ contents: "export const settingsStore = { timezone: 'UTC' };" }));
    b.onLoad({ filter: /feedback\.svelte\.ts$/ }, () => ({ contents: 'export const feedbackStore = { fire() {}, fireDynamic() {} };' }));
  } }],
});
let ms = 0;
const fixed = Date.UTC(2026, 11, 26, 12);
const RealDate = Date;
Object.assign(globalThis, {
  Date: class extends RealDate {
    constructor(...args: any[]) { super(...(args.length ? args : [fixed]) as [number]); }
    static now() { return fixed; }
  },
});
Object.defineProperty(globalThis, 'performance', { value: { now: () => ms } });
const { timeStore: t }: typeof import('../../src/stores/time.svelte') =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

function advance(millis: number) {
  ms += millis;
  if (t.warping) t.tickWarp();
}
for (const offset of [5 / 86400, -100]) {
  t.epoch = 26360.5;
  t.multiplier = 64;
  t.paused = true;
  t.warpToEpoch(26361.5, 2);
  advance(500);
  const target = t.epoch + offset;
  t.warpToEpoch(target);
  advance(2500);
  assert.equal(t.warping, false);
  assert.equal(t.epoch, target);
  assert.equal(t.paused, true);
  assert.equal(t.multiplier, 64);
}
console.log('ok   short and long snaps supersede an in-flight warp');

t.epoch = 26364;
t.warpToEpoch(26365.9);
t.warpToEpoch(26366.125, 2);
advance(2000);
assert.equal(t.epoch, 27001.125);
assert.equal(t.warping, false);
console.log('ok   a December pass jump lands on the canonical January epoch');

for (const days of [10 / 86400, 2, 35]) {
  t.epoch = 26360.5 - days;
  t.paused = true;
  t.multiplier = -128;
  t.jumpToNow();
  assert.equal(t.warping, days === 2);
  advance(4000);
  assert.equal(t.epoch, 26360.5);
  assert.equal(t.paused, false);
  assert.equal(t.multiplier, 1);
}
console.log('ok   Jump to now always resumes live speed, including instant jumps');

const entered = new RealDate('2026-03-08T10:00:03Z');
t.snapToDate(entered);
assert.equal(t.displayUnix, entered.getTime() / 1000);
assert.equal(t.displayDatetime, '2026-03-08 10:00:03');
t.warpToEpoch(26360.5);
assert.equal(t.displayUnix, fixed / 1000);
assert.equal(t.displayDatetime, '2026-12-26 12:00:00');
console.log('ok   the top clock and zone label have the same instant immediately after a jump');
