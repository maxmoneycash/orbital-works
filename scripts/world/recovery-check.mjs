// Run `node scripts/world/recovery-check.mjs [dist]` against the actual built page.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const html = readFileSync(join(process.argv[2] || 'dist', 'index.html'), 'utf8');
const script = html.match(/<script id="asset-recovery">([\s\S]*?)<\/script>/)?.[1];
const strip = html.match(/<\/nav>\s*<script>([\s\S]*?)<\/script>/)?.[1];
assert(script && strip && html.includes('id="load-retry"'), 'Missing entry recovery script, strip or retry control');
const entry = html.match(/<script type="module"[^>]* src="([^"]+)"/)?.[1];
const stylesheet = html.match(/<link rel="stylesheet"[^>]* href="([^"]+)"/)?.[1];
assert(entry && stylesheet, 'Missing Vite entry script or stylesheet');
const lostChunk = new TypeError('Failed to fetch dynamically imported module: /assets/Tool-retired.js');
const route = 'https://offline.test/s?d=shared-design#part';
const saved = JSON.stringify([{ id: 'A', design: { name: 'A', libraryParts: [], customParts: [] } }]);
const stored = new Map([['orbital_designs', saved]]);
const localStorage = { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value), clear: () => stored.clear() };
const deleted = [];
const caches = { keys: async () => ['pages-cache', 'pages-another-feature'], delete: async key => deleted.push(key) };

function page({ state = { world: true }, online = true, noHistory = false, full = false } = {}) {
  const listeners = {};
  const button = {};
  const notice = { hidden: true, querySelector: () => button };
  const navigator = { onLine: online };
  const location = { href: route, attempts: 0, reload() { this.attempts++; } };
  const history = {
    state,
    replaceState(next, _, url) {
      if (noHistory) throw new Error('History unavailable');
      if (url !== undefined) location.href = url;
      this.state = next;
    },
  };
  const sessionStorage = {
    getItem() { if (!full) throw new Error('Storage denied'); },
    setItem() { throw new Error('Quota exceeded'); },
  };
  const door = { pick: null, at: 0, on: null };
  let click;
  const context = {
    __door: door,
    document: {
      documentElement: { dataset: { at: 'earth' } }, getElementById: id => id === 'front-door' ? new EventTarget() : notice,
      querySelector: () => ({ setAttribute() {} }),
      addEventListener(type, fn) { if (type === 'click') click = fn; },
    },
    history, navigator, location, sessionStorage, localStorage, caches,
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    removeEventListener(type, fn) { listeners[type] = listeners[type].filter(listener => listener !== fn); },
  };
  context.window = context;
  runInNewContext(script, context);
  runInNewContext(strip, context);
  const choose = go => click({ target: { closest: () => ({ dataset: { go } }) }, preventDefault() {} });
  function send(type, event = {}) { for (const listener of listeners[type] ?? []) listener(event); }
  const fail = (src = entry) => send('error', { target: { tagName: 'SCRIPT', type: 'module', src, getAttribute: key => key === 'src' && src } });
  return { button, notice, location, history, navigator, send, fail, door, choose };
}

// Only the affected history entry retries. Another open tab keeps its own state.
for (const full of [false, true]) {
  const first = page({ full });
  first.fail();
  first.fail();
  first.send('load');
  assert.equal(first.location.attempts, 1);
  const again = page({ full, state: first.history.state });
  again.fail();
  assert.equal(again.location.attempts, 0);
  assert(!again.notice.hidden);
  again.button.onclick();
  assert.equal(again.location.attempts, 1);
  const fresh = page({ full, state: again.history.state });
  fresh.send('load');
  assert.deepEqual({ ...fresh.history.state }, { world: true });
  for (const tab of [first, again, fresh]) assert.equal(tab.location.href, route);
}
for (const opts of [{ online: false }, { noHistory: true }]) {
  const tab = page(opts);
  tab.fail();
  assert.equal(tab.location.attempts, 0);
  assert(!tab.notice.hidden);
  tab.navigator.onLine = true;
  tab.button.onclick();
  assert.equal(tab.location.attempts, 1);
}

// Carry the latest choice through a startup retry without replaying it on Back.
const interrupted = page();
interrupted.choose('moon');
interrupted.choose('deep');
interrupted.fail();
const retry = page({ state: interrupted.history.state });
assert.equal(retry.door.pick, 'deep');
assert.equal(page({ state: retry.history.state }).door.pick, null);
retry.fail();
assert.equal(retry.location.attempts, 0);
retry.choose('roman');
retry.button.onclick();
const resumed = page({ state: retry.history.state });
assert.equal(resumed.door.pick, 'roman');
resumed.send('load');
assert.deepEqual({ ...resumed.history.state }, { world: true });
assert.equal(resumed.location.href, route);

// A dropped stylesheet can be replaced in place, even if the entry module
// already finished. Give up after one attempt and leave reloading to the user.
for (const online of [true, false]) {
  const tab = page({ online });
  const retries = [];
  const sheet = {
    tagName: 'LINK', rel: 'stylesheet', href: stylesheet, crossOrigin: 'anonymous',
    getAttribute(key) { return this[key]; },
    cloneNode() { return { ...this }; },
    replaceWith(node) { retries.push(node); },
  };
  tab.send('error', { target: { ...sheet, href: '/assets/Tool-retired.css' } });
  tab.send('error', { target: { ...sheet, rel: 'preload' } });
  assert.equal(retries.length, 0);
  assert(tab.notice.hidden);
  tab.send('error', { target: sheet });
  if (online) {
    assert.deepEqual(retries, [sheet]);
    assert.notEqual(retries[0], sheet);
    assert(tab.notice.hidden);
    tab.send('error', { target: retries[0] });
  }
  assert.equal(retries.length, online ? 1 : 0);
  assert(!tab.notice.hidden);
  assert.equal(tab.location.attempts, 0);
  tab.button.onclick();
  assert.equal(tab.location.attempts, 1);
}

// Canceling this event tells Vite to swallow a failed import. It must reject
// for the panel's own retry UI, including on an offline tab after deployment.
const live = page();
const other = page();
live.fail('/assets/Tool-retired.js');
live.send('load');
live.fail();
assert.equal(live.location.attempts, 0);
for (const online of [true, false, true]) {
  live.navigator.onLine = online;
  for (const error of [lostChunk, new Error('Unable to preload CSS for /assets/Tool-retired.css')]) {
    const event = new Event('vite:preloadError', { cancelable: true });
    event.payload = error;
    live.send(event.type, event);
    assert(!event.defaultPrevented);
    assert(live.notice.hidden);
    assert.equal(live.location.attempts, 0);
  }
}
live.send('unhandledrejection', { reason: new Error('Unrelated') });
assert(live.notice.hidden);
live.send('unhandledrejection', { reason: lostChunk });
assert(!live.notice.hidden);
assert(other.notice.hidden);
assert.equal(live.location.attempts, 0);
assert.equal(live.location.href, route);
await new Promise(resolve => setImmediate(resolve));
assert.deepEqual(deleted, []);
assert.equal(localStorage.getItem('orbital_designs'), saved);
console.log('Passed tab isolation, bounded entry retries and optional chunk recovery.');
