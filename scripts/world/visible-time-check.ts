/** Run with tsx scripts/world/visible-time-check.ts */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { afterVisible } from '../../src/world/visible-time';

mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
try {
  const page = Object.assign(new EventTarget(), { hidden: true });
  const hide = (hidden: boolean) => {
    page.hidden = hidden;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  let expired = 0;
  const fail = () => expired++;
  const tick = (time: number) => mock.timers.tick(time);
  afterVisible(page, 45_000, fail, Date.now);
  tick(60_000);
  assert.equal(expired, 0, 'no deadline before a background launch is seen');
  for (let i = 0; i < 4; i++) {
    hide(false);
    tick(10_000);
    hide(true);
    tick(120_000);
  }
  assert.equal(expired, 0);
  hide(false);
  tick(4999);
  assert.equal(expired, 0);
  tick(1);
  assert.equal(expired, 1, 'short sessions restart from the remaining time');
  hide(true);
  hide(false);
  const cancel = afterVisible(page, 12_000, fail, Date.now);
  tick(11_999);
  cancel();
  hide(true);
  hide(false);
  tick(60_000);
  assert.equal(expired, 1, 'finished phases drop their timers and listeners');
} finally {
  mock.timers.reset();
}
console.log('ok   launch deadlines across interrupted sessions');
