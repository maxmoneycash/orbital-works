// Run the panel's real effects on a local feed, with a controllable page clock.
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build, transformSync } from 'esbuild';
import { compileModule } from 'svelte/compiler';

const panel = readFileSync('src/ui/telemetry/TelemetryPanel.svelte', 'utf8');
const script = panel.split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
const fixture = `
  import { flushSync, untrack } from 'svelte';
  import { whileVisible } from './src/world/visible-time';
  import { decodeFrame } from './src/data/telemetry';
  export { flushSync };
  export const uiStore = $state({ telemetryActive: true, telemetryFocus: null });
  export const worldStore = $state({ stop: 'earth', scene: 'space' });
  export const mount = () => $effect.root(() => { ${script} });
`;
const js = transformSync(fixture, { loader: 'ts', target: 'es2022' }).code;
const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: compileModule(js, { filename: 'panel.svelte.js' }).js.code },
  define: { 'import.meta.env.BASE_URL': '"/"' },
  write: false, bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
});

let ms = 0, serial = 0;
const requests = [], timers = new Map();
const page = Object.assign(new EventTarget(), { hidden: true });
const env = {
  module: { exports: {} }, document: page, Date: { now: () => ms }, queueMicrotask, AbortController,
  setTimeout(fn, delay) { timers.set(++serial, { fn, delay }); return serial; },
  clearTimeout(id) { timers.delete(id); },
  fetchTelemetry(signal) { return new Promise(resolve => requests.push({ signal, resolve })); },
};
env.window = env;
env.setInterval = env.setTimeout;
env.clearInterval = env.clearTimeout;
runInNewContext(bundle.outputFiles[0].text, env);
const { mount, flushSync, uiStore, worldStore } = env.module.exports;
const stop = mount();
flushSync();
function hide(hidden) {
  page.hidden = hidden;
  page.dispatchEvent(new Event('visibilitychange'));
  flushSync();
}
async function answer(i, id) {
  const frames = [{ t: '2026-12-28T10:00:00Z', hex: '4142', length: 2 }];
  requests[i].resolve({ observations: [{ id, frames, station: { name: 'Fixture' } }] });
  await new Promise(resolve => setImmediate(resolve));
  flushSync();
}
assert.equal(requests.length, 0);
hide(false);
assert.equal(requests.length, 1, 'opening and entering loading share a request');
await answer(0, 1);
assert.equal(requests.length, 1, 'ready does not restart the feed');
assert.equal(uiStore.telemetryFocus.obs.id, 1);
hide(true);
assert.equal(timers.size, 0);
ms = 60_000;
hide(false);
assert.equal(requests.length, 1, 'briefly hidden, still fresh');
assert.deepEqual([...timers.values()].map(t => t.delay).sort(), [15_000, 30_000]);
hide(true);
ms = 200_000;
hide(false);
assert.equal(requests.length, 2, 'one refresh for missed polls');
hide(true);
assert(requests[1].signal.aborted);
await answer(1, 2);
assert.equal(uiStore.telemetryFocus.obs.id, 1, 'late result cannot replace the focused station');
ms += 500;
hide(false);
assert.equal(requests.length, 2);
assert([...timers.values()].some(t => t.delay === 4500));
worldStore.stop = 'deep';
flushSync();
assert.equal(timers.size, 0);
assert.equal(uiStore.telemetryFocus, null);
ms += 10000;
worldStore.stop = 'earth';
flushSync();
assert.equal(requests.length, 3);
await answer(2, 3);
assert.equal(uiStore.telemetryFocus.obs.id, 3);
stop();
assert.equal(timers.size, 0);
assert.equal(getEventListeners(page, 'visibilitychange').length, 0);
console.log('Telemetry requests once, pauses and cancels while hidden, and resumes on Earth.');
