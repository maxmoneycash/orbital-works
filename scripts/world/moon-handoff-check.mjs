// Exercise the actual embedded base bridge and its lazy game imports. No renderer or network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { fixture } from './command-fixture.mjs';

const source = readFileSync('moon/src/main.ts', 'utf8')
  .replace("await import('./land/land')", 'await loadLand()')
  .replace("await import('./drive/drive')", 'await loadDrive()');
const { code } = transformSync(source, { loader: 'ts', format: 'cjs' });
const closeRequest = transformSync(readFileSync('moon/src/ui/closeRequest.ts', 'utf8'), { loader: 'ts', format: 'cjs' }).code;
const settle = () => new Promise(done => setImmediate(done));

async function visit(hash = '') {
  const land = Promise.withResolvers(), drive = Promise.withResolvers();
  const actions = [], messages = [];
  const window = Object.assign(new EventTarget(), {
    parent: { postMessage: msg => messages.push(msg) },
    matchMedia: () => ({ matches: false }), location: new URL('https://fixture.local/moon/base.html?world' + hash),
    setTimeout() { return 1; }, clearTimeout() {},
    CloseWatcher: class {
      constructor() { window.watcher = this; }
      destroy() { window.watcher = null; }
    },
  });
  const doc = Object.assign(new EventTarget(), { body: { classList: { add() {}, toggle() {} } }, getElementById: () => ({}) });
  const assets = ['starship-hls', 'habitat', 'ltv'].map(model => ({ model, position: { x: 0, z: 0 } }));
  const api = {
    data: { views: [{}], assets, timelineRange: { start: 0 } },
    loadSetting: (_, x) => x, loadSurvey: () => null, readHash: () => ({}), readView: () => ({}),
    Store: class { constructor(state) { this.state = state; } set(changes) { Object.assign(this.state, changes); } },
    Approach: class { hold() {} down() {} up() {} },
    Loader: class { hide() {} }, Intro: class { skip() {} },
    ...runInNewContext(closeRequest + '\nmodule.exports', { window, module: {}, require: () => ({ isTouch: () => true }) }),
    hasRoomForDirectory: () => false, isDirectoryModal: () => false,
    visualState: () => 'solid', isArrived: () => true,
  };
  const app = {
    setCovered(on) { this.covered = on; }, reveal() {}, showView() {}, closeOverlays() {}, hideToast() {}, trail: { board() {}, adopt() {} },
    setSuspended(on) { this.suspended = on; }, toast(msg) { actions.push(msg); },
  };
  const scene = { assets: { finish() {} }, rig: { flyToView() {} }, warmUp() {}, start() {}, stop() {} };
  const mode = name => class {
    constructor(_world, _asset, options) { this.options = options; }
    enter() { actions.push(name); this.active = true; this.options.onChange(true); return true; }
    exit() {
      if (!this.active) return;
      this.active = false;
      this.options.onChange(false);
      this.options.onGone?.();
    }
  };
  const scope = {
    window, navigator: { connection: { saveData: true } }, location: window.location, document: doc, URLSearchParams, requestAnimationFrame() {},
    require: () => api, app, scene, loadLand: () => land.promise, loadDrive: () => drive.promise,
  };
  await runInNewContext(code + '\nworld = scene; hud = app; entered = true; globalThis.controls = actions; fromSpace(world)', scope);
  const base = window.__space;
  await base.down();
  const release = async () => {
    land.resolve({ LandMode: mode('land') });
    drive.resolve({ DriveMode: mode('drive') });
    await settle();
  };
  return {
    base, app, controls: scope.controls, actions, messages, window, release, land, drive,
    exitMap() {
      doc.closest = selector => selector === 'a[href="/"]';
      doc.dispatchEvent(new Event('click'));
    },
  };
}

const missed = [];
for (const interruption of ['up', 'popstate', 'Escape', 'explore', 'back', 'drive']) {
  const { base, window, actions, controls, release } = await visit();
  base.open('land');
  if (interruption === 'up') await base.up();
  if (interruption === 'back') base.open();
  if (interruption === 'explore') base.open('explore');
  if (interruption === 'drive') controls.drive();
  if (interruption === 'popstate') window.dispatchEvent(new Event('popstate'));
  if (interruption === 'Escape') window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  await release();
  if (actions.join() !== (interruption === 'drive' ? 'drive' : '')) missed.push('land → ' + interruption);
}

for (const interruption of ['up', 'back', 'land']) {
  const { base, controls, actions, release } = await visit();
  base.open('explore');
  controls.drive();
  if (interruption === 'up') await base.up();
  else base.open(interruption === 'land' ? 'land' : undefined);
  await release();
  if (actions.join() !== (interruption === 'land' ? 'land' : '')) missed.push('drive → ' + interruption);
}

for (const name of ['land', 'drive']) {
  const { base, app, controls, actions, release } = await visit();
  base.open('explore');
  controls[name]();
  await release();
  assert.deepEqual(actions, [name]);
  assert(app.suspended);
  base.open();
  if (app.suspended) missed.push('active ' + name + ' → back');
  assert(app.covered, 'the bare view must not respond to hidden map shortcuts');
}
assert.deepEqual(missed, [], 'a superseded game must not take over the base');

