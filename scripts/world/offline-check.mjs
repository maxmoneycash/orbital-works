// Run `node scripts/world/offline-check.mjs [dist]` after a production build.
// Execute the generated worker, including Workbox's actual routing, install,
// activation and cache keys. The browser APIs and network are simulated in memory.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { checkTravel } from './travel-cache.mjs';

const dir = process.argv[2] || 'dist';
const location = new URL('https://offline.test/sw.js');
const url = key => new URL(key.url ?? key, location);
const file = key => readFileSync(join(dir, url(key).pathname));
const stores = new Map();
const caches = {
  async keys() { return [...stores.keys()]; },
  async open(name) {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    return {
      keys: async () => [...entries.keys()].map(key => new Request(key)),
      put: async (key, response) => entries.set(url(key).href, response.clone()),
      delete: async key => entries.delete(url(key).href),
      async match(key, { ignoreSearch } = {}) {
        const target = url(key);
        if (!ignoreSearch) return entries.get(target.href)?.clone();
        for (const [href, value] of entries) {
          const candidate = url(href);
          if (candidate.origin === target.origin && candidate.pathname === target.pathname) return value.clone();
        }
      },
    };
  },
  async match(key, options) { return (await this.open(options.cacheName)).match(key, options); },
};

class WorkerEvent {
  pending = [];
  waitUntil(promise) { this.pending.push(promise); }
  respondWith(promise) { this.response = promise; }
  async dispatch(type, listeners) {
    this.type = type;
    for (const listener of listeners[type] ?? []) listener(this);
    while (this.pending.length) await Promise.all(this.pending.splice(0));
    return this.response;
  }
}

let network = request => new Response(file(request));
const script = file('sw.js').toString();
// Two workers on one origin have independent listeners but share CacheStorage.
async function install(source) {
  const listeners = {};
  let skipped = false;
  const worker = createContext({
    URL, URLSearchParams, Request, Response, Headers, FetchEvent: WorkerEvent, ExtendableEvent: WorkerEvent,
    setTimeout, clearTimeout, location, caches,
    addEventListener(type, listener) { (listeners[type] ??= []).push(listener); },
    registration: { scope: location.origin + '/', navigationPreload: { async enable() {} } },
    clients: { claim() {} },
    skipWaiting() { skipped = true; },
    fetch: async request => network(request),
    importScripts: name => runInContext(file(name).toString(), worker),
  });
  worker.self = worker;
  runInContext(source, worker);
  await new Promise(resolve => setImmediate(resolve));
  await new WorkerEvent().dispatch('install', listeners);
  return {
    worker, skipped,
    activate: () => new WorkerEvent().dispatch('activate', listeners),
    get(path, navigate = true, preload) {
      const event = new WorkerEvent();
      event.request = new Request(url(path));
      if (navigate) Object.defineProperty(event.request, 'mode', { value: 'navigate' });
      if (preload) event.preloadResponse = Promise.resolve(preload);
      return event.dispatch('fetch', listeners);
    },
  };
}

