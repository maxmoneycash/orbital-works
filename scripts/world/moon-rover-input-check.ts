/** Exercise the rover's event listeners without a canvas, devices or a real clock. */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { buildSync } from 'esbuild';
import { DriveControls, type DriveCommand } from '../../moon/src/drive/input';

const view = new EventTarget();
const page = Object.assign(new EventTarget(), { hidden: false, focused: true, hasFocus() { return this.focused; } });
Object.assign(globalThis, { window: view, document: page, Element: class {} });
const pad = {
  connected: false, mapping: 'standard', axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 16 }, () => ({ value: 0, pressed: false })),
};
Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [pad] } });
function surface(left = 0) {
  const held = new Set<string>();
  const captured = new Set<number>();
  return Object.assign(new EventTarget(), {
    clientWidth: 100, style: { setProperty() {} },
    setPointerCapture(id: number) {
      if (id === 99) throw new DOMException('Already released', 'NotFoundError');
      captured.add(id);
    },
    hasPointerCapture(id: number) { return captured.has(id); },
    releasePointerCapture(id: number) { captured.delete(id); },
    getBoundingClientRect: () => ({ left, right: left + 50, top: 0, bottom: 50 }),
    classList: {
      add: (name: string) => held.add(name), remove: (name: string) => held.delete(name),
      toggle: (name: string, on: boolean) => on ? held.add(name) : held.delete(name),
      contains: (name: string) => held.has(name),
    },
  }) as unknown as HTMLElement;
}
const scene = surface();
const pads = { stick: surface(), pedals: surface(), go: surface(), brake: surface(60), boost: surface(120) };
const commands: DriveCommand[] = [];
const camera: string[] = [];
const driver = new DriveControls(scene, {
  command: c => commands.push(c), ownsView: () => true, look() {},
  drag: () => camera.push('drag'), zoom: () => camera.push('zoom'),
});
const key = (code: string, repeat = false) => view.dispatchEvent(Object.assign(new Event('keydown'), { code, repeat }));
const point = (el: HTMLElement, type: string, pointerId: number, clientX = 10) =>
  el.dispatchEvent(Object.assign(new Event(type), { pointerId, pointerType: 'touch', clientX, clientY: 10 }));
function poll() {
  driver.poll(1 / 60, 0);
  return { ...driver.state };
}
const neutral = { throttle: 0, steer: 0, brake: 0, handbrake: false, boost: false };
afterEach(() => {
  driver.detach();
  page.hidden = false;
  page.focused = true;
  pad.connected = false;
  pad.axes.fill(0);
  for (const button of pad.buttons) Object.assign(button, { pressed: false, value: 0 });
  camera.length = commands.length = 0;
});

test('capture loss releases just the affected finger, including pedal feedback', () => {
  driver.attach(pads);
  point(pads.stick, 'pointerdown', 1);
  point(pads.stick, 'pointermove', 1, 50);
  point(pads.pedals, 'pointerdown', 2);
  point(pads.pedals, 'pointerdown', 3);
  point(pads.pedals, 'pointercancel', 2);
  assert.deepEqual(poll(), { ...neutral, steer: -1, throttle: 1 });
  point(pads.pedals, 'lostpointercapture', 3);
  assert.deepEqual(poll(), { ...neutral, steer: -1 });
  assert(!pads.go.classList.contains('held'));
  key('KeyW');
  point(pads.stick, 'lostpointercapture', 1);
  assert.deepEqual(poll(), { ...neutral, throttle: 1 });
  assert(!pads.stick.classList.contains('held'));
});

test('one finger can drag again after capture loss', () => {
  driver.attach(null);
  point(scene, 'pointerdown', 1);
  point(scene, 'lostpointercapture', 1);
  point(scene, 'pointerdown', 2);
  point(scene, 'pointermove', 2, 50);
  assert.deepEqual(camera, ['drag']);
});

test('an expired contact cannot block a new finger or leave a phantom pedal', () => {
  driver.attach(pads);
  point(pads.pedals, 'pointerdown', 99);
  point(pads.stick, 'pointerdown', 99);
  point(scene, 'pointerdown', 99);
  point(scene, 'pointerdown', 1);
  point(scene, 'pointermove', 1, 50);
  point(pads.stick, 'pointerdown', 2);
  point(pads.stick, 'pointermove', 2, 50);
  assert.deepEqual(poll(), { ...neutral, steer: -1 });
  assert.deepEqual(camera, ['drag']);
});

test('rotation releases the previous layout’s gestures and keeps keyboard control', () => {
  driver.attach(pads);
  point(pads.pedals, 'pointerdown', 20, 130);
  point(pads.stick, 'pointerdown', 21);
  point(pads.stick, 'pointermove', 21, 60);
  key('KeyW');
  assert.deepEqual(poll(), { ...neutral, throttle: 1, steer: -1, boost: true });
  view.dispatchEvent(new Event('resize'));
  point(pads.stick, 'pointermove', 21, 60);
  point(pads.pedals, 'pointermove', 20, 70);
  assert.deepEqual(poll(), { ...neutral, throttle: 1 });
  assert(!pads.pedals.hasPointerCapture(20));
  assert(!pads.stick.hasPointerCapture(21));
});

