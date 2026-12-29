// Browser history around the real router. A direct link never has an
// in-app parent. The tracker hasn't attached its camera yet.
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import { fixture } from './command-fixture.mjs';

const failed = [];
function check(ok, what) { if (!ok) failed.push(what); }
function tab(path, mobile, state) {
  const f = fixture(mobile, false, { path, state, still: false });
  const { page, world, events } = f;
  const entries = [page.location];
  let n = 0, moves = 0;
  page.document.documentElement.toggleAttribute = () => {};
  const move = by => {
    moves++;
    queueMicrotask(() => {
      const next = entries[n + by];
      assert(next, 'navigation left the app');
      n += by;
      page.location = next;
      page.history.state = next.state;
      events.dispatchEvent(new Event('popstate'));
    });
  };
  Object.assign(page.history, {
    pushState(state, title, url) {
      entries[n].state = this.state;
      entries.splice(++n);
      this.replaceState(state, title, url);
      entries.push(Object.assign(page.location, { state }));
      this.length = entries.length;
    },
    back() { move(-1); },
    forward() { move(1); },
    length: 1,
  });
  world.pad = { open() {}, off() {} };
  return { ...f, moves: () => moves, url: () => page.location.pathname + page.location.search };
}

for (const mobile of [false, true]) {
  const screen = mobile ? 'phone' : 'desktop';
  for (const at of ['catch', 'free']) {
    const child = at === 'catch' ? '/catch' : '/starship';
    const f = tab('/', mobile);
    f.world.begin();
    await turn();
    assert(f.world.auto, 'fresh pad retains the countdown');
    f.world.go({ stop: 'pad', at });
    await turn();
    assert.equal(f.url(), child);
    f.world.go({ stop: 'pad' });
    f.world.go({ stop: 'pad' }); // A second press before popstate.
    await turn();
    check(f.moves() === 1 && f.url() === '/' && f.page.history.length === 2, screen + ' close ' + child);
    if (f.moves() === 1) {
      f.page.history.forward();
      await turn();
      assert.equal(f.world.at.at, at);
      assert.equal(f.url(), child);
      f.page.history.back();
      await turn();
      assert(!f.world.auto);
    }
    f.destroy();

    const direct = tab(child, mobile);
    direct.world.go({ stop: 'pad' });
    await turn();
    assert.equal(direct.url(), '/');
    assert.equal(direct.moves(), 0);
    direct.destroy();
  }
  const restored = tab('/', mobile, { world: true });
  check(!restored.world.auto, screen + ' countdown restarted on restored pad');
  restored.destroy();

  for (const name of ['sky', 'found']) {
    const path = '/' + name;
    for (const id of ['old-name', 'retired', 'orion/other', 'old%20picture']) {
      const lost = tab(path + '/' + id + '?at=1,2,3', mobile);
      check(lost.url() === path && lost.world.scene === 'line' && lost.world.missingPicture &&
        lost.world.people === (name === 'found') && !lost.world.auto, screen + ' stale ' + path + '/' + id);
      lost.destroy();
    }
    const link = path + '/orion?at=1,2,3';
    const photo = tab(link, mobile);
    assert.equal(photo.url(), link);
    assert.equal(photo.world.scene, 'place');
    assert(!photo.world.missingPicture);
    photo.destroy();
  }

  // A pad launch waits a few turns for the chosen satellite build.
  // A browser traversal in that interval must not launch behind another stop.
  for (const destination of ['/', '/roman', '/moon', '/sky', null]) {
    const f = tab('/earth', mobile);
    f.game.suggestBuild = () => {}; // Keep the default vehicle, skip forecasts.
    f.flyMission();
    assert.equal(f.game.phase, 'build');
    if (destination) {
      f.page.location = new URL(destination, f.page.location);
      f.events.dispatchEvent(new Event('popstate'));
    }
    for (let i = 0; i < 15; i++) f.runTimeouts(0);
    if (destination) check(!f.game.inFlight && f.url() === destination, screen + ' delayed launch over ' + destination);
    else assert(f.game.inFlight, 'an uninterrupted launch reached orbit');
    f.destroy();
  }
}
console.log('Navigation failures:', failed.length, failed);
assert.deepEqual(failed, []);
