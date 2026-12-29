/** Exercise the first voyage before its chunk, canvas or renderer exists. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { loadDeadline } from '../../src/voyage/deadline';

const script = (name: string) => readFileSync(`src/ui/${name}.svelte`, 'utf8')
  .split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
const js = (ts: string) => transformSync(ts, { loader: 'ts', target: 'es2022' }).code;
const entry = js(script('VoyageEntry') + `
  ({ key, tap, load, leave, firstVisit, get view() { return View; }, get failed() { return failed; },
     get styleFailed() { return styleFailed; } })
`).replaceAll('import(', 'fetchChunk(');
const viewer = script('VoyageView');
const receive = js(viewer.slice(viewer.indexOf('let hurryOnArrival'), viewer.indexOf('worldStore.place = {')) +
  '\n({ beginVisit, tell, seen })');

function fixture(voyage: string | null = null, voyageFound = false) {
  const uiStore = { voyage, voyageFound };
  const routes: any[] = [], chunks: string[] = [];
  const world: any = { scene: voyage ? 'place' : 'line', go(to: any) { routes.push(to); } };
  const document = Object.assign(new EventTarget(), { hidden: false });
  let view = Promise.withResolvers<object>();
  const api = runInNewContext(entry, {
    uiStore, world, document, loadDeadline, Error, onDestroy() {},
    $state: Object.assign((x: unknown) => x, { raw: () => undefined }),
    HTMLButtonElement: class {}, HTMLAnchorElement: class {},
    fetchChunk(name: string) {
      chunks.push(name);
      return name.includes('VoyageView') ? view.promise : Promise.resolve({});
    },
  });
  return {
    world, uiStore, routes, chunks, document, api,
    press(key: string) { api.key({ key, preventDefault() {}, stopImmediatePropagation() {} }); },
    reject(message: string) { view.reject(Error(message)); view = Promise.withResolvers(); },
    async deliver() { view.resolve({ default: true }); await turn(); },
    mount() {
      assert(api.view);
      return runInNewContext(receive, {
        firstVisit: api.firstVisit, untrack: (f: () => unknown) => f(),
        worldStore: world, auto: false, sent: false, onto: false,
      });
    },
  };
}

{
  const page = fixture();
  assert.deepEqual(page.chunks, [], 'no viewer or engine in the gallery');
  const trip = page.world.place.open('orion', false);
  assert.deepEqual(page.chunks, ['./VoyageView.svelte', '../voyage/engine']);
  await page.deliver();
  const viewer = page.mount();
  assert.equal(viewer.seen, true);
  let reached = false;
  void trip.then(() => reached = true);
  await turn();
  assert(!reached, 'a downloaded script is not the first frame');
  viewer.tell(true);
  assert.equal(await trip, true);
}
for (const intent of ['Enter', ' ', 'tap', 'button', 'secondary']) {
  const page = fixture('lmc', true);
  assert.deepEqual(page.chunks, ['./VoyageView.svelte', '../voyage/engine', '../voyage/found']);
  if (intent === 'Enter' || intent === ' ') page.press(intent);
  else {
    const target = {};
    page.api.tap({ target, currentTarget: intent === 'button' ? {} : target, button: intent === 'secondary' ? 2 : 0 });
  }
  await page.deliver();
  const viewer = page.mount();
  assert.equal(viewer.seen, false);
  let hurried = 0;
  const engine = { stage: 'picture', goOn() {}, hurry() { hurried++; } };
  viewer.beginVisit(engine);
  viewer.beginVisit(engine);
  assert.equal(hurried, ['Enter', ' ', 'tap'].includes(intent) ? 1 : 0, 'first entrance: ' + intent);
}
{
  const page = fixture('lmc', true);
  page.press('Escape');
  assert.equal(page.routes[0].near, 'lmc');
  assert.equal(page.routes[0].people, true);
  await page.world.place.fold();
  await page.deliver();
  assert(!page.api.view, 'a late import cannot start a departing picture');
  page.world.place.close();
  assert.equal(page.uiStore.voyage, null);
}
for (const failed of [false, true]) {
  const page = fixture('carina', true);
  if (failed) { page.reject('offline'); await turn(); }
  page.api.leave();
  await page.world.place.fold();
  // Command is now the destination. The picture is still drawn while
  // waiting for the gallery to take over; it must not accept old actions.
  page.world.go({ stop: 'earth' });
  const before = page.chunks.length;
  page.press('Escape');
  page.api.leave();
  if (failed) page.api.load();
  await page.deliver();
  assert.equal(page.routes.length, 2, 'no stale Back out or Escape after requesting Command');
  assert.equal(page.chunks.length, before, 'a departing picture cannot start a retry');
  assert(!page.api.view, 'the old viewer cannot appear over the gallery');
  page.world.place.close();
  const next = page.world.place.open('orion', false);
  await page.deliver();
  page.mount().tell(true);
  assert(await next);
  assert.equal(page.uiStore.voyage, 'orion', 'a fresh visit can still mount');
}
{
  const page = fixture();
  const trip = page.world.place.open('tree', false);
  page.world.place.halt();
  assert.equal(await trip, false, 'interrupting does not wait for the module');
  page.world.place.close();
  const next = page.world.place.open('abell', true);
  await page.deliver();
  assert.equal(page.chunks.filter(name => name.includes('VoyageView')).length, 1);
  assert.equal(page.uiStore.voyage, 'abell');
  page.mount().tell(true);
  assert.equal(await next, true);
}
for (const style of [false, true]) {
  const page = fixture();
  const trip = page.world.place.open('orion', false);
  page.reject(style ? 'Unable to preload CSS for VoyageView' : 'offline');
  assert.equal(await trip, false);
  assert.equal(page.api.styleFailed, style);
  assert(page.api.failed);
  if (!style) {
    page.api.load();
    await page.deliver();
    assert(page.api.view && !page.api.failed);
  }
}
mock.timers.enable({ apis: ['setTimeout'] });
try {
  const page = fixture();
  page.document.hidden = true;
  const trip = page.world.place.open('tree', false);
  mock.timers.tick(60_000);
  assert(!page.api.failed);
  page.document.hidden = false;
  page.document.dispatchEvent(new Event('visibilitychange'));
  mock.timers.tick(15_000);
  assert.equal(await trip, false);
  await page.deliver();
  assert(page.api.failed && !page.api.view, 'a stale response cannot replace recovery controls');
} finally {
  mock.timers.reset();
}
console.log('Passed deferred voyage, direct link, first input, interruption, timeout and retry checks.');
