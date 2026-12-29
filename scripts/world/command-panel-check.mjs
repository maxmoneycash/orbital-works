// node scripts/world/command-panel-check.mjs. Mount the real Svelte effects
// independently to control when the lazy Command window becomes available.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { craft, fixture } from './command-fixture.mjs';

// Only explicit desktop window changes persist. The preference is available
// before the lazy component mounts and survives a visit on a phone.
{
  const data = new Map(), key = 'orbital_command_open2';
  const first = fixture(false, false, { data });
  assert.equal(first.game.windowOpen, false);
  assert.equal(data.has(key), false);
  first.game.windowOpen = true;
  first.flushSync();
  assert.equal(data.get(key), 'true');
  first.destroy();

  for (const path of ['/earth?d=shared', '/command', '/earth?command', '/earth?m=mission']) {
    const link = fixture(false, false, { data, path });
    assert.equal(link.game.windowOpen, false, path);
    assert.equal(data.get(key), 'true');
    link.destroy();
  }
  const phone = fixture(true, false, { data });
  assert.equal(phone.ui.activeMobileSheet, null);
  phone.ui.openMobileSheet('command');
  phone.flushSync();
  phone.ui.closeMobileSheet();
  phone.flushSync();
  assert.equal(data.get(key), 'true');
  phone.destroy();

  const desktop = fixture(false, false, { data });
  assert.equal(desktop.game.windowOpen, true);
  desktop.game.windowOpen = false;
  desktop.flushSync();
  assert.equal(data.get(key), 'false');
  desktop.destroy();

  const next = fixture(false, false, { data });
  assert.equal(next.game.windowOpen, false);
  next.resize(390);
  next.fly();
  next.resize(1366);
  assert.equal(next.game.windowOpen, true);
  assert.equal(data.get(key), 'false');
  next.destroy();

  const mission = fixture(false, false, { data, path: '/command' });
  await mission.game.reopen();
  assert.equal(mission.game.windowOpen, true);
  assert.equal(data.get(key), 'false');
  mission.destroy();
}
console.log('Command desktop open and close, shared links, phone sheets and automatic reveals passed.');

// A cold phone can change sheets before the requested chunk arrives.
{
  const f = fixture(true);
  f.ui.openMobileSheet('designer');
  f.fly();
  assert.equal(f.clock.paused, true);
  f.ui.switchMobileSheet('more');
  f.flushSync();
  f.loadCommand();
  assert.equal(f.ui.activeMobileSheet, 'more');
  assert.equal(f.game.phase, 'off');
  assert.equal(f.clock.paused, false);
  assert.equal(f.page.location.pathname, '/');
  f.destroy();
}

// The welcoming tour belongs to the visible Career tab and can start later.
{
  const f = fixture(true);
  f.ui.switchMobileSheet('command');
  f.loadCommand();
  f.ui.switchMobileSheet('more');
  f.ui.openMobileSheet('designer');
  f.flushSync();
  f.runTour();
  assert.equal(f.career.guiding, null);
  f.ui.switchMobileSheet('command');
  f.flushSync();
  f.runTour();
  assert.equal(f.career.guiding, 'find-iss');
  f.destroy();
}

// Fly from a first visit with no storage. The Back button returns to the
// design. Going back during a live mission must leave the satellite flying.
{
  const f = fixture(true, true);
  f.ui.openMobileSheet('designer');
  f.fly();
  f.loadCommand();
  f.runTour();
  assert.equal(f.tabs.view, 'mission');
  assert.equal(f.ui.activeMobileSheet, 'command');
  assert.equal(f.career.guiding, null);
  assert.equal(f.game.craft.name, craft.name);
  f.ui.closeMobileSheet();
  f.flushSync();
  assert.equal(f.ui.activeMobileSheet, 'designer');
  assert.equal(f.game.phase, 'off');
  f.fly();
  f.game.launch();
  assert.equal(f.tryFly(), false);
  f.ui.closeMobileSheet();
  f.flushSync();
  assert.equal(f.game.phase, 'ops');
  assert.deepEqual(Array.from(f.game.craft.parts, p => p.id), craft.libraryParts);
  f.destroy();
}

