// Exercise the actual embedded base bridge and its lazy game imports. No renderer or network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';

const source = readFileSync('moon/src/main.ts', 'utf8')
  .replace("await import('./land/land')", 'await loadLand()')
  .replace("await import('./drive/drive')", 'await loadDrive()');
const { code } = transformSync(source, { loader: 'ts', format: 'cjs' });
const closeRequest = transformSync(readFileSync('moon/src/ui/closeRequest.ts', 'utf8'), { loader: 'ts', format: 'cjs' }).code;
const settle = () => new Promise(done => setImmediate(done));

async function visit() {
  const land = Promise.withResolvers(), drive = Promise.withResolvers();
  const actions = [], messages = [];
  const window = Object.assign(new EventTarget(), {
    parent: { postMessage: msg => messages.push(msg) },
    matchMedia: () => ({ matches: false }), location: new URL('https://fixture.local/moon/base.html?world'),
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
  return { base, app, controls: scope.controls, actions, messages, window, release, land, drive };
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
{
  const trip = await visit();
  trip.base.open('land');
  trip.land.reject(new Error('offline'));
  await settle();
  assert.match(trip.actions[0], /could not be loaded/);
  assert.equal(trip.messages.at(-1).open, null, 'failed landing restores the surface controls');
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
