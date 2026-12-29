// node scripts/world/moon-route-check.mjs [dist]
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';

const dir = process.argv[2] || 'dist';
const read = path => readFileSync(path, 'utf8');
const { rewrites } = JSON.parse(read('vercel.json'));
const location = new URL('https://test.local/moon#place=shackleton');
// Rewrites alone previously looked correct. A physical directory index
// wins before the host consults those rules, even with a query string.
assert(!existsSync(join(dir, 'moon/index.html')), 'the embedded base shadows /moon');
for (const source of ['/moon', '/moon/']) {
  const { destination } = rewrites.find(rule => rule.source === source);
  const page = read(join(dir, destination));
  assert(page.includes('id="strip"') && page.includes('/moon/social-card.jpg'), source);
}

// Run the iframe controller with the two independent startup events:
// document loaded, then the renderer's own ready message.
const component = read('src/ui/MoonBase.svelte');
const script = component.split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
const worldStore = { shown: { base: false }, hold(_, active) { this.hidden = active; } };
const timers = new Set();
const window = { setTimeout(callback) { timers.add(callback); return callback; } };
const { src, bind, onLoad, onMessage } = runInNewContext(
  transformSync(script, { loader: 'ts' }).code + '\n({ src: () => src, bind: f => frame = f, onLoad, onMessage })',
  { $state: value => value, worldStore, location, isLite: false, window, clearTimeout: id => timers.delete(id) },
);
const { base } = worldStore;
base.load();
const embedded = new URL(src(), location);
assert.equal(embedded.search, '?world');
assert.equal(embedded.hash, location.hash);
assert.equal(embedded.pathname, rewrites.find(rule => rule.source === '/moon/index.html').destination, 'older tabs still load the base');
const framePage = read(join(dir, embedded.pathname));
assert(framePage.includes('id="scene"') && !framePage.includes('id="strip"'), 'the frame loads only the base');

const settle = promise => Promise.race([promise, new Promise(resolve => setImmediate(() => resolve('pending')))]);
for (const contentDocument of [null, { URL: embedded.href }]) {
  base.load();
  const pending = base.ready();
  bind({ contentDocument, contentWindow: {} });
  onLoad();
  assert.equal(await settle(pending), false, 'offline document or missing module fails without waiting for the timeout');
  await base.down();
  assert.equal(worldStore.shown.base, false, 'a failed frame stays hidden');
  assert.equal(timers.size, 0);
  base.off();
}
base.load();
const pending = base.ready();
let focused = false;
const frame = { contentDocument: { URL: 'about:blank' }, contentWindow: {}, focus(options) { focused = options.preventScroll; } };
bind(frame);
onLoad();
const source = frame.contentWindow;
frame.contentDocument.URL = embedded.href;
source.__space = { begin() {} };
onLoad();
await base.up(); // Another destination can interrupt before up/down exist.
onMessage({ origin: location.origin, source: {}, data: { src: 'moon', ready: true } });
assert.equal(await settle(pending), 'pending', 'initial blank, partial handshake or stale message must not complete the transfer');
onMessage({ origin: location.origin, source, data: { src: 'moon', ready: true } });
assert.equal(await settle(pending), true);
assert.equal(timers.size, 0);
const opened = [];
Object.assign(source.__space, { down() {}, open: at => opened.push(at) });
await base.down();
assert.equal(worldStore.shown.base, true, 'the descent reveals the ready frame');
base.open();
assert.equal(worldStore.hidden, true);
assert(focused, 'Explore takes keyboard input without a click in the frame');
assert.deepEqual(opened, ['explore'], 'keep the controls for a shared view visible after descent');
focused = false;
base.open('land');
assert(focused, 'Land receives keys from the opening frame');
assert.deepEqual(opened, ['explore', 'land']);
base.off();
location.hash = '';
base.load();
assert.equal(new URL(src(), location).hash, '', 'a later trip does not inherit an old shared selection');
Object.assign(source.__space, { stop() {}, again() {} });
onMessage({ origin: location.origin, source, data: { src: 'moon', ready: true } });
await base.down();
focused = false;
base.open();
assert(!focused && !worldStore.hidden, 'Back to the bare view releases the world controls');
base.off();
base.off();
assert.equal(timers.size, 1, 'only one retirement timer for a resting frame');
base.load();
assert.equal(timers.size, 0, 'a resumed frame cannot disappear mid-visit');
base.off();
location.hash = '#place=shackleton';
base.load();
assert.equal(new URL(src(), location).hash, location.hash, 'Back to a shared view replaces the resting base');
assert.equal(await settle(base.ready()), 'pending', 'wait for the newly requested view');
base.off();
assert.equal(timers.size, 0);
console.log('Passed Moon world routes, legacy frame, failed loads and interrupted startup.');