// An existing desktop plan or end screen can be showing Career. Repeating
// Fly on the same design still has to reveal the mission and Launch button.
{
  const f = fixture(false);
  f.fly();
  f.loadCommand();
  for (const phase of ['build', 'over']) {
    f.game.phase = phase;
    f.tabs.showCareer();
    f.flushSync();
    assert.equal(f.tabs.view, 'career');
    const focus = f.tabs.focus;
    f.fly();
    f.runTour();
    assert.equal(f.tabs.view, 'mission');
    assert.ok(f.tabs.focus > focus);
    assert.equal(f.game.phase, 'build');
    assert.equal(f.career.guiding, null);
  }
  f.destroy();
}
// Rotating the device changes the container, not the in-progress plan.
{
  const f = fixture(false, true);
  f.clock.multiplier = 60;
  f.fly();
  f.game.setBuild({ altKm: 625, incDeg: 82 });
  const selected = f.game.craft, epoch = f.clock.epoch, launch = f.game.buildT0;
  for (const width of [767, 768, 390]) {
    f.resize(width);
    if (!f.tabs) f.loadCommand();
    assert.equal(f.game.phase, 'build');
    assert.equal(f.game.craft, selected);
    assert.equal(f.game.altKm, 625);
    assert.equal(f.game.incDeg, 82);
    assert.equal(f.game.buildT0, launch);
    assert.equal(f.clock.epoch, epoch);
    assert.equal(f.clock.paused, true);
    assert.equal(f.game.windowOpen, true);
    assert.equal(f.ui.activeMobileSheet, width < 768 ? 'command' : null);
    assert.equal(f.ui.canGoBack, false);
  }
  f.ui.closeMobileSheet();
  f.flushSync();
  assert.equal(f.game.phase, 'off');
  assert.equal(f.clock.paused, false);
  assert.equal(f.clock.multiplier, 60);
  f.destroy();
}

// A desktop Career window alone should never take over mobile navigation.
{
  const f = fixture(false);
  f.game.windowOpen = true;
  f.flushSync();
  f.resize(390);
  assert.equal(f.ui.activeMobileSheet, null);
  f.ui.openMobileSheet('selection');
  f.resize(430);
  assert.equal(f.ui.activeMobileSheet, 'selection');
  f.destroy();
}
console.log('Designer to Command, delayed mobile load, Back, career tour, repeated Fly and rotation passed.');

// A stray press on Abandon must leave the live clock, queued burn and
// saved checkpoint intact. Only the separate confirmation may erase them.
for (const mobile of [false, true]) for (const mission of ['first-watch', 'refuel']) {
  const session = new Map();
  const f = fixture(mobile, false, { session, path: '/command' });
  const { game, ui, clock, flushSync } = f;
  game.open(mission);
  game.launch();
  f.loadCommand();
  game.order('lower');
  game.suspend();
  const key = 'orbital_command_flight', saved = session.get(key);
  assert.ok(saved);
  const { tabs } = f;
  for (const paused of [true, false]) {
    if (clock.paused !== paused) clock.togglePause();
    tabs.toggleAbandon();
    flushSync();
    assert.ok(tabs.confirmingAbandon);
    assert.equal(clock.paused, paused);
    assert.equal(game.phase, 'ops');
    assert.equal(game.snap.orders[0].kind, 'lower');
    assert.equal(session.get(key), saved);
    tabs.toggleAbandon(); // A double tap hits Cancel, not Discard.
    flushSync();
    assert.ok(!tabs.confirmingAbandon);
    tabs.confirmAbandon();
    assert.equal(game.phase, 'ops');
  }
  for (const leave of [
    () => tabs.showCareer(),
    () => { f.world.stop = 'moon'; },
    () => { if (mobile) ui.closeMobileSheet(); else game.windowOpen = false; },
    () => f.resize(mobile ? 1366 : 390),
  ]) {
    tabs.toggleAbandon();
    flushSync();
    assert.ok(tabs.confirmingAbandon);
    leave();
    flushSync();
    assert.ok(!tabs.confirmingAbandon);
    f.world.stop = 'earth';
    game.open();
    flushSync();
    tabs.confirmAbandon();
    assert.equal(session.get(key), saved);
  }
  tabs.toggleAbandon();
  flushSync();
  tabs.confirmAbandon();
  flushSync();
  assert.equal(game.phase, 'build');
  assert.ok(!tabs.confirmingAbandon);
  assert.ok(!session.has(key));
  f.destroy();
}
console.log('Abandon preserved the queued burn and save on phone and desktop until explicit discard.');

