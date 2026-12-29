// Drive the page's own listeners on both sides of the Starship mount.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { loadDeadline } from '../../src/voyage/deadline';

const html = readFileSync('index.html', 'utf8');
const inline = html.match(/<\/nav>\s*<script>([\s\S]*?)<\/script>/)![1];
const component = readFileSync('src/ui/StarshipFilm.svelte', 'utf8')
  .split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
const { code } = transformSync(component, { loader: 'ts' });

function pad(still = false) {
  const trips: string[] = [];
  const leave = (spot?: { stop: string }) => {
    if (spot) { trips.push(spot.stop); dataset.at = spot.stop; worldStore.scene = 'space'; }
  };
  const worldStore = {
    stop: 'pad', shown: { pad: true }, scene: 'pad', start: { stop: 'pad' }, auto: !still, still, going: false, go: leave, begin: leave,
    ride() { trips.push('tour'); }, async orbit() { trips.push('orbit'); },
  };
  const dataset = { at: 'pad', door: 'open' };
  const strip = new EventTarget(), summary = Object.assign(new EventTarget(), { focus() {} });
  const credits = Object.assign(new EventTarget(), { open: false, querySelector: () => summary });
  const label = { textContent: 'Launch' };
  let hovered = '';
  const body = new EventTarget(), front = Object.assign(new EventTarget(), {
    style: {}, querySelector: (q: string) => q === 'details' ? credits : q === 'summary' ? summary : null,
  });
  const document = Object.assign(new EventTarget(), {
    body, documentElement: { dataset, hasAttribute: (attr: string) => attr === 'data-going' && worldStore.going },
    querySelector: (q: string) => q === '#front-door details' || (credits.open && q.includes('details[open]')) ? credits
      : hovered && q.includes(hovered + ':hover') ? strip : null,
    getElementById: (id: string) => id === 'front-door' ? front : id === 'strip' ? strip : id === 'door-label' ? label : null,
  });
  const door = { pick: null as string | null, on: null as null | ((way: string) => void) };
  const timers = new Map<number, () => void>();
  const defer = (fn: () => void) => { timers.set(1, fn); return 1; };
  let tick: (() => void) | undefined;
  const context = {
    document, AbortController, history: { pushState() {} }, innerHeight: 844, window: { __door: door, setTimeout: defer },
    addEventListener: body.addEventListener.bind(body), setTimeout: defer, clearTimeout: (id: number) => timers.delete(id),
    uiStore: { starship: 'pad', wakeRenderer() {}, releaseTracker() {} }, worldStore, careerStore: { load() {} },
    gameStore: { inFlight: false }, earthAddress: () => '/earth',
    afterVisible(_: unknown, ms: number, fn: () => void) {
      if (ms === 1000) tick = fn;
      return () => { if (tick === fn) tick = undefined; };
    },
    $state: (v: unknown) => v, $derived: (v: unknown) => v, $effect() {}, onMount(fn: () => void) { fn(); },
  };
  runInNewContext(inline, context);
  const send = (type: string, data: object = {}) => {
    const event = new Event(type, { cancelable: true });
    for (const [key, value] of Object.entries(data)) Object.defineProperty(event, key, { value });
    (type === 'keydown' || type === 'blur' ? body : front).dispatchEvent(event);
    return event.defaultPrevented;
  };
  return {
    trips, send, credits, worldStore, dataset, door, label,
    hover(target: string, on: boolean) {
      hovered = on ? target : '';
      (target === '#strip' ? strip : summary).dispatchEvent(new Event(on ? 'pointerenter' : 'pointerleave'));
    },
    seconds(n: number) { while (n-- > 0 && tick) { const fn = tick; tick = undefined; fn(); } },
    mount: (fetchChunk?: (path: string) => Promise<unknown>) => runInNewContext(
      code.replaceAll('import(', 'fetchChunk(') + `
      ({ onKey, onPad, leave, loadGame, open: worldStore.pad.open, get game() { return CatchGame; }, get failed() { return gameFailed; } })`,
      Object.assign(context, { loadDeadline, fetchChunk, isLite: true }),
    ),
    flush: () => timers.forEach(fn => fn()),
    wheel: (deltaY: number, timeStamp = 0, deltaMode = 0) => send('wheel', { deltaX: 0, deltaY, deltaMode, timeStamp }),
    touch: (type: string, ...ys: number[]) => send('touch' + type, { touches: ys.map(clientY => ({ clientX: 10, clientY })) }),
    home: () => { dataset.at = worldStore.scene = 'pad'; },
  };
}

