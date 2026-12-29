import { ui } from './ui-fixture';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { SheetGesture } from '../../src/ui/shared/sheet-gesture';

let coarse = true;
const screen = Object.assign(new EventTarget(), {
  innerWidth: 390, innerHeight: 844, matchMedia: (q: string) => ({ matches: coarse && q === '(pointer: coarse)' }),
});
const page = Object.assign(new EventTarget(), { hidden: false });
Object.assign(globalThis, { window: screen, document: page });
let captured: number | null = null;
const handle: EventTarget = Object.assign(new EventTarget(), {
  setPointerCapture(id: number) { captured = id; },
  hasPointerCapture(id: number) { return captured === id; },
  releasePointerCapture() { captured = null; },
});
function press(pointerId: number, clientY: number, clientX = 160, isPrimary = true) {
  return { pointerId, clientY, clientX, isPrimary, button: 0, currentTarget: handle } as PointerEvent;
}
let releases = 0;
const drag = new SheetGesture(() => { releases++; });
assert.equal(drag.begin(press(3, 40, 140, false)), false, 'a second finger cannot start a gesture');
assert.equal(drag.begin(press(1, 350)), true);
assert.equal(drag.move(press(1, 348)), 0);
assert.equal(drag.end(press(1, 349), 300, false), 'stay');
assert.equal(drag.acceptsClick(1), true, 'tap toggles sheet size');
assert.equal(drag.acceptsClick(1), false, 'one activation per tap');

assert.equal(drag.begin(press(2, 350)), true);
assert.equal(drag.begin(press(3, 40)), false, 'a second touch cannot steal a drag');
assert.equal(drag.move(press(3, 500)), null);
assert.equal(drag.end(press(3, 500), 300, false), null);
assert.equal(drag.cancel(3), false);
assert.equal(drag.acceptsClick(1, 3), false, 'a second pointer cannot toggle during a press');
assert.equal(captured, 2);
assert.equal(drag.move(press(2, 285)), -65);
assert.equal(drag.end(press(2, 285), 300, false), 'expand');
assert.equal(drag.cancel(2), false, 'lost capture after release is harmless');
assert.equal(drag.acceptsClick(1), false, 'the click after a drag cannot toggle it back');
assert.equal(drag.acceptsClick(0), true, 'keyboard activation remains available');

drag.begin(press(4, 50));
assert.equal(drag.end(press(4, 400), 600, true), 'collapse', 'pulling down from full height keeps the tool open');
drag.begin(press(5, 300));
assert.equal(drag.end(press(5, 347), 350, false), 'stay');
assert.equal(drag.acceptsClick(1), false);
drag.begin(press(6, 300));
assert.equal(drag.end(press(6, 420), 350, false), 'close');

for (const reason of ['pointercancel', 'lost capture', 'panel change', 'blur', 'resize', 'pagehide', 'visibilitychange']) {
  const before = releases;
  drag.begin(press(7, 180));
  drag.move(press(7, 215));
  if (reason === 'visibilitychange') {
    page.hidden = true;
    page.dispatchEvent(new Event(reason));
    page.hidden = false;
  } else if (reason === 'panel change') drag.cancel();
  else if (reason === 'pointercancel' || reason === 'lost capture') {
    if (reason === 'lost capture') captured = null;
    drag.cancel(7);
  } else screen.dispatchEvent(new Event(reason));
  assert.equal(captured, null, reason);
  assert.equal(drag.end(press(7, 299), 180, false), null, reason);
  assert.equal(releases, before + 1, reason);
  assert.equal(drag.acceptsClick(1), false);
}

drag.begin(press(8, 350));
drag.move(press(8, 290));
assert.equal(drag.end(press(8, 350), 300, false), 'stay');
assert.equal(drag.acceptsClick(1), false, 'returning to the start is still a drag');
drag.begin(press(9, 350));
assert.equal(drag.end(press(9, 351, 255), 300, false), 'stay');
assert.equal(drag.acceptsClick(1, 9), false, 'a sideways swipe is not a tap');
drag.begin(press(10, 350));
assert.equal(drag.end(press(10, 350), 300, false), 'stay');
assert.equal(drag.acceptsClick(1, 7), false, 'a late click cannot consume another tap');
assert.equal(drag.acceptsClick(1, 10), true, 'the next fresh tap still works');
for (const type of ['blur', 'resize', 'pagehide']) assert.equal(getEventListeners(screen, type).length, 0);
assert.equal(getEventListeners(page, 'visibilitychange').length, 0);
console.log('Sheet expansion, collapse, dismissal, interruption, pointer ownership and keyboard activation passed.');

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

