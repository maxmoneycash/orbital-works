/** The lunar base runs in a frame. A gamepad policy must not strand either pilot. */
import assert from 'node:assert/strict';
import { DriveControls, type DriveInputHost } from '../../moon/src/drive/input';
import { Hands } from '../../moon/src/land/hands';

const view = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: true }) });
Object.assign(globalThis, { window: view, document: Object.assign(new EventTarget(), { hasFocus: () => true }), Element: class {} });
const surface = () => Object.assign(new EventTarget(), { setPointerCapture() {} }) as HTMLElement;
const dt = 1 / 60;
const pad = {
  connected: true, mapping: 'standard', axes: [1, 0, 0, 0],
  buttons: Array.from({ length: 16 }, (_, i) => ({ value: i === 7 ? 1 : 0, pressed: i === 7 })),
};
let denied = true, attempts = 0;
Object.defineProperty(globalThis, 'navigator', { value: { getGamepads() {
  attempts++;
  if (denied) throw new DOMException('Blocked by policy', 'SecurityError');
  return [null, { ...pad, mapping: '', axes: [-1, 0] }, { ...pad, buttons: pad.buttons.slice(0, 4) }, pad];
} } });

const burn = surface();
const hands = new Hands(surface(), burn, surface());
burn.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerId: 1, button: 0, pointerType: 'touch' }));
assert.equal(hands.read(dt).burn, true);
burn.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId: 1 }));
assert.equal(hands.read(dt).burn, false);
assert.equal(attempts, 1, 'do not retry a denied request every frame');

const drive = () => new DriveControls(surface(), {} as DriveInputHost);
const rover = drive();
rover.attach(null);
view.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW' }));
rover.poll(dt, 0);
assert.equal(rover.state.throttle, 1);
view.dispatchEvent(new Event('blur'));
rover.poll(dt, 0);
assert.equal(rover.state.throttle, 0);
rover.detach();

denied = false;
const flight = new Hands(surface(), surface(), surface());
const driver = drive();
driver.attach(null);
driver.poll(dt, 0);
assert.equal(driver.state.throttle, 1);
assert.equal(driver.state.steer, -1);
assert.deepEqual(flight.read(dt), { x: -1, y: 0, burn: true }, 'lander accepts the first two-axis pad');

denied = true;
const before = attempts;
for (let i = 0; i < 3; i++) {
  driver.poll(dt, 0);
  assert.equal(driver.state.throttle, 0);
  assert.equal(driver.state.steer, 0);
  assert.equal(driver.usesPad, false);
  assert.deepEqual(flight.read(dt), { x: 0, y: 0, burn: false });
}
assert.equal(attempts - before, 2, 'each control reads the denied API just once');
driver.detach();
console.log('ok   Moon landing and driving retain touch and keys without controller permission and drop stale input');
