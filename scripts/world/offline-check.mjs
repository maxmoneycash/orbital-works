// Run `node scripts/world/offline-check.mjs [dist]` after a production build.
// Execute the generated worker, including Workbox's actual routing, install,
// activation and cache keys. The browser APIs and network are simulated in memory.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';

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

const listeners = {};
class WorkerEvent {
  pending = [];
  waitUntil(promise) { this.pending.push(promise); }
  respondWith(promise) { this.response = promise; }
  async dispatch(type) {
    this.type = type;
    for (const listener of listeners[type] ?? []) listener(this);
    while (this.pending.length) await Promise.all(this.pending.splice(0));
    return this.response;
  }
}

let network = request => new Response(file(request));
const worker = createContext({
  URL, URLSearchParams, Request, Response, Headers, FetchEvent: WorkerEvent, ExtendableEvent: WorkerEvent,
  setTimeout, clearTimeout, location, caches,
  addEventListener(type, listener) { (listeners[type] ??= []).push(listener); },
  registration: { scope: location.origin + '/', navigationPreload: { async enable() {} } },
  clients: { claim() {} },
  skipWaiting() {},
  fetch: async request => network(request),
  importScripts: name => runInContext(file(name).toString(), worker),
});
worker.self = worker;
worker.importScripts('sw.js');
await new Promise(resolve => setImmediate(resolve));
await new WorkerEvent().dispatch('install');
await new WorkerEvent().dispatch('activate');

async function get(path, navigate = true, preload) {
  const event = new WorkerEvent();
  event.request = new Request(url(path));
  if (navigate) Object.defineProperty(event.request, 'mode', { value: 'navigate' });
  if (preload) event.preloadResponse = Promise.resolve(preload);
  return event.dispatch('fetch');
}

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
for (const path of ['/', '/index.html', '/earth?fresh', '/?story=0', '/?d=design', '/?command', '/moon?land', '/roman',
  '/catch', '/starship', '/sky/orion', '/found/lmc', '/s?d=encoded-design']) {
  assert.equal(await (await get(path)).text(), app, path);
}
for (const path of ['/command', '/command/', '/command.html', '/command?m=mission']) {
  assert.equal(await (await get(path)).text(), command, path);
}
for (const path of ['/moon/index.html', '/starship-evolution/index.html', '/s', '/s?d=', '/api/design',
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

// A deployment should take precedence over installed copies. A later offline
// launch must use HTML matching the active worker, even with old HTML cached.
network = () => new Response('remote', { headers: { 'Content-Type': 'text/html' } });
for (const path of ['/', '/s?d=encoded-design', '/command']) {
  assert.equal(await (await get(path)).text(), 'remote', path);
}
assert.equal(await (await get('/earth', true, new Response('preload'))).text(), 'preload');
network = offline;
assert.equal(await (await get('/')).text(), app);
assert.equal(await (await get('/command')).text(), command);
assert.equal(await (await get('/s?d=encoded-design')).text(), app);
assert.equal(await (await get('/earth')).text(), 'preload', 'Preserve cached non-HTML responses');

// Compress the five-second navigation timeout without changing timer order.
worker.setTimeout = (callback, delay) => setTimeout(callback, delay === 5000 ? 1 : delay);
network = () => new Promise(resolve => setTimeout(() => resolve(new Response('late')), 40));
assert.equal(await (await get('/command?slow')).text(), command);
console.log('Passed offline startup, exclusions, assets, network, preload and timeout checks.');
