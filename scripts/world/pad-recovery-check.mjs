// Run the frame callbacks without a renderer. A real iframe fires load even
// for a network error page and may report an initial about:blank first.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build, transformSync } from 'esbuild';
import { compileModule } from 'svelte/compiler';

const component = readFileSync('src/ui/StarshipFilm.svelte', 'utf8');
const script = component.split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
const { code } = transformSync(script, { loader: 'ts' });

for (const mode of ['free', 'pad', 'launch']) {
  const uiStore = { starship: mode };
  const worldStore = { still: true, scene: 'pad', go() { throw Error('Lost the requested destination'); } };
  let launches = 0;
  const api = runInNewContext(code + `
    ({ load(target, currentTarget = target) { frame = target; frameLoaded({ currentTarget }); },
      retryFrame, get failed() { return failed; }, get phase() { return phase; } })`, {
    uiStore, worldStore, gameStore: { launch() { launches++; } },
    document: { documentElement: { dataset: {} } }, clearTimeout,
    $state: x => x, $derived: x => x, $effect() {}, onMount() {},
  });
  if (mode === 'pad') await worldStore.pad.open('catch');
  const missing = { contentDocument: null, style: {} };
  api.load({ contentDocument: { URL: 'about:blank' } });
  api.load(missing, {});
  assert(!api.failed && launches === 0);
  api.load(missing);
  if (mode === 'launch') {
    assert.equal(launches, 1, 'a broken optional launch still starts the mission');
    assert.equal(uiStore.starship, null);
    continue;
  }
  assert(api.failed);
  api.retryFrame();
  assert(!api.failed);
  api.load({ contentDocument: { URL: '/starship-evolution/index.html' }, contentWindow: {} });
  assert(api.failed, 'an HTTP error document is not a usable pad');
  api.retryFrame();
  api.load({ contentDocument: { URL: '/starship-evolution/index.html' }, contentWindow: { __starship: {} } });
  assert(!api.failed);
  assert.equal(api.phase, mode === 'free' ? 'ready' : '', 'Catch waits for the real pad message');
  assert.equal(uiStore.starship, mode);
}
// Catch can tick between the browser committing its own network error page
// and the parent handling the frame's load event.
{
  const source = readFileSync('src/ui/CatchGame.svelte', 'utf8')
    .split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
  const { code } = transformSync(source, { loader: 'ts', define: { 'import.meta.env.DEV': 'false' } });
  const frame = { contentDocument: null, contentWindow: { get __starship() { throw new DOMException('Offline', 'SecurityError'); } } };
  const tick = runInNewContext(code + '\nloop', {
    $props: () => ({ frame, ready: false }), $state: x => x, $derived: x => x, $effect() {}, onMount() {},
    HeldControls: class {}, ShareFeedback: class {}, navigator: {}, gamepadReader: () => () => { throw Error('Catch is still loading'); },
    matchMedia: () => ({ matches: false }), requestAnimationFrame: () => 1, document: { hidden: false },
  });
  tick(10);
  const g3 = { v: { progress: 0.5 } };
  frame.contentWindow = { __starship: { g3 } };
  frame.contentDocument = { defaultView: frame.contentWindow };
  tick(30);
  assert(g3.etx && g3.spPre, 'a readable Catch frame can warm its models after recovery');
}
console.log('Passed Starship and Catch frame recovery and optional launch fallback.');

