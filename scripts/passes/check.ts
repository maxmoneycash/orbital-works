/** Predictable worker replies and the real Svelte store, without a browser.
 * Run with npx tsx scripts/passes/check.ts from the repository root. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, transform } from 'esbuild';
import { compileModule } from 'svelte/compiler';
import { defaultDopplerPassIndex } from '../../src/passes/pass-time';
import { PassPredictor } from '../../src/passes/pass-predictor';
import type { PassRequest, PassResponse, PassPartial, PassProgress, SatellitePass } from '../../src/passes/pass-types';

// Exercise the same reactive getters used by the plots, including invalidation.
const filename = 'src/stores/ui.svelte.ts';
const moduleJs = await transform(readFileSync(filename, 'utf8'), { loader: 'ts' });
const compiled = compileModule(moduleJs.code, { filename, generate: 'client', dev: false });
const { outputFiles } = await build({
  stdin: { contents: compiled.js.code, resolveDir: 'src/stores' },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { uiStore: ui }: typeof import('../../src/stores/ui.svelte') =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

class TestWorker {
  static latest: TestWorker;
  terminated = false;
  onerror?: (error: { message: string }) => void;
  onmessage?: (event: { data: PassResponse | PassPartial | PassProgress }) => void;
  constructor() { TestWorker.latest = this; }
  postMessage() {}
  terminate() { this.terminated = true; }
  reply(data: PassResponse | PassPartial | PassProgress) { this.onmessage?.({ data }); }
}
Object.assign(globalThis, { Worker: TestWorker, localStorage: { setItem() {} } });

function pass(satNoradId: number, start: number): SatellitePass {
  return {
    satNoradId, satName: String(satNoradId), satColorIndex: 0,
    aosEpoch: start, losEpoch: start + 10 / 1440, durationSec: 600,
    maxElEpoch: start + 5 / 1440, maxEl: 30, maxElAz: 180, aosAz: 90, losAz: 270,
    skyPath: [], eclipsed: false, peakMag: null, sunAlt: -10, elongation: 120,
  };
}

const predictor = new PassPredictor();
predictor.onPartial = predictor.onResult = rows => { ui.nearbyPasses = rows; };
const request: PassRequest = {
  type: 'compute', satellites: [], observerLat: 0, observerLon: 0, observerAlt: 0,
  startEpoch: 26365, durationDays: 1, minElevation: 0,
};
const iss = pass(25544, 26365.6);
const early = pass(20580, 26365.5);
const next = pass(25544, 26365.7);
const current = () => ui.activePassList[ui.selectedPassIdx];
ui.setPassesTab('nearby');
predictor.compute(request);
const first = TestWorker.latest;
first.reply({ type: 'partial', passes: [iss, next] });
ui.selectedPassIdx = 0;
assert.equal(current()?.satNoradId, iss.satNoradId);
const firstBatch = ui.nearbyPasses;
first.reply({ type: 'partial', passes: [early] });
assert.equal(ui.selectedPassIdx, 1, 'new earlier passes must move the selected index');
assert.equal(current()?.aosEpoch, iss.aosEpoch);
assert.equal(firstBatch.length, 2, 'a published batch must remain unchanged');
first.reply({ type: 'result', passes: [early, { ...iss }, next] });
assert.equal(current()?.aosEpoch, iss.aosEpoch);
predictor.compute(request);
TestWorker.latest.reply({ type: 'partial', passes: [iss, next] });
assert.equal(ui.selectedPassIdx, 0);
TestWorker.latest.reply({ type: 'result', previousCount: 2, passes: [early] });
assert.equal(ui.selectedPassIdx, 1);
assert.equal(current()?.aosEpoch, iss.aosEpoch);
console.log('ok   a live selection survives inserted rows, complete results and streamed tails');

const refined = pass(25544, iss.aosEpoch + 0.9 / 86400);
ui.nearbyPasses = [refined, next];
assert.equal(ui.selectedPassIdx, 0);
assert.equal(current()?.aosEpoch, refined.aosEpoch);
ui.passHiddenSats = new Set([iss.satNoradId]);
assert.equal(ui.selectedPass, null);
ui.passHiddenSats = new Set();
assert.equal(ui.selectedPass?.satNoradId, iss.satNoradId);
ui.nearbyPasses = [early, next];
assert.equal(ui.selectedPassIdx, -1, 'do not switch to the next orbit or a different satellite');
assert.equal(current(), undefined);
ui.nearbyPasses = [early, refined, next];
assert.equal(ui.selectedPassIdx, 1, 'the selected pass can return in a later batch');
ui.passes = [early, next];
ui.setPassesTab('selected');
assert.equal(ui.selectedPassIdx, -1);
ui.selectedPassIdx = 1;
ui.nearbyPasses = [];
assert.equal(current()?.aosEpoch, next.aosEpoch);
ui.setPassesTab('selected');
assert.equal(ui.selectedPass?.aosEpoch, next.aosEpoch);
ui.passes = [];
assert.equal(ui.selectedPassIdx, -1);
console.log('ok   recalculation, filtering, empty lists and switching prediction tabs');

ui.passes = [early, iss, next];
const openingIndex = (epoch: number) => defaultDopplerPassIndex(ui.activePassList, epoch, ui.passHiddenSats);
assert.equal(openingIndex(26365.48), 0);
ui.passHiddenSats = new Set([early.satNoradId]);
assert.equal(openingIndex(26365.48), 1);
assert.equal(openingIndex(26365.603), 1);
assert.equal(openingIndex(26365.68), 2);
assert.equal(openingIndex(26365.9), 1, 'even the fallback must be visible');
ui.passes = [early];
assert.equal(openingIndex(26365.48), -1, 'wait when the whole worker prefix is hidden');
ui.passes = [early, iss];
ui.selectedPassIdx = openingIndex(26365.48);
assert.equal(ui.selectedPass?.satNoradId, iss.satNoradId, 'the selected index belongs to the unfiltered list');
ui.passHiddenSats = new Set();
assert.equal(ui.selectedPass?.satNoradId, iss.satNoradId);
console.log('ok   Doppler defaults skip hidden passes and wait for the first visible batch');

ui.passes = [pass(25544, 26366.001)];
ui.selectedPassIdx = 0;
ui.passes = [pass(25544, 27001.001)];
assert.equal(ui.selectedPassIdx, 0, 'year-end results can be encoded in either epoch year');
ui.activeMobileSheet = 'pass-filters';
assert.equal(ui.passesVisible, true, 'mobile pass filters must trigger a new prediction');
console.log('ok   year rollover and phone filter visibility');

predictor.compute(request);
const stale = TestWorker.latest;
predictor.compute(request);
assert.equal(stale.terminated, true);
stale.reply({ type: 'result', passes: [early] });
assert.equal(predictor.isComputing(), true);
assert.equal(ui.nearbyPasses.length, 0);
predictor.dispose();
assert.equal(predictor.isComputing(), false);
TestWorker.latest.reply({ type: 'partial', passes: [next] });
assert.equal(ui.nearbyPasses.length, 0);
console.log('ok   canceled worker replies cannot repopulate a cleared list');

let failures = 0;
predictor.onError = () => { failures++; };
predictor.compute(request);
const failed = TestWorker.latest;
const warn = console.warn;
try {
  console.warn = () => {};
  failed.onerror?.({ message: 'test failure' });
} finally {
  console.warn = warn;
}
assert.equal(failures, 1);
assert.equal(failed.terminated, true);
assert.equal(predictor.isComputing(), false);
predictor.compute(request);
assert.notEqual(TestWorker.latest, failed);
TestWorker.latest.reply({ type: 'result', passes: [iss] });
assert.equal(ui.nearbyPasses.length, 1);
predictor.dispose();
console.log('ok   a failed predictor can start a clean retry');
console.log('all good');
