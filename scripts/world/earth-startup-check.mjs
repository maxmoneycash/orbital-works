// Exercise the end of App.init with independent gates for maps, the
// catalogue and GPU warmup. No network, rendering or real timers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { getEventListeners } from 'node:events';

const app = readFileSync('src/app.ts', 'utf8');
const start = app.indexOf('const texturesDone = this.loadTextures()');
assert(start > 0);
const startup = app.slice(start, app.indexOf('\n  }', start));
const settle = () => new Promise(resolve => setImmediate(resolve));

async function exercise(cached, superseded) {
  const maps = Promise.withResolvers(), source = Promise.withResolvers(), warm = Promise.withResolvers();
  const events = [];
  const result = superseded ? null : new Map([['stations', [{ noradId: 25544 }]]]);
  const context = {
    renderer: {}, uiStore: {}, sourcesStore: { load() {} }, evictExpiredTLECaches() {},
    loadTextures() { return maps.promise; },
    watchSourceRecovery() {},
    sourceLoader: { load() { events.push('fetch'); return source.promise; } },
    setLoading() {}, OrreryController: class {},
    wireStores() { events.push('wire'); },
    InputHandler: class { constructor() { events.push('input'); } },
    warm() { events.push('warm'); return warm.promise; },
    allLoaded() { events.push('travel'); },
    applySources(value) {
      assert.equal(value, result);
      assert.equal(context.loaded, true);
      events.push('apply');
    },
  };
  const finished = runInNewContext('(async () => {' + startup + '})()', context);
  if (cached) source.resolve(result);
  await settle();
  assert.deepEqual(events, ['fetch'], 'no early catalogue application before the maps');
  maps.resolve();
  await settle();
  assert.equal(context.loaded, true);
  assert.deepEqual(events.slice(0, 4), ['fetch', 'wire', 'input', 'warm']);
  warm.resolve();
  await settle();
  assert(events.includes('travel'), 'a slow provider cannot hold up travel or the controls');
  if (!cached) {
    assert(!events.includes('apply'));
    source.resolve(result);
  }
  await finished;
  assert.equal(events.filter(e => e === 'apply').length, superseded ? 0 : 1);
}
await exercise(true, false);
await exercise(false, false);
await exercise(false, true);

const hint = readFileSync('index.html', 'utf8').split('id="loading-slow-hint"')[1].split('<script>')[1].split('</script>')[0];
const root = { dataset: { door: 'open' } };
let shown = 0, change;
const page = Object.assign(new EventTarget(), {
  documentElement: root, hidden: false,
  getElementById: id => id === 'loading-bar' ? { style: { width: '10%' } } : { classList: { add() { shown++; } } },
});
const timers = new Set();
runInNewContext(hint, {
  document: page, window: {}, navigator: {}, localStorage: { getItem() {} },
  MutationObserver: class {
    constructor(callback) { change = callback; }
    observe(target) { assert.equal(target, root); }
    disconnect() { change = null; }
  },
  setTimeout(callback, delay) { assert.equal(delay, 8000); timers.add(callback); return callback; },
  clearTimeout(callback) { timers.delete(callback); },
});
assert.equal(timers.size, 0, 'no repeating wakeup on a held pad');
delete root.dataset.door;
change();
assert.equal(timers.size, 1);
page.hidden = true;
page.dispatchEvent(new Event('visibilitychange'));
assert.equal(timers.size, 0, 'background time does not trigger the slow connection hint');
page.hidden = false;
page.dispatchEvent(new Event('visibilitychange'));
assert.equal(timers.size, 1);
[...timers][0]();
assert.equal(shown, 1);
assert.equal(change, null);
assert.equal(getEventListeners(page, 'visibilitychange').length, 0);
console.log('Earth controls and travel start independently of cached, delayed or superseded catalogues. The slow-load hint waits for a visible load.');
