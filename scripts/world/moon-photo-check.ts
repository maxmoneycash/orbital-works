/** A photo pauses the rover. Only a new key or a complete tap should leave it. */
import assert from 'node:assert/strict';
import { PhotoMode } from '../../moon/src/ui/photo';

const view = Object.assign(new EventTarget(), {
  matchMedia: () => ({ matches: false }), setTimeout() { return 1; }, clearTimeout() {},
});
const button = new EventTarget();
const bar = {
  hidden: true,
  querySelector: (selector: string) => selector === '[data-photo-save]' ? button : {},
  classList: { remove() {} },
  contains: (target: unknown) => target === button,
};
const root = { querySelector: () => bar } as unknown as HTMLElement;
const doc = Object.assign(new EventTarget(), { body: { classList: { toggle() {} } }, activeElement: null, hidden: false });
Object.assign(globalThis, { window: view, document: doc });
const photo = new PhotoMode(root, { async snapshot() { throw Error('unexpected save'); } }, {
  onToggle() {}, fileName: () => '', onError: () => assert.fail('unexpected save'),
});
const key = (key: string, repeat: boolean) =>
  view.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, repeat }));
const pointer = (type: string, pointerId = 1, clientX = 0) =>
  view.dispatchEvent(Object.assign(new Event(type), { pointerId, isPrimary: pointerId === 1, button: 0, clientX, clientY: 0 }));

const failures: string[] = [];
for (const held of ['p', 'w', 'ArrowRight', ' ']) {
  photo.set(true);
  assert.equal(key(held, true), false);
  if (!photo.active) failures.push('held ' + held);
}
for (const interruption of ['blur', 'pointercancel', 'lostpointercapture', 'pagehide', 'visibilitychange', 'reopen', 'other finger']) {
  photo.set(true);
  pointer('pointerdown');
  if (interruption === 'reopen') {
    photo.set(false);
    photo.set(true);
  } else if (interruption === 'visibilitychange') {
    doc.hidden = true;
    doc.dispatchEvent(new Event(interruption));
    doc.hidden = false;
  } else if (interruption !== 'other finger') pointer(interruption);
  pointer('pointerup', interruption === 'other finger' ? 2 : 1);
  if (!photo.active) failures.push(interruption);
}
assert.deepEqual(failures, [], 'unexpected exits');
pointer('pointerdown');
pointer('pointermove', 1, 10);
pointer('pointerup');
assert(photo.active, 'a drag still frames the scene');
pointer('pointerdown');
pointer('pointerup');
assert(!photo.active, 'a new tap leaves');
photo.set(true);
assert(key('Tab', false), 'keyboard navigation still works');
assert(photo.active);
assert(!key('p', false));
assert(!photo.active, 'a fresh key resumes');
console.log('Passed Moon photo pause, interrupted touches and fresh key/tap resume.');
