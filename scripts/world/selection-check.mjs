// Mount the real selection handlers and UI store without a renderer. Delay
// the telemetry snapshot relative to the click, just like the tracker does.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build, transformSync } from 'esbuild';
import { compileModule } from 'svelte/compiler';

const panel = readFileSync('src/ui/SelectionWindow.svelte', 'utf8');
const script = panel.split('<script lang="ts">')[1].split('</script>')[0]
  .replace(/^  import .*$/gm, '').replace('$props.id()', '"list"');
const filename = 'src/stores/ui.svelte.ts';
const fixture = readFileSync(filename, 'utf8') + `
  import { flushSync, tick } from 'svelte';
  export { flushSync, tick };
  const GAME_NORADS = new Set();
  export let controls;
  export const mount = () => $effect.root(() => {
    ${script}
    controls = {
      onSearchInput, onSearchKeydown, toggle, toggleAll, toggleFollow, deselect, clearAll, ViewMode,
      setBox(node) { searchBox = node; },
      get current() { return searchResults[searchSelectedIdx]?.noradId; },
    };
  });
`;
const js = transformSync(fixture, { loader: 'ts', target: 'es2022' }).code;
const bundle = await build({
  stdin: { resolveDir: 'src/stores', contents: compileModule(js, { filename }).js.code },
  write: false, bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
});
const scrolls = [];
const body = {};
const input = { blur() { doc.activeElement = body; }, focus() { doc.activeElement = input; } };
const doc = {
  body, activeElement: body,
  getElementById(id) {
    return {
      scrollIntoView: () => scrolls.push(id),
      querySelector: selector => ({ focus() { doc.activeElement = id + ' ' + selector; } }),
    };
  },
};
const env = {
  module: { exports: {} }, queueMicrotask,
  document: doc,
};
runInNewContext(bundle.outputFiles[0].text, env);
const { uiStore: ui, mount, flushSync, tick } = env.module.exports;
ui.isMobile = true;
ui.switchMobileSheet('selection');
const stop = mount();
const { controls } = env.module.exports;
const prefix = 'OBSERVATORY-' + 'H'.repeat(48);
const a = { name: prefix + '-A', noradId: 25544 };
const b = { name: prefix + '-B', noradId: 25545 };
ui.satelliteList = [a, b];
ui.onSelectSatellite = id => { ui.lastAddedSatNoradId = id; };
controls.setBox({ querySelector: selector => selector === 'input' ? input : null });
input.focus();
controls.onSearchInput();
controls.onSearchKeydown({ key: 'ArrowDown', preventDefault() {} });
await tick();
assert.deepEqual(scrolls, ['list-option-25545'], 'follow the active search result');
scrolls.length = 0;
controls.onSearchKeydown({ key: 'Enter', preventDefault() {} });
assert.equal(ui.lastAddedSatNoradId, b.noradId, 'select the correct satellite among similar names');
flushSync();
assert.deepEqual(scrolls, [], 'wait for the row');
assert.equal(doc.activeElement, body, 'dismiss the mobile keyboard before the row arrives');
ui.selectedSatData = [a, b];
flushSync();
assert.deepEqual(scrolls, ['list-sat-25545']);
assert.equal(doc.activeElement, 'list-sat-25545 .expand-btn', 'resume at the chosen satellite');
ui.selectedSatData = [{ ...a }, { ...b }];
flushSync();
assert.equal(scrolls.length, 1, 'telemetry does not move a sheet being read');
controls.toggle(a.noradId);
flushSync();
assert.equal(scrolls.at(-1), 'list-sat-25544', 'reveal a newly expanded row');
ui.lastAddedSatNoradId = 25546;
flushSync();
ui.switchMobileSheet('more');
flushSync();
ui.selectedSatData = [a, b, { noradId: 25546 }];
ui.switchMobileSheet('selection');
flushSync();
assert.equal(scrolls.length, 2, 'switching tools cancels late reveals');
ui.isMobile = false;
ui.activeMobileSheet = null;
ui.lastAddedSatNoradId = b.noradId;
flushSync();
assert.equal(scrolls.length, 2, 'desktop selection leaves the page in place');

const version = ui.hiddenSelectedSatsVersion;
controls.toggleAll();
assert.deepEqual([...ui.hiddenSelectedSats], [25544, 25545, 25546]);
controls.toggleAll();
assert.equal(ui.hiddenSelectedSats.size, 0);
assert.equal(ui.hiddenSelectedSatsVersion, version + 2, 'invalidate paused orbit and map caches on both changes');

