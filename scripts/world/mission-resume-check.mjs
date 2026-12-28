// Play First watch from the suggested build using only the visible guidance.
// Each reload creates fresh Svelte stores with the same tab's two storage maps.
import assert from 'node:assert/strict';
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