const { worker, activate, get } = await install(script);
await activate();
const installed = stores.get((await caches.keys()).find(name => name.startsWith('workbox-precache-')));
assert(installed?.size, 'No app assets installed');
for (const key of installed.keys()) {
  const path = url(key).pathname;
  assert(!/^\/(?:starship-evolution|moon|assets\/moon|voyage)\//.test(path), path);
  assert(!/\.(glb|bin)$/.test(path), path);
  if (path.startsWith('/textures/') && path.endsWith('.webp')) assert(path.endsWith('.lite.webp'), path);
}
const bytes = [...installed.keys()].reduce((n, key) => n + file(key).length, 0);
console.log('Installed', installed.size, 'files,', bytes, 'bytes');
const offline = () => { throw new TypeError('offline'); };
network = offline;
const app = file('index.html').toString();
const command = file('command.html').toString();
assert.notEqual(app, command);
for (const path of ['/', '/index.html', '/earth?fresh', '/?story=0', '/?d=design', '/?command', '/moon?land', '/Moon/', '/roman',
  '/catch', '/starship', '/sky/orion', '/found/lmc', '/s?d=encoded-design']) {
  assert.equal(await (await get(path)).text(), app, path);
}
for (const path of ['/command', '/command/', '/command.html', '/command?m=mission', '/Command/?m=assembly']) {
  assert.equal(await (await get(path)).text(), command, path);
}
for (const path of ['/moon/base.html?world', '/moon/index.html', '/starship-evolution/index.html', '/s', '/s?d=', '/api/design',
  '/unknown', '/assets/missing.js', '/earth/missing.png', '/sky/script.js', 'https://elsewhere.test/earth']) {
  await assert.rejects(get(path), error => error.name === 'no-response' || error.name === 'TypeError', path);
}
for (const path of ['/', '/earth', '/command', '/s?d=test', '/assets/missing.js']) {
  assert.equal(await get(path, false), undefined, path);
}
const assets = readdirSync(join(dir, 'assets')).filter(path => /\.(js|css)$/.test(path));
for (const path of [...assets.map(path => 'assets/' + path), 'starship-pad.webp', 'starship-pad-phone.webp',
  'places.webp?v=2', 'fonts/instrument-serif-normal-latin.woff2', 'fonts/instrument-serif-italic-latin.woff2',
  'fonts/geist-var-latin.woff2', 'manifest.webmanifest',
  'textures/earth/color.lite.webp', 'textures/earth/clouds.lite.webp', 'textures/earth/night.lite.webp',
  'textures/moon/color.lite.webp', 'textures/stars.lite.webp']) {
  const response = await get(path, false);
  assert(response, path);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), file(path), path);
}

// Match what the compiled tracker actually requests, even after a version bump.
const ephemeris = assets.filter(path => path.endsWith('.js'))
  .map(path => file('assets/' + path).toString().match(/\/data\/deep-space\.json\?v=[\w.-]+/)?.[0])
  .find(Boolean);
assert(ephemeris, 'No Roman ephemeris URL in application code');
assert.deepEqual(await (await get(ephemeris, false)).json(), JSON.parse(file(ephemeris)));

const lite = '/data/countries-110m.lite.json';
const full = '/data/countries-110m.json';
const keys = new Set([...installed.keys()].map(key => url(key).pathname));
assert.notEqual(keys.has(lite), keys.has(full), 'Install just one copy of the grid');
assert.deepEqual(await (await get(lite, false)).json(), JSON.parse(file(lite)), 'Offline grid matches mobile geometry');
await assert.rejects(get('/data/missing.json', false), error => error.name === 'no-response');
if (keys.has(full)) {
  // Generating a fallback must not populate the runtime cache or shadow
  // the actual mobile response once the connection is back.
  network = () => new Response('mobile response');
  assert.equal(await (await get(lite, false)).text(), 'mobile response');
  network = offline;
  assert.equal(await (await get(lite, false)).text(), 'mobile response');
}

// A deployment should take precedence over installed copies. A later offline
// launch must use HTML matching the active worker, even with old HTML cached.
const pages = await caches.open('pages-cache');
const html = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } });
await pages.put('/', html('old build'));
await pages.put('/command', html('old build'));
network = request => html(url(request).pathname + url(request).search);
const routes = ['/', '/s?d=encoded-design', '/command', '/earth', '/?story=0', '/sky/orion', '/found/lmc'];
for (let i = 0; i < 12; i++) routes.push('/command?m=mission&t=' + i, '/?d=design-' + i);
for (const path of routes) assert.equal(await (await get(path)).text(), path, path);
assert.equal((await pages.keys()).length, 2, 'Do not store an HTML copy for every share or mission');
assert.equal(await (await pages.match('/')).text(), 'old build', 'Earlier entries are left intact');
assert.equal(await (await get('/starship-evolution/index.html')).text(), '/starship-evolution/index.html');
assert.equal(await (await get('/earth', true, new Response('preload'))).text(), 'preload');
network = offline;
assert.equal(await (await get('/')).text(), app);
assert.equal(await (await get('/command')).text(), command);
assert.equal(await (await get('/s?d=encoded-design')).text(), app);
assert.equal(await (await get('/command?m=mission&t=1')).text(), command);
assert.equal(await (await get('/starship-evolution/index.html')).text(), '/starship-evolution/index.html');
assert.equal(await (await get('/earth')).text(), 'preload', 'Preserve cached non-HTML responses');

