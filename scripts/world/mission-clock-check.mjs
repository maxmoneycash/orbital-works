// node scripts/world/mission-clock-check.mjs. Fly real missions from a
// repeatable orbit. Only wall time and the tab's storage are simulated.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './command-fixture.mjs';

const launch = Date.UTC(2026, 11, 28) / 1000;

function flight(t, id = 'first-watch') {
  let ms = 0;
  const f = fixture(true, false, { now: () => ms });
  t.after(f.destroy);
  const { game, clock, epochToUnix, unixToEpoch, TimeSystem } = f;
  const engine = new TimeSystem();
  clock.epoch = unixToEpoch(launch);
  game.open(id);
  game.launch();
  assert.equal(game.phase, 'ops');
  const unix = () => epochToUnix(clock.epoch);
  function frame(delay) {
    ms += delay;
    if (clock.warping) clock.tickWarp();
    else {
      engine.currentEpoch = clock.epoch;
      engine.timeMultiplier = clock.multiplier;
      engine.paused = clock.paused;
      engine.update(delay / 1000);
      clock.syncFromEngine(engine.currentEpoch, engine.timeMultiplier, engine.paused);
    }
    game.tick(unix());
  }
  return { game, clock, sim: game.sim, unix, frame };
}

test('Space interrupts Next event on the first press and stays paused', t => {
  const { game, clock, frame, sim } = flight(t);
  game.skip();
  frame(300);
  assert.ok(clock.warping && sim.t > launch);
  const stop = sim.t;
  clock.togglePause();
  assert.ok(clock.paused && !clock.warping);
  frame(5000);
  assert.equal(sim.t, stop);
  clock.togglePause();
  frame(100);
  assert.ok(sim.t > stop && sim.t < stop + 10);
});

test('even a single long frame stops at the picture before the first downlink', t => {
  const { game, clock, frame, sim, unix } = flight(t);
  game.skip();
  frame(3100);
  assert.equal(sim.shots, 1);
  assert.equal(sim.home, 0);
  assert.ok(Math.abs(unix() - sim.t) < 0.001, 'tracker ran ahead of the picture');
  clock.togglePause();
  frame(5000);
  assert.ok(clock.paused && !clock.warping);
  assert.equal(sim.home, 0);
  clock.togglePause();
  frame(2000);
  assert.equal(clock.warping, false, 'a paused jump resumed itself');
});

test('pause and play between frames cancel the pending jump after a picture', t => {
  const { game, clock, frame, sim } = flight(t);
  game.skip();
  frame(1900);
  assert.equal(sim.shots, 1);
  assert.ok(!clock.warping && !clock.paused);
  clock.togglePause();
  clock.togglePause();
  frame(2500);
  assert.ok(!clock.warping && !clock.paused);
  assert.equal(clock.multiplier, 1);
});

test('without an interruption, the jump continues after the close-up and the order restores speed', t => {
  const { game, clock, frame, sim } = flight(t);
  game.skip();
  frame(1900);
  assert.equal(sim.shots, 1);
  game.jumpHeld = true;
  frame(2500);
  assert.equal(clock.warping, false);
  game.jumpHeld = false;
  frame(100);
  assert.equal(clock.warping, true);
  frame(1500);
  assert.ok(sim.inspectorActive && sim.contact);
  assert.equal(clock.multiplier, 1);
  game.setCourse(sim.orbit.altKm + sim.r.burnKm);
  frame(100);
  assert.equal(sim.orders.length, 0);
  assert.equal(clock.multiplier, 1);
  frame(1700);
  assert.equal(clock.multiplier, 60);
});

for (const action of ['order', 'cancelOrder', 'goTo']) {
  test(action + ' stops the jump at the current pass', t => {
    const { game, clock, frame, sim } = flight(t, 'refuel');
    if (action === 'cancelOrder') game.order('lower');
    game.skip();
    frame(100);
    assert.ok(clock.warping);
    if (action === 'order') game.order('lower');
    if (action === 'cancelOrder') game.cancelOrder(0);
    if (action === 'goTo') game.goTo(sim.orbit.altKm - sim.r.burnKm);
    assert.equal(clock.warping, false);
    assert.equal(game.snap.orders.length, action === 'cancelOrder' ? 0 : 1);
    const stop = sim.t;
    clock.togglePause();
    frame(5000);
    assert.ok(clock.paused && !clock.warping);
    assert.equal(sim.t, stop);
  });
}

test('Next event after rewinding returns to the flight before looking ahead', t => {
  const { game, clock, frame, sim, unix } = flight(t);
  frame(1000);
  const stop = sim.t;
  clock.snapToDate(new Date((stop - 3600) * 1000));
  frame(100);
  assert.equal(sim.t, stop);
  game.skip();
  assert.ok(!clock.warping && !clock.paused && clock.multiplier === 1);
  assert.ok(Math.abs(unix() - stop) < 0.001);
  frame(100);
  assert.ok(sim.t > stop && sim.t < stop + 1);
});

test('leaving a timed challenge gives back the paused tracker speed', t => {
  const { game, clock, destroy } = fixture(false);
  t.after(destroy);
  clock.paused = true;
  clock.multiplier = 8;
  game.openChallenge({ id: 'first-watch', t: launch - 90 * 86400 });
  game.launch();
  game.close();
  assert.ok(clock.paused);
  assert.equal(clock.multiplier, 8);
});