// Career can be the last tab used when a burn lands. Show the decision
// on return, then the result if time runs out while reading Career.
for (const mobile of [false, true]) {
  const f = fixture(mobile);
  const { game, ui, clock, flushSync } = f;
  game.openChallenge({ id: 'refuel', t: Date.UTC(2026, 11, 28, 1) / 1000 });
  game.launch();
  f.loadCommand();
  game.order('lower');
  f.tabs.showCareer();
  flushSync();
  assert.equal(f.tabs.view, 'career');
  if (mobile) ui.switchMobileSheet('more');
  else game.windowOpen = false;
  flushSync();

  // Advance the tracker through each stop, without using the hidden panel.
  const advance = () => {
    clock.snapToDate(new Date((game.sim.deadline + 1) * 1000));
    game.tick(f.epochToUnix(clock.epoch));
    flushSync();
  };
  advance();
  assert.equal(game.phase, 'ops');
  assert.equal(game.snap.orders.length, 0);
  if (mobile) {
    assert.equal(ui.activeMobileSheet, 'more');
    ui.switchMobileSheet('command');
    flushSync();
  } else assert.equal(game.windowOpen, true);
  assert.equal(f.tabs.view, 'mission', 'the burn alert reopened Career');

  f.tabs.showCareer();
  flushSync();
  for (let i = 0; i < 3 && game.phase === 'ops'; i++) advance();
  assert.equal(game.snap.outcome, 'lost-time');
  assert.equal(f.tabs.view, 'mission', 'Career hid the result and Fly again');
  f.tabs.showCareer();
  flushSync();
  assert.equal(f.tabs.view, 'career', 'the result should only take over once');
  f.destroy();
}

// A shared spacecraft beyond the history limit is local to this tab. Fly,
// upgrades and earnings must leave the next visit's chosen satellite intact.
{
  const history = Array.from({ length: 10 }, (_, i) => ({
    id: 'local-' + i, savedAt: i, design: { ...craft, name: 'Local ' + i },
  }));
  const data = new Map([
    ['orbital_designs', JSON.stringify(history)],
    ['orbital_program', JSON.stringify({ funds: 70, levels: {}, craft: 'own:Local 0' })],
  ]);
  const f = fixture(true, false, { data });
  assert.equal(f.program.craft.name, 'Local 0');
  f.fly();
  assert.equal(f.game.craft.name, craft.name);
  assert.equal(JSON.parse(data.get('orbital_program')).craft, 'own:Local 0');
  assert.equal(f.game.buy('optics'), true);
  f.program.earn({ total: 5, lines: [] });
  f.game.close();
  f.game.open();
  assert.equal(f.game.craft.name, craft.name);
  const next = fixture(false, false, { data });
  assert.equal(next.program.craft.name, 'Local 0');
  assert.equal(next.program.levels.optics, 1);
  assert.equal(next.program.funds, 35);
  next.program.choose('vault');
  f.program.earn({ total: 4, lines: [] });
  assert.equal(f.game.craft.name, craft.name);
  assert.equal(JSON.parse(data.get('orbital_program')).craft, 'vault');
  f.game.chooseCraft('own:Local 1');
  assert.equal(f.game.craft.name, 'Local 1');
  assert.equal(JSON.parse(data.get('orbital_program')).craft, 'own:Local 1');
  assert.equal(data.get('orbital_designs'), JSON.stringify(history));
  f.destroy();
  next.destroy();
}

// A failed program read is not an empty program. Keep the original even
// when writes would work, and recover the funds when reads become available.
{
  const key = 'orbital_program';
  const original = JSON.stringify({ funds: 123, levels: { optics: 2 }, craft: 'vault' });
  const data = new Map([[key, original]]);
  const read = data.get.bind(data);
  let blocked = true;
  data.get = k => {
    if (blocked && k === key) throw new DOMException('Unavailable', 'SecurityError');
    return read(k);
  };
  const f = fixture(false, false, { data });
  f.fly();
  assert.equal(f.game.craft.name, craft.name);
  assert.equal(read(key), original);
  blocked = false;
  f.program.choose('wide-eye');
  assert.equal(f.program.funds, 123);
  assert.equal(f.program.levels.optics, 2);
  assert.equal(JSON.parse(data.get(key)).craft, 'wide-eye');
  f.destroy();
  data.set(key, '{');
  const malformed = fixture(false, false, { data });
  malformed.program.choose('vault');
  assert.equal(data.get(key), '{');
  malformed.destroy();
}

