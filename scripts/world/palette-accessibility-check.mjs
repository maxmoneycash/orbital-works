// Exercise the real palette runes and tracker store without opening any tools.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getEventListeners } from 'node:events';
import { runInNewContext } from 'node:vm';
import { build, transformSync } from 'esbuild';
import { compileModule } from 'svelte/compiler';

const palette = readFileSync('src/ui/CommandPalette.svelte', 'utf8');
const script = palette.split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
const filename = 'src/stores/ui.svelte.ts';
const fixture = readFileSync(filename, 'utf8') + `
  import { tick, flushSync } from 'svelte';
  export { tick, flushSync };
  const PLANETS = [], TLE_SOURCES = [], defaultConfig = { markerGroups: [] };
  const worldStore = $state({ stop: 'earth', scene: 'space' });
  const sourcesStore = { loading: false };
  const parseUnixInput = () => ({ ok: false });
  export let controls;
  export const mount = () => $effect.root(() => {
    ${script}
    inputEl = field;
    listEl = list;
    // Track the option as the template does, only while visible.
    $effect(() => { if (uiStore.commandPaletteOpen) void activeId; });
    controls = {
      handleKeydown, showPalette, worldStore, ViewMode,
      ids() { return allActions.map(a => a.id); },
      get active() { return activeId; },
      get satellite() { return satMode; },
      get epoch() { return epochMode; },
      search(q) { query = q; onInput(); },
      run(id) { staticActions.find(a => a.id === id).execute(); },
    };
  });
`;
const js = transformSync(fixture, { loader: 'ts', target: 'es2022' }).code;
const bundle = await build({
  stdin: { resolveDir: 'src/stores', contents: compileModule(js, { filename }).js.code },
  write: false, bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
});
const opener = {};
const page = { activeElement: opener };
const field = {
  focus() { if (dialog.open) page.activeElement = this; },
  select() { this.selected = true; },
};
const dialog = {
  style: { setProperty(key, value) { this[key] = value; } },
  querySelector: () => field,
  showModal() {
    this.opener = page.activeElement;
    this.open = true;
    if (field.autofocus) field.focus();
  },
  close() {
    if (this.open) page.activeElement = this.opener;
    this.open = false;
  },
};
const list = { scrollTop: 0, querySelector() { return null; } };
const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 844, scale: 1 });
const screen = Object.assign(new EventTarget(), { innerHeight: 844, visualViewport: viewport });
const env = { module: { exports: {} }, field, list, queueMicrotask };
runInNewContext(bundle.outputFiles[0].text, env);
env.window = screen;
env.document = page;
const { uiStore: ui, mount, flushSync, tick } = env.module.exports;
const stop = mount();
const { controls } = env.module.exports;
for (const mode of [controls.ViewMode.VIEW_3D, controls.ViewMode.VIEW_2D, controls.ViewMode.VIEW_3D]) {
  ui.viewMode = mode;
  for (const id of ['view-orbits', 'view-clouds']) {
    assert.equal(controls.ids().includes(id), mode !== controls.ViewMode.VIEW_2D);
  }
  assert(controls.ids().includes('view-spotlight'));
}
const selected = [];
ui.satelliteList = [{ noradId: 25544, name: 'ISS (ZARYA)' }, { noradId: 12345, name: 'ISS fixture' }];
ui.onSelectSatellite = id => selected.push(id);

function open(satellite = false) {
  ui.commandPaletteSatMode = satellite;
  ui.commandPaletteOpen = true;
  flushSync();
}
function press(key, flags = {}) {
  const event = {
    key, target: field, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...flags,
  };
  controls.handleKeydown(event);
  flushSync();
  return event;
}

const windows = {
  'data-sources-window': 'sources', 'win-time': 'time', 'win-view': 'view', 'win-settings': 'settings',
  'win-selection': 'selection', 'win-passes': 'passes', 'win-observer': 'observer', 'win-polar': 'polar-plot',
  'win-rotator': 'rotator', 'win-theme': 'theme-editor', 'win-feedback': 'feedback',
};
open(true);
const direct = controls.showPalette(dialog);
assert.equal(page.activeElement, field);
assert.equal(controls.active, 25544);
for (const flags of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { defaultPrevented: true }, { target: {} }]) {
  press('Enter', flags);
}
assert.deepEqual(selected, [], 'confirming composition or activating another control must not select');
assert(press('Escape').stopped);
assert(!ui.commandPaletteOpen, 'direct Search closes in one step');
assert.equal(page.activeElement, opener, 'close the modal before removing it');
direct.destroy();

