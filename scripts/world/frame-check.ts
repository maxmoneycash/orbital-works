/** tsx scripts/world/frame-check.ts */
import assert from 'node:assert/strict';
import { VisibleFrames } from '../../src/world/visible-frames';

let now = 0;
const page = Object.assign(new EventTarget(), { hidden: true });
const frames = new VisibleFrames(page, () => now);
function hide(hidden: boolean) {
  page.hidden = hidden;
  page.dispatchEvent(new Event('visibilitychange'));
}
const wakes: number[] = [];
const resume = () => wakes.push(frames.take());
assert(frames.park(resume));
assert(frames.park(resume));
now += 3600000;
hide(false);
assert.deepEqual(wakes, [0], 'one wake for one parked loop');
assert(!frames.park(resume));
now += 16;
assert.equal(frames.take(), 0.016);
now += 75;
hide(true);
now += 12345678;
hide(false);
now += 375;
hide(true);
assert(frames.park(resume));
now += 3600000;
hide(false);
assert.deepEqual(wakes, [0, 0.45], 'keep only time visible across repeated interruptions');
now += 500;
assert.equal(frames.take(), 0.5);
now += 14000;
assert.equal(frames.take(), 0.5, 'clamp a single frozen foreground frame');
now += 32;
assert.equal(frames.take(), 0.032);
assert.equal(frames.take(), 0, 'no double payment on a second callback');
hide(true);
assert(frames.park(resume));
frames.dispose();
hide(false);
assert.equal(wakes.length, 2, 'an abandoned view never wakes');
console.log('ok   hidden render loops pause, resume once and retain only visible movement');
