// Play First watch with its real suggested build, clock and course forecasts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './command-fixture.mjs';

function firstContact(t, hour) {
  let ms = 0;
  const f = fixture(true, false, { now: () => ms });
  t.after(f.destroy);
  const { game, clock, imagingAdvice, unixToEpoch, epochToUnix } = f;
  clock.epoch = unixToEpoch(Date.UTC(2026, 11, 28, hour) / 1000);
  game.open('first-watch');
  // One timer per candidate orbit, then the winning build is applied.
  for (let i = 0; i < 8; i++) f.runTimeouts(0);
  game.launch();
  const advice = () => imagingAdvice(game.snap, game.rules);
  const next = () => {
    game.skip();
    ms += 3000;
    if (clock.warping) clock.tickWarp();
    game.tick(epochToUnix(clock.epoch));
    assert.ok(!clock.warping);
  };
  assert.equal(advice()?.mark, 'skip');
  next(); // Rest on the first picture.
  next(); // Send it home and meet OBJECT A.
  assert.equal(game.snap.home, 1);
  assert.equal(game.snap.inspector.mode, 'chase');
  return { game, clock, advice, next };
}

test('the recommended burn names the quicker course and wins First watch', t => {
  const { game, clock, advice, next } = firstContact(t, 1);
  const flight = game.snap;
  const raise = flight.courses.find(c => c.altKm === 725);
  const lower = flight.courses.find(c => c.altKm === 675);
  assert.ok(raise.at && lower.at && raise.at < lower.at - 90 * 60);
  assert.equal(advice().altKm, raise.altKm);
  assert.match(advice().text, /Raise to 725 km now/);
  clock.togglePause();
  game.setCourse(advice().altKm);
  assert.equal(advice().mark, 'skip');
  assert.equal(game.snap.heading, 725);
  assert.equal(game.snap.altKm, 700);
  clock.togglePause();
  for (let i = 0; i < 24 && !game.snap.outcome; i++) {
    const action = advice();
    if (action?.mark === 'burn') game.setCourse(action.altKm);
    if (action?.mark === 'cover') game.order(game.snap.shutterOpen ? 'shutter-close' : 'shutter-open');
    next();
  }
  assert.equal(game.snap.outcome, 'won');
  assert.ok(game.snap.home >= game.rules.goal);
});

test('before the last safe pass, queue one real course and wait for delivery', t => {
  const { game, advice, next } = firstContact(t, 0);
  next(); // Ignore the first warning. The clock stops just before contact.
  assert.equal(game.snap.contact, null);
  assert.ok(game.snap.nextContact.at - game.snap.t <= 30);
  assert.equal(advice().altKm, 675);
  assert.match(advice().text, /Queue .*Lower to 675 km/);
  game.order('shutter-close');
  assert.equal(game.snap.shutterOpen, true);
  assert.equal(advice().mark, 'skip', 'do not ask to reopen a cover still waiting to close');
  game.cancelOrder(0);
  next(); // Another picture, then OBJECT A matches our orbit.
  next();
  assert.equal(game.snap.inspector.mode, 'shadow');
  assert.equal(advice().mark, 'burn');
  game.setCourse(advice().altKm);
  assert.equal(advice().mark, 'skip', 'a cover order cannot arrive before a pending burn');
  assert.ok(advice().text.includes(game.snap.nextContact.name));
});
