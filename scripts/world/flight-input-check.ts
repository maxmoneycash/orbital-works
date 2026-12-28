// Drive the planetary flight's input handlers without a canvas or a wall clock.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { HeldControls, drag, thumb } from '../../src/voyage/hands';

const source = readFileSync('src/ui/Flight.svelte', 'utf8');
const script = source.slice(source.indexOf('let stirred'), source.indexOf('</script>'));
const code = transformSync(script + `
  hands = surface;
  ({ down, move, end, key, stir, release, resize, visibility, get awake() { return stirred; } })
`, { loader: 'ts', target: 'es2022' }).code;
const captured = new Set<number>();
const surface = {
  setPointerCapture(id: number) { captured.add(id); },
  hasPointerCapture(id: number) { return captured.has(id); },
  releasePointerCapture(id: number) { captured.delete(id); },
};
const page = { hidden: false };
const out = { steer: { x: 0, y: 0, boost: false }, look: 0, lean(x: number) { this.look = x; } };
const point = (pointerId: number, clientX = 120) => ({
  pointerId, clientX, clientY: 220, pointerType: 'touch', button: 0, currentTarget: surface,
});
const key = (code: string, type = 'keydown', repeat = false) => ({
  type, code, repeat, preventDefault() {}, stopImmediatePropagation() {},
});
mock.timers.enable({ apis: ['setTimeout'] });
try {
  const flight = runInNewContext(code, {
    HeldControls, drag, thumb, up: true, out: true, w: { scene: 'out', out },
    document: page, surface, window: { setTimeout }, clearTimeout, innerWidth: 390, innerHeight: 844,
    HTMLButtonElement: class {}, HTMLAnchorElement: class {},
    $effect() {}, $derived: Boolean, $state: Object.assign((v: unknown) => v, { raw: (v: unknown) => v }),
  });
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
} finally {
  mock.timers.reset();
}
console.log('ok   long steering, rotation during boost and suspended flight controls');
