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
  world.attach({ ready: Promise.resolve(), fly: async () => {} });
  world.place = { open: async () => true };
  world.wantLine = () => { world.line ??= { ready: Promise.resolve(), go: async () => {} }; };
  const arrive = action => new Promise(done => { world.onArrive = done; action(); });
  return {
    ...f, stack,
    go: (stop, opts) => arrive(() => world.go({ stop, ...opts })),
    back: () => arrive(() => { page.location = stack.pop(); f.events.dispatchEvent(new Event('popstate')); }),
    url: () => page.location.pathname + page.location.search + page.location.hash,
  };
}

{
  const f = visit('/moon?land', true);
  assert.equal(f.world.shown.base, false, 'a direct landing must not reveal an unverified frame');
  f.destroy();
}

for (const path of ['/command', '/command?m=assembly&alt=500&t=1798718400']) {
  const mobile = path.includes('?'), session = new Map();
  const f = visit(path, mobile, session);
  await f.game.reopen(f.readChallenge(f.page.location.searchParams));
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
  await f.go('roman');
  await f.go('earth');
  assert.equal(f.url(), launch, 'returning by the strip lost the flight link');
  f.game.suspend();
  const checkpoint = JSON.stringify(f.game.sim.checkpoint());
  f.destroy();

  const restored = visit(f.url(), mobile, session);
  await restored.game.reopen(restored.readChallenge(restored.page.location.searchParams));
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
console.log('Reselect, Back and reload retained deep links and paused flights.');
