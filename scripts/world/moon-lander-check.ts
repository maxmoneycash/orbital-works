/** The real landing loop and input handlers, with a flat pad, fake clock and no GPU. */
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { mock } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { descent, Lander } from '../../moon/src/land/flight';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export { LandMode } from './moon/src/land/land';
    export { PerspectiveCamera } from 'three';
  ` },
  alias: { three: 'three-moon' }, loader: { '.css': 'empty' }, define: { 'import.meta.env.DEV': 'false' },
  bundle: true, write: false, format: 'cjs',
});

const held = new Set<number>();
class Surface extends EventTarget {
  hidden = false;
  style = {};
  dataset = {};
  classList = { add() {}, toggle() {}, remove() {} };
  firstElementChild = { style: {} };
  setAttribute() {}
  querySelector = (name: string) => control(name);
  setPointerCapture(id: number) { held.add(id); }
  hasPointerCapture(id: number) { return held.has(id); }
  releasePointerCapture(id: number) { held.delete(id); }
  focus() { focused = this; }
}
const controls = new Map<string, Surface>();
function control(name: string): Surface {
  if (!controls.has(name)) controls.set(name, new Surface());
  return controls.get(name)!;
}
let focused: Surface | null = null;
let coarse = true;
const pads: unknown[] = [];
const page = Object.assign(new EventTarget(), {
  body: new Surface(), hidden: false, hasFocus: () => true, createElement: () => new Surface(),
});
mock.timers.enable({ apis: ['setTimeout'] });
const view = Object.assign(new EventTarget(), { setTimeout, clearTimeout, matchMedia: () => ({ matches: coarse }) });
// Another Moon tab can land while this one is still on approach.
let record = JSON.stringify({ landed: 'old', off: -10, fast: [] });
Object.assign(view, { localStorage: {
  getItem: (key: string) => key === 'mbe:land' ? record : null,
  setItem(key: string, text: string) { if (key === 'mbe:land') record = text; },
} });
const fixture = {
  module: { exports: {} as any }, innerWidth: 320, innerHeight: 568, document: page, window: view,
  HTMLButtonElement: Surface, navigator: { getGamepads: () => pads }, AbortController,
};
runInNewContext(outputFiles[0].text, fixture);
const { LandMode, PerspectiveCamera } = fixture.module.exports;
const camera = new PerspectiveCamera();
let driver: any;
const world = {
  assets: { pilot: () => ({ touchdown: { body: {}, fly() {}, settle() {} } }) },
  scene: { add() {} }, terrain: { heightAt: () => 0 },
  rig: { camera, setDriver(value: unknown) { driver = value; } },
};
function enter() {
  const mode = new LandMode(world, { position: { x: 0, z: 0 }, rotationDeg: 0 }, { mount: { append() {} }, onChange() {} });
  assert(mode.enter());
  return mode;
}
const field = control('.land-hands'), burn = control('.land-burn');
const dt = 1 / 60;
function pointer(target: Surface, type: string, id: number, clientX = 100, pointerType = 'touch') {
  target.dispatchEvent(Object.assign(new Event(type), { button: 0, pointerType, pointerId: id, clientX, clientY: 284 }));
  if (type !== 'pointerdown' && type !== 'pointermove') held.delete(id);
}
function key(code: string, type = 'keydown', props = {}, target?: Surface) {
  const event = Object.assign(new Event(type, { cancelable: true }), { code, key: code, ...props });
  if (target) Object.defineProperty(event, 'target', { value: target });
  view.dispatchEvent(event);
  return event.defaultPrevented;
}

try {
  const land = enter();
  assert.equal(land.kept.landed, 0, 'bad landing data must not skip first flight guidance');
  record = JSON.stringify({ landed: 3, off: 0, fast: null });
  const read = () => ({ ...land.hands.read(dt) });
  const neutral = { x: 0, y: 0, burn: false };
  key('Space');
  mock.timers.tick(60);
  land.update(dt);
  driver.update(dt, camera);
  assert.equal(land.flight.push > 0, true, 'keep the first key pressed during the opening fade');
  key('Space', 'keyup');
  pointer(burn, 'pointerdown', 1);
  pointer(burn, 'pointerdown', 2);
  pointer(burn, 'pointercancel', 1);
  assert.equal(read().burn, true, 'second burn finger survives first cancellation');
  pointer(burn, 'lostpointercapture', 2);
  assert.equal(read().burn, false);
  pointer(field, 'pointerdown', 3);
  pointer(field, 'pointermove', 3, 160);
  assert.equal(read().x, 1);
  pointer(field, 'lostpointercapture', 3);
  key('ArrowDown');
  assert.deepEqual(read(), { ...neutral, y: -1 }, 'lost stick hands steering back to the keyboard');
  key('ArrowDown', 'keyup', { altKey: true });
  assert.deepEqual(read(), neutral, 'releasing with a modifier ends steering');
  pointer(field, 'pointerdown', 3);
  pointer(burn, 'pointerdown', 4);
  assert(key('KeyA', 'keydown', {}, burn), 'a focused Burn button still allows steering');
  view.dispatchEvent(new Event('resize'));
  pointer(field, 'pointermove', 3, 160);
  assert.deepEqual(read(), { ...neutral, x: -1 }, 'resizing releases pointers but keeps the key');
  key('KeyA', 'keyup', {}, burn);
  assert.deepEqual(read(), neutral);
  assert.equal(key('Space', 'keydown', {}, control('.land-x')), false, 'keep native button activation');
  pointer(field, 'pointerdown', 4, 160, 'mouse');
  assert.equal(read().burn, true, 'mouse on a touch-first screen');
  pointer(field, 'pointerup', 4, 160, 'mouse');
  pointer(field, 'pointermove', 4, 300, 'mouse');
  key('KeyA');
  key('KeyA', 'keyup');
  assert.deepEqual(read(), neutral, 'keyboard release cannot restore old mouse steering');

  for (const event of ['blur', 'pagehide', 'visibilitychange']) {
    pointer(burn, 'pointerdown', 5);
    pointer(field, 'pointerdown', 6);
    key('Space');
    land.update(dt);
    driver.update(dt, camera);
    const before = land.flight.t;
    const position = camera.position.clone();
    if (event === 'visibilitychange') {
      page.hidden = true;
      page.dispatchEvent(new Event(event));
      page.hidden = false;
      page.dispatchEvent(new Event(event));
    } else view.dispatchEvent(new Event(event));
    assert.equal(held.size, 0, event + ' releases both captures');
    key('Space', 'keydown', { repeat: true });
    pointer(field, 'pointermove', 6, 220);
    pointer(field, 'pointermove', 7, 300, 'mouse');
    for (let i = 0; i < 120; i++) {
      land.update(dt);
      driver.update(dt, camera);
    }
    assert.equal(land.flight.t, before, event + ' freezes descent until a new press');
    assert(camera.position.equals(position), 'the camera waits with the ship');
    assert.deepEqual(read(), neutral, event + ' clears steering and thrust');
    if (event === 'blur') key('Space');
    else pointer(burn, 'pointerdown', 8);
    land.update(dt);
    assert(land.flight.t > before && read().burn, 'fresh input resumes and burns in the same frame');
    key('Space', 'keyup');
    pointer(burn, 'pointerup', 8);
  }

  const pad = { connected: true, axes: [0, 0], buttons: [{ pressed: false }] };
  pads.push(pad);
  pointer(field, 'pointermove', 4, 300, 'mouse');
  assert(read().x > 0, 'an idle controller leaves the mouse available');
  pad.axes[0] = -1;
  assert.equal(read().x, -1);
  pad.axes[0] = 0;
  assert.deepEqual(read(), neutral, 'gamepad release cannot restore old mouse steering');
  pad.buttons[0].pressed = true;
  land.update(dt);
  assert(read().burn);
  view.dispatchEvent(new Event('blur'));
  const before = land.flight.t;
  land.update(dt);
  assert.equal(land.flight.t, before, 'a held trigger cannot resume after blur');
  pad.buttons[0].pressed = false;
  land.update(dt);
  pad.buttons[0].pressed = true;
  land.update(dt);
  assert(land.flight.t > before && read().burn);
  pads.length = 0;

  // Coast into a crash, press Enter before the result animates in, then
  // burn during the 320 ms restart transition.
  for (let i = 0; i < 1800 && !land.flight.end; i++) land.update(dt);
  assert.equal(land.flight.end, 'fast');
  for (let i = 0; i < 48; i++) land.update(dt);
  mock.timers.tick(800);
  key('Enter');
  key('Space');
  mock.timers.tick(320);
  land.update(dt);
  assert.equal(land.flight.push > 0, true, 'restart retains a fresh burn');
  mock.timers.tick(4000);
  assert.equal(control('.land-end').hidden, true, 'no stale result over a new descent');
  assert.equal(focused, null, 'old result cannot steal focus');

  // The interrupted flight must match a continuous full burn exactly.
  const reference = new Lander(descent(1));
  while (!reference.end) reference.step({ x: 0, y: 0, burn: true });
  assert.equal(reference.end, 'landed');
  for (let frame = 0; frame < 3600 && !land.flight.end; frame++) {
    if (frame % 240 === 0) {
      view.dispatchEvent(new Event('blur'));
      land.update(0.1);
      if (frame % 480 === 0) pointer(burn, 'pointerdown', 10);
      else key('Space');
    }
    land.update(dt);
  }
  for (const value of ['end', 't', 'off', 'fast', 'fuel'] as const) assert.equal(land.flight[value], reference[value], value);
  assert.deepEqual(JSON.parse(record), { landed: 4, off: 0, fast: reference.fast });
  mock.timers.tick(2300);
  assert.equal(control('.land-end').hidden, false);
  assert.equal(focused, control('[data-land="next"]'));
  assert.equal(key('Space', 'keydown', { repeat: true }, focused!), true, 'a held key cannot trigger Next');
  assert.equal(key('Space', 'keydown', {}, focused!), false, 'a new press can activate Next');
  key('Enter');
  view.dispatchEvent(new Event('blur'));
  mock.timers.tick(320);
  land.update(dt);
  assert.equal(land.flight.d.n, 2, 'a visible result is actionable even with the frame clock stopped');
  assert.equal(land.flight.t, 0, 'interruption during restart');
  key('Space');
  land.update(dt);
  assert(land.flight.push > 0);
  land.exit();
  for (const event of ['keydown', 'keyup', 'blur', 'resize', 'pagehide']) assert.equal(getEventListeners(view, event).length, 0);
  assert.equal(getEventListeners(page, 'visibilitychange').length, 0);
  controls.clear();
  coarse = false;
  page.hidden = true;
  const hybrid = enter();
  mock.timers.tick(60);
  key('Space');
  hybrid.update(dt);
  driver.update(dt, camera);
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  hybrid.update(dt);
  driver.update(dt, camera);
  assert.equal(hybrid.flight.t, 0, 'interruption during the opening fade');
  pointer(control('.land-hands'), 'pointerdown', 9);
  hybrid.update(dt);
  assert(hybrid.flight.t > 0);
  assert.equal(hybrid.flight.push, 0, 'touch steering on a mouse-first screen does not fire the engines');
  assert.equal(control('.land-burn').hidden, false);
  pointer(control('.land-hands'), 'pointerdown', 10);
  hybrid.update(dt);
  assert(hybrid.flight.push > 0, 'a second finger can burn on a mouse-first screen');
  hybrid.exit();
  assert.equal(held.size, 0);
} finally {
  mock.timers.reset();
}
console.log('ok   lunar landing handoffs, interruption, deliberate resume and early restart');
