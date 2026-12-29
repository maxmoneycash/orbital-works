// Play First watch from the suggested build using only the visible guidance.
// Each reload creates fresh Svelte stores with the same tab's two storage maps.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture } from './command-fixture.mjs';

const key = 'orbital_command_flight';
const launch = Date.UTC(2026, 11, 28) / 1000;
const session = new Map(), data = new Map();
let ms = 0;
const page = (path = '/command') => fixture(true, false, { session, data, path, now: () => ms });
let f = page();
f.clock.epoch = f.unixToEpoch(launch);
f.career.start();
await f.game.reopen();
f.loadCommand();
f.tabs.showCareer();
f.flushSync();
f.career.guide('first-watch');
f.flushSync();
assert.equal(f.tabs.view, 'mission', 'the guide left Launch hidden behind Career');
for (let i = 0; i < 8; i++) f.runTimeouts(0);
f.game.launch();
f.flushSync();
assert.ok(f.career.done.includes('launch'));
for (const width of [1100, 320]) {
  f.resize(width);
  assert.equal(f.game.phase, 'ops');
  assert.equal(f.ui.isMobile ? f.ui.activeMobileSheet : f.game.windowOpen, f.ui.isMobile ? 'command' : true);
}

const frame = () => {
  ms += 3100;
  if (f.clock.warping) f.clock.tickWarp();
  f.game.tick(f.epochToUnix(f.clock.epoch));
  f.flushSync();
};
const state = g => JSON.stringify([g.sim.checkpoint(), g.config, g.craft.id, g.levels, g.rules]);
async function reload(challenge = null) {
  const expected = state(f.game), path = f.page.location.href;
  f.destroy();
  f = page(path);
  f.career.start();
  await f.game.reopen(challenge);
  f.loadCommand();
  assert.equal(f.game.phase, 'ops');
  assert.equal(f.tabs.view, 'mission');
  assert.equal(f.ui.activeMobileSheet, 'command');
  assert.equal(state(f.game), expected);
  assert.ok(Math.abs(f.epochToUnix(f.clock.epoch) - f.game.sim.t) < 0.001);
  assert.ok(f.clock.paused && !f.clock.warping);
  frame();
  assert.equal(state(f.game), expected, 'a paused flight moved on reload');
}

f.game.skip();
frame();
assert.equal(f.game.sim.stored.length, 1);
f.game.suspend();
await reload();
let burns = 0, presses = 0, lastPass;
while (f.game.phase === 'ops' && presses++ < 32) {
  const g = f.game;
  const advice = f.imagingAdvice(g.snap, g.rules);
  if (advice?.mark === 'burn') {
    g.setCourse(advice.altKm);
    if (++burns === 1) await reload();
  } else if (advice?.mark === 'cover') g.order(g.snap.shutterOpen ? 'shutter-close' : 'shutter-open');
  // Keep a second copy of the last pass, as in a duplicated tab.
  lastPass = session.get(key);
  f.game.skip();
  frame();
}
assert.ok(burns > 0);
assert.equal(f.game.snap.outcome, 'won');
assert.ok(f.career.done.includes('first-watch'));
assert.ok(!session.has(key));
const funds = f.program.funds, best = f.game.wins['first-watch'];
assert.ok(funds > 0 && best > 0);
f.destroy();
f = page();
f.career.start();
await f.game.reopen();
f.flushSync();
assert.equal(f.game.phase, 'build');
assert.equal(f.program.funds, funds);
assert.equal(f.game.wins['first-watch'], best);
assert.ok(f.career.done.includes('first-watch'));
console.log('First watch won in', presses, 'steps after picture and order reloads. XP, best time and one payout retained.');

{
  const shared = new Map(data);
  shared.delete('orbital_command_wins');
  const older = fixture(false, false, { session: new Map([[key, lastPass]]), data: shared, now: () => ms });
  await older.game.reopen();
  const wins = { 'first-watch': best - 1, refuel: 20000, 'roman-l2': 9 };
  shared.set('orbital_command_wins', JSON.stringify(wins));
  older.game.skip();
  ms += 3100;
  older.clock.tickWarp();
  older.game.tick(older.epochToUnix(older.clock.epoch));
  assert.equal(older.game.snap.outcome, 'won');
  assert.deepEqual(JSON.parse(shared.get('orbital_command_wins')), wins);
  assert.equal(older.game.wins['first-watch'], best - 1);
  assert.equal(older.game.wins.refuel, 20000);
  assert.equal(older.game.earned.lines[0].what, 'Win');
  older.destroy();
}

