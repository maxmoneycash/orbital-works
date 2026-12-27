// node scripts/world/launch-check.mjs
// Run the embedded pad's actual frame clock against a foreground and a
// suspended tab. The standalone app and explicit fixed steps stay unchanged.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const html = readFileSync('public/starship-evolution/index.html', 'utf8');
const clock = html.slice(html.indexOf('  let last = 0, msEma'), html.indexOf('  // the map\'s pixel ratio.'));
assert(clock.includes('function frameTime'));
function start(embedded = true, fixed = 0) {
  const page = Object.assign(new EventTarget(), { hidden: false });
  let now = 100;
  const tick = vm.runInNewContext(clock + '\nlast = performance.now(); () => [frameTime(performance.now()), dtLaunch]', {
    document: page, performance: { now: () => now }, EMB: embedded, DBG_DT: fixed, PAUSE: false, SYS: { isOpen: false },
  });
  return {
    advance: ms => (now += ms, Array.from(tick())),
    hide: (after, duration) => {
      now += after;
      page.hidden = true;
      page.dispatchEvent(new Event('visibilitychange'));
      now += duration;
      page.hidden = false;
      page.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

for (const fps of [2, 5, 15, 30, 60]) {
  const pad = start();
  let elapsed = 0;
  for (let frame = 0; frame < fps * 6; frame++) {
    const [effects, dt] = pad.advance(1000 / fps);
    assert(effects <= 0.1 && dt <= 0.5);
    elapsed += dt;
  }
  assert(Math.abs(elapsed - 6) < 1e-8, 'countdown at ' + fps + ' fps');
}
const pad = start();
pad.hide(150, 60_000);
pad.hide(75, 3_600_000);
assert.deepEqual(pad.advance(175), [0.1, 0.4]);
assert.deepEqual(pad.advance(5000), [0.1, 0.5]);
assert.deepEqual(start(false).advance(500), [0.1, 0.1]);
assert.deepEqual(start(true, 0.025).advance(500), [0.025, 0.025]);
assert(html.includes('if (EMB) embTick(dtLaunch)') && html.includes('G3.acc += warp * dtLaunch'));
console.log('ok   embedded countdown at 2–60 fps, hidden tab, standalone timing and fixed steps');
