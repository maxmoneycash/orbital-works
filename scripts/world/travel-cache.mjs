// Used by offline-check.mjs. Exercise the real Workbox strategies, cache keys
// and eviction code. The local responses carry headers only, even for large tiles.
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

function fakeExpirationDB(worker) {
  // Only the timestamp store is needed. Give each access a distinct timestamp
  // to model a long flight without waiting for real time to pass.
  let tick = Date.now();
  worker.Date = class extends Date { static now() { return ++tick; } };
  for (const name of ['IDBTransaction', 'IDBDatabase', 'IDBObjectStore', 'IDBIndex', 'IDBCursor']) worker[name] = class {};
  worker.IDBRequest = class extends EventTarget {};
  const stamps = new Map();
  const store = {
    put: async entry => stamps.set(entry.id, entry),
    index: () => ({
      async openCursor() {
        const rows = [...stamps.values()].sort((a, b) => b.timestamp - a.timestamp);
        let i = 0;
        const next = () => i < rows.length ? { value: rows[i++], continue: next } : null;
        return next();
      },
    }),
  };
  worker.indexedDB = {
    open() {
      const request = new worker.IDBRequest();
      request.result = { transaction: () => ({ store }), delete: async (_, id) => stamps.delete(id) };
      queueMicrotask(() => request.dispatchEvent(new Event('success')));
      return request;
    },
  };
}

export async function checkTravel({ worker, get, stores, dir, file }) {
  fakeExpirationDB(worker);
  let calls = 0;
  worker.fetch = async () => new Response(null, { headers: { 'x-fetch': String(++calls) } });
  const load = path => get(path, false);
  const warm = () => stores.get('voyage-cache');
  const old = '/voyage/orion/picture.webp';
  const edition = file('sky-orion.html').toString().match(/\/voyage\/orion\/picture\.webp\?v=(\d+)/)?.[1];
  assert(edition, 'Share pages should preload the same edition as the gallery');
  assert(file('found-orion.html').toString().includes(old + '?v=' + edition));
  const picture = old + '?v=' + edition;
  const first = await load(picture);
  assert.equal((await load(picture)).headers.get('x-fetch'), first.headers.get('x-fetch'));
  assert.equal(calls, 1, 'A second visit should use the installed picture');
  const retry = await load(picture + '&try=1');
  assert.equal(calls, 2, 'A failed decode should get a fresh response');
  assert.equal(warm().size, 1, 'Retry must replace the same edition');
  assert.equal((await load(picture)).headers.get('x-fetch'), retry.headers.get('x-fetch'));
  assert.notEqual((await load(old + '?v=0')).headers.get('x-fetch'), retry.headers.get('x-fetch'));
  const before = await load(old);
  assert.notEqual((await load(old)).headers.get('x-fetch'), before.headers.get('x-fetch'), 'Legacy URL stays network first');

  // Visit every gallery including all medium tiles and optional discoveries.
  const paths = [];
  const root = join(dir, 'voyage');
  for (const folder of readdirSync(root, { withFileTypes: true })) {
    if (!folder.isDirectory()) continue;
    const prefix = '/voyage/' + folder.name + '/';
    const meta = JSON.parse(file(prefix + 'place.json'));
    const names = ['place.json', 'card.webp', 'picture.webp', meta.ground ? 'ground.webp' : 'gas.webp'];
    if (meta.ground) names.push('relief.webp');
    if (meta.ground?.lift) names.push('lift.webp', 'lift.bin');
    if (meta.free) names.push('free.webp');
    if (meta.glare) names.push('glare.bin');
    for (const name of readdirSync(join(root, folder.name), { recursive: true })) {
      if (/^md\/.*\.webp$|^found\/.*\.(webp|bin)$|-true\.webp$/.test(name)) names.push(name);
    }
    paths.push(...names.map(name => prefix + name + '?v=' + edition));
  }
  for (const path of paths) await load(path);
  assert.equal(await load('/voyage/orion/hd/0_0.webp?v=' + edition), undefined, 'HD stays outside CacheStorage');

  worker.fetch = async () => { calls++; throw new TypeError('offline'); };
  const count = calls;
  for (const path of paths) assert(await load(path), path);
  assert.equal(calls, count, 'Revisiting cached places must not start any network requests');
  worker.fetch = async () => new Response(null);
  for (let v = 100; v < 115; v++) await load(old + '?v=' + v);
  assert(warm().size <= 550, 'Old editions should age out under the entry cap');
  console.log('Passed travel cache checks for', paths.length, 'versioned assets.');
}
