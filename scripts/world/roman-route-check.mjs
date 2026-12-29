// Exercise the real route, story handoff and camera wait with a controlled
// trajectory. No WebGL, wall-clock sleeps, browser storage or network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { fixture } from './command-fixture.mjs';

const source = readFileSync('src/app.ts', 'utf8');
const methods = source.slice(source.indexOf('private async loadRomanPath('), source.indexOf('private landedOnce'));
const story = source.slice(source.indexOf('uiStore.onEnterStory ='), source.indexOf('uiStore.onStoryDrag ='));
const camera = transformSync(`class Tracker {
  ${methods}
  wire() { ${story} }
}
new Tracker()`, { loader: 'ts' }).code;
const tick = () => new Promise(done => setImmediate(done));

function visit(path, mobile) {
  const f = fixture(mobile, false, { path });
  const { world, ui, page } = f;
  f.career.done = ['launch'];
  const history = [], flights = [];
  page.document.documentElement.toggleAttribute = () => {};
  page.history.length = 1;
  page.history.pushState = (state, title, next) => {
    history.push(Object.assign(page.location, { state: page.history.state }));
    page.history.length++;
    page.history.replaceState(state, title, next);
  };
  let wait = 0;
  const tracker = runInNewContext(camera, {
    uiStore: ui, worldStore: world, romanStore: { stepBack() {} }, welcomePhone: f.welcomePhone,
    TargetLock: { EARTH: 1, ROMAN: 3 }, THREE: { Vector3: class {} }, settle() {},
    RomanStory: { anglesOf: () => [0, 0] }, console: { warn() {} },
    setTimeout(fn, ms) { wait += ms; setImmediate(fn); },
  });
  Object.assign(tracker, {
    activeLock: 1, floor: 1, camera: { distance: 10, setViewOffset() {} },
    renderer: {}, postProcessing: { setAO() {} },
    plain() { this.map = false; },
    hold(lock) { this.activeLock = lock; },
    travel(_to, _d, _x, _y, k) { flights.push(k); },
    romanShot() { return { dist: 1 }; },
    deepSpace: { loadModel() {}, setPath() {}, async load() { throw Error('offline'); } },
  });
  tracker.wire();
  const ready = Promise.withResolvers();
  world.attach({
    ready: ready.promise, halt() {},
    fly: async to => { if (to === 'roman') await tracker.fly(to); else flights.push(to); },
  });
  const restore = url => { page.location = url; page.history.state = url.state; f.events.dispatchEvent(new Event('popstate')); };
  page.history.back = () => queueMicrotask(() => restore(history.pop()));
  return { ...f, history, tracker, ready, flights, restore, waited: () => wait };
}

for (const mobile of [false, true]) {
  // Close consumes only the story visit. Rapid presses leave Forward
  // available and can never skip over the page that opened it.
  for (const path of ['/earth', '/roman', '/command?m=assembly&alt=500']) {
    const f = visit(path, mobile);
    f.tracker.deepSpace.roman = {};
    f.world.begin();
    f.ready.resolve();
    await tick();
    f.world.go({ stop: 'roman', at: 'story' });
    await tick();
    assert(f.ui.romanStoryActive);
    const story = Object.assign(f.page.location, { state: f.page.history.state });
    f.ui.onExitStory('skip');
    f.ui.onExitStory('skip');
    await tick();
    assert(!f.ui.romanStoryActive && !f.history.length);
    assert.equal(f.page.location.pathname + f.page.location.search, path);
    f.restore(story);
    await tick();
    assert(f.ui.romanStoryActive);
    f.destroy();
  }

  // The story can be closed before the first camera pose, even offline.
  for (const path of ['/?story', '/?story=path']) {
    const f = visit(path, mobile);
    f.tracker.storyPose = { stale: true };
    f.world.begin();
    f.ready.resolve();
    await tick();
    assert(f.ui.romanStoryActive);
    assert.equal(f.ui.romanStoryStart, path.includes('path') ? 1.3 : 0);
    f.ui.onExitStory('skip');
    assert(!f.ui.romanStoryActive);
    assert.equal(f.page.location.pathname + f.page.location.search, '/earth');
    assert.equal(f.world.at.stop, 'earth');
    assert(!f.history.length);
    f.destroy();
  }

  // A cold invitation, a chapter request while the tracker starts, then
  // Back and Forward. The path must not swallow the pending Earth trip.
  const f = visit('/command?m=assembly&alt=500&t=1798718400', mobile);
  f.world.begin();
  f.world.go({ stop: 'roman', at: 'path' });
  f.world.trackerReady(() => {});
  assert.equal(f.history.length, 1);
  const chapter = f.page.location;
  assert.equal(chapter.search, '?story=path');
  f.ready.resolve();
  await tick();
  assert(f.ui.romanStoryActive);
  assert.equal(f.ui.romanStoryStart, 1.3);
  assert.equal(f.game.phase, 'off');
  f.restore(f.history[0]);
  await tick();
  assert.equal(f.page.location.pathname, '/command');
  assert.equal(f.game.scenario.id, 'assembly');
  assert.equal(f.game.altKm, 500);
  assert(!f.ui.romanStoryActive);
  f.restore(chapter);
  await tick();
  assert(f.ui.romanStoryActive);
  assert.equal(f.ui.romanStoryStart, 1.3);
  assert.deepEqual(f.flights, ['earth']);
  f.world.go({ stop: 'roman', at: 'story' });
  await tick();
  assert.equal(f.ui.romanStoryStart, 0);
  f.restore(chapter);
  await tick();
  assert.equal(f.ui.romanStoryStart, 1.3);
  f.destroy();

  const r = visit('/roman', mobile);
  r.world.begin();
  await r.tracker.loadRomanPath();
  r.ready.resolve();
  await tick();
  assert.equal(r.ui.romanPath, 'failed');
  assert.equal(r.waited(), 0, 'a known failure must not wait 12 seconds for a position');
  assert(!r.world.going);
  let attempts = 0;
  r.tracker.map = true;
  r.tracker.deepSpace.load = async () => {
    attempts++;
    await tick();
    if (!r.tracker.map) r.tracker.deepSpace.roman = {};
  };
  const arrived = Promise.withResolvers();
  r.world.onArrive = arrived.resolve;
  r.ui.onRetryRoman();
  r.ui.onRetryRoman();
  assert.equal((await arrived.promise).stop, 'roman');
  assert.equal(attempts, 1);
  assert.equal(r.ui.romanPath, 'ready');
  assert.deepEqual(r.flights, [3]);
  assert(!r.history.length);
  assert(!r.world.going);
  r.destroy();
}
console.log('Roman path and Command survive cold Back/Forward. Close works before a pose, and retry resumes a failed arrival.');