// An HTTP failure is a fulfilled fetch. Chromium also bypasses fetchDidSucceed
// when navigation preload supplies the response. Neither should strand a flight.
for (const status of [408, 429, 500, 502, 503, 504]) {
  const unavailable = () => new Response('temporarily unavailable', { status });
  network = unavailable;
  for (const [path, expected] of [['/command?m=assembly&t=1798718400', command], ['/moon/?land', app],
    ['/found/orion?at=0.2,0.1,0', app], ['/s?d=example', app]]) {
    const result = await get(path);
    assert.equal(result.status, 200, path + ' failed on ' + status);
    assert.equal(await result.text(), expected);
    assert.equal(await (await get(path, true, unavailable())).text(), expected);
  }
  for (const path of ['/moon/base.html?world', '/s', '/api/telemetry', '/unknown']) {
    assert.equal((await get(path)).status, status, path);
  }
}
for (const status of [401, 403, 404]) {
  network = () => new Response('not available', { status });
  assert.equal((await get('/command')).status, status);
}
network = offline;
assert.equal(await (await get('/command', true, Promise.reject(new TypeError('lost preload')))).text(), command);

// Compress the five-second navigation timeout without changing timer order.
worker.setTimeout = (callback, delay) => setTimeout(callback, delay === 5000 ? 1 : delay);
network = () => new Promise(resolve => setTimeout(() => resolve(new Response('late')), 40));
assert.equal(await (await get('/command?slow')).text(), command);
console.log('Passed offline startup, exclusions, assets, network, preload and timeout checks.');
await checkTravel({ worker, get, stores, dir, file });

// A release between opening a tab and opening its first lazy panel. Change
// only one chunk and one HTML revision, as if Vite emitted a new bundle.
const panel = assets.find(path => /^SettingsWindow-.*\.js$/.test(path));
const replacement = 'SettingsWindow-newBuild.js';
assert(panel && script.includes(panel));
const revision = url([...installed.keys()].find(key => url(key).pathname === '/offline/index.html'))
  .searchParams.get('__WB_REVISION__');
assert(revision && script.includes(revision));
const update = script.replace(panel, replacement).replace(revision, 'new-shell');
network = () => new Response('partial deployment', { status: 503 });
await assert.rejects(install(update), error => error.name === 'bad-precaching-response');
worker.fetch = offline;
assert.equal(await (await get('/moon?land')).text(), app, 'An interrupted install leaves the current build intact');
network = request => {
  if (url(request).pathname === '/offline/index.html') return html('new shell');
  assert.equal(url(request).pathname, '/assets/' + replacement);
  return new Response('new panel');
};
const next = await install(update);
assert(!next.skipped, 'Do not activate a new worker over an open tab and evict its lazy panels');
worker.fetch = offline;
network = offline;
assert.equal(await (await get('/moon?land')).text(), app, 'Use the active shell during an update');
assert.deepEqual(Buffer.from(await (await get('/assets/' + panel, false)).arrayBuffer()), file('assets/' + panel));
// A second tab can already have received newer network HTML.
assert.equal(await (await get('/assets/' + replacement, false)).text(), 'new panel');
for (const path of ['/assets/' + replacement + '?v=other', '/assets/moon/' + replacement,
  'https://elsewhere.test/assets/' + replacement]) {
  assert.equal(await get(path, false), undefined, 'No match for ' + path);
}
const list = caches.keys;
caches.keys = async () => { throw new DOMException('Storage unavailable', 'SecurityError'); };
worker.fetch = async () => new Response('online chunk');
assert.equal(await (await get('/assets/' + replacement, false)).text(), 'online chunk');
worker.fetch = async () => new Response('gateway', { status: 502 });
assert.equal((await get('/command')).status, 502, 'Keep the actual error if there is no fallback');
caches.keys = list;
await next.activate();
assert.equal(await (await next.get('/moon?land')).text(), 'new shell');
assert(!installed.has(url('/assets/' + panel).href), 'Retire old code once its clients have gone');
console.log('Passed update, concurrent panel loading and retirement.');