screen.innerWidth = 568;
screen.innerHeight = 320;
ui.updateMobileState();
ui.switchMobileSheet('command');
ui.measureMobileSheet('command', 266, 320);
assert.equal(ui.mobileSheetWidth, 320);
assert.equal(ui.mobileSheetHeight, 0, 'side panel does not also push the map up');
assert.equal(ui.mobileFreeFraction, 248 / 320, 'narrower space next to Command sets the camera fit');
ui.measureMobileSheet('command', 312, 320);
assert.equal(ui.mobileSheetHeight, 0, 'expanding beside the map keeps the target in place');
ui.openMobileSheet('more');
ui.measureMobileSheet('more', 238);
ui.measureMobileSheet('command', 0);
assert.equal(ui.mobileSheetWidth, 0, 'a full-width tool releases the horizontal offset');
assert.equal(ui.mobileSheetHeight, 238);
ui.closeMobileSheet();
screen.innerWidth = 390;
screen.innerHeight = 844;
ui.updateMobileState();
ui.measureMobileSheet('command', 454);
assert.equal(ui.mobileSheetWidth, 0);
assert.equal(ui.mobileSheetHeight, 454, 'portrait Command returns below the map');
console.log('Landscape Command, tab change and portrait framing passed.');

ui.switchMobileSheet('selection');
ui.mobileSheetPosition.expanded = true;
ui.mobileSheetPosition.scrollTop = 40;
ui.setPassesTab('nearby');
ui.toggleSelectionPasses();
assert.equal(ui.activeMobileSheet, 'passes');
assert.equal(ui.passesTab, 'selected');
assert.equal(ui.passesWindowOpen, false, 'the desktop window should stay closed');
const visit = ui.mobileSheetPosition;
screen.innerWidth = 844;
screen.innerHeight = 390;
ui.updateMobileState();
assert.equal(ui.isMobile, true, 'a phone rotated past the width breakpoint still has touch controls');
assert.equal(ui.activeMobileSheet, 'passes');
assert.equal(ui.mobileSheetPosition, visit);
ui.closeMobileSheet();
assert.equal(ui.activeMobileSheet, 'selection');
assert.equal(ui.mobileSheetPosition.expanded, true);
assert.equal(ui.mobileSheetPosition.scrollTop, 40);
assert.equal(ui.passesVisible, false);
coarse = false;
ui.updateMobileState();
assert.equal(ui.isMobile, false, 'a short desktop window keeps its dock');
for (const tool of ['anatomy', 'designer'] as const) {
  const flag = tool === 'designer' ? 'designerOpen' : 'anatomyOpen';
  ui.toggleSpacecraftTool(tool);
  assert.equal(ui[flag], true);
  screen.innerWidth = 390;
  ui.updateMobileState();
  assert.equal(ui.activeMobileSheet, tool);
  screen.innerWidth = 1024;
  ui.updateMobileState();
  assert.equal(ui[flag], true);
  assert.equal(ui.activeMobileSheet, null);
  screen.innerWidth = 390;
  ui.updateMobileState(true);
  assert.equal(ui.activeMobileSheet, null, 'leave room for an active Command flight');
  ui.openMobileSheet('more');
  ui.toggleSpacecraftTool(tool);
  assert.equal(ui.activeMobileSheet, tool);
  ui.toggleSpacecraftTool(tool);
  assert.equal(ui.activeMobileSheet, 'more');
  screen.innerWidth = 844;
  ui.updateMobileState();
  ui.toggleSpacecraftTool(tool);
}
let requested = 0;
ui.onRequestPasses = () => { requested++; };
ui.setPassesTab('nearby');
ui.toggleSelectionPasses();
assert.equal(ui.passesWindowOpen, true);
assert.equal(ui.passesTab, 'selected', 'the selection shortcut must override the saved Nearby tab');
const shown = ui.passesWindowFocus;
ui.setPassesTab('nearby');
ui.toggleSelectionPasses();
assert.equal(ui.passesWindowOpen, true, 'switch an open Nearby window to the selection');
assert.equal(ui.passesWindowFocus, shown + 1, 'bring the results back above the selection window');
assert.equal(ui.passesTab, 'selected');
ui.toggleSelectionPasses();
assert.equal(ui.passesWindowOpen, false);
assert.equal(requested, 2);
console.log('Satellite selection, forecast handoff and landscape Back navigation passed.');

const station = { name: 'ISS (ZARYA)', noradId: 25544 };
const other = { name: 'ISS test', noradId: 26001 };
const last = { name: 'Last', noradId: 26002 };
ui.satelliteList = [station, other, last];
ui.selectedSatellites = new Set([station]);
assert.deepEqual(ui.satelliteMatches('iss', 10, true), [other]);
assert.deepEqual(ui.satelliteMatches('ISS', 20), [station, other], 'palette includes selected objects');
assert.deepEqual(ui.satelliteMatches(' #25544 ', 20), [station], 'paste the displayed NORAD ID');
assert.deepEqual(ui.satelliteMatches(' iss ', 10, true), [other], 'trim pasted names in the sheet');
assert.equal(ui.satelliteMatches('', 1, true)[0], other, 'keep catalogue order and reuse the match');
assert.deepEqual(ui.satelliteMatches('2600', 1, true), [other]);
ui.selectedSatellites = new Set([other]);
assert.deepEqual(ui.satelliteMatches('25544', 10, true), [station], 'single selection changed at the same count');
ui.satelliteList = [station, other, { ...last, name: 'New ISS' }];
assert.deepEqual(ui.satelliteMatches('iss', 10, true).map(s => s.noradId), [25544, 26002]);
console.log('Satellite search, selection changes and same-size catalogue replacement passed.');
