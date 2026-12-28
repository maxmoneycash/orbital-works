import { ui } from './ui-fixture';
import assert from 'node:assert/strict';
import { SheetGesture } from '../../src/ui/shared/sheet-gesture';

const drag = new SheetGesture();
assert.equal(drag.begin(1, 350), true);
assert.equal(drag.move(1, 348), 0);
assert.equal(drag.end(1, 349, 300, false), 'stay');
assert.equal(drag.acceptsClick(1), true, 'tap toggles sheet size');

assert.equal(drag.begin(2, 350), true);
assert.equal(drag.begin(3, 40), false, 'a second touch cannot steal a drag');
assert.equal(drag.move(3, 500), null);
assert.equal(drag.end(3, 500, 300, false), null);
assert.equal(drag.cancel(3), false);
assert.equal(drag.move(2, 285), -65);
assert.equal(drag.end(2, 285, 300, false), 'expand');
assert.equal(drag.cancel(2), false, 'lost capture after release is harmless');
assert.equal(drag.acceptsClick(1), false, 'the click after a drag cannot toggle it back');
assert.equal(drag.acceptsClick(0), true, 'keyboard activation remains available');

drag.begin(4, 50);
assert.equal(drag.end(4, 400, 600, true), 'collapse', 'pulling down from full height keeps the tool open');
drag.begin(5, 300);
assert.equal(drag.end(5, 347, 350, false), 'stay');
assert.equal(drag.acceptsClick(1), false);
drag.begin(6, 300);
assert.equal(drag.end(6, 420, 350, false), 'close');

for (const reason of ['pointercancel', 'lost capture', 'window blur', 'panel change']) {
  drag.begin(7, 350);
  drag.move(7, 660);
  assert.equal(drag.cancel(reason === 'window blur' || reason === 'panel change' ? undefined : 7), true);
  assert.equal(drag.end(7, 660, 300, false), null, reason);
  assert.equal(drag.acceptsClick(1), false);
}

drag.begin(8, 350);
drag.move(8, 290);
assert.equal(drag.end(8, 350, 300, false), 'stay');
assert.equal(drag.acceptsClick(1), false, 'returning to the start is still a drag');
console.log('Sheet expansion, collapse, dismissal, cancellation and keyboard activation passed.');

const screen = { innerWidth: 390, innerHeight: 844 };
Object.assign(globalThis, { window: screen });
ui.updateMobileState();
ui.switchMobileSheet('more');
ui.measureMobileSheet('more', 344);
assert.equal(ui.mobileSheetHeight, 344);
assert.equal(ui.mobileFreeFraction, 1 - 344 / 844);
ui.mobileSheetPosition.scrollTop = 75;
ui.mobileSheetPosition.expanded = true;
ui.openMobileSheet('settings');
ui.measureMobileSheet('settings', 415);
ui.measureMobileSheet('more', 0); // Outgoing transition finished late.
ui.measureMobileSheet('more', 250);
assert.equal(ui.mobileSheetHeight, 415);
assert.equal(ui.mobileSheetPosition.scrollTop, 0);
ui.mobileSheetPosition.scrollTop = 126;
ui.openMobileSheet('theme-editor');
ui.closeMobileSheet();
assert.equal(ui.mobileSheetPosition.scrollTop, 126);
assert.equal(ui.mobileSheetPosition.expanded, false);
ui.closeMobileSheet();
assert.equal(ui.mobileSheetPosition.scrollTop, 75);
assert.equal(ui.mobileSheetPosition.expanded, true);
ui.switchMobileSheet('time');
ui.switchMobileSheet('more');
assert.equal(ui.mobileSheetPosition.expanded, false);
assert.equal(ui.mobileSheetPosition.scrollTop, 0);
assert.equal(ui.canGoBack, false);
ui.measureMobileSheet('more', 441);
screen.innerWidth = 960;
ui.updateMobileState();
assert.equal(ui.mobileSheetHeight, 0);
assert.equal(ui.mobileFreeFraction, 1);
console.log('Nested reading positions, stale measurements, mobile framing and rotation passed.');
