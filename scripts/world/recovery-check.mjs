// Run `node scripts/world/recovery-check.mjs [dist]` against the actual built page.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

const html = readFileSync(join(process.argv[2] || 'dist', 'index.html'), 'utf8');
const script = html.match(/<script id="asset-recovery">([\s\S]*?)<\/script>/)?.[1];
assert(script && html.includes('id="load-retry"'), 'Missing entry recovery script or retry control');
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
  const context = {
    document: { getElementById: () => notice },
    history, navigator, location, sessionStorage, localStorage, caches,
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
  };
  context.window = context;
  runInNewContext(script, context);
  function send(type, event = {}) { for (const listener of listeners[type] ?? []) listener(event); }
  const fail = () => send('error', { target: { tagName: 'SCRIPT', type: 'module', src: '/assets/index-retired.js' } });
  return { button, notice, location, history, navigator, send, fail };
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

// Canceling this event tells Vite to swallow a failed import. It must reject
// for the panel's own retry UI, including on an offline tab after deployment.
const live = page();
const other = page();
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
