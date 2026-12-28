/** Drive the picture's own gestures and camera without a browser or GPU. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import * as THREE from 'three';
import { Voyage } from '../../src/voyage/engine';
import { HeldControls, Keys, gamepadReader } from '../../src/voyage/hands';

const viewer = readFileSync('src/ui/VoyageView.svelte', 'utf8');
const code = transformSync(
  viewer.slice(viewer.indexOf('let hurryOnArrival'), viewer.indexOf('function show(')) +
  viewer.slice(viewer.indexOf('const input = new HeldControls()'), viewer.indexOf('function releaseControls(')) + `
  ({ beginTap, guardClick, down, move, up, releasePointers, wheel, input, beginVisit, to, onKey,
     frame() { hands(engine, 1 / 60); } })
`, { loader: 'ts', target: 'es2022' }).code;
const captures = new Set<number>();
const surface = {
  classList: { contains: (name: string) => name === 'hands' },
  setPointerCapture(id: number) { captures.add(id); },
  hasPointerCapture(id: number) { return captures.has(id); },
  releasePointerCapture(id: number) { captures.delete(id); },
};
let picks = 0, exits = 0, hurried = 0, timeStamp = 0;
const sky: Voyage = Object.create(Voyage.prototype);
Object.assign(sky, {
  stage: 'explore', chosen: { id: 'variable', kind: 'beat' }, onArrive() {},
  want: { az: 0, el: 0, d: 1 }, now: { d: 1 }, spin: { az: 0, el: 0 },
  anchor: new THREE.Vector3(), pan: new THREE.Vector3(), cam: new THREE.PerspectiveCamera(),
  h: 844, data: { aspect: 1.5 }, pick() { picks++; return null; },
});
const context = {
  HeldControls, Keys, gamepadReader, navigator: {}, engine: sky as Voyage | null, stage: 'explore',
  touch: true, open: true, sheet: false, quiet: false, stick: null, links: { manual: '' },
  worldStore: { scene: 'place', going: false, galleryGoal: null as null | { at: string; people: boolean } },
  mode: 'lmc', people: true, failed: null, sent: null as string | null, onto: false, auto: false,
  uiStore: {}, finishPassage() {}, HTMLButtonElement: class {}, HTMLAnchorElement: class {},
  stir() { context.quiet = false; }, tried() {}, leave() { exits++; },
};
const page = runInNewContext(code, context);
function send(type: string, pointerId: number, clientX: number) {
  const event = { type, pointerId, clientX, clientY: 185, button: 0, timeStamp: timeStamp += 8,
    pointerType: 'touch', target: surface, currentTarget: surface };
  if (type === 'pointerdown') { page.beginTap(event); page.down(event); }
  else if (type === 'pointermove') page.move(event);
  else { captures.delete(pointerId); page.up(event); }
}
function pair() { send('pointerdown', 1, 100); send('pointerdown', 2, 200); }

pair();
send('pointermove', 2, 203);
page.frame();
assert.equal(sky.view.on, 'variable', 'small touch jitter must not dismiss the discovery');
send('pointermove', 1, 50);
send('pointermove', 2, 250);
page.frame();
assert.equal(sky.view.d, 0.5);
assert.equal(sky.view.on, 'variable', 'a centered pinch keeps the star, caption and light curve');
send('pointerup', 1, 50);
send('lostpointercapture', 1, 50);
send('pointermove', 2, 252);
assert.equal(sky.view.az, 0, 'lifting one finger must not turn the view');
send('pointermove', 2, 281);
assert(sky.view.az < 0, 'a deliberate drag with the remaining finger still turns');
send('pointerup', 2, 281);
assert.equal(picks, 0);

pair();
send('pointermove', 1, 120);
send('pointermove', 2, 220);
send('pointerup', 2, 220); // both move and release between draws
send('pointerup', 1, 120);
assert.equal(sky.view.on, null);
assert(sky.view.at[0] < 0, 'moving both fingers together pans');
assert.equal(sky.view.d, 0.5, 'a two-finger pan keeps the same scale');
assert.equal(sky['spin'].az, 0, 'a pan must not inherit spin from a previous orbit');
console.log('ok   pinch keeps the chosen discovery, pan moves away and one finger can continue');

for (const end of ['pointercancel', 'lostpointercapture', 'resize', 'about']) {
  pair();
  const view = sky.view;
  send('pointermove', 2, 260);
  if (end === 'resize') page.releasePointers();
  else if (end === 'about') {
    context.sheet = true;
    send('pointerup', 1, 100);
    context.sheet = false;
  } else send(end, 1, 100);
  assert.equal(captures.size, 0, end + ' releases all contacts');
  send('pointermove', 2, 290);
  send('pointerup', 2, 290);
  page.frame();
  assert.deepEqual(sky.view, view);
}
send('pointerdown', 1, 100);
send('pointerup', 1, 150);
assert.equal(picks, 0, 'a fast drag with no move event is not a tap');
context.quiet = true;
send('pointerdown', 1, 100);
send('pointerup', 1, 100);
assert.equal(picks, 0, 'the first tap only wakes the labels');
let prevented = 0;
const click = (detail: number) => page.guardClick({ detail, preventDefault() { prevented++; }, stopPropagation() {} });
click(1);
click(0);
assert.equal(prevented, 1, 'guard a wake click but allow keyboard activation');
send('pointerdown', 1, 100);
send('pointerup', 1, 102);
assert.equal(picks, 1, 'a fresh tap still picks');
console.log('ok   rotation, cancelled pinches, fast drags and waking the labels');

sky.zoom(20);
pair();
send('pointermove', 2, 180);
page.frame();
send('pointercancel', 1, 100);
const wheel = (deltaY: number) => page.wheel({ preventDefault() {}, deltaY });
wheel(120);
assert.equal(exits, 0, 'a wheel notch cannot complete a cancelled pinch');
for (let i = 0; i < 3; i++) {
  pair();
  send('pointermove', 2, 180);
  send('pointerup', 2, 180);
  send('pointerup', 1, 100);
}
assert.equal(exits, 0, 'separate short pinches must not add up to an exit');
pair();
send('pointermove', 2, 160);
page.frame();
send('pointerup', 2, 160);
send('pointerup', 1, 100);
assert.equal(exits, 1, 'a deliberate pull at the limit still returns to the gallery');
context.engine = null;
context.open = false;
context.stage = 'loading';
const arrival = { stage: 'picture', goOn() {}, hurry() { hurried++; } };
send('pointerdown', 1, 100);
assert.equal(hurried, 0);
assert.equal(captures.size, 0);
page.beginVisit(arrival);
page.beginVisit(arrival);
assert.equal(hurried, 1, 'one early tap speeds up only the first entrance');
context.engine = sky;
const before = sky.view;
wheel(-150);
context.stage = 'explore';
context.open = true;
send('pointerup', 1, 100);
click(1);
assert.deepEqual(sky.view, before, 'a wheel turn while loading leaves no motion behind');
assert.equal(picks, 1, 'a loading tap cannot pick a star after arrival');
assert.equal(prevented, 2, 'a loading tap cannot activate a newly revealed control');
console.log('ok   deliberate pull to leave and input before the camera loads');

context.open = false;
context.stage = 'loading';
context.engine = null;
context.worldStore.going = true;
context.worldStore.galleryGoal = { at: 'lmc', people: true };
const key = (key: string, code: string, target = {}) => page.onKey({
  key, code, target, type: 'keydown', preventDefault() {}, stopImmediatePropagation() {},
});
key('Enter', 'Enter', new context.HTMLButtonElement());
key('ArrowUp', 'ArrowUp');
assert.equal(page.input.keys.size, 0);
page.beginVisit(arrival);
assert.equal(hurried, 1, 'native controls and steering do not skip the entrance');
key(' ', 'Space');
key('Enter', 'Enter');
page.beginVisit(arrival);
assert.equal(hurried, 2, 'early keys coalesce before the discovery catalog loads');
key('Escape', 'Escape');
assert.equal(exits, 2, 'Back out works while switching pictures');
key('Enter', 'Enter');
page.to('orion');
page.beginVisit(arrival);
assert.equal(hurried, 2, 'no carry-over to a new picture');
context.worldStore.galleryGoal = { at: 'lmc', people: false };
key('Escape', 'Escape');
key('Enter', 'Enter');
context.worldStore.going = false;
page.beginVisit(arrival);
assert.equal(exits, 2, 'the departing picture cannot cancel another route');
assert.equal(hurried, 2);
key('Enter', 'Enter');
context.sent = 'challenge';
page.beginVisit(arrival);
assert.equal(hurried, 2, 'the race still waits for an explicit start');
console.log('ok   pending gallery changes, catalog loading and challenge links');

// The booster uses the same input owners. Its steering thumb must stay
// independent of both the Burn disc and the optional controller.
{
  const source = readFileSync('src/ui/CatchGame.svelte', 'utf8')
    .split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
  const { code } = transformSync(source + `
    stage = 'fly';
    ({ down, move, up, burn, releasePointers, release, visibility, onKey, frame() { return hands(1 / 60); } })
  `, { loader: 'ts', define: { 'import.meta.env.DEV': 'false' } });
  let reads = 0, focused = true;
  const env = {
    HeldControls, gamepadReader, innerWidth: 390, innerHeight: 844, ShareFeedback: class { manual = ''; },
    $props: () => ({}), $state: (v: unknown) => v, $derived: (v: unknown) => v, $effect() {}, onMount() {},
    HTMLButtonElement: class {}, matchMedia: (q: string) => ({ matches: q.includes('coarse') }),
    document: { hidden: false, hasFocus: () => focused },
    navigator: { getGamepads() { reads++; throw Error('denied'); } },
  };
  const game = runInNewContext(code, env);
  const contact = (pointerId: number, clientX = 40) => ({
    pointerId, clientX, clientY: 120, pointerType: 'touch', button: 0, currentTarget: surface,
  });
  const end = (id: number, type: string) => {
    captures.delete(id);
    game.up({ ...contact(id), type });
  };
  const key = (code: string, type = 'keydown', repeat = false) => game.onKey({
    type, code, key: code, repeat, preventDefault() {}, stopImmediatePropagation() {},
  });
  const neutral = { x: 0, y: 0, burn: false };
  game.down(contact(1));
  game.move(contact(1, 90));
  assert(game.frame().x > 0.8 && !game.frame().burn);
  assert.equal(reads, 1, 'a blocked gamepad cannot freeze Catch or throw on every frame');
  game.burn(contact(2));
  game.burn(contact(3));
  end(2, 'pointercancel');
  assert(game.frame().burn, 'the other Burn contact still owns the engines');
  end(3, 'lostpointercapture');
  assert(!game.frame().burn && game.frame().x > 0, 'steering survives a lost Burn contact');
  game.burn(contact(4));
  key('ArrowUp');
  env.innerWidth = 844; env.innerHeight = 390;
  game.releasePointers();
  game.move(contact(1, 300));
  assert.equal(captures.size, 0);
  assert.deepEqual({ ...game.frame() }, { ...neutral, y: 1 }, 'rotation drops both contacts and keeps the keyboard');
  key('ArrowUp', 'keyup');
  for (const reason of ['blur', 'hide']) {
    key('Space');
    game.down(contact(5));
    game.move(contact(5, 180));
    assert(game.frame().burn && game.frame().x > 0);
    if (reason === 'blur') game.release();
    else {
      env.document.hidden = true;
      game.visibility();
      env.document.hidden = false;
      game.visibility();
    }
    key('Space', 'keydown', true);
    assert.equal(captures.size, 0);
    assert.deepEqual({ ...game.frame() }, neutral, reason + ' requires a fresh press');
    key('Space', 'keyup');
  }
  const mouse = { ...contact(6, 800), pointerType: 'mouse', buttons: 1 };
  game.down(mouse);
  game.move(mouse);
  assert(game.frame().burn && game.frame().x > 0);
  game.release();
  game.move(mouse);
  assert.deepEqual({ ...game.frame() }, neutral, 'late mouse drags cannot steer or burn');
  const hybrid = runInNewContext(code, { ...env, matchMedia: () => ({ matches: false }) });
  hybrid.down({ ...contact(7), currentTarget: { setPointerCapture() { throw Error('contact ended'); } } });
  hybrid.down(contact(8));
  hybrid.move(contact(8, 100));
  assert(hybrid.frame().x > 0 && !hybrid.frame().burn, 'a steering touch on a hybrid laptop does not ignite the engines');
  hybrid.down(contact(9));
  assert(hybrid.frame().burn, 'a second contact can burn without a disc');
  hybrid.release();
  assert.equal(captures.size, 0);
  const controller = runInNewContext(code, {
    ...env, navigator: { getGamepads: () => [{ connected: true, axes: [1, 0], buttons: [{ pressed: true }] }] },
  });
  assert(controller.frame().burn && controller.frame().x === 1);
  focused = false;
  assert.deepEqual({ ...controller.frame() }, neutral, 'a controller cannot steer an unfocused Catch flight');
}
console.log('ok   Catch rotation, lost contacts, paused controls and optional gamepads');