// Finish the same last pass with nowhere to save. Storage returns before
// the page goes away, with no second mission or purchase to trigger a write.
{
  const keys = ['orbital_career', 'orbital_command_wins', 'orbital_program'];
  let recovered = 0;
  for (const mobile of [false, true]) for (const denied of [false, true]) {
    const shared = new Map(), tab = new Map([[key, lastPass]]);
    let unavailable = true, programFull = mobile, writes = 0;
    const get = shared.get.bind(shared), set = shared.set.bind(shared);
    shared.get = k => {
      if (unavailable && denied && keys.includes(k)) throw new DOMException('blocked', 'SecurityError');
      return get(k);
    };
    shared.set = (k, v) => {
      if (keys.includes(k)) {
        if (unavailable || (programFull && k === 'orbital_program')) throw new DOMException('full', 'QuotaExceededError');
        writes++;
      }
      return set(k, v);
    };
    const a = fixture(mobile, false, { session: tab, data: shared, now: () => ms });
    a.career.start();
    await a.game.reopen();
    a.flushSync();
    a.game.skip();
    ms += 3100;
    a.clock.tickWarp();
    a.game.tick(a.epochToUnix(a.clock.epoch));
    a.flushSync();
    assert.equal(a.game.snap.outcome, 'won');
    const xp = a.career.xp;
    assert.equal(xp, 500);
    assert.equal(a.program.funds, funds);
    assert.equal(a.game.wins['first-watch'], best);
    a.suspendCommand();
    assert.ok(keys.every(k => !shared.has(k)));
    unavailable = false;
    // On phones the score fits before the program does. The next retry
    // must recognize this tab's own first win and keep its full payment.
    if (programFull) {
      a.suspendCommand();
      assert.equal(writes, 2);
      programFull = false;
    }
    a.suspendCommand();
    assert.equal(writes, 3);
    a.suspendCommand();
    assert.equal(writes, 3, 'a second suspend rewrote settled progress');
    a.destroy();
    const again = fixture(!mobile, false, { data: shared });
    again.career.load();
    if (again.game.wins['first-watch'] === best && again.career.xp === xp && again.program.funds === funds) recovered++;
    again.destroy();
  }
  assert.equal(recovered, 4, 'winning passes kept through storage recovery');
  console.log('All four winning passes retained their score, XP and full payout after storage recovery.');
}

// A challenge keeps the actual build at launch. A different link takes
// precedence. Returning to the first link can still resume the old pass.
f.game.openChallenge({ id: 'assembly', t: launch, altKm: 525 });
f.game.setBuild({ altKm: 500 });
f.game.launch();
f.game.goTo(525);
f.game.skip();
ms += 200;
f.clock.tickWarp();
f.game.tick(f.epochToUnix(f.clock.epoch));
f.game.suspend();
assert.ok(!f.clock.warping && f.clock.paused);
const challenge = { id: 'assembly', altKm: 500, stations: [...f.game.stations], t: launch };
const other = page('/command?m=refuel');
await other.game.reopen({ id: 'refuel' });
assert.equal(other.game.scenario.id, 'refuel');
assert.equal(other.game.phase, 'build');
other.destroy();
await reload(challenge);
assert.ok(f.game.fair && f.game.sim.rv && f.game.snap.rv);
assert.equal(f.game.sim.rv.lastEvade, -Infinity);
f.game.abandon();
assert.ok(!session.has(key));
assert.equal(f.game.phase, 'build');
f.destroy();
console.log('Challenge link, interrupted rendezvous, pause and abandon passed.');

