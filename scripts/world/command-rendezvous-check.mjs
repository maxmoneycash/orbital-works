// Follow the offered rendezvous plan through a suspension, without manual burns.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './command-fixture.mjs';

const flights = [
  // The first approach crosses the depot during a radio gap. A later pass works.
  ['refuel', 6, 500, ['svalbard', 'awarua']],
  // A fast pickup leaves only 50 m/s. A late one leaves CORE too far behind.
  ['assembly', 15, 550, ['svalbard', 'inuvik']],
  // A cheaper pickup is viable here, but a "Sooner" route would strand us.
  ['assembly', 0, 550, ['svalbard', 'inuvik']],
];

for (const [id, hour, altKm, stations] of flights) {
  test(`${id} from ${altKm} km at ${hour} UTC still docks after reload`, async t => {
    const challenge = { id, altKm, stations, t: Date.UTC(2026, 11, 19, hour) / 1000 };
    const session = new Map(), data = new Map();
    let ms = 0;
    const tab = () => fixture(true, false, { session, data, path: '/command', now: () => ms });
    let f = tab(), resumed = false;
    t.after(() => f.destroy());
    f.game.openChallenge(challenge);
    f.game.launch();
    for (let step = 0; f.game.phase === 'ops' && step < 20; step++) {
      // Leave Refuel after the first stop and Assembly with the module aboard.
      if (!resumed && (id === 'refuel' ? step === 1 : f.game.snap.rv.carrying)) {
        f.game.suspend();
        f.destroy();
        f = tab();
        await f.game.reopen(challenge);
        assert.equal(f.game.phase, 'ops');
        assert.ok(f.clock.paused);
        resumed = true;
      }
      const s = f.game.snap, p = s.rv.plan;
      assert.ok(p, `Lost the plan to ${s.rv.name} with ${s.dv} m/s left`);
      if (id === 'assembly' && !s.rv.carrying) {
        for (const route of [p, ...s.rv.others]) assert.ok(s.dv - route.dv >= 56, 'spent the fuel for CORE');
      }
      if (p.altKm !== s.altKm) f.game.goTo(p.altKm);
      f.game.skip();
      // A short jump snaps the clock directly. Longer ones cross several frames.
      const started = ms;
      do {
        assert.ok(ms - started < 10000, 'Next event stalled');
        ms += 250;
        if (f.clock.warping) f.clock.tickWarp();
        f.game.tick(f.epochToUnix(f.clock.epoch));
        f.flushSync();
      } while (f.clock.warping);
    }
    assert.ok(resumed);
    assert.equal(f.game.snap.outcome, 'won');
  });
}
