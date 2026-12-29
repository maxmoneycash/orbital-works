/** tsx scripts/world/earth-input-check.ts. Drive the canvas event listeners
 * with a manual clock. No WebGL context, browser or network. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build, transformSync } from 'esbuild';
import { getMapCoordinates } from '../../src/astro/coordinates';
import { epochToGmst } from '../../src/astro/epoch';
import { calculateMoonPosition } from '../../src/astro/moon';
import { DRAW_SCALE } from '../../src/constants';
import { TargetLock, ViewMode } from '../../src/types';
import { getMinZoom } from '../../src/bodies';
import { ui } from './ui-fixture';

const world = { stop: 'earth', riding: false };
const game = { windowOpen: false };
const actions: string[] = [];
const record = (name: string) => () => actions.push(name);
const time = { togglePause: record('pause'), stepForward: record('faster'), stepBackward: record('slower'), resetSpeed: record('reset') };
Object.assign(globalThis, { keyboard: { uiStore: ui, gameStore: game, worldStore: world, timeStore: time } });

const { outputFiles } = await build({
  entryPoints: ['src/interaction/input-handler.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false,
  plugins: [{ name: 'keyboard-stores', setup(b) {
    b.onLoad({ filter: /\/stores\/.*\.svelte\.ts$/ }, () => ({
      contents: 'export const {timeStore, uiStore, gameStore, worldStore} = globalThis.keyboard;',
    }));
  } }],
});
const { InputHandler } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
let ms = 100;
Object.defineProperty(globalThis, 'performance', { value: { now: () => ms } });
const view = Object.assign(new EventTarget(), { innerWidth: 390, innerHeight: 844 });
const page = Object.assign(new EventTarget(), { hidden: false });
Object.assign(globalThis, { window: view, document: page });
const captures = new Set<number>();
const canvas = Object.assign(new EventTarget(), {
  setPointerCapture(id: number) { captures.add(id); },
  hasPointerCapture(id: number) { return captures.has(id); },
  releasePointerCapture(id: number) { captures.delete(id); },
});
const picks: number[][] = [];
let marker = false, orbit = false;
let mode = ViewMode.VIEW_3D;
let activeLock = TargetLock.SAT;
let focus: number[] = [];
const camera = {
  resetView: record('reset camera'),
  applyZoom2d: record('wheel zoom'),
  orbitWithVelocity: record('rotate'), pan3dWithVelocity: record('pan'),
  pan2d: record('mouse pan'), pan2dWithVelocity: record('map pan'), pinchSkyZoom: record('sky zoom'),
  pinchZoom2d(_scale: number, ...anchor: number[]) { focus = anchor; actions.push('map zoom'); },
  pinchZoom3d: record('pinch'), startInertia: record('coast'), stopInertia: record('stop'),
  updateCamera2dProjection() {},
};
const app = readFileSync('src/app.ts', 'utf8');

// Clearing all satellites must release an ISS lock just like removing
// the station alone. A later catalogue refresh must have no lock to revive.
{
  const methods = app.slice(app.indexOf('private deselectSat('), app.indexOf('private activeLock =')) +
    app.slice(app.indexOf('private exitSatLock()'), app.indexOf('// Orbit scrub state'));
  const code = transformSync('class Selection {' + methods + '} Selection', { loader: 'ts' }).code;
  const Selection = runInNewContext(code, {
    TargetLock, getMinZoom, worldStore: { still: false }, epochToGmst, DEG2RAD: Math.PI / 180, timeStore: { epoch: 26355 },
    uiStore: { hiddenSelectedSats: new Set() }, feedbackStore: { fire() {} }, FeedbackEvent: {},
  });
  const iss = { name: 'ISS', noradId: 25544 };
  for (const action of ['deselectSat', 'clearSelection']) {
    const selection = Object.assign(new Selection(), {
      selectedSats: new Set([iss]), selectedSatsVersion: 0, activeLock: TargetLock.SAT, lockedSat: iss,
      forecasts: { selectionChanged() {} },
      cfg: { earthRotationOffset: 12 }, orreryCtrl: { isOrreryMode: false },
      camera: { angleX: 1, setAngleX(x: number) { this.angleX = x; },
        targetDistance: 0.5, setTargetDistance(d: number) { this.targetDistance = d; } },
    });
    selection[action](iss);
    assert.equal(selection.selectedSats.size, 0);
    assert.equal(selection.lockedSat, null, action);
    assert.equal(selection.activeLock, TargetLock.EARTH, action);
    assert.equal(selection.camera.targetDistance, getMinZoom(TargetLock.EARTH), 'exit a close-up outside Earth');
    assert(Math.abs(selection.camera.angleX + (epochToGmst(26355) + 12) * Math.PI / 180 - 1) < 1e-8,
      'keep the same camera angle when Earth rotation resumes');
  }
}

// M retains a double-clicked Moon lock. Follow the clock on both cameras
// without asking for surface detail while the map is up.
const lock = app.slice(app.indexOf('// Target lock'), app.indexOf('if (this.trip) this.advance'));
const detailCalls: boolean[] = [];
const moonScene = {
  drawPos: calculateMoonPosition(26355).clone().divideScalar(DRAW_SCALE),
  update(epoch: number) { this.drawPos.copy(calculateMoonPosition(epoch)).divideScalar(DRAW_SCALE); },
  loadDetail(retry: boolean) { detailCalls.push(retry); },
};
for (const epoch of [26355, 26362, 26354]) {
  const gmstDeg = epochToGmst(epoch), cfg = { earthRotationOffset: 12 };
  const position = calculateMoonPosition(epoch).clone().divideScalar(DRAW_SCALE);
  const expected = getMapCoordinates(position, gmstDeg, cfg.earthRotationOffset);
  let mapTarget, globeTarget;
  runInNewContext(lock, {
    TargetLock, ViewMode, viewMode: ViewMode.VIEW_2D, activeLock: TargetLock.MOON, moonScene,
    epoch, gmstDeg, cfg, getMapCoordinates, worldStore: { still: false }, orreryCtrl: { isOrreryMode: false },
    camera: {
      followMapPoint(x: number, y: number) { mapTarget = { x, y }; },
      setTarget3d(pos: typeof position) { globeTarget = pos.clone(); },
    },
  });
  assert.deepEqual(mapTarget, { x: expected.x, y: -expected.y }, 'the map follows the Moon with north up through clock jumps');
  assert.deepEqual(globeTarget, position, 'return to the same Moon in 3D');
}
assert.deepEqual(detailCalls, [], 'the map never starts a detail download');
for (const prevLock of [TargetLock.EARTH, TargetLock.MOON]) {
  runInNewContext(lock, {
    TargetLock, ViewMode, viewMode: ViewMode.VIEW_3D, activeLock: TargetLock.MOON, prevLock,
    moonScene, epoch: 26362, orreryCtrl: { isOrreryMode: false }, camera: { setTarget3d() {} },
  });
}
assert.deepEqual(detailCalls, [true, false], 'only a fresh 3D lock can retry missing detail');

// The app can wait indefinitely for trackerReleased while the shared canvas
// is drawing the planet route or gallery. Rotate before input is attached.
const resize = app.indexOf("window.addEventListener('resize'");
assert(resize > 0 && resize < app.indexOf('worldStore.attach('));
const sizes: number[][] = [];
const target = { setSize(w: number, h: number) { sizes.push([w, h]); } };
const camera3d = { aspect: 0, updateProjectionMatrix() {} };
runInNewContext(app.slice(resize, app.indexOf('\n    });', resize) + 8), {
  window: view, renderer: target, postProcessing: target, camera, camera3d, worldStore: {},
});
for (const [w, h] of [[568, 320], [390, 844]]) {
  Object.assign(view, { innerWidth: w, innerHeight: h });
  view.dispatchEvent(new Event('resize'));
  assert.equal(camera3d.aspect, w / h);
  assert.deepEqual(sizes.splice(0), [[w, h], [w, h]], 'resize the canvas and post-processing before tracker startup');
}
const input = new InputHandler(canvas, camera, {
  onToggleViewMode: record('change view'), onToggleSkyView: record('toggle sky'),
  getViewMode: () => mode, getOrreryMode: () => false, getMinZoom: () => 1,
  getActiveLock: () => activeLock,
  onZoom: (delta: number) => assert(Number.isFinite(delta)),
  onSelect(e: Touch | MouseEvent) { actions.push('select'); picks.push([e.clientX, e.clientY]); },
  onDoubleClick3D: record('lock'), clearTargetLock: record('unlock'),
  onDoubleClick2D: record('map lock'), onDoubleClickSky: record('sky lock'), onSkyClick: record('aim'),
  tryStartObserverDrag: () => marker, tryStartOrbitScrub: () => orbit,
  onObserverDrag: record('move marker'), onOrbitScrub: record('scrub'),
});

// Drive the installed listener. Use actual sheet navigation and window
// flags, with simple DOM stand-ins for key targets and native defaults.
{
  class Control {
    constructor(readonly tag = 'body', readonly isContentEditable = false) {}
    closest(selector: string) { return selector.split(', ').includes(this.tag) ? this : null; }
  }
  class Field extends Control { constructor() { super('input'); } }
  Object.assign(globalThis, { Element: Control, HTMLElement: Control, HTMLInputElement: Field,
    HTMLButtonElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {} });
  const send = (key: string, flags: Partial<KeyboardEvent> = {}, element = new Control()) => {
    const e = Object.assign(new Event('keydown', { cancelable: true }), { key }, flags);
    Object.defineProperty(e, 'target', { value: element });
    view.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const blocked = [
    ['s', { metaKey: true }], ['m', { ctrlKey: true }], ['p', { ctrlKey: true }], ['o', { metaKey: true }],
    ['r', { metaKey: true }], ['d', { altKey: true }], ['f', { ctrlKey: true, shiftKey: true }],
    ['g', { repeat: true }], ['m', { isComposing: true }], ['s', { keyCode: 229 }],
    ['k', { metaKey: true, altKey: true }], [' ', { repeat: true }], ['Home', { metaKey: true }],
  ] as const;
  for (const [key, flags] of blocked) assert.equal(send(key, flags), false, key);
  for (const el of [new Field(), new Control('div', true), new Control('dialog[open]'), new Control('textarea')]) {
    assert(!send('f', { ctrlKey: true }, el));
    assert(!send('m', {}, el));
  }
  for (const tag of ['button', 'summary', 'a']) assert(!send(' ', {}, new Control(tag)));
  for (const stop of ['moon', 'roman', 'deep', 'pad']) {
    world.stop = stop;
    assert(!send('k', { metaKey: true }));
    send('?');
    send('g');
  }
  world.stop = 'earth';
  assert(![game.windowOpen, ui.commandPaletteOpen, ui.infoModalOpen, ui.observerWindowOpen,
    ui.passesWindowOpen, ui.rotatorOpen, ui.dataSourcesOpen, ui.feedbackWindowOpen].some(Boolean));
  assert.deepEqual(actions, []);
  for (const key of ['k', 'f']) {
    assert(send(key, key === 'k' ? { metaKey: true } : { ctrlKey: true }));
    assert.equal(ui.commandPaletteSatMode, key === 'f');
    send('m');
    ui.commandPaletteOpen = false;
  }
  send('m'); send(' '); send('.', { repeat: true }); send('Home');
  assert.deepEqual(actions.splice(0), ['change view', 'pause', 'faster', 'unlock', 'reset camera']);
  ui.isMobile = true;
  for (const [key, sheet] of Object.entries({ d: 'sources', o: 'observer', f: 'feedback', p: 'passes', r: 'rotator', g: 'command' })) {
    send(key);
    assert.equal(ui.activeMobileSheet, sheet);
    send('Escape', { repeat: true });
    assert.equal(ui.activeMobileSheet, sheet);
    assert(send('Escape'));
    assert.equal(ui.activeMobileSheet, null);
  }
  ui.openMobileSheet('selection');
  send('p');
  assert(send('Escape'));
  assert.equal(ui.activeMobileSheet, 'selection');
  ui.closeMobileSheet();
  ui.isMobile = false;
  console.log('Tracker shortcuts respect native control defaults, editing, modifiers, composition, overlays and Back.');
}
function pointer(type: string, pointerId: number, clientX: number) {
  canvas.dispatchEvent(Object.assign(new Event(type), { pointerId, pointerType: 'touch', clientX, clientY: 100 }));
  if (type === 'pointerup' || type === 'pointercancel') captures.delete(pointerId);
}
function tap(x: number) {
  pointer('pointerdown', 1, x);
  pointer('pointerup', 1, x);
}

// The first action is a single tap, including during the first 300ms.
view.dispatchEvent(Object.assign(new Event('mousedown'), { button: 0, clientX: 100, clientY: 100 }));
view.dispatchEvent(Object.assign(new Event('mouseup'), { button: 0 }));
pointer('pointerdown', 1, 100);
pointer('pointermove', 1, 104);
pointer('pointerup', 1, 104);
pointer('click', 1, 104);
assert.deepEqual(actions, ['stop', 'select']);
assert.deepEqual(picks, [[104, 100]], 'exactly one census pick at the released point');
tap(280);
assert.equal(actions.at(-1), 'select', 'independent taps cannot lock a distant target');
actions.length = 0;

// A quick spread. The first small movement must not pan away from a locked
// satellite. Lift the moving finger before the stationary anchor.
pointer('pointerdown', 1, 100);
pointer('pointerdown', 2, 160);
pointer('pointermove', 2, 162);
pointer('pointermove', 2, 190);
pointer('pointerup', 2, 190);
pointer('pointerup', 1, 100);
assert(actions.includes('pinch'));
assert(!actions.includes('select'), 'lifting the anchor after a pinch must not select a satellite');
assert.equal(picks.length, 2, 'the two taps are the only census picks');
assert(!actions.includes('unlock'), 'a pinch must not lose the tracked satellite');

// The sole remaining finger can orbit, even over a marker or selected path.
for (const target of ['observer', 'orbit']) {
  actions.length = 0;
  marker = target === 'observer';
  orbit = target === 'orbit';
  pointer('pointerdown', 1, 100);
  pointer('pointermove', 1, 120);
  assert.equal(input.isDraggingObserver, marker);
  assert.equal(input.isDraggingOrbit, orbit);
  pointer('pointerdown', 2, 160);
  pointer('pointerup', 1, 120);
  pointer('lostpointercapture', 1, 120);
  pointer('pointermove', 2, 180);
  pointer('pointerup', 2, 180);
  assert.deepEqual(actions.slice(-2), ['rotate', 'coast'], target);
}
marker = orbit = false;

pointer('pointerdown', 1, 100);
pointer('pointerdown', 2, 160);
pointer('lostpointercapture', 2, 160);
assert.equal(input.touchCount, 0, 'losing either pointer cancels the whole gesture');
assert.equal(captures.size, 0);

for (const event of ['pointercancel', 'lostpointercapture', 'resize', 'blur', 'visibilitychange', 'pagehide']) {
  tap(100);
  pointer('pointerdown', 3, 100);
  pointer('pointermove', 3, 135);
  actions.length = 0;
  if (event === 'visibilitychange') {
    page.hidden = true;
    page.dispatchEvent(new Event(event));
    page.hidden = false;
  } else if (event === 'pointercancel' || event === 'lostpointercapture') pointer(event, 3, 135);
  else if (event === 'resize') {
    [view.innerWidth, view.innerHeight] = [view.innerHeight, view.innerWidth];
    view.dispatchEvent(new Event(event));
    assert.equal(sizes.splice(0).length, 2, 'the tracker does not install a second canvas resize handler');
  } else view.dispatchEvent(new Event(event));
  assert.equal(captures.size, 0, event);
  pointer('pointermove', 3, 170);
  pointer('pointermove', 3, 180);
  pointer('pointerup', 3, 100);
  assert.equal(input.touchCount, 0, event);
  assert.deepEqual(actions, ['stop'], event);
  tap(100);
  assert.equal(actions.at(-1), 'select', event + ' must break a double tap');
  ms += 500;
}

// Native events may arrive just after pointerdown on a phone. A contact
// held on a panel belongs to that panel throughout the gesture.
function touch(type: string, xs: number[], changed: number[], panel = false) {
  const point = (clientX: number) => ({ clientX, clientY: 100 });
  const targetTouches = xs.map(point);
  canvas.dispatchEvent(Object.assign(new Event(type), {
    targetTouches, touches: panel ? [...targetTouches, point(320)] : targetTouches,
    changedTouches: changed.map(point),
  }));
}
actions.length = 0;
pointer('pointerdown', 1, 100);
touch('touchstart', [100], [100], true);
pointer('pointerup', 1, 100);
touch('touchend', [], [100], true);
assert.equal(input.touchCount, 0);
assert.equal(actions.filter(a => a === 'select').length, 1);
touch('touchstart', [102], [102]);
touch('touchend', [], [102]);
assert.equal(actions.at(-1), 'lock');

actions.length = 0;
touch('touchstart', [80, 160], [80, 160]);
for (let dx = 1; dx <= 6; dx++) touch('touchmove', [80 + dx, 160 + dx], [80 + dx, 160 + dx]);
assert.deepEqual(actions, ['stop', 'pan', 'unlock'], 'a slow intentional pan can still leave lock');
touch('touchend', [], [86, 166]);
assert.equal(actions.at(-1), 'coast');

actions.length = 0;
touch('touchstart', [80, 160], [80, 160]);
touch('touchmove', [120, 200], [120, 200]);
touch('touchend', [120], [200]);
touch('touchmove', [140], [140]);
touch('touchend', [], [140]);
assert.deepEqual(actions, ['stop', 'pan', 'unlock', 'stop', 'rotate', 'coast'],
  'a new one-finger orbit must not inherit pan momentum');

actions.length = 0;
touch('touchstart', [80, 160], [80, 160]);
touch('touchmove', [120, 120], [120, 120]);
touch('touchend', [], [120, 120]);
assert(!actions.includes('pinch'), 'coincident touches must not send a zero zoom scale');
touch('touchstart', [100], [100]);
touch('touchmove', [150], [150]);
touch('touchmove', [100], [100]);
touch('touchend', [], [100]);
assert.equal(actions.at(-1), 'coast', 'dragging back to the start is still a drag');
touch('touchstart', [100], [100]);
touch('touchcancel', [], [100]);
actions.length = 0;
touch('touchmove', [150], [150]);
touch('touchend', [], [100]);
assert.deepEqual(actions, [], 'late events cannot revive a cancelled touch');

for (mode of [ViewMode.VIEW_2D, ViewMode.VIEW_SKY]) {
  const map = mode === ViewMode.VIEW_2D;
  const name = map ? 'map' : 'sky';
  actions.length = 0;
  touch('touchstart', [80, 160], [80, 160]);
  touch('touchmove', [60, 180], [60, 180]);
  touch('touchend', [], [60, 180]);
  assert.deepEqual(actions, ['stop', name + ' zoom', 'coast']);
  touch('touchstart', [100], [100]);
  touch('touchmove', [104], [104]);
  touch('touchend', [], [104]);
  assert.equal(actions.at(-1), map ? 'select' : 'aim');
  assert(!actions.includes('unlock'));
  touch('touchstart', [103], [103]);
  touch('touchend', [], [103]);
  assert.equal(actions.at(-1), name + ' lock');
}
mode = ViewMode.VIEW_2D;
for (activeLock of [TargetLock.MOON, TargetLock.SAT, TargetLock.NONE, TargetLock.EARTH]) {
  actions.length = 0;
  touch('touchstart', [80, 160], [80, 160]);
  touch('touchmove', [60, 180], [60, 180]);
  touch('touchend', [], [60, 180]);
  assert.deepEqual(focus, activeLock === TargetLock.EARTH || activeLock === TargetLock.NONE ? [120, 100] : []);
  assert.equal(actions.includes('unlock'), activeLock === TargetLock.EARTH, 'keep tracked objects locked');
  actions.length = 0;
  canvas.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), { deltaY: -1 }));
  assert.deepEqual(actions, activeLock === TargetLock.EARTH ? ['wheel zoom', 'unlock'] : ['wheel zoom'],
    'wheel zoom keeps the same lock as a pinch');
}

// Crossing the canvas edge while dragging a sheet must not move the map.
function mouse(type: string, onCanvas: boolean, x: number) {
  const e = Object.assign(new Event(type), { button: 0, clientX: x, clientY: 100, movementX: 30, movementY: 0 });
  Object.defineProperty(e, 'target', { value: onCanvas ? canvas : page });
  view.dispatchEvent(e);
}
for (const onCanvas of [false, true]) {
  actions.length = 0;
  mouse('mousedown', onCanvas, 100);
  mouse('mousemove', true, 130);
  mouse('mouseup', true, 130);
  assert.deepEqual(actions, onCanvas ? ['mouse pan', 'unlock'] : []);
}
console.log('ok   Earth taps, drag, pinch, observer, orbit and interrupted gestures');

// Two rapid picks on opposite sides of the viewport are independent, as
// are two taps at the same location across a change of projection.
function click(x: number) {
  mouse('mousedown', true, x);
  mouse('mouseup', true, x);
  canvas.dispatchEvent(Object.assign(new Event('click'), { clientX: x, clientY: 100, pointerType: 'mouse' }));
  ms += 50;
}
actions.length = 0;
mode = ViewMode.VIEW_2D;
click(50);
click(290);
mode = ViewMode.VIEW_3D;
click(290);
click(292);
console.log('Rapid picks across projections:', actions);
assert.deepEqual(actions, ['select', 'select', 'select', 'select', 'lock']);
assert.equal(input.mousePos.x, 292, 'click updates coordinates even without a preceding move');