for (const cold of [true, false]) {
  for (const gesture of ['wheel', 'line', 'page', 'trackpad', 'swipe', 'pinch', 'ArrowUp', 'PageDown']) {
    const p = pad();
    if (!cold) p.mount();
    if (gesture === 'wheel') p.wheel(100);
    else if (gesture === 'line') p.wheel(3, 0, 1);
    else if (gesture === 'page') p.wheel(1, 0, 2);
    else if (gesture === 'trackpad') { p.wheel(40); p.wheel(30, 15); p.wheel(24, 30); }
    else if (gesture === 'swipe') { p.touch('start', 200); p.touch('move', 110); }
    else if (gesture === 'pinch') { p.touch('start', 100, 300); p.touch('move', 125, 275); }
    else assert(p.send('keydown', { key: gesture }));
    if (cold) p.mount();
    assert.deepEqual(p.trips, ['earth'], gesture + (cold ? ' before mount' : ' before first frame'));
    if (!cold) assert(!p.worldStore.auto, 'an explicit departure cancels the countdown');
  }
}

const p = pad();
p.wheel(55);
p.mount();
p.wheel(40, 16);
assert.deepEqual(p.trips, ['earth'], 'one gesture across mount');
p.home();
p.wheel(65, 100);
p.wheel(32, 1800);
p.wheel(40, 1805);
p.wheel(-20, 1810);
p.wheel(60, 1820);
p.send('blur');
p.wheel(40, 1840);
assert.deepEqual(p.trips, ['earth'], 'a long gap, reversal or blur discards partial scroll');
p.touch('start', 400, 100);
p.touch('end', 100);
p.touch('move', 90);
p.touch('start', 400);
p.touch('cancel');
p.touch('move', 100);
p.send('wheel', { deltaY: 200, ctrlKey: true });
p.send('wheel', { deltaX: 300, deltaY: 100 });
for (const mod of ['altKey', 'metaKey', 'isComposing', 'repeat']) assert(!p.send('keydown', { key: 'PageDown', [mod]: true }));
assert(!p.send('keydown', { key: 'ArrowUp', target: {} }), 'focused controls keep their own keys');
p.credits.open = true;
p.wheel(120);
p.touch('start', 300);
p.touch('move', 120);
assert(!p.send('keydown', { key: 'ArrowUp' }));
assert.deepEqual(p.trips, ['earth'], 'stale, cancelled or unrelated gestures never leave the pad');
p.credits.open = false;
p.worldStore.going = true;
p.wheel(120);
p.worldStore.going = false;
p.dataset.door = 'go';
p.wheel(120);
assert.deepEqual(p.trips, ['earth'], 'a landing or launch in progress keeps its destination');
p.dataset.door = 'back';
p.wheel(120);
assert.deepEqual(p.trips, ['earth', 'earth'], 'the live pad still responds on return');
console.log('ok   wheel, trackpad, swipe, pinch and keyboard across a cold launch pad');