// A name is not a unique satellite. Keep it unchanged in the design and
// make the picker, including the ready-made fleet, unambiguous.
{
  const f = fixture(false);
  f.program.refreshDesigns();
  assert.equal(f.program.own[0].label, 'Kestrel');
  const high = f.saveDesign({ ...craft, altKm: 720 }, { shared: true });
  const twin = f.saveDesign({ ...craft, operator: 'Other lab' }, { shared: true });
  const sameAsBus = f.saveDesign({ ...craft, name: 'Standard bus' }, { shared: true });
  for (const [entry, label] of [[high, 'Kestrel · 720 km'], [twin, 'Kestrel · 550 km · 1'], [sameAsBus, 'Standard bus · 550 km']]) {
    const choice = f.program.refreshDesigns(entry.id);
    assert.equal(choice.name, entry.design.name);
    assert.equal(choice.label, label);
  }
  f.fly();
  assert.equal(f.game.craft.label, 'Kestrel · 550 km · 2');
  f.destroy();
}

// The preview in this tab can be stale. A failed Fly must not quietly
// install the other tab's newer model into an existing mission plan.
{
  const data = new Map();
  const plan = fixture(false, false, { data });
  plan.fly();
  const selected = plan.game.craft;
  const editor = fixture(false, false, { data });
  const revision = JSON.parse(data.get('orbital_designs'))[0].id;
  const newer = editor.saveDesign({ ...craft, libraryParts: ['bus-eo'] }, { revision });
  assert.equal(plan.tryFly(), false);
  assert.equal(plan.flyDesign(undefined), false);
  assert.equal(plan.game.craft, selected);
  assert.equal(plan.flyDesign(newer.id), true);
  assert.equal(plan.game.craft.parts[0].id, 'bus-eo');
  plan.destroy();
  editor.destroy();
}

// Both opening Command and restarting from a result used to read the
// history twice. Losing storage in between silently flew Standard bus.
{
  const data = new Map();
  const f = fixture(false, false, { data });
  const read = data.get.bind(data);
  let available = true;
  data.get = key => {
    if (key === 'orbital_designs') {
      if (!available) throw new DOMException('Unavailable', 'SecurityError');
      available = false;
    }
    return read(key);
  };
  for (const phase of ['off', 'over']) {
    f.game.phase = phase;
    available = true;
    f.fly();
    assert.equal(f.game.craft.name, craft.name);
    assert.equal(f.tryFly(), false);
    assert.equal(f.game.craft.name, craft.name);
  }
  f.destroy();
}
console.log('Temporary spacecraft, persistent selections, stale previews and duplicate names passed.');

// Keep a real, partly deployed Roman flight for reload tests. All trajectory
// reads below are local fixtures, including Try again after a failed request.
const ephemeris = JSON.parse(readFileSync('public/data/deep-space.json', 'utf8'));
const trajectory = async () => ({ ok: true, json: async () => ephemeris });
const key = 'orbital_roman_flight';
let saved;
{
  const f = fixture(false);
  f.page.fetch = trajectory;
  f.page.sessionStorage.setItem(key, 'planning');
  await f.game.reopen();
  assert.equal(f.game.phase, 'build');
  assert.equal(f.clock.paused, true);
  f.game.flyRoman(f.roman.newSim(47));
  f.roman.unfold('array');
  f.roman.tick(f.roman.sim.t + 15);
  saved = f.roman.sim.pack();
  assert.ok(f.roman.sim.deploy?.moving);
  f.destroy();
}

function interrupted() {
  const f = fixture(true);
  f.page.sessionStorage.setItem(key, saved);
  f.clock.multiplier = 60;
  return f;
}

// A return through /earth can launch another mission in the very same tab.
// Only a successful new launch should replace its previous flight.
{
  const f = interrupted();
  f.page.fetch = trajectory;
  f.game.open(f.FLAGSHIP.id);
  assert.equal(f.roman.kept, saved, 'a Roman preview overwrote an interrupted flight');
  await f.roman.load();
  f.game.close();
  assert.equal(f.roman.kept, saved, 'closing the preview discarded the flight');
  f.game.open(f.FLAGSHIP.id);
  f.game.flyRoman(f.roman.newSim(48));
  assert.notEqual(f.roman.kept, saved, 'taking over should replace the old flight');
  assert.equal(f.roman.kept, f.roman.sim.pack());
  f.destroy();
}

