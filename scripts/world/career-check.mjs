// node scripts/world/career-check.mjs. The gallery can award XP before the
// tracker has started, and another tab can be partway through a challenge.
import assert from 'node:assert/strict';
import { fixture } from './command-fixture.mjs';

const key = 'orbital_career';
const previous = { done: ['find-iss', 'follow', 'launch', 'first-watch'], bonus: 100, dailies: { '2026-02-13': 24000 } };
const saved = () => new Map([[key, JSON.stringify(previous)]]);

// Reopening Command and repeatedly backgrounding the page must not create
// extra tracker checks. Mission awards are driven separately by effects.
{
  const f = fixture(true);
  const page = f.page.document;
  f.career.start();
  f.career.start();
  for (const hidden of [false, true, true, false, false]) {
    page.hidden = hidden;
    page.dispatchEvent(new Event('visibilitychange'));
    assert.equal(f.intervalCount(1000), hidden ? 0 : 1);
  }
  f.destroy();
}

// Direct picture link, no visit to Earth. Returning to the same picture
// must not announce XP that has already been earned.
{
  const data = saved();
  const f = fixture(true, false, { data, path: '/sky/carina' });
  assert.equal(f.ui.covered, true);
  f.voyage.enter('carina');
  const done = [...previous.done, 'voyage'];
  assert.deepEqual(JSON.parse(data.get(key)), { ...previous, done });
  f.career.start();
  assert.equal(f.career.xp, 850);
  f.destroy();
  const again = fixture(true, false, { data, path: '/sky/carina' });
  again.voyage.enter('carina');
  assert.equal(again.career.recent, null);
  assert.equal(again.career.xp, 850);
  again.destroy();
}

// Two tabs finish the same daily. One payday, the faster time and both
// tabs' steps should still be there after a reload.
{
  const data = new Map();
  const a = fixture(false, false, { data }), b = fixture(false, false, { data });
  a.career.start();
  b.career.start();
  const d = a.dailyFor();
  const win = { id: d.id, t0: d.t, took: 24000, fair: true };
  a.career.mark('find-iss');
  a.game.lastWin = win;
  a.flushSync();
  assert.equal(a.career.bonus, 100);
  const paid = a.program.funds;
  assert.ok(paid > 0);
  b.game.lastWin = { ...win, took: 23000 };
  b.flushSync();
  b.career.mark('observer');
  a.career.mark('follow');
  a.destroy();
  b.destroy();
  const next = fixture(true, false, { data });
  next.career.load();
  assert.equal(next.program.funds, paid);
  assert.equal(next.career.bonus, 100);
  assert.equal(next.career.dailies[d.key], 23000);
  for (const id of ['find-iss', 'observer', 'follow']) assert.ok(next.career.done.includes(id), id);
  next.destroy();
}

// Switching to Career with the day's mission half planned must not leave
// Daily without stations, or let an old slider update replace its forecast.
for (const [day, id, mobile] of [[22, 'first-watch', true], [24, 'assembly', false]]) {
  const f = fixture(mobile);
  const { game, clock } = f;
  const wall = Date.UTC(2026, 11, day, 15);
  f.page.Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : [wall])); }
    static now() { return wall; }
  };
  const prior = clock.epoch = f.unixToEpoch(wall / 1000 - 3600);
  clock.paused = true;
  game.open(id);
  f.loadCommand();
  for (const station of [...game.stations]) game.toggleStation(station);
  game.setBuild({ altKm: 800 });
  f.tabs.showCareer();
  f.flushSync();
  f.career.flyDaily();
  const forecast = game.forecast;
  f.runTimeouts(90);
  assert.equal(game.forecast, forecast, 'old orbit edit ran another forecast');
  for (let i = 0; i < 8; i++) f.runTimeouts(0);
  assert.equal(f.tabs.view, 'mission');
  assert.equal(game.scenario.id, id);
  assert.ok(game.fair && game.forecast?.contacts);
  assert.equal(game.stations.length, game.stationLimit);
  assert.notEqual(game.altKm, 800);
  const { pathname, search } = f.page.location;
  const back = fixture(!mobile, false, { path: pathname + search });
  back.world.trackerReady(() => {});
  assert.equal(JSON.stringify(back.game.config), JSON.stringify(game.config), 'reload lost the suggested orbit');
  assert.equal(back.game.buildT0, game.buildT0);
  back.destroy();
  game.launch();
  assert.equal(game.phase, 'ops');
  game.abandon();
  game.close();
  assert.equal(clock.epoch, prior);
  assert.ok(clock.paused);
  f.destroy();
}

