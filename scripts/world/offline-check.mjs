// Run `node scripts/world/offline-check.mjs [dist]` after a production build.
// Execute the generated worker, including Workbox's actual routing, install,
// activation and cache keys. The browser APIs and network are simulated in memory.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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

const integrity = bytes => 'sha256-' + createHash('sha256').update(bytes).digest('base64');
let network = request => {
  const bytes = file(request);
  if (request.integrity) assert.equal(request.integrity, integrity(bytes), request.url);
  return new Response(bytes);
};
const script = file('sw.js').toString();
// Two workers on one origin have independent listeners but share CacheStorage.
async function install(source) {
  const listeners = {};
  let skipped = false;
  const worker = createContext({
    // Workbox checks instanceof Error for storage and fetch failures.
    Error, TypeError, DOMException,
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
const html = body => new Response(body, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } });
const keys = new Set([...installed.keys()].map(key => url(key).pathname));
assert.notEqual(keys.has(lite), keys.has(full), 'Install just one copy of the grid');
assert.deepEqual(await (await get(lite, false)).json(), JSON.parse(file(lite)), 'Offline grid matches mobile geometry');
await assert.rejects(get('/data/missing.json', false), error => error.name === 'no-response');
if (keys.has(full)) {
  const data = await caches.open('data-cache');
  await data.put(lite, html('old rewrite'));
  for (const missing of [() => new Response('unavailable', { status: 503 }), () => html('rewrite')]) {
    network = missing;
    assert.deepEqual(await (await get(lite, false)).json(), JSON.parse(file(lite)));
  }
  // Generating a fallback must not populate the runtime cache or shadow
  // the actual mobile response once the connection is back.
  network = () => new Response('mobile response');
  assert.equal(await (await get(lite, false)).text(), 'mobile response');
  network = offline;
  assert.equal(await (await get(lite, false)).text(), 'mobile response');
}
const grid = '/data/elevation.bin';
network = () => new Response('grid');
await get(grid, false);
network = () => html('rewritten page');
await get(grid, false);
network = offline;
assert.equal(await (await get(grid, false)).text(), 'grid', 'An HTML rewrite cannot replace terrain');

// A deployment should take precedence over installed copies. A later offline
// launch must use HTML matching the active worker, even with old HTML cached.
const pages = await caches.open('pages-cache');
const document = body => '<!doctype html><html><body>' + body + '</body></html>';
await pages.put('/', html('old build'));
await pages.put('/command', html('old build'));
network = request => html(document(url(request).pathname + url(request).search));
const routes = ['/', '/s?d=encoded-design', '/command', '/earth', '/?story=0', '/sky/orion', '/found/lmc'];
for (let i = 0; i < 12; i++) routes.push('/command?m=mission&t=' + i, '/?d=design-' + i);
for (const path of routes) assert.equal(await (await get(path)).text(), document(path), path);
assert.equal((await pages.keys()).length, 2, 'Do not store an HTML copy for every share or mission');
assert.equal(await (await pages.match('/')).text(), 'old build', 'Earlier entries are left intact');
const embedded = '/starship-evolution/index.html';
assert.equal(await (await get(embedded)).text(), document(embedded));
assert.equal(await (await get('/earth', true, html(document('preload')))).text(), document('preload'));
network = offline;
assert.equal(await (await get('/')).text(), app);
assert.equal(await (await get('/command')).text(), command);
assert.equal(await (await get('/s?d=encoded-design')).text(), app);
assert.equal(await (await get('/command?m=mission&t=1')).text(), command);
assert.equal(await (await get(embedded)).text(), document(embedded));
await pages.put('/earth', new Response('gateway'));
assert.equal(await (await get('/earth')).text(), app, 'A cached error page must not replace the app');

// A 2xx status alone doesn't mean the browser received a complete page.
const pageCount = (await pages.keys()).length;
for (const broken of [
  () => new Response(null, { status: 204 }),
  () => new Response('partial', { status: 206, headers: { 'Content-Type': 'text/html' } }),
  () => new Response('bad gateway'), () => html(''), () => html(app.slice(0, -600)),
]) {
  network = broken;
  for (const [path, expected] of [['/earth', app], ['/moon?land', app], ['/command?m=assembly', command], ['/sky/orion', app]]) {
    assert.equal(await (await get(path)).text(), expected, path);
    assert.equal(await (await get(path, true, broken())).text(), expected, path + ' preload');
  }
}
assert.equal((await pages.keys()).length, pageCount, 'Never save broken documents');
network = offline;
for (const [missing, path, fallback] of [['index', '/moon?land', command], ['command', '/command?m=assembly', app]]) {
  const key = [...installed.keys()].find(key => url(key).pathname === '/offline/' + missing + '.html');
  const previous = installed.get(key);
  installed.delete(key);
  assert.equal(await (await get(path)).text(), fallback, path);
  installed.set(key, previous);
}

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

// A slow body must have the same deadline as a slow connection.
let deadline;
worker.setTimeout = (callback, delay) => { deadline = delay; return setTimeout(callback, 1); };
network = () => new Promise(resolve => setTimeout(() => resolve(html(document('late'))), 40));
assert.equal(await (await get('/command?slow')).text(), command);
assert.equal(deadline, 1500);
const delayed = new ReadableStream({ start(controller) { setTimeout(() => controller.close(), 40); } });
assert.equal(await (await get('/earth', true, html(delayed))).text(), app);
// If storage disappears while waiting, the connection can still win.
const open = caches.open;
caches.open = async () => { throw new DOMException('Storage unavailable', 'SecurityError'); };
assert.equal(await (await get('/command?slow')).text(), document('late'));
caches.open = open;
worker.setTimeout = setTimeout;
console.log('Passed offline startup, exclusions, assets, network, preload and timeout checks.');

// Use native fetch's integrity check on a local data URL. A truncated
// response with status 200 must fail install, including on a partial update.
const entry = app.match(/<script type="module"[^>]* src="([^"]+)"/)[1];
const style = app.match(/<link rel="stylesheet"[^>]* href="([^"]+)"/)[1];
for (const path of [entry, style, '/offline/index.html', ephemeris]) {
  const key = [...installed.keys()].find(key => url(key).pathname === url(path).pathname);
  const previous = installed.get(key);
  installed.delete(key);
  network = request => {
    assert.equal(url(request).pathname, url(path).pathname);
    assert.equal(request.integrity, integrity(file(path)));
    return fetch('data:application/octet-stream;base64,' + file(path).subarray(0, 256).toString('base64'),
      { integrity: request.integrity });
  };
  await assert.rejects(install(script), TypeError);
  assert(!installed.has(key));
  installed.set(key, previous);
}
// A quota error while repairing an evicted file must not lose a good
// download or fetch it twice.
let downloads = 0;
worker.fetch = async request => {
  downloads++;
  assert.equal(request.integrity, integrity(file(entry)));
  return new Response(file(entry));
};
installed.delete(url(entry).href);
const fullDisk = new DOMException('full', 'QuotaExceededError');
caches.open = async name => ({ ...await open(name), put: async () => { throw fullDisk; } });
assert.deepEqual(Buffer.from(await (await get(entry, false)).arrayBuffer()), file(entry));
assert.equal(downloads, 1);
assert(!installed.has(url(entry).href));
network = request => new Response(file(request));
await assert.rejects(install(script), fullDisk, 'An incomplete worker must not activate');
caches.open = open;
// The next successful online request should also restore offline operation.
await get(entry, false);
worker.fetch = offline;
assert.deepEqual(Buffer.from(await (await get(entry, false)).arrayBuffer()), file(entry));
console.log('Passed partial installation, quota pressure and evicted entry repair.');
await checkTravel({ worker, get, stores, dir, file });