const lookout = 'orbital_command_flight';
for (const challenge of [false, true]) {
  const session = new Map([[key, challenge ? 'planning' : saved]]);
  const f = fixture(true, false, { session });
  f.game.open('first-watch');
  f.game.close();
  assert.equal(session.get(key), challenge ? 'planning' : saved);
  if (challenge) f.game.openChallenge({ id: 'assembly', t: 1798718400 });
  else f.game.open('first-watch');
  if (challenge) session.set = () => { throw new DOMException('full', 'QuotaExceededError'); };
  f.game.launch();
  if (challenge) {
    assert.equal(session.get(key), 'planning', 'failed save discarded Roman');
    delete session.set;
  }
  f.game.order('raise');
  f.game.suspend();
  assert.equal(session.has(key), false, 'the new flight did not replace Roman');
  // Older releases could leave both saves. A restore must not claim a new slot.
  const other = challenge ? saved : 'planning';
  session.set(key, other);
  const pending = session.get(lookout);
  session.set = () => { throw new DOMException('full', 'QuotaExceededError'); };
  const path = f.page.location.href;
  f.destroy();
  const back = fixture(false, false, { path, session });
  back.page.fetch = trajectory;
  await back.game.reopen(back.readChallenge(back.page.location.searchParams));
  assert.equal(back.game.scenario.id, challenge ? 'assembly' : 'first-watch');
  assert.equal(back.game.phase, 'ops');
  assert.ok(back.clock.paused);
  assert.equal(back.game.snap.orders[0].kind, 'raise');
  assert.equal(session.get(key), other);
  assert.equal(session.get(lookout), pending);
  back.destroy();
}

{
  const session = new Map();
  const a = fixture(false, false, { session });
  a.game.open('first-watch');
  a.game.launch();
  const initial = session.get(lookout);
  a.destroy();
  const b = fixture(false, false, { session });
  b.page.fetch = trajectory;
  b.game.open(b.FLAGSHIP.id);
  await b.roman.load();
  b.game.close();
  assert.equal(session.get(lookout), initial, 'browsing Roman discarded LOOKOUT-1');
  b.game.open(b.FLAGSHIP.id);
  session.set = () => { throw new DOMException('full', 'QuotaExceededError'); };
  b.game.flyRoman();
  assert.equal(b.game.phase, 'ops');
  assert.equal(session.get(lookout), initial, 'failed Roman save discarded LOOKOUT-1');
  delete session.set;
  b.roman.unfold('array');
  assert.equal(session.has(lookout), false, 'an older flight survived Roman takeover');
  b.game.abandon();
  b.game.close();
  b.destroy();
  const c = fixture(true, false, { session, path: '/command' });
  await c.game.reopen();
  assert.equal(c.game.phase, 'build', 'the old flight reappeared after leaving Roman');
  c.destroy();
}
console.log('Only a new saved launch replaced the previous Command flight.');


