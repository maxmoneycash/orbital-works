// Exercise the production import boundary with a delayed, then missing,
// renderer. No network, graphics driver or simulation time required.
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['src/scene/command-encounters.ts'], format: 'cjs', bundle: true, write: false,
  external: ['./encounter'], supported: { 'dynamic-import': false },
});
const settle = () => new Promise(done => setImmediate(done));
const roman = { kind: 'flagship' }, plan = { kind: 'image' }, flight = { kind: 'rendezvous' };
for (const offline of [false, true]) {
  const window = new EventTarget(), document = new EventTarget();
  let requests = 0, warnings = 0, created = 0, now = 1000, stopped = 0;
  const ticks = [];
  class Layer {
    active = false;
    director = { interrupt: () => this.active };
    observe(...args) { ticks.push(args); }
    stop() { stopped++; }
  }
  const page = {
    window, document, module: {}, performance: { now: () => now },
    console: { warn() { warnings++; } },
    require(path) {
      assert.equal(path, './encounter');
      if (++requests === 1 && offline) throw Error('fixture offline');
      return { EncounterLayer: Layer };
    },
  };
  runInNewContext(outputFiles[0].text, page);
  let layer;
  const encounters = new page.module.exports.CommandEncounters(Renderer => {
    created++;
    return layer = new Renderer();
  });
  for (const scenario of [null, roman]) {
    for (let i = 0; i < 60; i++) encounters.observe(null, scenario, true);
    await settle();
    assert.equal(requests, 0, 'no Command spacecraft for Earth or Roman');
  }

  // Several frames in one build, then leave before the module resolves.
  for (let i = 0; i < 60; i++) encounters.observe(null, plan, true);
  assert(!encounters.holdsJump && !encounters.swallowing && !encounters.near);
  if (!offline) encounters.observe(null, null, false);
  await settle();
  if (offline) {
    for (let i = 0; i < 60; i++) encounters.observe(null, plan, true);
    await settle();
    assert.equal(warnings, 1);
    assert(!encounters.holdsJump, 'a missing renderer must not hold the simulation');
  }
  for (let i = 0; i < 60; i++) encounters.observe(null, roman, true);
  assert.equal(requests, 1, 'one import per approach');
  assert.equal(created, 0, 'an interrupted request must not build a scene');

  window.dispatchEvent(new Event('pointerdown'));
  const sim = {};
  encounters.observe(sim, flight, true);
  await settle();
  now += 1000;
  encounters.observe(sim, flight, true);
  assert.equal(requests, offline ? 2 : 1);
  assert.equal(created, 1);
  assert.deepEqual(ticks.at(-1), [sim, flight, true, 0], 'a held finger takes priority across the import');
  window.dispatchEvent(new Event('pointerup'));
  now += 500;
  encounters.observe(sim, flight, false);
  assert.deepEqual(ticks.at(-1), [sim, flight, false, 0.5]);
  layer.director.pending = {};
  assert(encounters.holdsJump);
  layer.director.pending = null;
  layer.active = true;
  window.dispatchEvent(new Event('wheel'));
  assert(encounters.swallowing);
  now += 451;
  assert(!encounters.swallowing);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(stopped, 1);
  encounters.observe(null, roman, true);
  assert.deepEqual(ticks.at(-1).slice(0, 2), [null, null], 'retire the old craft on switching to Roman');
}
console.log('Command close-ups load once on mission intent and preserve input through interruptions and failure.');
