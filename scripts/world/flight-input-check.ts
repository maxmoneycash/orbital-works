// Drive the planetary flight's input handlers without a canvas or a wall clock.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildSync, transformSync } from 'esbuild';
import { compileModule } from 'svelte/compiler';
import { HeldControls, drag, thumb } from '../../src/voyage/hands';

const source = readFileSync('src/ui/Flight.svelte', 'utf8');
// Run the same effects across scene changes, including their cleanups.
const code = transformSync(`
  export { flushSync } from 'svelte';
  export const world = $state({ scene: 'space', riding: true, out: ship, graphicsLost: false, rest() { this.riding = false; } });
  export let flight;
  export const unmount = $effect.root(() => {
    const w = world, ANGLE_NRAD = 1;
    let angle = ANGLE_NRAD;
    ${source.slice(source.indexOf('const up ='), source.indexOf('const picture ='))}
    ${source.slice(source.indexOf('let stirred'), source.indexOf('</script>'))}
    flight = { down, move, end, key, stir, release, resize, visibility, get awake() { return stirred; } };
  });
`, { loader: 'ts', target: 'es2022' }).code;
const bundle = buildSync({
  stdin: { resolveDir: process.cwd(), contents: compileModule(code, { filename: 'pilot.svelte.js' }).js.code },
  write: false, bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
});
const captured = new Set<number>();
const surface = {
  setPointerCapture(id: number) { captured.add(id); },
  hasPointerCapture(id: number) { return captured.has(id); },
  releasePointerCapture(id: number) { captured.delete(id); },
};
const page = { hidden: false, body: {} };
const out = { steer: { x: 0, y: 0, boost: false }, look: 0, lean(x: number) { this.look = x; } };
const point = (pointerId: number, clientX = 120) => ({
  pointerId, clientX, clientY: 220, pointerType: 'touch', button: 0, currentTarget: surface,
});
const key = (code: string, type = 'keydown', repeat = false) => ({
  type, code, key: code, repeat, target: page.body, preventDefault() {}, stopImmediatePropagation() {},
});
mock.timers.enable({ apis: ['setTimeout'] });
try {
  const env = {
    HeldControls, drag, thumb, ship: out, module: {}, queueMicrotask,
    document: page, window: { setTimeout }, clearTimeout, innerWidth: 390, innerHeight: 844,
    HTMLButtonElement: class {}, HTMLAnchorElement: class {}, HTMLInputElement: class {},
  };
  const { flight, world, flushSync, unmount } = runInNewContext(bundle.outputFiles[0].text + '\nmodule.exports', env);
  function scene(name: string, riding = true) {
    world.riding = riding;
    world.scene = name;
    // Out.enter resets the ship before the UI receives the new scene.
    if (name === 'out') out.steer = { x: 0, y: 0, boost: false };
    flushSync();
  }
  const neutral = { x: 0, y: 0, boost: false };
  for (const [code, x, y] of [
    ['ArrowLeft', -1, 0], ['ArrowRight', 1, 0], ['ArrowUp', 0, 1], ['ArrowDown', 0, -1],
    ['KeyA', -1, 0], ['KeyD', 1, 0], ['KeyW', 0, 1], ['KeyS', 0, -1], ['Space', 0, 0],
  ] as const) {
    scene('space');
    let handled = false;
    flight.key({ ...key(code), stopImmediatePropagation() { handled = true; } });
    assert(handled, 'the tracker never receives a flight key');
    scene('out');
    assert.deepEqual({ ...out.steer }, { x, y, boost: code === 'Space' }, `${code} held while the planets load`);
    flight.key(key(code, 'keyup'));
    assert.deepEqual({ ...out.steer }, neutral);
  }
  scene('space');
  flight.key(key('ArrowRight'));
  flight.key({ ...key('ArrowRight', 'keyup'), ctrlKey: true });
  flight.key({ ...key('KeyW'), target: new env.HTMLInputElement() });
  flight.key({ ...key('Space'), target: new env.HTMLButtonElement() });
  flight.key({ ...key('KeyA'), metaKey: true });
  scene('out');
  assert.deepEqual({ ...out.steer }, neutral, 'only keys still held for flight count on arrival');
  scene('space');
  flight.key(key('Space'));
  flight.key(key('Escape', 'keydown', true));
  assert(world.riding);
  flight.key(key('Escape'));
  assert(!world.riding, 'Escape cancels a pending tracker flight');
  scene('space', false);
  scene('space');
  scene('out');
  assert.deepEqual({ ...out.steer }, neutral, 'aborted boosts do not transfer to the next departure');
  flight.key(key('ArrowLeft'));
  flight.key(key('ArrowRight'));
  flight.key(key('ArrowLeft', 'keyup'));
  assert.equal(out.steer.x, 1, 'a reversal keeps the new direction');
  world.graphicsLost = true;
  flushSync();
  flight.key(key('Escape'));
  assert(world.riding, 'Escape on the recovery dialog does not end the flight behind it');
  world.graphicsLost = false;
  flushSync();
  flight.key(key('ArrowRight', 'keydown', true));
  assert.deepEqual({ ...out.steer }, neutral, 'graphics recovery requires fresh input');
  console.log('ok   held flight keys, early cancellation, rapid reversal and graphics recovery');

  const expired = { setPointerCapture() { throw Error('contact ended'); } };
  flight.down({ ...point(9), currentTarget: expired });
  flight.stir();
  flight.down(point(1));
  flight.move(point(1, 190));
  assert.equal(out.steer.x, 1);
  mock.timers.tick(5000);
  captured.delete(1);
  flight.end(point(1));
  assert.equal(out.steer.x, 0);
  assert(flight.awake, 'the pilot can still reach navigation after a long turn');
  mock.timers.tick(3600);
  assert(!flight.awake, 'an unattended flight still fades its controls');

  flight.down(point(2));
  flight.move(point(2, 40));
  flight.down(point(3));
  assert(out.steer.boost && out.steer.x < 0);
  flight.key(key('ArrowUp'));
  flight.resize();
  assert.equal(captured.size, 0, 'rotation releases both fingers');
  flight.move(point(2, 200));
  assert.deepEqual({ ...out.steer }, { x: 0, y: 1, boost: false }, 'late motion cannot steer, keyboard still works');
  flight.key(key('Space'));
  assert(out.steer.boost);
  page.hidden = true;
  flight.visibility();
  mock.timers.tick(60_000);
  page.hidden = false;
  flight.visibility();
  assert(flight.awake, 'navigation remains available on return');
  flight.key(key('Space', 'keydown', true));
  assert.deepEqual({ ...out.steer }, { x: 0, y: 0, boost: false }, 'held input does not return with the tab');
  mock.timers.tick(3600);
  assert(!flight.awake);

  const mouse = { ...point(4), pointerType: 'mouse', buttons: 1 };
  flight.down(mouse);
  flight.release();
  assert.equal(captured.size, 0);
  flight.move(mouse);
  assert.equal(out.look, 0, 'a cancelled mouse drag cannot tilt the camera');
  flight.move({ ...mouse, buttons: 0 });
  assert.notEqual(out.look, 0, 'hover still works once the button is released');
  flight.key(key('ArrowRight'));
  mock.timers.tick(5000);
  flight.key({ ...key('ArrowRight', 'keyup'), ctrlKey: true });
  assert.equal(out.steer.x, 0);
  assert(flight.awake, 'a keyboard turn leaves the same navigation window');
  unmount();
} finally {
  mock.timers.reset();
}
console.log('ok   long steering, rotation during boost and suspended flight controls');