for (const interruption of ['blur', 'photo', 'hide', 'pagehide']) {
  test(interruption + ' drops held controls and ignores repeat until a fresh press', () => {
    driver.attach(pads);
    key('KeyW');
    point(pads.pedals, 'pointerdown', 1, 130);
    assert.deepEqual(poll(), { ...neutral, throttle: 1, boost: true });
    if (interruption === 'photo') {
      driver.pause(true);
      driver.pause(false);
    } else if (interruption === 'hide') {
      page.hidden = true;
      page.dispatchEvent(new Event('visibilitychange'));
      page.hidden = false;
    } else view.dispatchEvent(new Event(interruption));
    key('KeyW', true);
    assert.deepEqual(poll(), neutral);
    key('ArrowUp');
    assert.equal(poll().throttle, 1);
    assert.equal(driver.grabbed, true);
  });
}

test('an immediate touch takeover after pause overrides auto-drive', () => {
  driver.attach(pads);
  key('KeyW');
  poll();
  driver.pause(true);
  driver.pause(false);
  point(pads.pedals, 'pointerdown', 1);
  assert.equal(poll().throttle, 1);
  assert.equal(driver.grabbed, true);
});

test('Enter on the number pad leaves activation to the focused button', () => {
  driver.attach(null);
  const event = Object.assign(new Event('keydown', { cancelable: true }), { code: 'NumpadEnter' });
  const button = new Element();
  Object.defineProperty(event, 'target', { value: Object.assign(button, { closest: () => button }) });
  assert(view.dispatchEvent(event));
  assert.deepEqual(commands, []);
});

test('a fresh pedal or key can take back auto-drive even with the same requested speed', () => {
  driver.attach(pads);
  point(pads.pedals, 'pointerdown', 1);
  poll();
  key('KeyT');
  poll();
  assert.equal(driver.grabbed, false, 'keeping a foot down must allow auto-drive');
  point(pads.pedals, 'pointerup', 1);
  key('KeyW');
  assert.equal(poll().throttle, 1);
  assert.equal(driver.grabbed, true, 'touch to keys within one frame');
  key('KeyT');
  key('KeyW', true);
  poll();
  assert.equal(driver.grabbed, false, 'key repeat does not count');
  point(pads.pedals, 'pointerdown', 2);
  view.dispatchEvent(Object.assign(new Event('keyup'), { code: 'KeyW' }));
  assert.equal(poll().throttle, 1);
  assert.equal(driver.grabbed, true, 'keys to touch within one frame');
});

test('Drive again starts parked, with a fresh departure position and back gesture', async () => {
  // Only the driver and survey run here. Omit style imports and the GPU scene.
  const { outputFiles } = buildSync({
    entryPoints: ['moon/src/drive/drive.ts'], loader: { '.css': 'empty' },
    write: false, bundle: true, format: 'esm', platform: 'node',
  });
  const { DriveMode } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
  const fleet = { id: 'ltv', position: { x: 0, z: 0 } };
  const drive = Object.assign(Object.create(DriveMode.prototype), {
    phase: 'driving', controls: driver, hud: { pads, show() {} }, setView() {}, fleet, auto: 'off',
    parts: { dust: { clear() {} }, physics: { position: { x: 50, z: 40 } } },
    placeAtStart() {}, obstacles: { extentOf: () => 0 }, survey: { sites: [{ asset: fleet }] },
    boarded: { x: 0, z: 0, distance: 1400 }, blocked: { seconds: 3 }, lastBack: performance.now(),
  });
  driver.attach(pads);
  key('KeyD');
  point(pads.pedals, 'pointerdown', 1);
  poll();
  drive.command('restart');
  assert.deepEqual(poll(), neutral);
  assert.equal(driver.used, false);
  assert.equal(drive.isUntouched, true);
  assert.equal(drive.lastBack, -Infinity);
  key('KeyW');
  assert.equal(poll().throttle, 1);
});

test('held gamepad controls cannot drive or repeat commands across a pause', () => {
  pad.connected = true;
  driver.attach(null);
  pad.axes[0] = 1;
  pad.buttons[7].value = 1;
  pad.buttons[3].pressed = true;
  assert.deepEqual(poll(), { ...neutral, steer: -1, throttle: 1 });
  driver.pause(true);
  driver.pause(false);
  assert.deepEqual(poll(), neutral);
  assert.deepEqual(commands, ['view']);
  pad.buttons[6].value = 1;
  assert.equal(poll().throttle, -1);
  pad.buttons[6].value = 0;
  key('KeyS');
  assert.equal(poll().throttle, -1);
  pad.axes[0] = pad.buttons[7].value = 0;
  pad.buttons[3].pressed = false;
  poll();
  pad.buttons[3].pressed = true;
  pad.buttons[7].value = 1;
  assert.equal(poll().throttle, 0);
  assert.deepEqual(commands, ['view', 'view']);
});

test('a gamepad also goes neutral if the frame loses focus without receiving blur', () => {
  pad.connected = true;
  driver.attach(null);
  poll();
  pad.buttons[7].value = 1;
  assert.equal(poll().throttle, 1);
  page.focused = false;
  assert.deepEqual(poll(), neutral);
  page.focused = true;
  assert.deepEqual(poll(), neutral);
});