// Reading another destination must not start a flight from under the pointer.
const lost: string[] = [];
for (const phase of ['pad', 'fail']) {
  for (const target of ['#strip', '#front-door summary', 'Escape', 'untouched']) {
    const p = pad(), controls = p.mount();
    controls.onPad(phase);
    p.seconds(2);
    assert.equal(p.label.textContent, 'Launch in 1');
    if (target === 'Escape') controls.onKey({ key: 'Escape', stopImmediatePropagation() {} });
    else if (target !== 'untouched') p.hover(target, true);
    p.seconds(5);
    if (target !== 'untouched') {
      if (p.dataset.door === 'go' || p.trips.length) {
        lost.push(phase + ' ' + target);
        continue;
      }
      assert.equal(p.label.textContent, 'Launch');
      if (target === 'Escape') { assert(!p.worldStore.auto); continue; }
      p.hover(target, false);
      assert.equal(p.label.textContent, 'Launch in 3');
      p.seconds(3);
    }
    assert.equal(p.worldStore.auto, false);
    assert(phase === 'pad' ? p.dataset.door === 'go' : p.trips[0] === 'tour');
  }
}
assert.deepEqual(lost, [], 'automatic launches during another choice');
for (const mounted of [true, false]) {
  const p = pad();
  if (mounted) p.mount();
  p.credits.open = true;
  assert(p.send('keydown', { key: 'Escape' }));
  assert(!p.credits.open && !p.trips.length);
}
console.log('ok   pad countdown, destination labels, Escape and credits');

// A launch can be skipped before the planets are ready. Until the view
// changes, its remaining control must still provide a way back.
for (const still of [false, true]) {
  const p = pad(still), controls = p.mount();
  const escape = (repeat = false) => controls.onKey({ key: 'Escape', repeat, stopImmediatePropagation() {} });
  p.door.on!('launch');
  if (!still) escape();
  escape(true);
  assert.deepEqual(p.trips, [still ? 'orbit' : 'tour'], 'holding Escape cannot cancel the handoff');
  if (still) controls.leave();
  else escape();
  assert.equal(p.trips[1], 'pad', 'return while the renderer is still loading');
}
for (const mounted of [false, true]) {
  const p = pad();
  p.door.pick = 'launch';
  p.dataset.door = 'go';
  if (mounted) p.mount().onKey({ key: 'Escape', stopImmediatePropagation() {} });
  else {
    assert(p.send('keydown', { key: 'Escape' }));
    assert.equal(p.dataset.door, 'open');
    p.mount();
  }
  p.flush();
  assert(!p.worldStore.auto && p.trips[0] === 'pad', 'an early cancellation cannot relaunch');
}
console.log('ok   Escape and return before mount, during launch and before the handoff');

// Flush the game's effect at the same boundaries as a real pad change.
mock.timers.enable({ apis: ['setTimeout'] });
try {
  for (const action of ['leave', 'timeout', 'offline', 'play']) {
    const p = pad(true), module = Promise.withResolvers<object>();
    let requests = 0;
    const controls = p.mount(path => {
      assert.equal(path, './CatchGame.svelte');
      requests++;
      return module.promise;
    });
    controls.loadGame();
    assert.equal(requests, 0, 'a pad visit needs no game');
    await controls.open('catch');
    const stop = controls.loadGame();
    assert.equal(requests, 1, 'start before the frame is ready');
    if (action === 'leave') {
      controls.onKey({ key: 'Escape', stopImmediatePropagation() {} });
      assert.deepEqual(p.trips, ['pad']);
      stop();
      await controls.open();
    }
    if (action === 'timeout') mock.timers.tick(15_000);
    if (action === 'offline') module.reject(Error('offline'));
    else module.resolve({ default: true });
    await turn();
    assert.equal(controls.failed, action === 'timeout' || action === 'offline');
    assert.equal(!!controls.game, action === 'play', 'ignore a late game on ' + action);
    if (action === 'leave') {
      await controls.open('catch');
      controls.loadGame();
      await turn();
      assert(controls.game && requests === 1, 'reuse the download on return');
    }
    stop();
  }
} finally {
  mock.timers.reset();
}
console.log('ok   deferred Catch, Escape, return, timeout and offline recovery');
