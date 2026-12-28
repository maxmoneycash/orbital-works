// Exercise the gallery's own event handlers while its photographs load.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { line, type Spot } from '../../src/world/stops';

const source = readFileSync('src/ui/Places.svelte', 'utf8');
const handlers = transformSync([
  source.slice(source.indexOf('function on()'), source.indexOf('// ── The strip')),
  source.slice(source.indexOf('let hands:'), source.indexOf('</script>')),
  'hands = surface; ({ down, move, up, key, cancelDrag })',
].join('\n'), { loader: 'ts', target: 'es2022' }).code;

function gallery() {
  const trips: Spot[] = [], releases: number[] = [], effects: Array<() => void> = [];
  const captured = new Set<number>();
  class Button {
    nextElementSibling?: Button;
    previousElementSibling?: Button;
    focused = false;
    constructor(readonly dataset: { picture?: string } = {}) {}
    focus() { this.focused = true; }
  }
  const camera = {
    pick: () => 'orion', next: (by: number) => by > 0 ? 'carina' : null, look() {}, nudge() {},
    release(velocity: number) { releases.push(velocity); return velocity < -0.5; },
  };
  const w = {
    scene: 'line', near: 'orion', people: true, going: false, graphicsLost: false,
    galleryGoal: null as Spot | null, line: camera as typeof camera | null,
    go(spot: Spot) {
      trips.push({ ...spot });
      w.going = true;
      w.galleryGoal = spot.stop === 'deep' ? { ...spot, near: spot.at ?? spot.near } : null;
    },
  };
  const page = runInNewContext(handlers, {
    w, near: { id: w.near }, pictures: line(w.people), deep: true, away: false,
    innerHeight: 844, innerWidth: 390, HTMLButtonElement: Button, HTMLAnchorElement: class {},
    HTMLInputElement: class {}, HTMLTextAreaElement: class {},
    $state: (x: unknown) => x, $effect: (f: () => void) => effects.push(f),
    surface: {
      setPointerCapture(id: number) { captured.add(id); },
      hasPointerCapture(id: number) { return captured.has(id); },
      releasePointerCapture(id: number) { captured.delete(id); },
    },
  });
  function key(key: string, target?: Button) {
    let prevented = false;
    page.key({ key, target, preventDefault() { prevented = true; }, stopImmediatePropagation() {} });
    return prevented;
  }
  return { w, page, trips, releases, captured, effects, key, Button };
}

const finger = (type: string, pointerId: number, clientY = 200, timeStamp = 20) => ({
  type, pointerId, pointerType: 'touch', isPrimary: pointerId !== 2, button: 0, clientX: 190, clientY, timeStamp,
});

test('a pinch with a stationary finger cannot open a photo on either release', () => {
  for (const order of [[1, 2], [2, 1]]) {
    const { page, trips } = gallery();
    page.down(finger('pointerdown', 1));
    page.down(finger('pointerdown', 2));
    page.move(finger('pointermove', 2, 340, 50));
    for (const id of order) page.up(finger('pointerup', id, 200, 70));
    assert.equal(trips.length, 0);
    page.down(finger('pointerdown', 3));
    page.up(finger('pointerup', 3));
    assert.deepEqual(trips, [{ stop: 'deep', at: 'orion', people: true }]);
  }
});

test('release outside the tap radius without a move event is not a tap', () => {
  const { page, trips } = gallery();
  page.down(finger('pointerdown', 1));
  page.up(finger('pointerup', 1, 250, 50));
  assert.equal(trips.length, 0);
});

test('interrupted gallery swipes settle without carrying a flick back to Earth', () => {
  for (const end of ['resize', 'lostpointercapture', 'pointercancel', 'graphics', 'flick']) {
    const { w, page, trips, releases, captured, effects } = gallery();
    page.down(finger('pointerdown', 1));
    page.move(finger('pointermove', 1, 240, 40));
    if (end === 'resize') page.cancelDrag();
    else if (end === 'graphics') {
      w.graphicsLost = true;
      effects.forEach(f => f());
      w.graphicsLost = false;
    } else if (end !== 'flick') page.up(finger(end, 1));
    page.up(finger('pointerup', 1, 240, 50));
    if (end === 'flick') assert.deepEqual(trips, [{ stop: 'earth' }]);
    else {
      assert.deepEqual(releases, [0], end);
      assert.equal(trips.length, 0, end);
      assert.equal(captured.size, 0, end);
    }
  }
});

test('discovery keys step from the requested photo before the gallery is ready', () => {
  const { w, key, trips, Button } = gallery();
  w.going = true;
  w.galleryGoal = { stop: 'deep', near: 'orion', people: true };
  const camera = w.line;
  w.line = null;
  key('ArrowRight');
  key('ArrowRight');
  w.line = camera; // A late camera still points at Orion.
  key('ArrowLeft');
  assert.deepEqual(trips.map(t => t.near), ['carina', 'core', 'carina']);
  assert.equal(key('Enter', new Button()), false, 'keep native button activation');
  key('Enter');
  key('Enter');
  assert.deepEqual(trips.slice(3), [{ stop: 'deep', at: 'carina', people: true }]);
  key('Escape');
  assert.deepEqual(trips[4], { stop: 'deep', near: 'carina', people: true });
  key('Escape');
  assert.deepEqual(trips[5], { stop: 'earth' });
});

test('keyboard navigation follows the focused thumbnail, even after tabbing ahead', () => {
  const { Button, key, trips } = gallery();
  const carina = new Button({ picture: 'carina' }), core = new Button({ picture: 'core' });
  carina.nextElementSibling = core;
  core.previousElementSibling = carina;
  key('ArrowUp', carina);
  assert(core.focused);
  key('PageUp', core);
  assert(carina.focused);
  assert.deepEqual(trips.map(t => t.near), ['core', 'carina']);
});