// Keep one real Svelte host mounted across mode changes. Only the iframe,
// the outer journey and the clock are synthetic.
const key = component.match(/{#key ([^}]+)}/)[1];
const fixture = `
  import { flushSync, untrack } from 'svelte';
  import { VisibleFrames } from './src/world/visible-frames';
  import { afterVisible } from './src/world/visible-time';
  import { loadDeadline } from './src/voyage/deadline';
  export { flushSync };
  export const uiStore = $state({ starship: 'pad', releaseTracker() {}, wakeRenderer() {} });
  export const worldStore = $state({ ...world });
  export const mount = expose => $effect.root(() => {
    ${script.replace("??= import('./CatchGame.svelte')", "??= new Promise(() => {})")}
    expose({
      get key() { return ${key}; },
      get hidden() { return resting; },
      get covered() { return inside; },
      get active() { return catching && live && !pressed && !handedOff && !failed; },
      bind(target) { frame = target; }, onMessage, onKey, choose, retryFrame,
      loaded() { frameLoaded({ currentTarget: frame }); },
    });
  });
`;
const js = transformSync(fixture, { loader: 'ts', target: 'es2022' }).code;
const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: compileModule(js, { filename: 'host.svelte.js' }).js.code },
  write: false, bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
});
function visit({ still = false, preloading = false } = {}) {
  let now = 0, host;
  const actions = [], timers = new Map(), location = new URL('https://fixture.local/');
  const world = {
    stop: 'pad', scene: preloading ? 'space' : 'pad', shown: { pad: !preloading }, still, auto: false,
    hold() {}, go(to) { actions.push(to.stop); }, ride() { actions.push('ride'); },
  };
  const env = {
    module: {}, queueMicrotask, location, world, isLite: false, onMount() {}, history: { pushState() {} },
    gameStore: { launch() { actions.push('mission'); } }, careerStore: { load() {}, mark() { actions.push('mark'); } },
    document: Object.assign(new EventTarget(), { documentElement: { dataset: {} }, getElementById() {} }),
    performance: { now: () => now }, Date: { now: () => now },
    setTimeout(fn, ms) { timers.set(fn, now + ms); return fn; }, clearTimeout(fn) { timers.delete(fn); },
    requestAnimationFrame(fn) { return env.setTimeout(fn, 16); }, cancelAnimationFrame(fn) { timers.delete(fn); },
  };
  env.window = env;
  runInNewContext(bundle.outputFiles[0].text, env);
  const { uiStore, worldStore, mount, flushSync } = env.module.exports;
  const stop = mount(api => { host = api; });
  const pad = worldStore.pad;
  let frame, previous;
  function draw() {
    flushSync();
    if (uiStore.starship && host.key !== previous) {
      previous = host.key;
      const site = { pause(value) { this.paused = value; }, lift() { this.lifted = true; } };
      frame = { style: {}, contentWindow: { postMessage() {}, __starship: site } };
      host.bind(frame);
      flushSync();
    }
    return frame.contentWindow;
  }
  draw();
  return {
    host, pad, actions, stop, timers, draw, uiStore, worldStore,
    get door() { return env.document.documentElement.dataset.door; },
    async open(at) { await pad.open(at); return draw(); },
    command() {
      worldStore.stop = 'earth';
      worldStore.scene = 'space';
      worldStore.shown.pad = false;
      pad.off();
      draw();
      assert(host.hidden, 'pad parked behind Earth');
      uiStore.starship = 'launch';
      const launch = draw();
      // A newly loaded document starts running even in a reused iframe.
      launch.__starship.paused = false;
      return launch;
    },
    send(data, source = frame.contentWindow, origin = location.origin) {
      host.onMessage({ source, origin, data: { src: 'starship', ...data } });
      draw();
    },
    advance(ms) {
      now += ms;
      for (const [fn, at] of timers) if (at <= now) { timers.delete(fn); fn(); draw(); }
    },
  };
}