function key(key, flags = {}) {
  let handled = false;
  controls.onSearchKeydown({ key, ...flags, preventDefault() { handled = true; } });
  return handled;
}
const follows = [];
ui.onLockCameraToSat = id => { ui.lockedSatNoradId = id; follows.push(id); };
ui.onReleaseSatLock = () => { ui.lockedSatNoradId = null; follows.push(null); };
for (const mobile of [false, true]) {
  ui.isMobile = mobile;
  if (mobile) ui.switchMobileSheet('selection');
  const sameName = { ...b, name: a.name };
  ui.satelliteList = [a, sameName];
  assert.equal(ui.satelliteMatches(' #25545 ', 10)[0].noradId, b.noradId, 'accept a pasted catalogue number');
  controls.onSearchInput();
  key('ArrowDown');
  assert(key('Enter', { repeat: true }));
  assert.equal(ui.lastAddedSatNoradId, null, 'holding Enter cannot select the next match');
  assert.equal(controls.current, b.noradId);
  ui.satelliteList = [{ ...sameName }, { ...a }];
  assert.equal(controls.current, b.noradId, 'a refresh must not substitute a different satellite');
  ui.satelliteList = [sameName];
  assert.equal(controls.current, b.noradId, 'a shorter list still has an active option');
  ui.satelliteList = [a];
  assert.equal(controls.current, a.noradId, 'a removed match falls back to the first result');
  for (const flags of [{ isComposing: true }, { keyCode: 229 }, { altKey: true }, { metaKey: true }]) {
    assert.equal(key('Enter', flags), false, 'leave composition and modified Enter alone');
  }
  assert.equal(key('Escape'), true, 'first Escape dismisses matches');
  assert.equal(key('Escape'), false, 'next Escape reaches the containing panel');
  ui.satelliteList = [];
  controls.onSearchInput();
  assert.equal(key('Escape'), false, 'no invisible match list to dismiss');

  controls.toggleFollow(a.noradId);
  controls.toggleFollow(b.noradId);
  controls.toggleFollow(b.noradId);
}
assert.deepEqual(follows, [25544, 25545, null, 25544, 25545, null], 'follow, switch and release by ID');
ui.viewMode = controls.ViewMode.VIEW_2D;
controls.toggleFollow(a.noradId);
controls.toggleFollow(a.noradId);
assert.deepEqual(follows.slice(6), [25544, null], 'follow and release on the map');
ui.viewMode = controls.ViewMode.VIEW_SKY;
controls.toggleFollow(a.noradId);
ui.viewMode = controls.ViewMode.VIEW_3D;
ui.orreryMode = true;
controls.toggleFollow(a.noradId);
assert.equal(follows.length, 8, 'no camera action in sky view or the solar system');

ui.satelliteList = [a];
ui.selectedSatData = [b];
input.focus();
controls.onSearchInput();
key('Enter');
flushSync();
doc.activeElement = 'another control';
ui.selectedSatData = [a, b];
flushSync();
assert.equal(doc.activeElement, 'another control', 'a late result never steals focus');
const originalLookup = doc.getElementById;
doc.getElementById = id => ({ ...originalLookup(id), nextElementSibling: originalLookup('list-sat-25545') });
controls.deselect(a.noradId, { detail: 0 });
assert.equal(doc.activeElement, 'list-sat-25545 .expand-btn', 'keyboard removal leaves a safe adjacent target');
controls.clearAll({ detail: 0 });
assert.equal(doc.activeElement, input, 'the empty mobile sheet returns to Add satellite');

// Change the view between actions. Hiding the camera's subject should
// release it, while hiding a neighbour leaves the flight alone.
ui.orreryMode = false;
let locksReleased = 0, staleMasks = 0, duplicateChoices = 0, exactMatches = 0;
for (const mobile of [false, true]) {
  ui.isMobile = mobile;
  for (const mode of [controls.ViewMode.VIEW_2D, controls.ViewMode.VIEW_3D]) {
    ui.viewMode = mode;
    ui.selectedSatellites = new Set([a, b]);
    ui.selectedSatData = [a, b];
    for (const bulk of [false, true]) {
      const hide = () => bulk ? controls.toggleAll() : ui.toggleSatVisibility(a.noradId);
      controls.toggleFollow(a.noradId);
      ui.toggleSatVisibility(b.noradId);
      assert.equal(ui.lockedSatNoradId, a.noradId);
      ui.toggleSatVisibility(b.noradId);
      hide();
      if (ui.lockedSatNoradId === null) locksReleased++;
      else controls.toggleFollow(a.noradId);
      hide();
      assert.equal(ui.lockedSatNoradId, null, 'showing a satellite does not restart Follow');
      assert.equal(ui.hiddenSelectedSats.size, 0);
    }

    controls.toggleAll();
    const replacement = { ...a };
    // Catalogue changes precede the next selection snapshot. Recreated
    // objects with the same ID must not be offered as new satellites.
    ui.satelliteList = [replacement];
    duplicateChoices += ui.satelliteMatches('', 10, true).length;
    ui.selectedSatellites = new Set([replacement]);
    assert(ui.hiddenSelectedSats.has(a.noradId), 'same satellite stays hidden across a refresh');
    ui.selectedSatellites = new Set([replacement, b]);
    if (ui.hiddenSelectedSats.has(b.noradId)) staleMasks++;
    controls.toggleAll();

    // A pasted #ID can occur in a name or within a longer catalogue ID,
    // even when its exact match is beyond the first page.
    ui.selectedSatellites = new Set();
    ui.satelliteList = [{ name: 'Fixture 25544', noradId: 12345 }, { name: a.name, noradId: 125544 }, a];
    for (const query of [' #25544 ', '25544']) {
      if (ui.satelliteMatches(query, 1)[0] === a) exactMatches++;
    }
    assert.equal(ui.satelliteMatches('255', 10).length, 3, 'keep partial name and number search');
  }
}
console.log({ locksReleased, staleMasks, duplicateChoices, exactMatches });
assert.equal(locksReleased, 8);
assert.equal(staleMasks, 0);
assert.equal(duplicateChoices, 0);
assert.equal(exactMatches, 8);
assert.equal(ui.satelliteMatches('25544', 10).filter(s => s === a).length, 1, 'show the exact result once');
ui.selectedSatellites = new Set([a]);
assert.equal(ui.satelliteMatches('#25544', 10, true).length, 0, 'never substitute an unrelated ID for a selected one');
stop();
console.log('Selection keyboard, catalogue refresh, delayed focus, camera follow and visibility passed.');