// A daily launched just before midnight counts for that date even if the
// phone discards the tab and the player finishes tomorrow.
{
  let wall = Date.UTC(2026, 11, 24, 23, 59);
  const tab = new Map(), wallet = new Map();
  const visit = () => {
    const p = fixture(true, false, { session: tab, data: wallet });
    p.page.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [wall])); }
      static now() { return wall; }
    };
    p.career.start();
    return p;
  };
  const a = visit();
  a.career.flyDaily();
  a.game.launch();
  const invitation = a.readChallenge(a.page.location.searchParams);
  a.game.suspend();
  a.destroy();
  wall += 120000;
  const b = visit();
  await b.game.reopen(invitation);
  assert.equal(b.game.phase, 'ops');
  // Supply the result only. The clock, restore and payout are the real stores.
  b.game.sim.outcome = 'won';
  b.clock.togglePause();
  b.game.tick(b.game.sim.t);
  b.flushSync();
  assert.equal(b.career.bonus, 100);
  assert.deepEqual(Object.keys(b.career.dailies), ['2026-12-24']);
  assert.equal(b.game.earned.lines.at(-1).what, 'Daily challenge');
  b.destroy();
}

console.log('A restored daily retained its original UTC date, bonus XP and funds.');

const damaged = JSON.parse(lastPass);
damaged.flight.stored = ['missing target'];
for (const bad of ['{', '{"version":1,"link":null}', '{"version":2}', JSON.stringify(damaged)]) {
  session.set(key, bad);
  const broken = page();
  await broken.game.reopen();
  assert.equal(broken.game.phase, 'build');
  broken.game.launch();
  assert.ok(broken.game.inFlight);
  broken.game.close();
  assert.ok(!session.has(key));
  broken.destroy();
}
console.log('Unreadable checkpoints still allow planning, launch and exit.');

// No room beyond the previous save. Losing old log lines is preferable to
// losing the burn, the deployment or the entire mission on a phone discard.
for (const mission of ['first-watch', 'assembly', 'roman']) {
  const roman = mission === 'roman', slot = roman ? 'orbital_roman_flight' : key;
  const tab = new Map();
  const visit = mobile => {
    const p = fixture(mobile, false, { session: tab, path: '/command' });
    if (roman) p.page.fetch = async () => ({
      ok: true, json: async () => JSON.parse(readFileSync('public/data/deep-space.json', 'utf8')),
    });
    return p;
  };
  const a = visit(false);
  a.clock.epoch = a.unixToEpoch(launch);
  a.game.open(roman ? a.FLAGSHIP.id : mission);
  if (roman) {
    await a.roman.load();
    a.game.flyRoman(a.roman.newSim(47));
  } else a.game.launch();
  if (mission === 'assembly') {
    a.game.sim.advanceTo(a.game.sim.t + 3600);
    a.game.suspend();
    assert.ok(a.game.sim.log.some(line => line.tone === 'quiet'));
  }
  const limit = tab.get(slot).length;
  tab.set = (k, value) => {
    if (value.length > limit) throw new DOMException('full', 'QuotaExceededError');
    return Map.prototype.set.call(tab, k, value);
  };
  if (roman) {
    a.roman.unfold('array');
    a.roman.tick(a.roman.sim.t + 15);
    a.roman.tick(a.roman.sim.t + 15);
  } else a.game.order('raise');
  a.game.suspend();
  const capture = p => roman ? JSON.parse(p.roman.sim.pack()) : JSON.parse(JSON.stringify(p.game.sim.checkpoint()));
  const expected = capture(a);
  assert.ok(expected.log.length, 'saving under pressure changed the live log');
  assert.ok(roman ? expected.parts.array > 0 : expected.orders.length === 1);
  a.destroy();

  const b = visit(true);
  await b.game.reopen();
  assert.equal(b.game.phase, 'ops', mission);
  assert.ok(b.clock.paused);
  const log = mission === 'assembly' ? expected.log.filter(line => line.tone !== 'quiet') : [];
  assert.deepEqual(capture(b), { ...expected, log });
  b.game.abandon();
  b.game.close();
  assert.ok(!tab.has(slot));
  b.destroy();
}
console.log('First watch, Assembly and Roman resumed without growing the previous save.');

