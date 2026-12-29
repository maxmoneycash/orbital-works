// Use the real world and mission stores. Only camera motion and browser history
// are simulated so Back, reselect and reload can run without a renderer.
import assert from 'node:assert/strict';
import { fixture } from './command-fixture.mjs';

function visit(path, mobile = false, session = new Map()) {
  const f = fixture(mobile, false, { path, session });
  const { page, world } = f;
  const stack = [];
  page.document.documentElement.toggleAttribute = () => {};
  page.history.pushState = (state, title, next) => {
    stack.push(page.location);
    page.history.replaceState(state, title, next);
  };
  world.attach({ ready: Promise.resolve(), fly: async () => {}, halt() {} });
  world.place = { open: async () => true, halt() {} };
  world.wantLine = () => { world.line ??= { ready: Promise.resolve(), go: async () => {} }; };
  const arrive = action => new Promise(done => {
    const prior = world.onArrive;
    world.onArrive = at => {
      world.onArrive = prior;
      prior?.(at);
      done(at);
    };
    action();
  });
  return {
    ...f, stack,
    earlyRoman() {
      world.begin({ stop: 'roman' });
      world.showSharedDesign();
      world.trackerReady(() => {});
      return arrive(() => {});
    },
    go: (stop, opts) => arrive(() => world.go({ stop, ...opts })),
    back: () => arrive(() => { page.location = stack.pop(); f.events.dispatchEvent(new Event('popstate')); }),
    url: () => page.location.pathname + page.location.search + page.location.hash,
  };
}

// Closing the welcome must stick for the rest of this visit. A failed
// write must not open it over the next return to Earth.
for (const mode of ['normal', 'blocked', 'full', 'legacy']) {
  const key = 'orbital_phone_welcomed';
  const data = new Map(mode === 'legacy' ? [[key, 'true']] : []);
  if (mode === 'full') data.set = () => { throw new DOMException('full', 'QuotaExceededError'); };
  const f = fixture(true, mode === 'blocked', { data });
  f.ui.openMobileSheet('designer');
  f.welcomePhone();
  assert.equal(f.ui.activeMobileSheet, 'designer');
  f.ui.closeMobileSheet();
  for (let trip = 0; trip < 5; trip++) {
    f.welcomePhone();
    assert.equal(f.ui.activeMobileSheet, trip || mode === 'legacy' ? null : 'command', mode);
    f.ui.closeMobileSheet();
  }
  if (mode === 'normal') assert.equal(data.get(key), '1');
  if (mode === 'full') assert(!data.has(key));
  f.destroy();
}

// Pick Roman on the static strip before the tracker has loaded. The app
// starts there, but Back should still open the original Command invitation.
for (const resumed of [false, true]) {
  const session = new Map();
  let path = '/command?m=assembly&alt=500&t=1798718400';
  let checkpoint;
  if (resumed) {
    const prior = visit(path, true, session);
    await prior.game.reopen(prior.readChallenge(prior.page.location.searchParams));
    prior.game.launch();
    prior.game.goTo(525);
    prior.game.suspend();
    checkpoint = JSON.stringify(prior.game.sim.checkpoint());
    path = prior.url();
    prior.destroy();
  }
  const f = visit(path, true, session);
  await f.earlyRoman();
  assert.equal(f.url(), '/roman');
  assert.equal(f.game.phase, 'off', 'an early choice should win over a mission link');
  await f.back();
  f.flushSync();
  assert.equal(f.game.phase, resumed ? 'ops' : 'build');
  assert.equal(f.game.scenario.id, 'assembly');
  assert.equal(f.game.altKm, 500);
  assert.equal(f.ui.activeMobileSheet, 'command');
  assert.equal(f.stack.length, 0);
  if (resumed) {
    assert(f.clock.paused);
    assert.equal(JSON.stringify(f.game.sim.checkpoint()), checkpoint);
  }
  f.destroy();
}

for (const mobile of [true, false]) {
  const path = mobile ? '/?d=fixture' : '/s?d=fixture#part';
  const f = visit(path, mobile);
  await f.earlyRoman();
  assert(!f.ui.designerOpen && !f.ui.activeMobileSheet);
  await f.back();
  assert.equal(f.url(), path);
  assert.equal(f.game.phase, 'off');
  if (mobile) {
    assert.equal(f.ui.activeMobileSheet, 'designer');
    assert(f.ui.mobileSheetPosition.expanded);
  } else assert(f.ui.designerOpen);
  f.destroy();
}

