// Run the sheet's viewport handlers and real gesture against a panning keyboard.
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { SheetGesture } from '../../src/ui/shared/sheet-gesture';

const source = readFileSync('src/ui/shared/MobileSheet.svelte', 'utf8')
  .split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
const { code } = transformSync(source, { loader: 'ts' });
const viewport = Object.assign(new EventTarget(), { height: 320, offsetTop: 0, scale: 1 });
const screen = Object.assign(new EventTarget(), { innerWidth: 667, innerHeight: 320, visualViewport: viewport });
let focus = true, closed = 0, measured = 0;
let resize!: () => void, mount!: () => () => void;
const sheet = Object.assign(new EventTarget(), {
  isConnected: true, offsetWidth: 667, offsetHeight: 238, matches: () => focus,
});
const field = {
  matches: () => true,
  getBoundingClientRect: () => ({ top: 76 - body.scrollTop, bottom: 120 - body.scrollTop, height: 44 }),
};
const body = Object.assign(new EventTarget(), {
  isConnected: true, scrollHeight: 600, clientHeight: 120, scrollTop: 0, contains: (el: unknown) => el === field,
  getBoundingClientRect: () => ({ top: 0, bottom: body.clientHeight, height: body.clientHeight }),
});
const page = Object.assign(new EventTarget(), { activeElement: field });
Object.assign(globalThis, { window: screen, document: page });
const uiStore = {
  activeMobileSheet: 'observer', mobileSheetPosition: { expanded: false, scrollTop: 0 },
  measureMobileSheet(_: string, height: number) { measured = height; },
  closeMobileSheet() { closed++; },
};
const identity = (value: unknown) => value;
const panel = runInNewContext(code + `
  sheetEl = sheetNode; body = scrollNode;
  ({ start, finish, get typing() { return !!keyboard; }, get compact() { return short; } })
`, {
  window: screen, document: page, sheetNode: sheet, scrollNode: body, SheetGesture, uiStore,
  matchMedia: () => ({ matches: false }), tick: async () => {},
  $props: () => ({ id: 'observer' }), $state: Object.assign(identity, { raw: identity }), $derived: identity,
  $effect: (fn: typeof mount) => { mount = fn; },
  ResizeObserver: class { constructor(fn: typeof resize) { resize = fn; } observe() {} disconnect() {} },
});
const dispose = mount();
resize();
assert(!panel.typing);
viewport.height = 128;
viewport.offsetTop = 18;
sheet.offsetHeight = 302;
body.clientHeight = 94;
viewport.dispatchEvent(new Event('resize'));
resize();
assert(panel.typing);
assert(panel.compact);
assert.equal(measured, 302, 'the camera still accounts for the keyboard');
assert.equal(field.getBoundingClientRect().bottom, 94, 'a low field stays visible after shrink');
body.scrollTop = 201;
body.dispatchEvent(new Event('scroll'));
viewport.offsetTop = 28;
viewport.dispatchEvent(new Event('scroll'));
resize();
assert.equal(body.scrollTop, 201, 'viewport panning does not jump back to the search field');
assert.equal(uiStore.mobileSheetPosition.scrollTop, 201, 'scrolling through matches stays under user control');
viewport.scale = 2;
viewport.dispatchEvent(new Event('resize'));
assert(!panel.typing, 'pinch zoom is not a keyboard');
assert(!panel.compact);
viewport.scale = 1;
focus = false;
viewport.dispatchEvent(new Event('resize'));
assert(!panel.typing);
screen.innerHeight = viewport.height = 180;
viewport.offsetTop = 0;
screen.dispatchEvent(new Event('resize'));
assert(panel.compact && !panel.typing, 'an already-resized layout needs no second keyboard inset');
focus = true;
screen.innerHeight = 844;
viewport.height = 380;
viewport.offsetTop = 10;
sheet.offsetHeight = 834;
sheet.dispatchEvent(new Event('focusin'));
assert(panel.typing);
assert(!panel.compact);
const currentTarget = { setPointerCapture() {}, hasPointerCapture: () => false };
const down = { currentTarget, pointerId: 1, isPrimary: true, clientX: 100, clientY: 20 };
panel.start(down);
panel.finish({ ...down, clientY: 120 });
assert.equal(closed, 0, 'an incomplete swipe keeps the sheet');
panel.start(down);
viewport.height = 844;
viewport.offsetTop = 0;
// The keyboard can report closing before the sheet's layout catches up.
viewport.dispatchEvent(new Event('resize'));
assert(!panel.typing);
panel.finish({ ...down, clientY: 150 });
assert.equal(closed, 1, 'one third of the visible sheet at pickup dismisses it even as the keyboard closes');
dispose();
assert.equal(measured, 0);
assert.equal(getEventListeners(viewport, 'resize').length + getEventListeners(viewport, 'scroll').length, 0);
assert.equal(getEventListeners(sheet, 'focusin').length, 0);
assert.equal(getEventListeners(screen, 'resize').length, 0);
console.log('Sheet keyboard occlusion, field visibility, zoom, scrolling and swipe dismissal passed.');
