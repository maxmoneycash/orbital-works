/** Run with npx tsx scripts/sources/check.ts. Real store and orbital parser,
 * local responses and a fixed clock. No live network requests or browser. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, transform } from 'esbuild';
import { compileModule } from 'svelte/compiler';

const { outputFiles } = await build({
  stdin: { contents: `
    export { getEpochAgeInfo } from './ui/shared/source-age';
    export { SourceLoader } from './data/source-loader';
    export { sourcesStore } from './stores/sources.svelte';
    export { evictExpiredTLECaches } from './data/tle-loader';
    export { applyStdmag, onCatalogRefresh, loadSatnogs, loadStdmag } from './data/catalog';
    export { cache } from './data/cache-db';
  `, resolveDir: 'src' },
  bundle: true, platform: 'node', format: 'esm', write: false,
  define: {
    __TLE_CACHE_MAX_AGE_H__: '1', __TLE_CACHE_EVICT_AGE_H__: '24',
    __DATA_MIRROR__: '"https://mirror.test"', __CELESTRAK_BASE__: '"https://direct.test"',
  },
  plugins: [{ name: 'local-test', setup(b) {
    b.onLoad({ filter: /sources\.svelte\.ts$/ }, async ({ path }) => {
      const js = await transform(readFileSync(path, 'utf8'), { loader: 'ts' });
      return { contents: compileModule(js.code, { filename: path, generate: 'client' }).js.code };
    });
    b.onLoad({ filter: /cache-db\.ts$/ }, () => ({ contents: `
      export const cache = new Map();
      export const cacheGet = async key => cache.get(key), cacheGetRaw = cacheGet;
      export const cachePut = async (key, value) => cache.set(key, value), cachePutRaw = cachePut;
      export const cacheDelete = async key => cache.delete(key);
      export const cacheKeys = async () => Array.from(cache.keys());
    ` }));
  } }],
});
const { getEpochAgeInfo, SourceLoader, sourcesStore: store, evictExpiredTLECaches, cache,
  applyStdmag, onCatalogRefresh, loadSatnogs, loadStdmag } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

let now = Date.UTC(2026, 11, 26, 12);
Date.now = () => now;
const local = new Map<string, string>();
const hosts: string[] = [];
let respond: (host: string, options: RequestInit) => Response | Promise<Response>;
const browser = { onLine: true };
Object.defineProperty(globalThis, 'navigator', { value: browser });
Object.assign(globalThis, {
  location: { href: 'https://tracker.test/' },
  localStorage: {
    getItem: (key: string) => local.get(key),
    setItem: (key: string, value: string) => local.set(key, value),
  },
  fetch: async (url: string, options: RequestInit) => {
    const host = new URL(url).host;
    hosts.push(host);
    return respond(host, options);
  },
});

const tle = (name: string) => name + '\n' +
  '1 25544U 98067A   24001.51868056  .00013135  00000-0  24232-3 0  9996\n' +
  '2 25544  51.6433 338.7196 0002454  10.2299  71.9405 15.50029376432393\n';
const visual = 'celestrak:visual';
const key = 'orbital_tle_visual';
const HOUR = 3_600_000;
const fail = () => new Response('', { status: 503 });
function requested(...expected: string[]) { assert.deepEqual(hosts.splice(0), expected); }
store.load();
let loader = new SourceLoader(store);
store.onSourcesChange = (id?: string) => loader.invalidate(id);
const firstName = async (id: string, refresh = false) => (await loader.load(refresh))?.get(id)?.[0]?.name;

respond = fail;
assert.equal(await firstName(visual), undefined);
assert.equal(store.loadState, 'failed');
await loader.load();
requested('mirror.test', 'direct.test');
respond = () => new Response(tle('ISS'));
assert.equal(await firstName(visual, true), 'ISS');
assert.equal(store.loadState, 'fresh');
requested('mirror.test');
console.log('ok   failed startup tries each host once and waits for manual retry');

loader = new SourceLoader(store);
assert.equal(await firstName(visual), 'ISS');
assert.equal(store.loadState, 'cached');
requested();
respond = (_, options) => new Response(tle(options.cache === 'no-cache' ? 'Updated' : 'Old'));
assert.equal(await firstName(visual, true), 'Updated');
assert.equal(store.loadState, 'fresh');
requested('mirror.test');
console.log('ok   normal load uses a fresh cache and explicit refresh revalidates');

const saved = now;
const visualAge = () => getEpochAgeInfo({ id: visual });
const initial = store.loadStates.get(visual);
const initialMetrics = initial.epochAge;
const initialLabel = visualAge().label;
assert.equal(store.sampleAge(), true);
for (let i = 1; i < 120; i++) {
  now = saved + i * 500;
  assert.equal(store.sampleAge(), false);
}
now = saved + 60_000;
assert.equal(store.sampleAge(), true);
assert.match(visualAge().tooltip, />1m<\/span> ago/);
now = saved + HOUR;
assert.equal(store.sampleAge(), true);
assert.equal(store.loadState, 'fresh');
now += 1;
assert.equal(store.sampleAge(), true);
assert.equal(store.loadState, 'stale');
assert.equal(store.oldestStaleAt, saved);
assert.equal(visualAge().label, 'Stale 1h');
assert.match(visualAge().tooltip, /check for newer data/);
assert.doesNotMatch(visualAge().tooltip, /Refresh failed/);
now = saved - 10_000;
assert.equal(store.sampleAge(), true);
assert.equal(visualAge().label, 'Check clock');
now = saved;
assert.equal(store.sampleAge(), true);
assert.equal(store.loadState, 'fresh');
assert.equal(visualAge().label, initialLabel);
console.log('ok   idle samples are skipped, cache bounds match disk and a reversed clock recovers');

now = saved + 25 * HOUR;
browser.onLine = false;
assert.equal(store.sampleAge(), true);
assert.equal(await firstName(visual), 'Updated');
assert.equal(store.loadState, 'stale');
assert.equal(store.oldestStaleAt, saved);
assert.equal(visualAge().label, 'Stale 1d');
const expectedDays = Math.floor((initialMetrics.avgMs + 25 * HOUR) / (24 * HOUR));
assert.match(visualAge().tooltip, new RegExp('Average.*>' + expectedDays + 'd<'));
assert.equal(store.loadStates.get(visual).epochAge, initialMetrics);
assert.equal(store.loadStates.get(visual), initial);
browser.onLine = true;
assert.equal(await firstName(visual), 'Updated');
requested();
console.log('ok   after 25 hours offline, in-memory ages advance without rebuilding metrics or fetching');

cache.set('orbital_tle_inactive', cache.get(key));
await evictExpiredTLECaches(store.enabledSources);
assert.equal(cache.has('orbital_tle_inactive'), false);
assert.equal(cache.has(key), true);
respond = () => new Response('<html>Service unavailable</html>');
loader = new SourceLoader(store);
assert.equal(await firstName(visual), 'Updated');
assert.equal(store.loadState, 'stale');
assert.equal(store.oldestStaleAt, saved);
assert.match(visualAge().tooltip, /Refresh failed/);
assert.equal(cache.get(key).ts, saved);
requested('mirror.test', 'direct.test');
browser.onLine = false;
loader = new SourceLoader(store);
assert.equal(await firstName(visual), 'Updated');
requested();
browser.onLine = true;
respond = () => new Response(tle('Recovered'));
assert.equal(await firstName(visual, true), 'Recovered');
assert.equal(visualAge().stale, false);
assert.equal(store.oldestStaleAt, null);
assert.equal(store.loadState, 'fresh');
requested('mirror.test');
cache.delete(key);
respond = fail;
assert.equal(await firstName(visual, true), 'Recovered');
assert.equal(store.loadState, 'stale');
assert.equal(store.oldestStaleAt, now);
cache.set(key, { data: tle('Older on disk'), ts: saved });
assert.equal(await firstName(visual, true), 'Recovered');
assert.equal(store.oldestStaleAt, now);
requested('mirror.test', 'direct.test', 'mirror.test', 'direct.test');
console.log('ok   active stale fallback survives eviction, invalid responses, offline and missing storage');

cache.set(key, { ts: now, data: '[malformed' });
loader = new SourceLoader(store);
let release!: (response: Response) => void;
let started!: () => void;
const began = new Promise<void>(resolve => { started = resolve; });
respond = () => new Promise(resolve => { release = resolve; started(); });
const pending = loader.load();
await began;
const coalesced = loader.load(true);
store.disableAllSources();
assert.equal(store.loadStates.get(visual).status, 'idle');
assert.equal((await loader.load()).size, 0);
assert.equal(store.loading, false);
assert.equal(store.loadState, 'none');
store.toggleSource(visual);
respond = () => new Response(tle('Current'));
assert.equal(await firstName(visual), 'Current');
release(new Response(tle('Superseded')));
assert.equal(await pending, null);
assert.equal(await coalesced, null);
assert.equal(cache.get(key).data, tle('Current'));
assert.equal(await firstName(visual), 'Current');
requested('mirror.test', 'mirror.test');
console.log('ok   corrupted cache recovers and disabled or superseded requests cannot publish');

store.disableAllSources();
const id = store.addCustomUrl('Station', 'https://custom.test/feed');
respond = () => new Response(tle('Custom'));
assert.equal(await firstName(id), 'Custom');
now += 2 * HOUR;
store.sampleAge();
assert.equal(store.oldestStaleAt, null);
assert.equal(getEpochAgeInfo({ id }).stale, false);
respond = fail;
loader = new SourceLoader(store);
assert.equal(await firstName(id), 'Custom');
assert.equal(store.loadState, 'stale');
await store.convertToText(id, tle('Converted'));
assert.equal(await firstName(id), 'Converted');
await store.updateCustomText(id, tle('Edited'));
assert.equal(await firstName(id), 'Edited');
now += 2 * HOUR;
store.sampleAge();
assert.equal(getEpochAgeInfo({ id }).stale, false);
assert.equal(store.loadState, 'fresh');
assert.equal(store.oldestStaleAt, null);
requested('custom.test', 'custom.test');
console.log('ok   custom URL fallback, conversion and text edits take effect on the next load');

store.enableAllSources([visual]);
const limited = (after: string) => new Response('', { status: 429, headers: { 'Retry-After': after } });
respond = host => host === 'mirror.test' ? fail() : limited('120');
assert.equal(await firstName(visual, true), 'Current');
assert.equal(store.loadStates.get(visual).rateLimited, true);
assert.match(visualAge().tooltip, /Rate limited/);
requested('mirror.test', 'direct.test');
respond = () => new Response(tle('Mirror'));
assert.equal(await firstName(visual, true), 'Mirror');
requested('mirror.test');
respond = () => limited(new Date(now + 60_000).toUTCString());
assert.equal(await firstName(visual, true), 'Mirror');
requested('mirror.test');
assert.equal(await firstName(visual, true), 'Mirror');
requested();
now += 61_000;
respond = host => host === 'mirror.test' ? fail() : new Response(tle('Direct'));
assert.equal(await firstName(visual, true), 'Mirror');
requested('mirror.test');
now += 60_000;
assert.equal(await firstName(visual, true), 'Direct');
requested('mirror.test', 'direct.test');
assert.equal(store.loadState, 'fresh');
assert.equal(store.oldestStaleAt, null);
console.log('ok   429 cooldowns respect seconds and HTTP dates independently, even on manual refresh');

respond = host => host === 'mirror.test' ? fail() : new Response('', { status: 403 });
assert.equal(await firstName(visual, true), 'Direct');
requested('mirror.test', 'direct.test');
assert.equal(await firstName(visual, true), 'Direct');
requested('mirror.test');
now += HOUR;
respond = host => host === 'mirror.test' ? fail() : new Response(tle('Back'));
assert.equal(await firstName(visual, true), 'Back');
requested('mirror.test', 'direct.test');
console.log('ok   a direct 403 imposes a one-hour cooldown without blocking the mirror');

const selected = [{ noradId: 25544, stdMag: null }];
const metadata: string[] = [];
onCatalogRefresh((name: string) => {
  metadata.push(name);
  if (name === 'stdmag') assert.equal(applyStdmag(selected), true);
});
assert.equal(applyStdmag(selected), false);
cache.set('threescope_catalog_stdmag', { ts: now, data: '{"25544":-1.3}' });
await loadStdmag();
assert.equal(selected[0].stdMag, -1.3);
assert.equal(applyStdmag(selected), false, 'unchanged brightness should not require a new prediction');
respond = () => new Response('{"25544":{"tx":[["FM",145825000,"FM","Amateur"]]}}');
await loadSatnogs();
await loadSatnogs();
assert.deepEqual(metadata, ['stdmag', 'satnogs']);
requested('mirror.test');
console.log('ok   late cached brightness and fetched frequency data each notify prediction consumers once');