// If no replacement fits, keep the last valid pass. A later save can
// still capture the pending order without asking the pilot to repeat it.
for (const reason of ['QuotaExceededError', 'SecurityError']) {
  const tab = new Map();
  const a = fixture(true, false, { session: tab });
  a.game.open('first-watch');
  a.game.launch();
  const previous = tab.get(key);
  let attempts = 0;
  tab.set = () => { attempts++; throw new DOMException('unavailable', reason); };
  a.game.order('raise');
  assert.equal(attempts, reason === 'QuotaExceededError' ? 2 : 1);
  assert.equal(tab.get(key), previous);
  delete tab.set;
  a.game.suspend();
  assert.equal(JSON.parse(tab.get(key)).flight.orders[0].kind, 'raise');
  a.destroy();
}

// Roman flies on the same tracker clock but saves its own trajectory.
// Interrupt Next event before its first two-second periodic save.
{
  const key = 'orbital_roman_flight', tab = new Map([[key, 'planning']]);
  const sky = JSON.parse(readFileSync('public/data/deep-space.json', 'utf8'));
  let now = 0;
  const visit = async mobile => {
    const p = fixture(mobile, false, { session: tab, path: '/command', now: () => now });
    p.page.fetch = async () => ({ ok: true, json: async () => sky });
    await p.game.reopen();
    return p;
  };
  const a = await visit(true);
  a.game.flyRoman(a.roman.newSim(47));
  const start = a.roman.sim.t;
  a.roman.next();
  now += 1500;
  a.clock.tickWarp();
  a.game.tick(a.epochToUnix(a.clock.epoch));
  const interrupted = a.roman.sim.pack();
  assert.ok(a.clock.warping && a.roman.sim.t - start > 5000);
  a.game.suspend();
  assert.ok(a.clock.paused && !a.clock.warping && !a.roman.crossing);
  assert.equal(tab.get(key), interrupted);
  a.destroy();

  const b = await visit(false);
  const { game, roman, clock, epochToUnix } = b;
  const engine = new b.TimeSystem();
  function advance(delay) {
    now += delay;
    if (clock.warping) clock.tickWarp();
    else {
      engine.currentEpoch = clock.epoch;
      engine.timeMultiplier = clock.multiplier;
      engine.paused = clock.paused;
      engine.update(delay / 1000);
      clock.syncFromEngine(engine.currentEpoch, engine.timeMultiplier, engine.paused);
    }
    game.tick(epochToUnix(clock.epoch));
  }
  assert.ok(clock.paused);
  advance(3000);
  assert.equal(roman.sim.pack(), interrupted);
  clock.togglePause();
  for (let i = 0; i < 2; i++) { roman.next(); advance(3100); }
  assert.ok(roman.sim.battery > 0 && roman.sim.battery < 20);
  const low = roman.sim.pack();
  game.suspend();
  advance(3600000);
  assert.equal(roman.sim.pack(), low, 'a sleeping tab ran the battery flat');
  clock.togglePause();
  // Run into the last minute. A short Next event lands synchronously.
  advance(2350000);
  assert.ok(roman.sim.nextStop() - roman.sim.t < 90);
  roman.next();
  advance(100);
  assert.equal(roman.sim.outcome, 'lost-power');
  assert.equal(game.phase, 'over');
  assert.equal(tab.get(key), 'planning', 'reload would revive a failed flight');
  game.restart();
  assert.equal(game.phase, 'build');
  game.flyRoman(roman.newSim(48));
  roman.unfold('array');
  advance(250);
  advance(500);
  assert.ok(roman.sim.deploy?.moving && roman.sim.parts.array > 0);
  const moving = roman.sim.pack();
  roman.stepAside();
  const storyClock = clock.epoch;
  game.suspend();
  assert.ok(!clock.paused && clock.epoch === storyClock);
  roman.stepBack();
  assert.ok(clock.paused);
  assert.equal(tab.get(key), moving);
  b.destroy();

  const c = await visit(true);
  assert.ok(c.clock.paused);
  assert.equal(c.roman.sim.pack(), moving);
  c.clock.togglePause();
  c.game.tick(c.roman.sim.t + 1);
  assert.equal(c.clock.multiplier, c.roman.sim.pace);
  c.game.abandon();
  c.game.close();
  assert.ok(!tab.has(key));
  c.destroy();
}
console.log('Roman retained its jump and deployment across sleep, reload, the story and a restart.');
