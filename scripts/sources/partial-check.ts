/** Fixtures exercise the real group parser, fallback chain and cache writes. */
import assert from 'node:assert/strict';
import { orbitOmm } from '../../src/game/sim';
import {
  browser, cache, cachedTleHasNorad, cachedTleSatCount, clock, fail, fetchCustomTLE, fetchTLEData,
  HOUR, key, requested, setResponse, SourceLoader, store, tle,
} from './fixture';

const orbit = { altKm: 525, incDeg: 97, t0: clock.now / 1000, raanDeg: 43, u0Deg: 25 };
const a = orbitOmm(orbit, 'A', 12345);
const b = orbitOmm(orbit, 'B', 12346);
const both = JSON.stringify([a, b]);
const single = JSON.stringify([a]);
const mixed = JSON.stringify([a, { ...b, MEAN_MOTION: 'invalid' }]);
const csv = [Object.keys(a), Object.values(a)].map(row => row.join(',')).join('\n');
const kvn = Object.entries(a).map(([k, v]) => k + ' = ' + v).join('\n');
const [, line1, line2] = tle('ISS').split('\n');
const complete = { data: both, ts: clock.now - 3 * HOUR, count: 2 };
const partials: [string, string, number?][] = [
  ['HTTP partial content', single, 206],
  ['OMM skipped row', JSON.stringify([a, null])],
  ['OMM invalid orbit', mixed],
  ['OMM null angle', JSON.stringify([a, { ...b, INCLINATION: null }])],
  ['TLE missing line 2', tle('ISS') + line1],
  ['TLE truncated mean motion', tle('ISS') + line1 + '\n' + line2.slice(0, 54)],
  ['TLE mismatched pair', tle('ISS') + line1 + '\n' + line2.replace('25544', '12345')],
  ['CSV short row', csv + '\nB,2026-001A'],
  ['KVN incomplete entry', kvn + '\nOBJECT_NAME = B'],
];
for (const [label, data, status = 200] of partials) {
  cache.set(key, complete);
  setResponse(host => host === 'mirror.test' ? new Response(data, { status }) : fail());
  const result = await fetchTLEData('visual', undefined, true);
  assert.equal(cache.get(key), complete, label);
  assert.equal(result.source, 'stale-cache', label);
  assert.equal(result.fetchedAt, complete.ts, label);
  assert.equal(result.satellites.length, 2, label);
  assert.ok(!result.partial, label);
  requested('mirror.test', 'direct.test');
}
console.log('ok  ', partials.length, 'partial replies retained both cached orbits and their original timestamp');

for (const damaged of [{ data: mixed, count: 1 }, { data: single, count: 2 }]) {
  cache.set(key, { ...damaged, ts: clock.now });
  browser.onLine = false;
  const saved = await fetchTLEData('visual');
  requested();
  assert.equal(saved.source, 'stale-cache');
  assert.equal(saved.partial, true);
  assert.deepEqual(saved.satellites.map((s: { name: string }) => s.name), ['A']);
  browser.onLine = true;
  setResponse(host => new Response(host === 'mirror.test' ? mixed : both));
  const restored = await fetchTLEData('visual');
  requested('mirror.test', 'direct.test');
  assert.equal(restored.source, 'network');
  assert.equal(cache.get(key).data, both);
}
console.log('ok   partial cache remains usable offline and yields to the next complete provider online');

// A catalogue may legitimately shrink. Never compare a new count to an older download.
for (const data of [single, csv, kvn, tle('ISS'), line1 + '\n' + line2, '[]']) {
  setResponse(() => new Response(data));
  const result = await fetchTLEData('visual', undefined, true);
  assert.equal(result.source, 'mirror');
  assert.equal(result.satellites.length, data === '[]' ? 0 : 1);
  assert.equal(cache.get(key).data, data);
}
const custom = () => fetchCustomTLE('sample', 'https://custom.test/feed', true, new AbortController().signal);
setResponse(() => new Response(both));
assert.equal((await custom()).source, 'url');
setResponse(() => new Response(mixed));
assert.equal((await custom()).source, 'stale-cache');
assert.equal(cache.get('orbital_tle_custom_sample').data, both);
console.log('ok   smaller complete groups, explicit empty arrays and custom URLs preserve their semantics');

// One damaged row in a new group should not hide all the others. An intact
// group in memory still takes precedence when persistent storage failed.
store.load();
cache.delete(key);
const loader = new SourceLoader(store);
setResponse(host => host === 'mirror.test' ? new Response(mixed) : fail());
const usable = await loader.load();
assert.equal(usable.get('celestrak:visual').length, 1);
assert.equal(store.loadState, 'partial');
assert.equal(cache.has(key), false);
setResponse(() => new Response(both));
const intact = await loader.load(true);
assert.equal(store.loadState, 'fresh');
cache.delete(key);
clock.now += 1000;
setResponse(() => new Response(mixed));
assert.equal((await loader.load(true)).get('celestrak:visual'), intact.get('celestrak:visual'));
assert.equal(store.loadState, 'stale');
assert.equal(cache.has(key), false);
console.log('ok   incomplete downloads remain usable only when no intact disk or memory fallback exists');

// The database recommends disabled sources by ID, then looks up their sizes before switching.
const id = await store.addCustomFile('My station', tle('ISS'));
store.disableAllSources();
const textKey = 'orbital_source_text_' + id;
cache.set(key, { data: JSON.stringify([{ ...a, NORAD_CAT_ID: 255440 }]), ts: clock.now, count: 1 });
assert.equal(await cachedTleHasNorad(key, 25544), false);
assert.equal(await cachedTleHasNorad(textKey, 25544), true);
assert.equal(await cachedTleSatCount(textKey), 1);
store.toggleSource(id);
const selected = await new SourceLoader(store).load();
assert.equal(selected.get(id)[0].noradId, 25544);
for (const data of [JSON.stringify([{ ...a, NORAD_CAT_ID: '12345' }]), csv, kvn]) {
  cache.set(textKey, data);
  assert.equal(await cachedTleHasNorad(textKey, 12345), true);
  assert.equal(await cachedTleHasNorad(textKey, 1234), false);
  assert.equal(await cachedTleHasNorad(textKey, 97), false); // inclination, not ID
  assert.equal(await cachedTleSatCount(textKey), 1);
}
console.log('ok   disabled source suggestions match the exact ID and raw text can be counted and enabled');

cache.delete(key);
setResponse(host => host === 'mirror.test' ? new Response('', { status: 429 }) : fail());
await assert.rejects(fetchTLEData('visual'), { rateLimited: true });
console.log('ok   an unavailable direct host preserves the mirror cooldown for in-memory fallback');