// Older tabs could keep two valid flights at the same unscoped address.
// Neither record has a reliable save date. Opening the picker is read-only.
{
  const base = new Map();
  const pilot = fixture(false, false, { session: base });
  pilot.fly();
  pilot.game.launch();
  pilot.game.order('raise');
  pilot.game.suspend();
  pilot.destroy();
  base.set(key, saved);
  assert.ok(base.has(lookout));
  const visit = session => fixture(true, false, { session, path: '/command' });

  for (const action of ['lookout', 'retry', 'abandon']) {
    const session = new Map(base);
    const f = visit(session);
    const epoch = f.clock.epoch;
    await f.game.reopen();
    f.loadCommand();
    assert.equal(f.game.phase, 'choose');
    assert.equal(f.tabs.view, 'mission');
    assert.equal(f.game.savedMission, 'First watch · Kestrel');
    assert.equal(f.clock.epoch, epoch);
    assert.equal(f.clock.paused, false);
    f.ui.switchMobileSheet('more');
    f.flushSync();
    assert.equal(f.tryFly(), false);
    f.career.flyDaily();
    f.boardMission();
    f.flushSync();
    assert.equal(f.ui.activeMobileSheet, 'command');
    assert.equal(f.game.phase, 'choose');
    assert.deepEqual(session, base);

    if (action === 'lookout') {
      await f.game.chooseFlight('lookout');
      assert.equal(f.game.snap.orders[0].kind, 'raise');
      assert.equal(f.game.craft.name, 'Kestrel');
      assert.equal(f.clock.paused, true);
      assert.equal(session.has(key), false);
      assert.equal(session.get(lookout), base.get(lookout));
    } else {
      let release;
      f.page.fetch = () => new Promise(resolve => { release = resolve; });
      const pending = f.game.chooseFlight('roman');
      f.flushSync();
      assert.ok(f.roman.restoring);
      await f.game.chooseFlight('lookout'); // a second tap after choosing Roman
      assert.deepEqual(session, base);
      if (action === 'abandon') {
        f.tabs.toggleAbandon();
        f.flushSync();
        assert.ok(f.tabs.confirmingAbandon);
        assert.deepEqual(session, base);
        f.tabs.confirmAbandon();
        f.game.close();
        release(await trajectory());
        await pending;
        assert.equal(f.roman.sim, null);
        assert.equal(session.get(lookout), base.get(lookout));
        assert.equal(session.has(key), false);
      } else {
        release({ ok: false, status: 503 });
        await pending;
        assert.ok(f.roman.failed);
        assert.deepEqual(session, base);
        f.page.fetch = trajectory;
        // The download can finish while a decision is pending. A stale
        // discard action must not erase the flight that just opened.
        const retry = f.roman.load();
        f.tabs.toggleAbandon();
        f.flushSync();
        assert.ok(f.tabs.confirmingAbandon);
        await retry;
        f.flushSync();
        assert.ok(!f.tabs.confirmingAbandon);
        f.tabs.confirmAbandon();
        assert.equal(f.roman.sim.pack(), saved);
        assert.equal(session.get(key), saved);
        assert.equal(session.has(lookout), false);
      }
    }
    f.destroy();

    // The remaining save should load directly. Once it ends, neither old
    // flight should spring back on a later visit to /command.
    const back = visit(session);
    back.page.fetch = trajectory;
    await back.game.reopen();
    assert.equal(back.game.phase, 'ops');
    assert.equal(back.game.isFlagship, action === 'retry');
    back.game.abandon();
    back.game.close();
    back.destroy();
    const after = visit(session);
    await after.game.reopen();
    assert.equal(after.game.phase, 'build');
    assert.equal(after.game.isFlagship, false);
    after.destroy();
  }

  const malformed = new Map(base);
  malformed.set(key, '{');
  const f = visit(malformed);
  await f.game.reopen();
  assert.equal(f.game.phase, 'ops');
  assert.equal(f.game.snap.orders[0].kind, 'raise');
  assert.equal(f.game.craft.name, 'Kestrel');
  f.destroy();
}
console.log('Competing Command saves, offline retry, explicit abandon and single-flight reload passed.');

// A failed trajectory load, or another reload while waiting, must leave the
// save usable. The existing Try again action should resume the exact flight.
{
  const f = interrupted();
  f.clock.epoch -= 10;
  const epoch = f.clock.epoch;
  f.page.fetch = async () => { throw Error('offline'); };
  const pending = f.game.reopen();
  f.flushSync();
  assert.ok(f.roman.kept === saved, 'opening overwrote the saved flight');
  await pending;
  assert.equal(f.roman.failed, true);
  assert.equal(f.game.inFlight, true);

  // A failed restore still owns the flight while the pilot browses. Career,
  // the launch pad and the Designer must all leave that flight intact.
  f.loadCommand();
  f.tabs.showCareer();
  f.career.flyDaily();
  f.game.open();
  f.boardMission();
  f.ui.openMobileSheet('designer');
  f.flushSync();
  assert.equal(f.tryFly(), false);
  assert.equal(f.ui.activeMobileSheet, 'designer');
  assert.equal(f.game.isFlagship, true);
  assert.equal(f.game.challenged, null);
  assert.equal(f.roman.restoring, true);
  f.ui.closeMobileSheet();
  f.flushSync();
  assert.equal(f.ui.activeMobileSheet, 'command');
  f.tabs.showMission();
  assert.equal(f.clock.epoch, epoch);
  assert.equal(f.clock.paused, false);
  assert.equal(f.roman.kept, saved);
  f.page.fetch = trajectory;
  await f.roman.load();
  assert.equal(f.game.phase, 'ops');
  assert.equal(f.roman.sim.pack(), saved);
  assert.ok(Math.abs(f.epochToUnix(f.clock.epoch) - f.roman.sim.t) < 0.001);
  f.game.close();
  assert.equal(f.roman.kept, null);
  assert.equal(f.clock.epoch, epoch);
  assert.equal(f.clock.multiplier, 60);
  assert.equal(f.clock.paused, false);
  f.destroy();
}

