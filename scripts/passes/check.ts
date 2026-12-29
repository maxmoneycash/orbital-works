/** Predictable worker replies and the real Svelte store, without a browser.
 * Run with npx tsx scripts/passes/check.ts from the repository root. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { ui } from '../world/ui-fixture';
import { defaultDopplerPassIndex, passTimeRange } from '../../src/passes/pass-time';
import { dateToEpoch } from '../../src/astro/epoch';
import { refreshSelection } from '../../src/data/selection';
import { beginFilterDrag } from '../../src/passes/filter-drag';
import { PassForecasts } from '../../src/passes/pass-forecasts';
import { PassPredictor } from '../../src/passes/pass-predictor';
import type { PassRequest, PassResponse, PassPartial, PassProgress, SatellitePass } from '../../src/passes/pass-types';

class TestWorker {
  static latest: TestWorker;
  static requests = 0;
  request!: PassRequest;
  terminated = false;
  onerror?: (error: { message: string }) => void;
  onmessage?: (event: { data: PassResponse | PassPartial | PassProgress }) => void;
  constructor() { TestWorker.latest = this; }
  postMessage(data: PassRequest) { this.request = data; TestWorker.requests++; }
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
ui.nearbyComputing = true;
ui.nearbyPasses = [early, next];
assert.ok(ui.passChoicePending, 'wait for the chosen pass instead of opening Doppler on a partial result');
ui.forgetDeselectedPass([]);
assert.ok(ui.passChoicePending, 'the Nearby choice is independent of the selected satellites');
assert.equal(ui.selectedPassIdx, -1, 'do not switch to the next orbit or a different satellite');
assert.equal(current(), undefined);
ui.nearbyPasses = [early, refined, next];
assert.equal(ui.passChoicePending, false);
ui.nearbyComputing = false;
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

ui.forgetDeselectedPass([{ noradId: iss.satNoradId }]);
ui.passes = [early, next];
assert.equal(ui.selectedPass?.aosEpoch, next.aosEpoch, 'filtering out a selected satellite is temporary');
ui.forgetDeselectedPass([{ noradId: early.satNoradId }]);
ui.passes = [early];
ui.passes = [early, next];
assert.equal(ui.selectedPass, null, 'adding a deselected satellite back must not resurrect its old pass');
ui.selectedPassIdx = 0;
ui.forgetDeselectedPass([]);
assert.equal(ui.selectedPass, null);
ui.setPassesTab('nearby');
ui.nearbyPasses = [iss];
ui.selectedPassIdx = 0;
ui.forgetRemovedPass(new Map([[iss.satNoradId, {}]]));
assert.equal(ui.selectedPassIdx, 0);
ui.forgetRemovedPass(new Map([[early.satNoradId, {}]]));
ui.nearbyPasses = [];
ui.nearbyPasses = [iss];
assert.equal(ui.selectedPassIdx, -1, 'restoring a removed source must not reopen its old pass');
ui.nearbyPasses = [];
ui.setPassesTab('selected');
console.log('ok   removing a satellite from Selection or its source ends the old pass choice');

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

const west = 'America/Los_Angeles';
function range(from: string, to: string) {
  return passTimeRange({ aosEpoch: dateToEpoch(new Date(from)), losEpoch: dateToEpoch(new Date(to)) }, west);
}
assert.deepEqual(range('2027-01-01T07:57:00Z', '2027-01-01T08:04:00Z'), {
  start: '23:57:00', end: '00:04:00', zoneChanged: false, suffix: ' +1',
  detail: '2026-12-31 23:57:00 PST → 2027-01-01 00:04:00 PST',
});
assert.equal(passTimeRange({ aosEpoch: 26365.999, losEpoch: 26366.001 }, west).suffix, '',
  'midnight UTC does not change a Pacific calendar day');
assert.deepEqual(range('2026-11-01T08:55:00Z', '2026-11-01T09:05:00Z'), {
  start: '01:55:00', end: '01:05:00', zoneChanged: true, suffix: ' PST',
  detail: '2026-11-01 01:55:00 PDT → 2026-11-01 01:05:00 PST',
});
assert.equal(range('2026-03-08T09:55:00Z', '2026-03-08T10:05:00Z').suffix, ' PDT');
console.log('ok   rise and set use their local dates and offsets across midnight and both clock changes');

const old = [{ noradId: 20580, name: 'Hubble' }, { noradId: 25544, name: 'ISS' }, { noradId: 42, name: 'Gone' }];
const updated = [{ noradId: 25544, name: 'New ISS' }, { noradId: 20580, name: 'New Hubble' }];
ui.selectedSatellites = refreshSelection(new Set(old), new Map(updated.map(s => [s.noradId, s])));
assert.deepEqual([...ui.selectedSatellites], [updated[1], updated[0]]);
assert.ok(ui.selectedSatellites.has(updated[0]) && !ui.selectedSatellites.has(old[1]));
assert.equal(ui.passColorIndex(iss), 1, 'catalogue row zero is the second selected satellite');
ui.selectedSatellites = new Set([updated[0]]);
assert.equal(ui.passColorIndex(iss), 0);
assert.equal(ui.passColorIndex({ ...early, satColorIndex: 3 }), 3);
console.log('ok   source replacements preserve selection order, new elements and matching plot colors');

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

const forecasts = new PassForecasts(ui);
forecasts.selected.onResult = rows => { ui.passes = rows; };
forecasts.nearby.onPartial = forecasts.nearby.onResult = rows => { ui.nearbyPasses = rows; };
forecasts.selectedClock.begin(request.startEpoch);
forecasts.nearbyClock.begin(request.startEpoch);
forecasts.selected.compute(request);
const oldSelected = TestWorker.latest;
forecasts.nearby.compute(request);
const oldNearby = TestWorker.latest;
ui.setPassesTab('nearby');
ui.selectedSatCount = 1;
ui.passes = [iss];
oldNearby.reply({ type: 'partial', passes: [iss] });
ui.selectedPassIdx = 0;
ui.livePass = { az: 100, el: 25, rangeKm: 900, mag: 3, eclipsed: false };
ui.polarTrack = { source: iss, skyPath: [] };

const site = { name: 'Greenwich', lat: 51.4769, lon: 0, alt: 46 };
let refreshes = 0;
const moved = forecasts.watchInputs(site, () => { refreshes++; });
mock.timers.enable({ apis: ['setTimeout'] });
try {
  moved({ ...site, name: 'Home' });
  assert.equal(forecasts.moving, false);
  assert.equal(ui.selectedPass?.satNoradId, iss.satNoradId);
  assert.ok(!oldSelected.terminated && !oldNearby.terminated);
  moved({ ...site, alt: 80 });
  assert.ok(forecasts.moving && oldSelected.terminated && oldNearby.terminated);
  assert.ok(!forecasts.selectedClock.covers(request.startEpoch) && !forecasts.nearbyClock.covers(request.startEpoch));
  oldNearby.reply({ type: 'partial', passes: [early] });
  oldSelected.reply({ type: 'result', passes: [iss] });
  assert.equal(ui.passes.length, 0);
  assert.equal(ui.nearbyPasses.length, 0);
  assert.equal(ui.selectedPassIdx, -1);
  assert.equal(ui.livePass, null);
  assert.equal(ui.polarTrack, null);
  mock.timers.tick(400);
  moved({ name: 'Awarua', lat: -46.53, lon: 168.38, alt: 5 });
  mock.timers.tick(499);
  assert.ok(forecasts.moving && refreshes === 0);
  mock.timers.tick(1);
  assert.equal(forecasts.moving, false);
  assert.equal(refreshes, 1);
  ui.nearbyPasses = [iss];
  assert.equal(ui.selectedPassIdx, -1, 'overlapping times at a different site must not reselect the old pass');
} finally {
  mock.timers.reset();
}
console.log('ok   observer changes drop old rows, live readings and late replies before one replacement scan');

ui.setPassesTab('selected');
ui.passes = [iss, next];
ui.selectedPassIdx = 0;
forecasts.selected.compute(request);
const oldElements = TestWorker.latest;
forecasts.clearSelected();
oldElements.reply({ type: 'result', passes: [iss] });
assert.ok(oldElements.terminated && !ui.passes.length);
forecasts.selected.compute(request);
TestWorker.latest.reply({ type: 'result', passes: [early, refined] });
assert.equal(ui.selectedPass?.aosEpoch, refined.aosEpoch);
forecasts.clearNearby();
assert.equal(ui.selectedPass?.aosEpoch, refined.aosEpoch, 'the other tab can refresh independently');
forecasts.clearSelected();
forecasts.selected.dispose();
console.log('ok   updated elements replace old worker results and preserve the matching pass');

ui.isMobile = true;
ui.setPassesTab('nearby');
ui.switchMobileSheet('passes');
ui.openMobileSheet('polar-plot');
assert.ok(ui.nearbyForecastVisible && ui.polarPlotVisible);
ui.closeMobileSheet();
assert.ok(ui.nearbyForecastVisible && !ui.polarPlotVisible);
ui.openMobileSheet('doppler');
assert.ok(ui.nearbyForecastVisible && ui.dopplerVisible);
ui.switchMobileSheet('sources');
ui.polarPlotOpen = ui.dopplerWindowOpen = true; // a desktop layout restored on a phone
assert.equal(ui.nearbyForecastVisible, false);
ui.polarPlotOpen = ui.dopplerWindowOpen = false;
ui.switchMobileSheet('pass-filters');
ui.passes = [iss];
ui.nearbyPasses = [early, iss];
ui.selectedPassIdx = 1;
forecasts.nearby.compute(request);
const obsolete = TestWorker.latest;
mock.timers.enable({ apis: ['setTimeout'] });
try {
  ui.setPassVisibility('visible');
  assert.ok(obsolete.terminated && forecasts.moving);
  obsolete.reply({ type: 'result', passes: [early, iss] });
  assert.equal(ui.nearbyPasses.length + ui.passes.length, 0);
  assert.ok(ui.passChoicePending && ui.nearbyComputing && ui.passesComputing);
  mock.timers.tick(250);
  ui.passFilterInteracting = true;
  mock.timers.tick(300); // The second control is held before its first move.
  ui.setPassHorizonMask([{ az: 0, minEl: 10 }]);
  mock.timers.tick(1000);
  assert.equal(refreshes, 1, 'the previous timer must not interrupt a drag');
  ui.passFilterInteracting = false;
  ui.onFilterInteractionEnd?.();
  mock.timers.tick(499);
  assert.equal(refreshes, 1);
  mock.timers.tick(1);
  assert.equal(refreshes, 2);
  ui.nearbyPasses = [refined];
  assert.equal(ui.selectedPass, refined, 'matching pass reappears without deep proxying sky samples');
  ui.setPassMinEl(25);
  moved(site);
  mock.timers.tick(500);
  assert.equal(refreshes, 3, 'filter and location edits share one replacement job');
  ui.nearbyPasses = [refined];
  assert.equal(ui.selectedPass, null, 'a changed observer ends the old choice even during a filter edit');
} finally {
  mock.timers.reset();
  ui.onFiltersChanged = null;
  ui.resetPassFilters();
}
console.log('ok   mobile chart visibility, immediate invalidation and one replacement per group of edits');

// Drive the real selection actions and frame update independently. A worker
// message can land after a click but before the next frame, especially on a phone.
{
  const app = readFileSync('src/app.ts', 'utf8');
  const methods = app.slice(app.indexOf('private selectSat('), app.indexOf('private activeLock =')) +
    app.slice(app.indexOf('private passFilterParams('), app.indexOf('\n  }', app.indexOf('private requestPasses(')) + 4);
  const callbacks = app.slice(app.indexOf('this.forecasts.selected.onResult ='), app.indexOf('// Nearby pass predictor'));
  const code = transformSync('class Tracker {' + methods + ' attach() {' + callbacks + '} } Tracker', { loader: 'ts' }).code;
  const timeStore = { epoch: request.startEpoch, paused: true };
  const Tracker = runInNewContext(code, {
    uiStore: ui, timeStore, observerStore: { location: site, isSet: true }, performance,
    TargetLock: { SAT: 1 }, feedbackStore: { fire() {} }, FeedbackEvent: {},
  });
  const tracker = Object.assign(new Tracker(), {
    forecasts, selectedSats: new Set(), selectedSatsVersion: 0, lastPassSatsVersion: -1,
  });
  const station = old[1], telescope = old[0];
  tracker.attach();
  ui.setPassesTab('selected');
  ui.singleSelectMode = false;
  const frame = () => { ui.selectedSatCount = tracker.selectedSats.size; tracker.updatePassForecasts(); };
  forecasts.watchInputs(site, () => tracker.requestPasses());
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const before = TestWorker.requests;
    tracker.selectSat(station);
    frame();
    for (let i = 0; i < 4; i++) {
      ui.onRequestPasses?.();
      tracker.selectSat(station);
      frame();
    }
    const scans = TestWorker.requests - before;
    const late = TestWorker.latest;
    tracker.deselectSat(station);
    late.reply({ type: 'result', passes: [iss] });
    const stale = ui.passes.length;
    assert.ok(!ui.passesComputing && ui.selectedSatCount === 0);
    frame();

    tracker.selectSat(station);
    frame();
    TestWorker.latest.reply({ type: 'result', passes: [iss] });
    ui.selectedPassIdx = 0;
    ui.setPassMinEl(5);
    tracker.clearSelection();
    frame();
    tracker.selectSat(station);
    frame();
    mock.timers.tick(500);
    TestWorker.latest.reply({ type: 'result', passes: [iss] });
    const restored = ui.selectedPass !== null;
    console.log('     pending scans, stale rows, restored choice:', scans, stale, restored);
    assert.equal(scans, 1);
    assert.ok(late.terminated && stale === 0);
    assert.equal(restored, false, 'a filter delay must not swallow a deselection');

    tracker.selectSat(telescope);
    frame();
    const both = TestWorker.latest;
    assert.equal(ui.passes[0], iss, 'rows for satellites still selected remain visible');
    assert.deepEqual(Array.from(both.request.satellites, sat => sat.noradId), [25544, 20580]);
    ui.singleSelectMode = true;
    tracker.selectSat(telescope);
    both.reply({ type: 'result', passes: [early, iss] });
    assert.ok(both.terminated && !ui.passes.length);
    frame();
    const december = TestWorker.latest;
    assert.equal(december.request.satellites[0].colorIndex, 0);
    ui.toggleSatVisibility(telescope.noradId);
    const hiddenVersion = ui.hiddenSelectedSatsVersion;
    tracker.selectSat(telescope);
    frame();
    assert.ok(!ui.hiddenSelectedSats.size && ui.hiddenSelectedSatsVersion > hiddenVersion);
    assert.equal(TestWorker.latest, december, 'revealing a hidden orbit keeps its scan');
    timeStore.epoch = 27001.5;
    frame();
    assert.ok(december.terminated && TestWorker.latest.request.startEpoch === timeStore.epoch);
    const january = TestWorker.latest;
    timeStore.epoch += 4;
    ui.onRequestPasses?.();
    assert.ok(january.terminated && TestWorker.latest.request.startEpoch === timeStore.epoch);
    console.warn = () => {};
    TestWorker.latest.onerror?.({ message: 'test failure' });
    assert.ok(ui.passesFailed);
    ui.onRequestPasses?.();
    const fresh = pass(telescope.noradId, timeStore.epoch + 0.5);
    TestWorker.latest.reply({ type: 'result', passes: [fresh] });
    assert.ok(!ui.passesFailed && ui.passes[0] === fresh);
    ui.setPassesTab('nearby');
    ui.nearbyPasses = [fresh];
    ui.selectedPassIdx = 0;
    tracker.clearSelection();
    assert.equal(ui.selectedPass, fresh, 'a Nearby choice is independent of selection');
  } finally {
    console.warn = warn;
    forecasts.selected.dispose();
    ui.onFiltersChanged = null;
    ui.resetPassFilters();
    mock.timers.reset();
  }
}
console.log('ok   reselection shares pending work, removal rejects late replies, time jumps and retry start fresh scans');

class FilterChart extends EventTarget {
  captured: number | null = null;
  setPointerCapture(id: number) { this.captured = id; }
  hasPointerCapture(id: number) { return this.captured === id; }
  releasePointerCapture() { this.captured = null; }
}
const chart = new FilterChart();
const page = Object.assign(new EventTarget(), { hidden: false });
const view = new EventTarget();
Object.assign(globalThis, { document: page, window: view });
function pointer(type: string, pointerId = 1) {
  return Object.assign(new Event(type, { cancelable: true }), {
    pointerId, isPrimary: pointerId === 1, button: 0,
  }) as PointerEvent;
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur', 'visibilitychange', 'pagehide', 'close']) {
  let releases = 0;
  let changes = 0;
  ui.onFilterInteractionEnd = () => { releases++; };
  ui.onFiltersChanged = () => { if (!ui.passFilterInteracting) changes++; };
  const stop = beginFilterDrag(chart as unknown as HTMLCanvasElement,
    pointer('pointerdown'), ui, () => ui.setPassAzRange(45, 135), () => {});
  assert.ok(stop && ui.passFilterInteracting);
  chart.dispatchEvent(pointer('pointermove', 2));
  chart.dispatchEvent(pointer('pointerup', 2));
  assert.ok(ui.passFilterInteracting && !ui.hasActivePassFilters);
  chart.dispatchEvent(pointer('pointermove'));
  assert.ok(ui.hasActivePassFilters && changes === 0);
  if (event === 'close') stop();
  else if (event === 'visibilitychange') {
    page.hidden = true;
    page.dispatchEvent(new Event(event));
    page.hidden = false;
  } else if (event === 'blur' || event === 'pagehide') view.dispatchEvent(new Event(event));
  else chart.dispatchEvent(pointer(event));
  stop();
  assert.equal(chart.captured, null);
  assert.equal(releases, 1);
  assert.equal(ui.passFilterInteracting, false);
  ui.resetPassFilters();
  chart.dispatchEvent(pointer('pointermove'));
  assert.equal(ui.hasActivePassFilters, false);
  assert.equal(changes, 1);
}
console.log('ok   interrupted filter drags release once and reset still requests a new forecast');
console.log('all good');