for (const name of ['land', 'drive']) {
  const trip = await visit();
  trip.controls[name]();
  trip.window.watcher.onclose();
  trip[name].reject(new Error('offline'));
  await settle();
  assert.deepEqual(trip.actions, [], 'Back dismisses the pending game and late load errors');
}
for (const explore of [false, true]) {
  const trip = await visit();
  if (explore) trip.base.open('explore');
  trip.base.open('land');
  trip.land.reject(new Error('offline'));
  await settle();
  if (explore) assert.match(trip.actions[0], /could not be loaded/);
  else assert.deepEqual(trip.actions, [], 'no hidden toast to reappear in Explore');
  assert.equal(trip.messages.at(-1).open, explore ? 'explore' : null, 'failed landing restores the surface controls');
  assert.equal(trip.messages.at(-1).landingFailed, !explore);
  assert.equal(trip.window.watcher, null);
}

const { base, release, actions, app } = await visit();
base.open('land');
await base.up();
await base.down();
base.open('land');
await release();
assert.deepEqual(actions, ['land'], 'only the return trip may start a descent');
assert(app.suspended);
await base.up();
assert(!app.suspended);
console.log('Passed interrupted Moon game loads, keyboard cancellation, switching, Back and re-entry.');

// Exercise both ends of the iframe handoff with the real world router. In
// the bare view .bare #ui hides every toast inside the iframe.
const parentSource = readFileSync('src/ui/MoonBase.svelte', 'utf8')
  .split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
const parentCode = transformSync(parentSource, { loader: 'ts' }).code;
async function arrive(path, mobile) {
  const { world, page, events, destroy } = fixture(mobile, false, { path });
  const trip = await visit(page.location.hash);
  const entries = [{ path, state: { world: true } }];
  let index = 0;
  page.document.documentElement.toggleAttribute = () => {};
  const move = step => {
    index += step;
    assert(entries[index], 'a direct landing must not send the visitor out of the app');
    page.location = new URL(entries[index].path, page.location);
    events.dispatchEvent(new Event('popstate'));
  };
  const history = page.history = {
    get state() { return entries[index].state; },
    get length() { return entries.length; },
    get canForward() { return index + 1 < entries.length; },
    replaceState(state, _, path = entries[index].path) {
      entries[index] = { state, path };
      page.location = new URL(path, page.location);
    },
    pushState(state, title, path) {
      entries.splice(++index);
      this.replaceState(state, title, path);
    },
    back() { if (mobile) queueMicrotask(() => move(-1)); else move(-1); },
    forward() { queueMicrotask(() => move(1)); },
  };
  const message = runInNewContext(parentCode + '\nframe = iframe; onMessage', {
    $state: v => v, worldStore: world, isLite: mobile, window: page, clearTimeout: page.clearTimeout,
    get location() { return page.location; }, history, iframe: { contentWindow: trip.window, focus() {} },
  });
  async function flush() {
    await settle();
    for (const data of trip.messages.splice(0)) message({ data, origin: page.location.origin, source: trip.window });
    await settle();
  }
  world.begin();
  await flush();
  assert(!world.going && world.shown.base);
  if (path === '/moon') {
    world.go({ stop: 'moon', at: 'land' });
    await flush();
  }
  return { ...trip, world, history, flush, destroy, route: () => entries[index].path };
}

for (const path of ['/moon', '/moon?land']) for (const mobile of [false, true]) {
  for (const end of ['escape', 'close', 'explore', 'failure']) {
    const t = await arrive(path, mobile);
    const check = (ok, what) => assert(ok, `${path} ${mobile ? 'phone' : 'desktop'} ${end}: ${what}`);
    assert.equal(t.route(), '/moon?land');
    check(t.world.landingLoad === 'loading' && !t.world.busy, 'pending feedback');
    if (end === 'close') {
      await t.release();
      await t.flush();
      assert(t.world.busy);
      t.window.watcher.onclose();
    } else if (end === 'explore') t.world.base.open('explore');
    else if (end === 'failure') t.land.reject(new Error('offline'));
    else t.window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
    await t.flush();
    if (end === 'failure') {
      check(t.route() === '/moon?land' && t.world.landingLoad === 'failed' && !t.world.busy, 'failed feedback and reload');
      t.world.go({ stop: 'moon', at: 'land' });
      await t.flush();
      check(t.history.length === (path === '/moon' ? 2 : 1), 'retry in place');
      t.world.base.open('explore');
    }
    await t.release();
    await t.flush();
    check(t.route() === '/moon', 'leave landing URL');
    check(t.world.busy === (end === 'explore' || end === 'failure'), 'controls');
    assert(!t.app.suspended);
    if (t.world.busy) {
      t.exitMap();
      await t.flush();
      assert(!t.world.busy);
    }
    if (path === '/moon') {
      // The initial visit has one Forward step into the landing.
      check(t.history.canForward, 'duplicate bare Moon');
      t.history.forward();
      await t.flush();
      if (end === 'failure') assert.equal(t.world.landingLoad, 'failed');
      else assert(t.world.busy && t.app.suspended);
      t.history.back();
      await t.flush();
      assert(!t.world.busy && !t.app.suspended && t.world.landingLoad === 'idle');
    }
    t.destroy();
  }
}
{
  const t = await arrive('/moon', true);
  t.window.watcher.onclose();
  t.world.base.open('explore');
  await t.flush();
  assert(t.world.busy && !t.app.covered, 'queued close hid Explore');
  t.destroy();
}
{
  const path = '/moon#place=shackleton';
  const t = await arrive(path, false);
  assert(t.world.busy && t.route() === path);
  t.exitMap();
  await t.flush();
  assert(t.route() === '/moon' && !t.world.busy, 'stale shared view on reload');
  t.world.go({ stop: 'moon' });
  await t.flush();
  assert(!t.world.busy, 'reselecting the Moon reopened the shared view');
  t.destroy();
}
console.log('Passed Moon landing feedback, Back and Forward, retry, Explore and shared-view closure.');