// Switching sheets hides an interrupted flight just like a running one.
// Explicitly leaving it for a new plan must cancel that particular restore.
for (const leave of [false, true]) {
  const f = interrupted();
  let release;
  f.page.fetch = () => new Promise(resolve => { release = resolve; });
  const pending = f.game.reopen();
  f.flushSync();
  if (leave) {
    // The outer phase stays in build, so disabling Fly and then enabling it
    // after Abandon must react to the pending restore itself.
    let enabled;
    const stop = f.observe(() => { enabled = f.game.canFlyDesign; });
    f.flushSync();
    assert.equal(enabled, false);
    assert.equal(f.tryFly(), false);
    f.game.close();
    assert.equal(f.roman.kept, saved);
    f.game.abandon();
    f.flushSync();
    assert.equal(enabled, true);
    assert.equal(f.roman.kept, 'planning');
    stop();
    f.game.close();
    f.game.open(f.FLAGSHIP.id);
  } else {
    f.ui.switchMobileSheet('more');
  }
  f.flushSync();
  release(await trajectory());
  await pending;
  f.flushSync();
  if (leave) {
    assert.equal(f.game.phase, 'build');
    assert.equal(f.roman.sim, null);
    assert.equal(f.roman.kept, 'planning');
    assert.equal(f.clock.paused, true);
  } else {
    assert.equal(f.ui.activeMobileSheet, 'more');
    assert.equal(f.game.phase, 'ops');
    assert.equal(f.roman.sim.pack(), saved);
    assert.equal(f.roman.kept, saved);
  }
  f.destroy();
}

// Startup can finish after a pilot has already chosen a custom spacecraft.
{
  const f = interrupted();
  f.page.fetch = trajectory;
  f.fly();
  f.game.setBuild({ altKm: 625 });
  const selected = f.game.craft, epoch = f.clock.epoch;
  await f.game.reopen();
  assert.equal(f.game.phase, 'build');
  assert.equal(f.game.isFlagship, false);
  assert.equal(f.game.craft, selected);
  assert.equal(f.game.altKm, 625);
  assert.equal(f.clock.epoch, epoch);
  assert.equal(f.clock.paused, true);
  f.destroy();
}

// A damaged save must behave like a plan from the start. Otherwise a late
// trajectory can pause the clock after the player has already left Command.
{
  const f = interrupted();
  f.page.fetch = trajectory;
  f.page.sessionStorage.setItem(key, JSON.stringify({ ...JSON.parse(saved), sky: {} }));
  const pending = f.game.reopen();
  f.flushSync();
  f.ui.switchMobileSheet('more');
  f.flushSync();
  await pending;
  assert.equal(f.ui.activeMobileSheet, 'more');
  assert.equal(f.game.phase, 'off');
  assert.equal(f.clock.paused, false);
  f.destroy();
}

// Denied tab storage must leave a new flight fully usable in memory.
{
  const f = fixture(false, true);
  f.page.fetch = trajectory;
  f.game.open(f.FLAGSHIP.id);
  await f.roman.load();
  f.game.flyRoman();
  assert.equal(f.game.phase, 'ops');
  assert.equal(f.roman.kept, null);
  f.game.close();
  assert.equal(f.clock.paused, false);
  f.destroy();
}
console.log('Roman resume, offline retry, mobile navigation, cancellation, active plan and storage checks passed.');

// A panel mounted or reopened in flight must leave the frozen flight rules
// behind when the player chooses a different mission.
{
  const f = fixture(true);
  f.game.open('first-watch');
  f.game.launch();
  let goal;
  const stop = f.observe(() => { goal = f.game.rules.goal; });
  f.flushSync();
  assert.equal(goal, 4);
  f.game.abandon();
  f.game.pick('short-notice');
  f.flushSync();
  assert.equal(goal, 3, 'the panel kept the previous flight’s picture goal');
  stop();
  f.destroy();
}
