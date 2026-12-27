/** Run with npx tsx scripts/time/check.ts. No browser or real-time delays. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, transform } from 'esbuild';
import { compileModule } from 'svelte/compiler';
import { Clock } from 'three';
import { epochToUnix } from '../../src/astro/epoch';
import { ForecastClock } from '../../src/passes/pass-time';
import { TimeSystem } from '../../src/simulation/time-system';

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
let fixed = Date.UTC(2026, 11, 26, 12);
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

// Three.Clock advances with performance.now(). Some systems keep it running
// across sleep, others stop it until the machine wakes up.
const asleep = 25 * 3600;
function sleepCase(options: {
  year?: number; offset?: number; clockSeconds?: number; liveEarth?: boolean;
  speed?: number; paused?: boolean; edit?: boolean;
} = {}) {
  fixed = Date.UTC(options.year ?? 2026, 11, 31, 12);
  const system = new TimeSystem();
  system.currentEpoch += (options.offset ?? 0) / 86400;
  const clock = new Clock();
  clock.start();
  fixed += 300;
  advance(300);
  system.update(clock.getDelta(), true);
  t.syncFromEngine(system.currentEpoch, 1, false);
  const forecast = new ForecastClock(1);
  forecast.begin(t.epoch);
  fixed += asleep * 1000;
  advance((options.clockSeconds ?? 0.3) * 1000);
  if (options.edit) t.snapToDate(new RealDate(fixed + 90_000));
  system.currentEpoch = t.epoch;
  system.timeMultiplier = options.speed ?? 1;
  system.paused = options.paused ?? false;
  const before = epochToUnix(t.epoch);
  // Keep the stale Live flag even for the explicit edit and offset case to
  // check the engine independently of the HUD's four updates per second.
  system.update(clock.getDelta(), options.liveEarth ?? true);
  t.syncFromEngine(system.currentEpoch, system.timeMultiplier, system.paused);
  const advanced = epochToUnix(t.epoch) - before;
  return {
    advanced: Math.round(advanced * 1000) / 1000,
    offset: Math.round((epochToUnix(t.epoch) - fixed / 1000) * 1000) / 1000,
    live: t.isRealtime, due: forecast.due(t.epoch, t.multiplier, false),
  };
}
const awake = sleepCase({ clockSeconds: asleep });
assert.deepEqual(awake, { advanced: asleep, offset: 0, live: true, due: true });
assert.deepEqual(sleepCase(), awake);
assert.deepEqual(sleepCase({ year: 1956 }), awake);
assert.deepEqual(sleepCase({ year: 2056 }), awake);
assert.equal(t.displayDatetime, '2057-01-01 13:00:00');
assert.deepEqual(sleepCase({ offset: -2 }), { ...awake, offset: -2 });
assert.equal(sleepCase({ offset: 7200 }).advanced, 0.3);
assert.equal(sleepCase({ edit: true }).offset, 90.3);
assert.equal(sleepCase({ paused: true }).advanced, 0);
assert.equal(sleepCase({ speed: -8 }).advanced, -2.4);
assert.equal(sleepCase({ speed: 64 }).advanced, 19.2);
assert.equal(sleepCase({ liveEarth: false }).advanced, 0.3);
console.log('ok   live Earth catches up once across New Year, preserving time edits and non-live clocks');

for (const year of [1957, 2057]) {
  const midnight = RealDate.UTC(year, 0, 1);
  const before = new RealDate(midnight - 90_000);
  const after = new RealDate(midnight + 90_000);
  t.snapToDate(before);
  assert.equal(t.displayUnix, before.getTime() / 1000);
  t.setEpochFromDate(after);
  assert.equal(t.warping, true);
  advance(600);
  assert.ok(Math.abs(t.displayUnix - midnight / 1000) < 1);
  advance(2000);
  assert.equal(t.warping, false);
  assert.equal(Math.round(t.displayUnix * 1000), after.getTime());
  t.snapToDate(after);
  assert.equal(Math.round(epochToUnix(t.epoch) * 1000), after.getTime());
}
console.log('ok   date snaps and animated pass jumps cross both limits without changing century');