// A cold phone link has two independent gates. The strip is the way
// out until the sheet's own Close button can be reached.
for (const path of ['/command', '/?d=fixture', '/s?d=fixture#part']) {
  for (const sheetFirst of [false, true]) {
    const f = visit(path, true);
    const { ui, world } = f;
    const sheet = path === '/command' ? 'command' : 'designer';
    let visible;
    const stop = f.observe(() => { visible = ui.mobileSheetVisible; });
    world.showSharedDesign();
    world.trackerReady(() => {});
    f.flushSync();
    assert.equal(ui.activeMobileSheet, sheet);
    assert.equal(visible, false, 'requested, still loading');
    const measure = () => ui.measureMobileSheet(sheet, 300, sheet === 'command' ? 320 : 0);
    if (sheetFirst) measure();
    else ui.trackerDrawn = true;
    f.flushSync();
    assert.equal(visible, false, sheetFirst ? 'covered by loading screen' : 'sheet delayed or failed');
    if (sheetFirst) ui.trackerDrawn = true;
    else measure();
    f.flushSync();
    assert.equal(visible, true, 'sheet takes over after both arrive');
    world.scene = 'place';
    f.flushSync();
    assert.equal(visible, false, 'the tracker can warm up behind an outgoing picture');
    world.scene = 'space';
    f.flushSync();
    assert.equal(visible, true);
    ui.closeMobileSheet();
    f.flushSync();
    assert.equal(visible, false, 'closing restores the strip before the outgoing animation');
    stop();
    f.destroy();
  }
}

{
  const f = visit('/moon?land', true);
  assert.equal(f.world.shown.base, false, 'a direct landing must not reveal an unverified frame');
  f.destroy();
}

for (const path of ['/command', '/command?m=assembly&alt=500&t=1798718400']) {
  const mobile = path.includes('?'), session = new Map();
  const f = visit(path, mobile, session);
  f.world.trackerReady(f.welcomePhone);
  f.game.launch();
  f.flushSync();
  if (mobile) { f.game.goTo(525); f.ui.closeMobileSheet(); f.flushSync(); }
  assert(f.game.inFlight);
  const launch = f.url();
  await f.go('earth');
  assert.equal(f.url(), launch, 'reselecting Earth lost the flight link');
  assert.equal(f.stack.length, 0);
  await f.go('roman');
  assert.equal(f.url(), '/roman');
  assert.equal(f.earthAddress(), launch, 'Continue must preserve the challenge');
  await f.back();
  assert.equal(f.url(), launch);
  if (mobile) assert.equal(f.ui.activeMobileSheet, null, 'a current flight kept its sheet closed');
  await f.go('roman');
  await f.go('earth');
  assert.equal(f.url(), launch, 'returning by the strip lost the flight link');
  f.game.suspend();
  const checkpoint = JSON.stringify(f.game.sim.checkpoint());
  f.destroy();

  const restored = visit(f.url(), mobile, session);
  restored.world.trackerReady(() => {});
  assert(restored.game.inFlight && restored.clock.paused);
  assert.equal(JSON.stringify(restored.game.sim.checkpoint()), checkpoint);
  restored.game.abandon();
  restored.game.close();
  assert.equal(restored.earthAddress(), '/earth');
  await restored.go('roman');
  await restored.go('earth');
  assert.equal(restored.url(), '/earth', 'a closed flight reopened');
  restored.destroy();
}

for (const path of ['/sky/orion?lap=AQ', '/found/orion?at=0.2,0.1,0&r=0.02&on=a', '/sky/?from=share', '/s?d=opaque#part']) {
  const f = visit(path);
  const { stop, at, people } = f.world.start;
  await f.go(stop, stop === 'deep' && !at ? { near: 'carina', people } : { at, people });
  assert.equal(f.url(), path);
  assert.equal(f.stack.length, 0, 'reselecting or moving along a gallery added a Back step');
  if (at) {
    await f.go('deep', { at, people: !people });
    assert.equal(f.url(), people ? '/sky/orion' : '/found/orion');
    await f.back();
    assert.equal(f.url(), path);
    assert.equal(f.world.people, !!people);
  }
  f.destroy();
}

for (const path of ['/sky', '/found']) {
  const people = path === '/found';
  const f = visit(path + '/orion?at=0.2,0.1,0', true);
  const { world } = f;
  const picture = Promise.withResolvers();
  world.place.open = id => id === 'carina' ? picture.promise : Promise.resolve(true);
  world.place.halt = () => picture.resolve(false);
  world.go({ stop: 'deep', at: 'carina', people });
  assert.equal(f.url(), path + '/carina');
  assert.equal(world.at.at, 'carina', 'a renderer waking during the switch sees the selected preview');
  assert.equal(world.front ?? world.near, 'carina', 'the ring follows the picture before the first 3D frame');
  world.go({ stop: 'deep' });
  assert.equal(world.galleryGoal.near, 'carina', 'the strip backs out at the loading picture');
  await f.back();
  assert.equal(world.at.at, 'carina');
  await f.back();
  assert.equal(world.near, 'orion');
  assert.equal(f.url(), path + '/orion?at=0.2,0.1,0');
  f.destroy();
}

for (const people of [false, true]) for (const reverse of [false, true]) {
  const f = visit(people ? '/found' : '/sky', reverse);
  const { world } = f;
  await f.go('deep', { near: 'fornax', people });
  world.passing('abell'); // A swipe after arrival.
  world.space.put = () => {};
  Object.assign(world.line, {
    enter() {}, halt() {}, leave() {},
    async back() {
      for (const id of ['fornax', 'carina', 'orion', null]) world.passing(id);
    },
  });
  const earth = f.go('earth');
  if (!reverse) await earth;
  await f.go('deep');
  assert.equal(world.near, 'abell', 'the flight home must not replace the last gallery selection');
  f.destroy();
}
console.log('Reselect, Back and reload retained deep links and paused flights.');