const missed = [];
for (const state of ['loading', 'ready', 'failed']) {
  const p = visit();
  await p.open('free');
  if (state === 'ready') { p.host.loaded(); p.draw(); }
  if (state === 'failed') p.advance(45_000);
  const door = p.door;
  // Before Earth is ready, Back and Forward can reverse on the same frame.
  p.worldStore.stop = 'earth';
  await p.pad.up();
  p.worldStore.stop = 'pad';
  await p.pad.down();
  await p.open('free');
  if (p.door !== door) missed.push('launch controls over ' + state + ' Evolution');
  p.stop();
}
{
  const p = visit();
  await p.open();
  p.worldStore.stop = 'moon';
  await p.pad.up();
  if (p.door !== 'still') missed.push('Starship status while waiting for the Moon');
  p.send({ phase: 'fail' });
  if (p.door !== 'still') missed.push('late frame failure reopened the launch pad');
  p.stop();
}
{
  const p = visit();
  await p.open('free');
  if (p.door !== 'go') missed.push('silent Evolution load');
  p.advance(45_000);
  assert.equal(p.door, 'still', 'only the failure and retry belong over the pad');
  p.host.retryFrame();
  p.draw();
  if (p.door !== 'go') missed.push('silent Evolution retry');
  p.host.loaded();
  p.draw();
  assert.equal(p.door, undefined, 'the live Evolution view clears the loading status');
  p.stop();
}
for (const stop of ['pad', 'roman', 'moon', 'deep']) {
  for (const finish of ['done', 'timeout']) {
    const p = visit();
    p.send({ phase: 'pad' });
    const launch = p.command();
    // Back changes the destination before the flight to it starts.
    p.worldStore.stop = stop;
    p.draw();
    if (p.uiStore.starship === 'launch') missed.push('launch over ' + stop);
    if (finish === 'done') p.send({ phase: 'done' }, launch);
    else p.advance(45_000);
    if (p.actions.length) missed.push('mission after Back to ' + stop + ' via ' + finish);
    p.stop();
  }
}
{
  const p = visit();
  p.send({ phase: 'pad' });
  const old = p.command();
  p.worldStore.stop = 'roman';
  p.draw();
  // Forward and Launch again before the old frame's outro finishes.
  p.worldStore.stop = 'earth';
  p.uiStore.starship = 'launch';
  const current = p.draw();
  p.send({ phase: 'done' }, old);
  assert.deepEqual(p.actions, [], 'the previous launch cannot finish the next one');
  p.send({ phase: 'done' }, current);
  assert.deepEqual(p.actions, ['mark', 'mission']);
  p.stop();
}
for (const via of [undefined, 'catch']) {
  const p = visit();
  for (let i = 0; i < 4; i++) {
    const old = await p.open('free');
    p.send({ inside: true });
    assert(p.host.covered);
    await p.open(via);
    const current = await p.open('free');
    if (p.host.covered) missed.push('missing Back on return via ' + (via || 'pad'));
    if (old === current) missed.push('reused browsing context');
    p.send({ escape: true }, old);
    p.send({ escape: true }, current, 'https://other.local');
    assert.deepEqual(p.actions, []);
  }
  p.send({ escape: true });
  if (p.actions.join() !== 'pad') missed.push('Escape from Starship');
  p.stop();
}
for (const action of ['Escape', 'frame Escape', 'done', 'timeout']) {
  const p = visit({ preloading: action === 'done' });
  p.send({ phase: 'pad' });
  const launch = p.command();
  p.advance(16);
  p.advance(16);
  if (launch.__starship.paused) missed.push('old frame paused a new launch');
  if (p.host.hidden || [...p.timers.values()].includes(120_000)) missed.push('parked launch ' + action);
  let stopped = false;
  if (action === 'Escape') {
    p.host.onKey({ key: action, stopImmediatePropagation() { stopped = true; } });
    if (!stopped) missed.push('Escape reached Command below');
  } else if (action === 'frame Escape') p.send({ escape: true });
  else if (action === 'done') p.send({ phase: 'done' });
  else p.advance(45_000);
  p.send({ phase: 'done' });
  if (p.actions.join() !== (action === 'done' ? 'mark,mission' : 'mission')) missed.push('mission via ' + action);
  p.stop();
}
for (const phase of ['warming', 'count', 'staging']) {
  const p = visit();
  const old = await p.open();
  p.host.choose('launch');
  p.send({ phase });
  const current = await p.open('catch');
  p.send({ phase: 'pad' });
  p.send({ phase: 'done' }, old);
  p.advance(12_000);
  if (!p.host.active || p.actions.length || current === old) missed.push('Catch during ' + phase);
  p.stop();
}
{
  const p = visit();
  p.send({ escape: true });
  assert.deepEqual(p.actions, [], 'the idle pad cannot skip to orbit');
  p.host.choose('launch');
  p.send({ phase: 'count' });
  p.send({ escape: true });
  p.send({ phase: 'done' });
  if (p.actions.join() !== 'ride') missed.push('Escape from the countdown');
  p.stop();
}
for (const still of [false, true]) {
  const p = visit({ still });
  const site = (await p.open('catch')).__starship;
  p.send({ phase: 'pad' });
  site.pause(true); // catchBegin hands the renderer to Catch.
  for (const move of [p.pad.up, p.pad.down]) {
    const done = move();
    for (let i = 0; i < 6; i++) p.advance(500);
    await done;
  }
  if (!site.paused || site.lifted) missed.push('two cameras after reversing, reduced motion ' + still);
  for (let i = 0; i < 3; i++) {
    const old = p.draw();
    p.send({ phase: 'fail' });
    assert(!p.host.active);
    p.host.retryFrame();
    p.draw();
    p.send({ phase: 'fail' }, old);
    p.send({ phase: 'pad' });
    assert(p.host.active && !p.actions.length, 'only the latest pad may resume Catch');
  }
  p.stop();
}
assert.deepEqual(missed, [], 'the new destination owns the frame and its exits');
console.log('Passed Starship return, parked pad, Command launch and interrupted Catch entries.');