// A release between opening a tab and opening its first lazy panel. Change
// only one chunk and one HTML revision, as if Vite emitted a new bundle.
const panel = assets.find(path => /^SettingsWindow-.*\.js$/.test(path));
const replacement = 'SettingsWindow-newBuild.js';
assert(panel && script.includes(panel));
const revision = url([...installed.keys()].find(key => url(key).pathname === '/offline/index.html'))
  .searchParams.get('__WB_REVISION__');
assert(revision && script.includes(revision));
const update = script.replace(panel, replacement).replace(revision, 'new-shell')
  .replace(integrity(app), integrity('new shell')).replace(integrity(file('/assets/' + panel)), integrity('new panel'));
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
const activeKey = [...installed.keys()].find(key => key.includes(revision));
const activeShell = installed.get(activeKey);
installed.delete(activeKey);
assert.equal(await (await get('/moon?land')).text(), command, 'Prefer this release over a waiting or failed build');
installed.set(activeKey, activeShell);
assert.equal(await (await get('/moon?land')).text(), app, 'Cache insertion order must not select the waiting worker');
assert.deepEqual(Buffer.from(await (await get('/assets/' + panel, false)).arrayBuffer()), file('assets/' + panel));
// A second tab can already have received newer network HTML.
assert.equal(await (await get('/assets/' + replacement, false)).text(), 'new panel');
for (const path of ['/assets/' + replacement + '?v=other', '/assets/moon/' + replacement,
  'https://elsewhere.test/assets/' + replacement]) {
  assert.equal(await get(path, false), undefined, 'No match for ' + path);
}
const denied = new DOMException('Storage unavailable', 'SecurityError');
caches.open = async () => { throw denied; };
worker.fetch = async () => new Response('online chunk');
assert.equal(await (await get('/assets/' + replacement, false)).text(), 'online chunk');
assert.equal(await (await get(entry, false)).text(), 'online chunk');
worker.fetch = async () => new Response('gateway', { status: 502 });
assert.equal((await get('/command')).status, 502, 'Keep the actual error if there is no fallback');
caches.open = open;
await next.activate();
assert.equal(await (await next.get('/moon?land')).text(), 'new shell');
assert(!installed.has(url('/assets/' + panel).href), 'Retire old code once its clients have gone');
console.log('Passed update, concurrent panel loading and retirement.');
