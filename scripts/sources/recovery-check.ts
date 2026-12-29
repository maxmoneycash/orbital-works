/** Drive the tracker's catalogue lifecycle with the real loader and a disconnected fixture. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getEventListeners } from 'node:events';
import { runInNewContext } from 'node:vm';
import { mock } from 'node:test';
import { transformSync } from 'esbuild';
import { epochToUnix } from '../../src/astro/epoch';
import { refreshSelection } from '../../src/data/selection';
import { browser, cache, clock, fail, HOUR, key, requested, setResponse, SourceLoader, store, tle, visual } from './fixture';

const page = Object.assign(new EventTarget(), { hidden: false });
const view = new EventTarget();
Object.assign(globalThis, {
  addEventListener: view.addEventListener.bind(view),
  removeEventListener: view.removeEventListener.bind(view),
});
const uiStore = { satelliteList: [] as any[], satCount: 0, hiddenSelectedSats: new Set(), forgetRemovedPass() {} };
const app = readFileSync('src/app.ts', 'utf8');
const methods = app.slice(app.indexOf('private sourceLoader ='), app.indexOf('private setEarthVisible('));
const code = transformSync('class Tracker {' + methods + '} Tracker', { loader: 'ts' }).code;
const Tracker = runInNewContext(code, {
  window: view, document: page, navigator: browser, uiStore, sourcesStore: store, SourceLoader,
  loadStdmag() {}, loadSatnogs() {},
  refreshSelection, epochToUnix, applyStdmag() {}, classifyShell() {}, EARTH_RADIUS_EQ_KM: 6378,
  feedbackStore: { fire() {} }, FeedbackEvent: {},
});
let builds = 0, clears = 0;
const tracker = Object.assign(new Tracker(), {
  gameSats: [], satellites: [], selectedSats: new Set(), selectedSatsVersion: 0,
  tracker: { replaceSatellites() {} }, timeSystem: {}, orbitRenderer: { precomputeOrbits() { builds++; } },
  forecasts: { clearSelected() { clears++; } }, refreshNearbyPasses() {},
  exitSatLock() { this.lockedSat = null; },
});
const settle = () => new Promise(resolve => setImmediate(resolve));
const network = (online: boolean) => {
  browser.onLine = online;
  view.dispatchEvent(new Event(online ? 'online' : 'offline'));
};
const names = () => Array.from(uiStore.satelliteList, s => s.name);
const stations = 'celestrak:stations';
store.load();
store.enableAllSources([visual, stations, 'celestrak:weather']);
store.onSourcesChange = (id?: string) => tracker.sourceLoader.invalidate(id);
cache.set(key, { data: tle('Last good'), ts: clock.now - 2 * HOUR });
cache.set('orbital_tle_stations', { data: tle('Fresh').replaceAll('25544', '25545'), ts: clock.now });
browser.onLine = false;
tracker.watchSourceRecovery();
await tracker.loadSources();
requested();
assert.deepEqual(names(), ['Fresh', 'Last good']);
const first = uiStore.satelliteList[1];
tracker.lockedSat = first;
tracker.selectedSats.add(first);
const fresh = uiStore.satelliteList[0];
setResponse(() => new Response(tle('Updated')));
network(true);
await settle();
requested(); // Maps are still loading.
page.hidden = true;
tracker.loaded = true;
tracker.recoverSources();
await settle();
requested();
page.hidden = false;
page.dispatchEvent(new Event('visibilitychange'));
await settle();
console.log('reconnected groups:', store.enabledSources.filter((s: any) => store.loadStates.get(s.id)?.source === 'mirror').length);
assert.equal(store.loadState, 'cached');
assert.deepEqual(names(), ['Fresh', 'Updated']);
assert.equal(uiStore.satelliteList[0], fresh);
assert.equal(tracker.lockedSat, uiStore.satelliteList[1]);
assert(tracker.selectedSats.has(tracker.lockedSat));
requested('mirror.test', 'mirror.test');
console.log('ok   offline startup, early reconnect and visible recovery skip the intact group and retain the lock');

store.enableAllSources([visual]);
await tracker.loadSources();
const last = tracker.lockedSat;
const priorBuilds = builds, priorClears = clears;
let aborted = false;
mock.timers.enable({ apis: ['setTimeout'] });
try {
  setResponse((_, options) => ({
    ok: true, status: 200, text: () => new Promise((_, reject) => {
      options.signal!.addEventListener('abort', () => { aborted = true; reject(Error('lost connection')); });
    }),
  } as Response));
  const refresh = tracker.loadSources(true);
  await settle();
  const count = uiStore.satCount;
  network(false);
  await settle();
  let elapsed = 0;
  while (store.loading && elapsed < 20_000) {
    mock.timers.tick(10_000);
    elapsed += 10_000;
    await settle();
  }
  await refresh;
  console.log('after disconnect:', { elapsed, count, builds: builds - priorBuilds, clears: clears - priorClears });
  assert(aborted);
  assert.equal(elapsed, 0);
  assert.equal(count, 1);
  assert.equal(store.loadState, 'stale');
  assert.equal(tracker.lockedSat, last);
  assert.equal(builds, priorBuilds);
  assert.equal(clears, priorClears);
  assert.equal(getEventListeners(view, 'offline').length, 0);
  requested('mirror.test');
} finally { mock.timers.reset(); }

setResponse(fail);
network(true);
await settle();
requested('mirror.test', 'direct.test');
assert.equal(store.loadState, 'stale');
assert.equal(builds, priorBuilds);
assert.equal(clears, priorClears);
assert.equal(tracker.lockedSat, last);
page.dispatchEvent(new Event('visibilitychange'));
await settle();
requested();
console.log('ok   interrupted body falls back immediately without resetting orbits, passes, counts or selection');

network(false);
page.hidden = true;
network(true);
store.disableAllSources();
await tracker.loadSources();
page.hidden = false;
page.dispatchEvent(new Event('visibilitychange'));
await settle();
requested();
assert.equal(store.loadState, 'none');
assert.deepEqual(names(), []);
console.log('ok   clearing sources while hidden cancels pending recovery');
