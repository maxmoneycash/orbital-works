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
    controls = { onSearchInput, onSearchKeydown, toggle, toggleAll };
  });
`;
const js = transformSync(fixture, { loader: 'ts', target: 'es2022' }).code;
const bundle = await build({
  stdin: { resolveDir: 'src/stores', contents: compileModule(js, { filename }).js.code },
  write: false, bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
});
const scrolls = [];
const env = {
  module: { exports: {} }, queueMicrotask,
  document: { getElementById: id => ({ scrollIntoView: () => scrolls.push(id) }) },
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
controls.onSearchInput();
controls.onSearchKeydown({ key: 'ArrowDown', preventDefault() {} });
await tick();
assert.deepEqual(scrolls, ['list-1'], 'follow the active search result');
scrolls.length = 0;
controls.onSearchKeydown({ key: 'Enter', preventDefault() {} });
assert.equal(ui.lastAddedSatNoradId, b.noradId, 'select the correct satellite among similar names');
flushSync();
assert.deepEqual(scrolls, [], 'wait for the row');
ui.selectedSatData = [a, b];
flushSync();
assert.deepEqual(scrolls, ['list-sat-25545']);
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
stop();
console.log('Selection keyboard, delayed rows, manual expansion, tab change and bulk visibility passed.');