open();
press('Enter');
assert(controls.satellite);
press('Escape');
assert(ui.commandPaletteOpen && !controls.satellite, 'return to the list that opened Search');
controls.run('time-epoch');
assert(controls.epoch);
for (const modifier of ['altKey', 'metaKey', 'shiftKey']) {
  assert(!press('f', { ctrlKey: true, [modifier]: true }).defaultPrevented);
  assert(controls.epoch);
}
assert(!press('ArrowUp').defaultPrevented, 'allow caret movement in the epoch field');
press('f', { ctrlKey: true });
assert(controls.satellite && !controls.epoch);
controls.search('12345');
press('f', { ctrlKey: true });
assert(field.selected);
assert.equal(controls.active, 12345, 'refocus without losing the current query');
press('k', { metaKey: true });
assert.equal(controls.active, 'sat-search');
list.scrollTop = 520;
controls.search('toggle');
assert.equal(list.scrollTop, 0);
assert.equal(controls.active, 'view-spotlight');
controls.search('not in commands');
assert.equal(controls.active, undefined);
press('Escape');

open(true);
const mounted = controls.showPalette(dialog);
assert(dialog.open && field.autofocus);
viewport.offsetTop = 18;
viewport.height = 246;
viewport.dispatchEvent(new Event('resize'));
assert.equal(dialog.style.top, '18px');
assert.equal(dialog.style['--available'], '246px');
viewport.scale = 2;
viewport.dispatchEvent(new Event('scroll'));
assert.equal(dialog.style['--available'], '844px', 'pinch zoom is not a keyboard');
press('ArrowDown');
assert.equal(controls.active, 12345);
ui.satelliteList = [...ui.satelliteList].reverse();
assert.equal(controls.active, 12345, 'a catalogue refresh cannot redirect Enter');
controls.search('25544');
assert.equal(controls.active, 25544);
controls.search('12345');
assert.equal(controls.active, 12345, 'active option changes even at index zero');
press('Enter');
assert.deepEqual(selected, [12345]);
assert(!dialog.open && ui.selectionWindowOpen);
assert.equal(ui.windowOpener?.element, opener, 'capture the opener only after returning focus');
mounted.destroy();
assert.equal(getEventListeners(viewport, 'scroll').length + getEventListeners(viewport, 'resize').length + getEventListeners(screen, 'resize').length, 0);

const tools = { 'win-designer': 'designer', 'win-anatomy': 'anatomy', census: 'census', telemetry: 'telemetry' };
for (const [id, name] of Object.entries({
  ...tools, 'win-constellation': 'constellation', 'win-phased-array': 'phased-array',
  'win-waveform': 'waveform', 'win-linkbudget': 'linkbudget',
})) {
  open();
  controls.run(id);
  assert.equal(ui.windowOpener?.id, name, id);
  assert.equal(ui.windowOpener.element, opener);
}

ui.isMobile = true;
for (const [id, sheet] of Object.entries({ ...windows, ...tools })) {
  open();
  controls.run(id);
  assert(!ui.commandPaletteOpen);
  assert.equal(ui.activeMobileSheet, sheet, id);
  assert.equal(ui.windowOpener?.id, sheet, id);
}
open(true);
controls.search('25544');
press('Enter');
assert.equal(ui.activeMobileSheet, 'selection');
assert.deepEqual(selected, [12345, 25544]);

// Only membership changes require rebuilding commands.
let reads = 0;
const sats = Array.from({ length: 8 }, (_, i) => ({
  noradId: 25544 + i, get name() { reads++; return 'Fixture ' + i; },
}));
ui.selectedSatellites = new Set(sats);
function updateTelemetry() {
  const before = reads;
  for (let frame = 0; frame < 60; frame++) {
    ui.selectedSatData = sats.slice();
    flushSync();
  }
  assert.equal(reads, before);
}
updateTelemetry();
open();
controls.search('deselect Fixture 0');
assert.equal(controls.active, 'sat-deselect-25544');
updateTelemetry();
ui.selectedSatellites = new Set();
assert.equal(controls.active, undefined);
controls.worldStore.stop = 'moon';
flushSync();
assert(!ui.commandPaletteOpen, 'a hidden modal must not block the next destination');
await tick();
stop();
console.log('Palette keyboard, IME, mobile window commands, selection changes and keyboard viewport passed.');
