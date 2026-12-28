/** Run the pad's own startup and upload queue against local clocks and synthetic decodes. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const html = readFileSync('public/starship-evolution/index.html', 'utf8');
function part(start: string, end: string) {
  const a = html.indexOf(start), b = html.indexOf(end, a + start.length);
  assert(a >= 0 && b > a, start);
  return html.slice(a, b);
}

function startup(search: string, hash = '') {
  const calls: string[] = [];
  const hit = (name: string) => () => calls.push(name);
  const noop = () => {};
  const delays: (() => void)[] = [];
  const lastShot = () => { calls.push('tail'); return { done: true }; };
  const G3 = {
    n: 0, prev: {}, cur: {}, on: false, etx: false, stg: false, dep: false,
    v: { begin: hit('pad'), renderer: {}, space: () => ({
      stageBegin: hit('stage'), stageAway: () => 1, deployBegin: hit('deploy'),
      stageFrame: lastShot, deployFrame: lastShot,
    }) },
  };
  const window = { addEventListener: noop, parent: { postMessage: noop } };
  const fixture = runInNewContext([
    part('  const MSPR =', '  // three-slice'),
    part('  const EMB =', '  // ------------------------------------------------------------ live 3D launch'),
    part('  function start3D()', '  function stop3D()'),
    part('  function start(data)', '  function fastForward('),
    part('  function embPhase(', '  window.__starship ='),
    part('  function render() {\n    ctx.setTransform', '  // ------------------------------------------------------------ HUD'),
    'function tail() {',
    part('    if (EMB) embTick(dtLaunch);', '    // the 3D views keep their own frame rate'),
    '} start(null); start3D(); ({ EMB, embTick, tail, climb() { stage = "flight"; } })',
  ].join('\n'), {
    window, G3, location: { search, hash }, document: { documentElement: { classList: { add: noop } } },
    MODEL: { ship: {}, boost: {} }, Image: class { constructor() { calls.push('sprite'); } },
    resize: noop, grads: noop, startGlobe: hit('globe'), buildPlanets: hit('planets'), restore: () => true,
    beginGeneration: noop, requestAnimationFrame: noop, frame: noop, FADE_T: 0.3,
    TS: {}, SHOW: { fn: 1 }, SC: {}, RP: {}, bq: [], pickHero: () => ({ d: { bLen: 69, sLen: 52 } }),
    snapHero: noop, clamp: noop, v3ok: () => true, v3dead: () => false, world: { agents: [{}] },
    stopStaging() { G3.stg = false; }, setTimeout(callback: () => void) { delays.push(callback); },
    EarthTex: { begin: hit('earth'), all: hit('maps') },
    dtLaunch: 0.1, dtR: 0.1, SKIP3: false, W: 375, H: 680, FT: 0, FB: 680, DPR: 2,
    gxTick: noop, ctx: { setTransform: noop, clearRect: noop }, drawVignette: noop,
  });
  if (fixture.EMB) fixture.embTick(0.7);
  for (const delay of delays) delay();
  return { ...fixture, G3, calls };
}

const standalone = startup('');
assert.deepEqual(standalone.calls, ['sprite', 'sprite', 'globe', 'planets', 'pad', 'earth', 'maps']);
for (const hash of ['', '#quick']) {
  for (const search of ['?pad', '?launch']) {
    const { EMB, G3, calls, embTick, climb, tail } = startup(search, hash);
    if (EMB.pad) {
      assert.equal(EMB.phase, 'pad');
      assert.deepEqual(calls, ['pad'], 'No 2D map or orbital textures on a held pad');
      // Catch suppresses map warmup. Returning to the pad and pressing Launch
      // should still prepare the Earth the flight will need.
      if (hash) G3.etx = true;
      EMB.go = true;
      EMB.away = true;
    }
    embTick(0.1);
    embTick(0.1);
    assert.equal(EMB.phase, 'count');
    assert.deepEqual(calls, ['pad', 'earth', 'maps']);
    climb();
    embTick(0.1);
    assert.equal(EMB.phase, 'climb');
    G3.on = false;
    embTick(0.1);
    if (!hash || EMB.away) {
      assert.equal(EMB.phase, 'staging');
      embTick(5);
    }
    if (!EMB.away) {
      assert.equal(EMB.phase, 'deploy');
      embTick(7);
    }
    assert.equal(EMB.phase, 'done');
    const before = calls.length;
    tail();
    tail();
    assert.deepEqual(calls.slice(before), ['tail'], 'Finish the shot and hold for the parent');
  }
}
console.log('ok   pad defers flight maps, normal and quick launch, standalone map');

// The embedded sky and orbital renderer can share one scattering lookup.
// If the pad used its simpler fallback sky, orbit still builds its own.
const air = {}, generated = {};
const makeEarth = runInNewContext(part('function makeEarth(THREE, o)', "  // the maps' extents") +
  '  return AT; } makeEarth', { airTables: () => generated });
assert.equal(makeEarth({}, { air }), air);
assert.equal(makeEarth({}, {}), generated);

// Stop midway through a texture, finish the other decode while hidden, and
// have a failed worker decode fall back to an ordinary image. No network.
const page = Object.assign(new EventTarget(), { hidden: false });
const jobs: string[] = [], rows: number[] = [], finished: string[] = [];
const timers = new Map<number, () => void>();
let serial = 0, now = 0, fallback: ((tex: object) => void) | undefined;
class Decoder {
  onmessage!: (e: { data: object }) => void;
  postMessage({ n }: { n: string }) { jobs.push(n); }
}
const decoder = new Decoder();
const queue = runInNewContext(part('const EarthTex =', 'function airTables(') + 'EarthTex', {
  document: page, location: { href: 'http://localhost/' }, performance: { now: () => now },
  Worker: class { constructor() { return decoder; } },
  URL: class extends URL { static createObjectURL() { return 'blob:fixture'; } },
  Blob, OffscreenCanvas: class {}, createImageBitmap() {},
  setInterval(fn: () => void) { timers.set(++serial, fn); return serial; },
  clearInterval(id: number) { timers.delete(id); },
});
function hide(hidden: boolean) {
  page.hidden = hidden;
  page.dispatchEvent(new Event('visibilitychange'));
}
function tick() {
  now += 33;
  assert.equal(timers.size, 1);
  timers.values().next().value!();
}
const noop = () => {};
queue.begin({
  DataTexture: class { source = {}; },
  TextureLoader: class { load(_: string, resolve: (tex: object) => void) { fallback = resolve; } },
}, {
  properties: { get: () => ({ __webglTexture: {} }) }, initTexture: noop,
  state: { activeTexture: noop, bindTexture: noop, unbindTexture: noop },
  getContext: () => ({
    pixelStorei: noop, generateMipmap: noop,
    texSubImage2D(_: number, l: number, x: number, y: number, w: number, h: number) { rows.push(y, h); },
  }),
});
hide(true);
for (const name of ['dG', 'cG', 'dC']) queue.want(name, () => finished.push(name));
assert.deepEqual(jobs, []);
hide(false);
assert.deepEqual(jobs, ['dG', 'cG']);
assert.equal(timers.size, 0);
decoder.onmessage({ data: { n: 'dG', w: 1000, h: 825, d: { subarray: noop } } });
tick();
assert.deepEqual(rows, [0, 275]);
hide(true);
decoder.onmessage({ data: { n: 'cG', fail: true } });
now += 60_000;
queue.pump();
assert.equal(timers.size, 0);
assert.equal(typeof fallback, 'undefined');
assert.deepEqual(rows, [0, 275]);
hide(false);
tick();
assert.deepEqual(rows, [0, 275, 275, 275], 'Resume without a burst of delayed uploads');
hide(true);
fallback!({});
assert.deepEqual(finished, []);
hide(false);
assert.deepEqual(jobs, ['dG', 'cG', 'dC']);
tick();
assert.deepEqual(finished, ['cG', 'dG']);
assert.equal(timers.size, 0);
decoder.onmessage({ data: { n: 'dC', w: 1, h: 1, d: new Uint8Array(4) } });
tick();
assert.deepEqual(finished, ['cG', 'dG', 'dC']);
assert.equal(queue.left, 0);
assert.equal(timers.size, 0);
console.log('ok   shared atmosphere, suspended upload, image fallback, idle queue');