// A duplicate station cannot consume two leases. Reload an edited invitation
// before launch, then leave during another edit without losing the new address.
{
  const f = fixture(true, false, { path: '/command?m=refuel&alt=475&st=inuvik,inuvik,punta&t=1798416000' });
  f.world.trackerReady(() => {});
  assert.equal(f.game.stations.join(), 'inuvik,punta');
  assert.equal(f.game.altKm, 475);
  f.game.toggleStation('svalbard');
  f.game.setBuild({ altKm: 500 });
  f.runTimeouts(90);
  const back = fixture(false, false, { path: f.page.location.href });
  back.world.trackerReady(() => {});
  assert.equal(back.game.stations.join(), 'punta,svalbard');
  assert.equal(back.game.altKm, 500);
  back.game.setBuild({ altKm: 525 });
  back.page.history.replaceState({}, '', '/sky');
  back.runTimeouts(90);
  assert.equal(back.page.location.pathname, '/sky');
  back.destroy();
  f.destroy();
}

// A full store is still readable. Loading the tracker later should not
// lose anything learned in this tab while writes were failing.
{
  const data = saved();
  const f = fixture(false, false, { data });
  const storage = f.page.localStorage;
  Object.defineProperty(f.page, 'localStorage', { value: {
    ...storage, setItem() { throw new DOMException('full', 'QuotaExceededError'); },
  } });
  f.career.load();
  f.career.mark('observer');
  f.career.start();
  assert.equal(f.career.xp, 750);
  assert.deepEqual(JSON.parse(data.get(key)), previous);
  const before = f.program.funds;
  f.program.earn({ total: 55, lines: [] });
  f.program.earn({ total: 30, lines: [] });
  assert.equal(f.program.funds, before + 85, 'the next reward lost the previous payout');
  f.destroy();
}

// A malformed bonus must not prevent the rest of a save from loading.
// After the last named threshold, each additional 750 XP adds a level.
{
  const data = new Map([[key, '{"done":["launch"],"bonus":1e999}']]);
  const f = fixture(false, false, { data });
  f.career.load();
  assert.equal(f.career.level, 2);
  data.set(key, JSON.stringify({ done: ['launch'], bonus: 5000 }));
  f.career.load();
  assert.equal(f.career.level, 13);
  assert.equal(f.career.progress.into, 0);
  assert.equal(f.career.progress.toNext, 750);
  f.destroy();
}

// Fly First watch from Career with the suggested build and real advice.
// Complete each jump in one long frame. Credit the launch and win before
// any one-second checks run, even after restarting the watcher.
{
  const data = new Map();
  let ms = 0;
  const f = fixture(true, false, { data, now: () => ms });
  const { career, game, clock } = f;
  career.start();
  f.flushSync();
  career.start();
  f.flushSync();
  const awards = [];
  const mark = career.mark.bind(career);
  career.mark = id => { awards.push(id); mark(id); };
  clock.epoch = f.unixToEpoch(Date.UTC(2026, 11, 28) / 1000);
  f.loadCommand();
  career.guide('first-watch');
  for (let i = 0; i < 7; i++) f.runTimeouts(0); // one forecast per preset
  assert.equal(f.tabs.view, 'mission');
  game.launch();
  f.flushSync();
  assert.deepEqual(awards, ['launch']);
  assert.equal(career.xp, 100);
  for (let i = 0; i < 40 && game.phase === 'ops'; i++) {
    const advice = f.imagingAdvice(game.snap, game.rules);
    if (advice?.mark === 'burn') game.setCourse(advice.altKm);
    if (advice?.mark === 'cover') game.order(game.snap.shutterOpen ? 'shutter-close' : 'shutter-open');
    game.skip();
    ms += 3000;
    if (clock.warping) clock.tickWarp();
    game.tick(f.epochToUnix(clock.epoch));
    f.flushSync();
  }
  assert.equal(game.snap.outcome, 'won');
  assert.equal(game.snap.home, 4);
  const time = game.wins['first-watch'];
  assert.equal(career.guiding, null);
  assert.equal(career.xp, 500);
  assert.equal(career.level, 4);
  assert.equal(f.program.funds, 55);
  f.destroy();
  const reload = fixture(false, false, { data });
  reload.career.start();
  reload.flushSync();
  assert.equal(reload.game.wins['first-watch'], time);
  assert.equal(reload.career.xp, 500);
  assert.equal(reload.career.recent, null);
  assert.equal(reload.program.funds, 55);
  reload.destroy();
}

