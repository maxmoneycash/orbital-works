// Mount the sheet effects with the real Back stack. A parent gets fresh
// controls when it returns, and a deferred child can mount after focus moves.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build, transformSync } from 'esbuild';
import { compileModule } from 'svelte/compiler';

const source = readFileSync('src/ui/shared/MobileSheet.svelte', 'utf8')
  .split('<script lang="ts">')[1].split('</script>')[0]
  .replace(/^  import .*$/gm, '').replace('$props()', '{ id: key }');
const filename = 'src/stores/ui.svelte.ts';
const fixture = readFileSync(filename, 'utf8') + `
  import { tick, flushSync } from 'svelte';
  import { SheetGesture } from '../ui/shared/sheet-gesture';
  export { tick, flushSync };
  export const mount = (key, node) => $effect.root(() => {
    ${source}
    sheetEl = node;
    body = node.scroller;
  });
`;
const js = transformSync(fixture, { loader: 'ts', target: 'es2022' }).code;
const { outputFiles } = await build({
  stdin: { resolveDir: 'src/stores', contents: compileModule(js, { filename }).js.code },
  write: false, bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
});

class Button {
  isConnected = true;
  constructor(text) { this.textContent = text; }
  getAttribute() { return null; }
  matches(selector) { return selector === ':focus-visible' && this.keyboard; }
  closest(selector) { return selector === 'button' ? this : null; }
  focus(options) {
    assert.equal(options.preventScroll, true);
    page.activeElement = this;
  }
}
class Sheet extends EventTarget {
  scroller = new EventTarget();
  close = new Button('Close');
  search = new Button('Search');
  isConnected = true;
  matches() { return false; }
  contains(el) { return this.close === el || this.search === el || this.trigger === el; }
  querySelector(selector) {
    if (selector === '.sheet-close') return this.close;
    if (selector === 'input[role="combobox"]') return this.search;
    return null;
  }
  querySelectorAll(selector) {
    assert.equal(selector, 'button:enabled');
    return [this.close, this.trigger].filter(Boolean);
  }
  press(label) {
    this.trigger = page.activeElement = new Button(label);
    const event = new Event('click');
    Object.defineProperty(event, 'target', { value: this.trigger });
    this.dispatchEvent(event);
  }
}
const nav = { selection: new Button('Sats'), more: new Button('More') };
const page = { body: new Button('Body'), querySelector: () => nav[ui.activeMobileSheet] ?? nav.more };
const env = {
  module: { exports: {} }, queueMicrotask, document: page, HTMLElement: Button,
  matchMedia: () => ({ matches: false }),
  ResizeObserver: class { observe() {} disconnect() {} },
};
runInNewContext(outputFiles[0].text, env);
env.window = Object.assign(new EventTarget(), { innerHeight: 844 });
const { uiStore: ui, flushSync, tick, mount } = env.module.exports;
ui.isMobile = true;
const more = new Sheet(), selection = new Sheet(), settings = new Sheet();
const cleanups = [mount('more', more), mount('selection', selection)];
const failures = [];
function expectFocus(target, step) {
  if (page.activeElement !== target) failures.push(step);
}
for (const keyboard of [true, false]) {
  nav.selection.keyboard = keyboard;
  page.activeElement = nav.selection;
  ui.switchMobileSheet('selection');
  await tick();
  expectFocus(keyboard ? selection.search : selection.close, keyboard ? 'keyboard search' : 'touch without keyboard');
  page.activeElement = selection.close;
  ui.closeMobileSheet();
  await tick();
  expectFocus(nav.selection, keyboard ? 'keyboard return' : 'touch return');
}
page.activeElement = nav.more;
ui.switchMobileSheet('more');
await tick();
expectFocus(more.close, 'enter More');
more.press('Settings');
ui.openMobileSheet('settings');
flushSync();
page.activeElement = page.body;
cleanups.push(mount('settings', settings));
await tick();
expectFocus(settings.close, 'enter delayed Settings');
more.trigger = new Button('Settings');
page.activeElement = page.body;
ui.closeMobileSheet();
await tick();
expectFocus(more.trigger, 'Back to recreated Settings button');
page.activeElement = more.close;
ui.closeMobileSheet();
await tick();
expectFocus(nav.more, 'return to More tab');
const outside = page.activeElement = new Button('Map');
ui.switchMobileSheet('more');
await tick();
expectFocus(outside, 'preserve newer focus on open');
ui.closeMobileSheet();
await tick();
expectFocus(outside, 'preserve newer focus on close');
ui.toggleTrackerWindow('settingsOpen');
await tick();
expectFocus(settings.close, 'enter Settings from a shortcut');
ui.closeMobileSheet();
await tick();
expectFocus(outside, 'return to shortcut opener');
nav.selection.keyboard = true;
page.activeElement = nav.selection;
ui.requestWindowFocus('selection');
ui.openMobileSheet('selection');
await tick();
expectFocus(selection.close, 'palette result does not reopen the search list');
ui.closeMobileSheet();
await tick();
expectFocus(nav.selection, 'return to palette opener');
ui.toggleTrackerWindow('observerWindowOpen');
flushSync();
page.activeElement = outside;
cleanups.push(mount('observer', new Sheet()));
await tick();
expectFocus(outside, 'do not steal focus after a delayed shortcut');
assert.equal(ui.windowOpener, null, 'even a superseded request is consumed');
cleanups.forEach(stop => stop());
assert.deepEqual(failures, []);
console.log('Phone sheet keyboard entry, touch, Back, delayed panels and focus restoration passed.');
