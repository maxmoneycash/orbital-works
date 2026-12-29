/** Interrupt real source loads using the local store, cache and fetch fixtures. */
import assert from 'node:assert/strict';
import {
  SourceLoader, store, browser, cache, clock, fail, HOUR, key, requested, setResponse, tle, visual,
} from './fixture';

store.load();
const loader = new SourceLoader(store);
store.onSourcesChange = (id?: string) => loader.invalidate(id);
const state = () => store.loadStates.get(visual);
const retryVisual = new Set([visual]);

// The command palette can request a refresh while startup is reading IndexedDB.
cache.set(key, { ts: clock.now, data: tle('Saved') });
setResponse((_, options) => new Response(tle(options.cache === 'no-cache' ? 'Current' : 'Old')));
const reading = loader.load();
const refreshing = loader.load(true);
const current = (await loader.load(true)).get(visual);
assert.equal(current[0].name, 'Current');
assert.equal(await reading, null);
assert.equal(await refreshing, null);
requested('mirror.test');
console.log('ok   overlapping refreshes during a cache read revalidate exactly once');

const initial = state();
clock.now += 2 * HOUR;
store.sampleAge();
cache.set(key, { ts: clock.now - 4 * HOUR, data: tle('Older on disk') });
let release!: (response: Response) => void;
setResponse(() => new Promise(resolve => { release = resolve; }));
const stalled = loader.load(true);
assert.deepEqual(state(), { ...initial, status: 'loading' });
store.toggleSource(visual);
store.toggleSource(visual);
browser.onLine = false;
assert.equal((await loader.load()).get(visual), current);
assert.equal(state(), initial);
assert.equal(store.loadState, 'stale');
assert.equal(store.loading, false);
release(new Response(tle('Cancelled')));
assert.equal(await stalled, null);
assert.equal(state(), initial);
requested('mirror.test');
console.log('ok   a rapid reversal keeps the displayed orbit, count and age through an interrupted refresh');

// A completed switch must release the disabled group. Coming back offline
// with no storage should now fail, leaving the other two sources intact.
browser.onLine = true;
const url = store.addCustomUrl('Custom', 'https://custom.test/data');
const file = await store.addCustomFile('Text', tle('Imported'));
store.toggleSource(visual);
setResponse(() => new Response(tle('URL')));
const others = await loader.load();
assert.equal(others.has(visual), false);
cache.delete(key);
browser.onLine = false;
store.toggleSource(visual);
assert.equal((await loader.load()).get(visual).length, 0);
assert.equal(state().status, 'error');
requested('custom.test');
browser.onLine = true;
setResponse(() => new Promise(resolve => { release = resolve; }));
const online = loader.load(retryVisual);
const joined = loader.load(retryVisual);
release(new Response(tle('Recovered')));
const recovered = await joined;
assert.equal(await online, null);
assert.equal(recovered.get(visual)[0].name, 'Recovered');
assert.equal(recovered.get(url), others.get(url));
assert.equal(recovered.get(file), others.get(file));
requested('mirror.test');
console.log('ok   reconnect joins one request for the missing group without reloading healthy URL or text sources');

// The slow feed starts first. Refresh must still check the other enabled
// group, but pressing it again while the feed is blocked must not check twice.
setResponse(host => host === 'custom.test' ? new Promise(resolve => { release = resolve; }) : new Response(tle('Latest')));
const targeted = loader.load(new Set([url]));
let ready!: () => void;
const visualReady = new Promise<void>(resolve => { ready = resolve; });
const first = loader.load(true, () => { if (state().status === 'loaded') ready(); });
await visualReady;
const second = loader.load(true);
release(new Response(tle('Slow')));
const latest = await second;
assert.equal(await targeted, null);
assert.equal(await first, null);
assert.equal(latest.get(visual)[0].name, 'Latest');
assert.equal(latest.get(url)[0].name, 'Slow');
requested('custom.test', 'mirror.test');
console.log('ok   manual refresh during targeted recovery checks each enabled feed once, including the faster one');

const saved = state();
clock.now += 60_000;
cache.set(key, { ts: clock.now, data: tle('Partial'), count: 2 });
setResponse(fail);
assert.equal((await loader.load(retryVisual)).get(visual), latest.get(visual));
assert.equal(state().fetchedAt, saved.fetchedAt);
assert.equal(state().epochAge, saved.epochAge);
assert.ok(!state().partial);
assert.equal(state().source, 'stale-cache');
cache.delete(key);
setResponse(host => host === 'mirror.test' ? new Response('', { status: 429 }) : fail());
assert.equal((await loader.load(retryVisual)).get(visual), latest.get(visual));
assert.equal(state().rateLimited, true);
requested('mirror.test', 'direct.test', 'mirror.test', 'direct.test');
console.log('ok   complete memory survives newer partial disk data and preserves rate limits with no disk fallback');

const textKey = 'orbital_source_text_' + file;
store.disableAllSources();
await loader.load();
cache.delete(textKey);
store.toggleSource(file);
assert.equal((await loader.load()).get(file).length, 0);
cache.set(textKey, tle('Available again'));
assert.equal((await loader.load(true)).get(file)[0].name, 'Available again');
requested();
console.log('ok   retry can recover a previously unavailable text import without network access');
