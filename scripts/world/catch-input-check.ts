// Exercise Catch's actual input, restart timers and 120 Hz flight against a
// local pad. No graphics, device, shares or persistent progress are needed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { AHEAD, HELD, STEP } from '../../src/catch/flight';
import { SHIP } from '../../src/catch/ship';
import { craft, sortie } from '../../src/catch/run';
import { HeldControls, gamepadReader } from '../../src/voyage/hands';

const file = readFileSync('src/ui/CatchGame.svelte', 'utf8');
const script = file.split('<script lang="ts">')[1].split('</script>')[0].replace(/^  import .*$/gm, '');
const blur = file.match(/onblur=\{(\w+)\}/)![1];
const drag = file.match(/<button class="burn"[^>]*onpointermove=\{(\w+)\}/)?.[1] ?? '() => {}';
const { code } = transformSync(script + `
  ({ loop, down, move, burn, up, onKey, visibility, onward, blur: ${blur}, drag: ${drag},
    read: () => hands(1/60), climb(k) { lift = k; }, get g() { return g; }, get stage() { return stage; },
    get cue() { return cue; }, get left() { return left; } })
`, { loader: 'ts', define: { 'import.meta.env.DEV': 'false' } });

function play(calm = false, controller = false) {
  const captured = new Set<number>();
  const surface = {
    setPointerCapture(id: number) { captured.add(id); },
    hasPointerCapture(id: number) { return captured.has(id); },
    releasePointerCapture(id: number) { captured.delete(id); },
  };
  const contact = (pointerId: number, clientX = 240, clientY = 510) => ({
    pointerId, pointerType: 'touch', clientX, clientY, button: 0, currentTarget: surface,
  });
  let timer = 0, now = 0, audible = false, starts = 0, exits = 0, elevation = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  const pad = { connected: true, axes: [0, 0], buttons: [{ pressed: false }] };
  const site = {
    g3: {}, catchBegin() { starts++; return {}; }, catchCue() {},
    catchFrame({ cam }: { cam: { p: number[] } }) { elevation = cam.p[1]; return {}; },
    catchSound(on: boolean) { audible = on; },
  };
  const frame = { contentDocument: { defaultView: { __starship: site }, getElementById: () => null } };
  const document = { hidden: false, hasFocus: () => true };
  let destroy!: () => void;
  const game = runInNewContext(code, {
    AHEAD, HELD, STEP, SHIP, craft, sortie, HeldControls, gamepadReader, document,
    innerWidth: 320, innerHeight: 568, navigator: { getGamepads: () => controller ? [pad] : [] },
    $props: () => ({ frame, ready: true, leave() { exits++; } }),
    $state: (x: unknown) => x, $derived: (x: unknown) => x, $effect() {},
    onMount(start: () => () => void) { destroy = start(); },
    HTMLButtonElement: class {}, ShareFeedback: class {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    matchMedia: (q: string) => ({ matches: q.includes('coarse') || calm }),
    window: { setTimeout(fn: () => void, ms: number) { timers.set(++timer, { fn, at: now + ms }); return timer; } },
    clearTimeout: (id: number) => timers.delete(id),
    soundStore: { on: true, ring() {}, lap() {} }, catchStore: { best: 0, caught() { return 0; } },
  });
  const tick = (count = 1) => {
    for (let i = 0; i < count; i++) {
      now += 20;
      for (const [id, { at, fn }] of timers) if (at <= now) { timers.delete(id); fn(); }
      game.loop(now);
    }
  };
  const up = (id: number, type = 'pointerup') => {
    captured.delete(id);
    game.up({ ...contact(id), type });
  };
  const key = (code: string, repeat = false) => game.onKey({
    type: 'keydown', key: code, code, repeat, preventDefault() {}, stopImmediatePropagation() {},
  });
  tick(); // The pad is ready. The first flight starts in 60ms.
  return { game, pad, document, captured, tick, contact, up, key, destroy, timers,
    get audible() { return audible; }, get starts() { return starts; }, get exits() { return exits; },
    get elevation() { return elevation; } };
}

const neutral = { x: 0, y: 0, burn: false };
test('One thumb can steer under power. A separate steering thumb takes priority.', () => {
  const { game, tick, contact, up } = play();
  tick(5);
  game.burn(contact(1));
  game.drag(contact(1, 242, 507));
  assert.deepEqual({ ...game.read() }, { ...neutral, burn: true }, 'ordinary jitter does not steer');
  game.drag(contact(1, 170));
  assert.deepEqual({ ...game.read() }, { ...neutral, burn: true, x: -1 });
  game.down(contact(2, 50));
  game.move(contact(2, 110));
  game.drag(contact(1, 160));
  assert.deepEqual({ ...game.read() }, { ...neutral, burn: true, x: 1 });
  up(2);
  assert.deepEqual({ ...game.read() }, { ...neutral, burn: true });
  up(1);
  game.burn(contact(3));
  game.drag(contact(3, 240, 450));
  assert.deepEqual({ ...game.read() }, { ...neutral, burn: true, y: 1 });
  up(3, 'lostpointercapture');
  game.drag(contact(3, 110));
  assert.deepEqual({ ...game.read() }, neutral);
});

test('Fresh burns through restarts and 12 handoffs fly the same path as uninterrupted burns', () => {
  const p = play(), { game, tick, contact, key } = p;
  for (let round = 0; round < 3; round++) {
    if (round === 1) key('Space');
    else game.burn(contact(round + 1));
    tick(round ? 15 : 3);
    assert.equal(game.stage, 'fly');
    assert(game.g.lit > 0, 'burn lost on flight ' + (round + 1));
    assert.equal(p.starts, round + 1);
    assert.equal(game.g.f.n, round + 1, 'one restart per double-tap');
    for (let handoff = 0; handoff < 4; handoff++) {
      tick(100);
      game.blur();
      tick(20);
      if ((handoff + round) % 2 === 0) key('Space');
      else game.burn(contact(10 + handoff));
    }
    for (let i = 0; game.stage === 'fly' && i < 4500; i++) tick();
    assert.equal(game.stage, 'end');
    assert.equal(p.captured.size, 0);
    const expected = craft(sortie(round + 1));
    while (!expected.end && expected.t < 90) expected.step({ ...neutral, burn: true });
    const result = (r: typeof expected) => [r.end, r.t, r.off, r.fast, r.fuel, r.x, r.y, r.z];
    assert.deepEqual(result(game.g), result(expected));
    if (round < 2) assert.equal(game.g.end, 'caught');
    tick(50);
    game.onward();
    game.onward();
    key('Space', true);
    assert.deepEqual({ ...game.read() }, neutral, 'repeats never re-arm the burn');
  }
});

for (const when of ['opening', 'flight', 'hidden']) test('Hold the flight during interruption — ' + when, () => {
  const p = play(), { game, tick, key, contact, document } = p;
  if (when !== 'opening') tick(35);
  game.burn(contact(1));
  if (when === 'hidden') {
    document.hidden = true;
    game.visibility();
    tick(20);
    document.hidden = false;
    game.visibility();
  } else game.blur();
  const time = game.g?.t ?? 0;
  key('Space', true);
  game.move({ ...contact(1), pointerType: 'mouse', buttons: 0 });
  tick(100);
  assert.equal(game.g.t, time, 'elapsed flight seconds during 2s away');
  assert.equal(p.audible, false);
  assert.equal(game.cue, 'Hold to resume');
  assert.equal(p.captured.size, 0);
  game.burn(contact(2));
  tick();
  assert(game.g.t > time && game.g.lit > 0 && p.audible);
  game.blur();
  key('Escape');
  key('Escape', true);
  assert.equal(p.exits, 1);
});

test('Leaving during the restart fade cancels its launch and both contacts', () => {
  const p = play(true), { game, tick, contact } = p;
  for (let i = 0; game.stage !== 'end' && i < 1000; i++) tick();
  game.onward();
  game.down(contact(1));
  game.burn(contact(2));
  assert.equal(p.captured.size, 2);
  p.destroy();
  assert.equal(p.captured.size, 0);
  assert.equal(p.timers.size, 0);
  assert.equal(p.audible, false);
});

test('Controller requires neutral after interruption and a parked controller allows mouse aim', () => {
  const { game, tick, pad, contact } = play(false, true);
  tick(5);
  game.move({ ...contact(1, 300), pointerType: 'mouse', buttons: 0 });
  assert(game.read().x > 0);
  pad.buttons[0].pressed = true;
  pad.axes[0] = -1;
  tick();
  assert(game.g.lit);
  game.blur();
  const time = game.g.t;
  tick(30);
  assert.equal(game.g.t, time);
  pad.buttons[0].pressed = false;
  pad.axes[0] = 0;
  tick();
  assert.equal(game.g.t, time);
  pad.buttons[0].pressed = true;
  tick();
  assert(game.g.t > time);
});

test('The immediately visible reduced-motion Again action accepts its first tap', () => {
  const { game, tick } = play(true);
  for (let i = 0; game.stage !== 'end' && i < 1000; i++) tick();
  assert.equal(game.stage, 'end');
  game.onward();
  assert.equal(game.stage, 'wait');
});

test('Reversing the climb to Earth keeps the same flight and the same number of lives', () => {
  const p = play(), { game, tick, contact } = p;
  tick(435);
  const time = game.g.t, elevation = p.elevation;
  assert.equal(game.stage, 'fly');
  game.burn(contact(1));
  for (let step = 1; step <= 85; step++) {
    game.climb(step / 85);
    tick();
  }
  assert(p.elevation > 20000, 'the camera follows the departure');
  game.burn(contact(2));
  for (let step = 134; step >= 0; step--) {
    game.climb(step / 135);
    tick();
  }
  assert.equal(game.left, 3);
  assert.equal(game.g.t, time);
  assert(Math.abs(p.elevation - elevation) < 20, 'back at the booster');
  assert.equal(p.captured.size, 0);
  game.down(contact(3));
  tick();
  assert(game.g.t > time);
});
