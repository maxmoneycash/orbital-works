/** Real sources store and orbital parser with in-memory storage, local responses and a fixed clock. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, transform } from 'esbuild';
import { compileModule } from 'svelte/compiler';

const { outputFiles } = await build({
  stdin: { contents: `
    export { getEpochAgeInfo } from './ui/shared/source-age';
    export { SourceLoader } from './data/source-loader';
    export { sourcesStore } from './stores/sources.svelte';
    export { evictExpiredTLECaches, fetchTLEData, fetchCustomTLE, cachedTleSatCount, cachedTleHasNorad } from './data/tle-loader';
    export { applyStdmag, onCatalogRefresh, loadSatnogs, loadStdmag } from './data/catalog';
    export { getSatnogsSearchIndex, getTransmitters, getSatellitesByFreqRange } from './data/satnogs';
    export { cache } from './data/cache-db';
  `, resolveDir: 'src' },
  bundle: true, platform: 'node', format: 'esm', write: false,
  define: {
    __TLE_CACHE_MAX_AGE_H__: '1', __TLE_CACHE_EVICT_AGE_H__: '24',
    __SATNOGS_BASE__: '""', __DATA_MIRROR__: '"https://mirror.test"', __CELESTRAK_BASE__: '"https://direct.test"',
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
export const { getEpochAgeInfo, SourceLoader, sourcesStore: store, evictExpiredTLECaches, cache,
  fetchTLEData, fetchCustomTLE, cachedTleSatCount, cachedTleHasNorad,
  applyStdmag, onCatalogRefresh, loadSatnogs, loadStdmag, getSatnogsSearchIndex, getTransmitters, getSatellitesByFreqRange } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

export const clock = { now: Date.UTC(2026, 11, 26, 12) };
Date.now = () => clock.now;
export const local = new Map<string, string>();
export const hosts: string[] = [];
let respond: (host: string, options: RequestInit) => Response | Promise<Response>;
export function setResponse(fn: typeof respond) { respond = fn; }
export const browser = { onLine: true };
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

export const tle = (name: string) => name + '\n' +
  '1 25544U 98067A   24001.51868056  .00013135  00000-0  24232-3 0  9996\n' +
  '2 25544  51.6433 338.7196 0002454  10.2299  71.9405 15.50029376432393\n';
export const visual = 'celestrak:visual';
export const key = 'orbital_tle_visual';
export const HOUR = 3_600_000;
export const fail = () => new Response('', { status: 503 });
export function requested(...expected: string[]) { assert.deepEqual(hosts.splice(0), expected); }