// Moving quickly through two steps should point to the third. Changing
// guides and pressing Stop must cancel the old delayed advance.
for (const stop of [false, true]) {
  const f = fixture(true);
  const { career } = f;
  career.guide('find-iss', false);
  career.mark('find-iss');
  if (stop) {
    career.guide('observer', false);
    career.stopGuide();
  } else {
    career.mark('follow');
  }
  f.runTimeouts(1600);
  assert.equal(career.guiding, stop ? null : 'observer');
  f.destroy();
}

// On phones a sheet can still be mounted during its exit. A hidden desktop
// window cannot supply the ring, even if it was open before rotation.
{
  const f = fixture(true);
  const step = id => f.STEPS.find(s => s.id === id);
  const more = { textContent: 'More' }, launch = { textContent: 'Launch' };
  const anatomy = { textContent: 'Anatomy' };
  const tabs = [more, { textContent: 'Sats' }, { textContent: 'Passes' }];
  f.page.document.querySelectorAll = selector => {
    if (selector === '.mobile-nav .nav-tab') return tabs;
    if (selector === '.more-item') return [anatomy];
    if (selector === '.sheet[aria-label="Command"] button:not(:disabled)') return [launch];
    return [];
  };
  f.ui.observerWindowOpen = true;
  f.ui.openMobileSheet('selection');
  assert.equal(step('observer').point(), more);
  f.ui.openMobileSheet('pass-filters');
  assert.equal(step('filters').point(), null);
  f.ui.openMobileSheet('doppler');
  assert.equal(step('doppler').point(), null);
  f.game.open('first-watch');
  assert.equal(step('first-watch').point(), launch);
  assert.equal(step('refuel').point(), null);
  f.ui.switchMobileSheet('more');
  assert.equal(step('first-watch').point(), null);
  assert.equal(step('anatomy').point(), anatomy);
  assert.equal(step('anatomy').check(), false);
  step('anatomy').show();
  assert.equal(f.ui.activeMobileSheet, 'anatomy');
  assert.equal(step('anatomy').check(), true);
  f.ui.closeMobileSheet();
  assert.equal(f.ui.activeMobileSheet, 'more');
  assert.equal(step('anatomy').check(), false);
  f.destroy();
}

// The mobile tools use sheets, independent of the desktop window flags.
{
  const f = fixture(true);
  f.career.start();
  f.tickIntervals(1000);
  for (const id of ['observer', 'satnogs', 'rotator', 'filters']) assert.ok(!f.career.done.includes(id), id);
  f.observer.setLocation({ name: 'Greenwich', lat: 51.477, lon: -0.0005 });
  f.ui.satDatabaseNoradId = 25544;
  f.ui.openMobileSheet('sat-database-detail');
  f.tickIntervals(1000);
  f.ui.openMobileSheet('rotator');
  f.tickIntervals(1000);
  f.ui.openMobileSheet('pass-filters');
  f.ui.setPassFreqRange(100, 200);
  f.tickIntervals(1000);
  for (const id of ['observer', 'satnogs', 'rotator', 'filters']) assert.ok(f.career.done.includes(id), id);
  f.destroy();
}
console.log('Career entry, storage, daily rewards, mission XP and phone guide checks passed.');
