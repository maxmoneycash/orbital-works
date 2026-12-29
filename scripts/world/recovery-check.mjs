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
assert(readFileSync(join(process.argv[2] || 'dist', entry), 'utf8').includes('orbital:entry'), 'Missing startup signal');
const lostChunk = new TypeError('Failed to fetch dynamically imported module: /assets/Tool-retired.js');
const route = 'https://offline.test/s?d=shared-design#part';
const saved = JSON.stringify([{ id: 'A', design: { name: 'A', libraryParts: [], customParts: [] } }]);
const stored = new Map([['orbital_designs', saved]]);
const localStorage = { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value), clear: () => stored.clear() };
const deleted = [];
const caches = { keys: async () => ['pages-cache', 'pages-another-feature'], delete: async key => deleted.push(key) };

function page({ state = { world: true }, online = true, noHistory = false, full = false, hidden = false } = {}) {
  const listeners = {};
  const button = {}, message = {};
  const notice = { hidden: true, querySelector: selector => selector === 'button' ? button : message };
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
  let now = 0;
  const timers = new Map();
  function advance(ms) {
    now += ms;
    for (const [fn, end] of timers) {
      if (end > now) continue;
      timers.delete(fn);
      fn();
    }
  }
  const current = new Set();
  const document = {
    hidden,
    documentElement: { dataset: { at: 'earth' } }, getElementById: id => id === 'front-door' ? new EventTarget() : notice,
    querySelector(selector) {
      const go = selector.match(/data-go="([^"]+)"/)?.[1];
      return {
        setAttribute(key, value) { if (key === 'aria-current' && value === 'location') current.add(go); },
        removeAttribute(key) { if (key === 'aria-current') current.delete(go); },
      };
    },
    addEventListener(type, fn) { context.addEventListener('document:' + type, fn); },
    removeEventListener(type, fn) { context.removeEventListener('document:' + type, fn); },
  };
  const context = {
    __door: door,
    document,
    performance: { now: () => now },
    setTimeout(fn, delay) { timers.set(fn, now + delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
    history, navigator, location, sessionStorage, localStorage, caches,
    addEventListener(type, fn, options) {
      (listeners[type] ??= []).push(options?.once ? function once(event) {
        context.removeEventListener(type, once);
        fn(event);
      } : fn);
    },
    removeEventListener(type, fn) { listeners[type] = listeners[type].filter(listener => listener !== fn); },
  };
  context.window = context;
  runInNewContext(script, context);
  runInNewContext(strip, context);
  const choose = go => send('document:click', { target: { closest: () => ({ dataset: { go } }) }, preventDefault() {} });
  function send(type, event = {}) { for (const listener of listeners[type] ?? []) listener(event); }
  const fail = (src = entry) => send('error', { target: { tagName: 'SCRIPT', type: 'module', src, getAttribute: key => key === 'src' && src } });
  const visibility = hidden => { document.hidden = hidden; send('document:visibilitychange'); };
  const start = () => { send('orbital:entry'); send('DOMContentLoaded'); send('load'); };
  return { button, notice, message, location, history, navigator, send, fail, door, choose, current, visibility, timers, advance, start };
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
  fresh.start();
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
resumed.start();
assert.deepEqual({ ...resumed.history.state }, { world: true });
assert.equal(resumed.location.href, route);

// An empty script or syntax error can finish loading without running the
// module. A stalled download does neither. Both leave the door interactive.
for (const issue of ['empty', 'stalled']) {
  for (const pick of ['launch', 'catch', 'pad', 'earth', 'moon', 'roman', 'deep']) {
    const tab = page();
    tab.choose('moon');
    if (issue === 'empty') {
      tab.send('DOMContentLoaded');
      tab.send('load');
    } else {
      tab.advance(14_999);
      assert(tab.notice.hidden);
      tab.advance(1);
    }
    assert(!tab.notice.hidden, issue + ' module left the page without a retry');
    assert.equal(tab.location.attempts, 0);
    tab.choose(pick);
    assert.deepEqual([...tab.current], ['launch', 'catch'].includes(pick) ? ['pad'] : [pick], 'one current link during startup');
    tab.button.onclick();
    assert.equal(tab.location.attempts, 1);
    assert.equal(tab.location.href, route);
    const retry = page({ state: tab.history.state });
    assert.equal(retry.door.pick, pick);
    assert.deepEqual([...retry.current], [...tab.current]);
    retry.fail();
    assert.equal(retry.location.attempts, 0, 'a manual retry cannot trigger an automatic second reload');
  }
}

const delayed = page({ hidden: true });
delayed.advance(60_000);
assert(delayed.notice.hidden && !delayed.timers.size);
delayed.visibility(false);
delayed.advance(12_000);
delayed.visibility(true);
delayed.advance(60_000);
delayed.visibility(false);
delayed.advance(2_999);
assert(delayed.notice.hidden);
delayed.advance(1);
assert(!delayed.notice.hidden);
assert.match(delayed.message.textContent, /still loading/i);
delayed.send('orbital:entry');
assert(delayed.notice.hidden, 'late startup clears the notice before the iframe or images finish');
delayed.visibility(true);
delayed.visibility(false);
delayed.advance(60_000);
assert(delayed.notice.hidden && !delayed.timers.size);
assert.equal(delayed.location.attempts, 0);

// A dropped stylesheet can be replaced in place, even after window load
// during an outage. Give up after one attempt and never restart a flight.
for (const online of [true, false]) for (const outcome of ['loaded', 'failed', 'other failure']) {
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
  if (!online) {
    assert(!tab.notice.hidden);
    assert.equal(retries.length, 0);
    tab.start();
    tab.navigator.onLine = true;
    tab.send('online');
    tab.send('online');
  }
  assert.equal(retries.length, 1, 'retry only the missing stylesheet');
  assert.notEqual(retries[0], sheet);
  assert.equal(retries[0].href, sheet.href);
  assert.equal(retries[0].crossOrigin, sheet.crossOrigin);
  if (outcome === 'other failure') tab.send('unhandledrejection', { reason: lostChunk });
  if (outcome === 'failed') retries[0].onerror();
  else retries[0].onload();
  assert.equal(tab.notice.hidden, outcome === 'loaded');
  assert.equal(tab.location.attempts, 0);
  if (tab.notice.hidden) continue;
  tab.button.onclick();
  assert.equal(tab.location.attempts, 1);
}

// Canceling this event tells Vite to swallow a failed import. It must reject
// for the panel's own retry UI, including on an offline tab after deployment.
const live = page();
const other = page();
live.fail('/assets/Tool-retired.js');
live.start();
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
