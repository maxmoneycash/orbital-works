// Exercise Starship's own simulation and input handlers without WebGL, a browser or real storage.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const html = readFileSync('public/starship-evolution/index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
const sim = scripts.find(js => js.includes('var SIM ='));
const systems = scripts.find(js => js.includes('const SYS ='));
const app = scripts.find(js => js.includes('const S = SIM,'));
// Initialize a real generation, omitting automatic asset loads and the render loop.
const code = new vm.Script([sim, systems, app.replace('  const hot = window.claude', `
    window.test = { spdNow, gxTick, embPhase, SYS, TS, STY };
    beginGeneration();
    document.documentElement.classList.add(EMB ? 'emb' : 'framed');
    return;
    const hot = window.claude`)].join('\n'));
const noop = () => {};
const gradient = () => ({ addColorStop: noop });
const paint = new Proxy({ createLinearGradient: gradient, createRadialGradient: gradient, measureText: () => ({ width: 30 }) },
  { get: (g, k) => g[k] ?? noop });
function node() {
  const classes = new Set(), events = new Map();
  return {
    dataset: {}, style: { setProperty: noop }, setAttribute: noop, parentNode: { getAttribute: noop, setAttribute: noop },
    children: [], appendChild: noop, firstChild: { style: {} }, lastChild: {},
    getContext: () => paint, getBoundingClientRect: () => ({ left: 0, top: 0, width: 358, bottom: 80 }),
    classList: { add: k => classes.add(k), remove: k => classes.delete(k), contains: k => classes.has(k),
      toggle: (k, on) => on ? classes.add(k) : classes.delete(k) },
    addEventListener(type, fn) { if (!events.has(type)) events.set(type, []); events.get(type).push(fn); },
    setPointerCapture: noop,
    fire(type, event = {}) {
      for (const fn of events.get(type) ?? []) fn({ type, stopPropagation: noop, preventDefault: noop, pointerId: 1, clientX: 75, clientY: 60, ...event });
    },
  };
}

function fixture(search = '') {
  const nodes = new Map(), messages = [], writes = [], diagram = [];
  const $ = id => { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); };
  const page = Object.assign(node(), { head: node(), documentElement: node(), body: node(), createElement: node,
    getElementById: $, querySelectorAll: () => [], elementFromPoint: noop });
  const window = Object.assign(node(), { innerWidth: 358, innerHeight: 710, parent: { postMessage(data, origin) {
    assert.equal(origin, 'https://fixture.test');
    assert.equal(data.src, 'starship');
    messages.push(data);
  } } });
  const saved = new Map([['starship-speed', '4'], ['starship-sound', '1'], ['starship-story', JSON.stringify({ watch: 500, gensLive: 10, log: [] })]]);
  const localStorage = {
    getItem: k => saved.get(k) ?? null,
    setItem(k, v) { writes.push(k); saved.set(k, v); },
    removeItem(k) { writes.push(k); saved.delete(k); },
  };
  let seed = 123;
  code.runInNewContext({
    window, document: page, localStorage, location: { search, origin: 'https://fixture.test' },
    PID: { panBy: dx => diagram.push(dx), zoomAt: () => diagram.push('zoom') },
    Date: class extends Date { static now() { return 1_800_000_000_000; } }, makeV3D: noop, performance: { now: () => 1000 },
    setTimeout: noop, clearTimeout: noop, requestAnimationFrame: noop, cancelAnimationFrame: noop,
    Math: Object.assign(Object.create(Math), { random: () => ((seed = seed * 16807 % 2147483647) / 2147483647) }),
  });
  return { $, window, page, messages, writes, saved, diagram, game: window.__starship, api: window.test };
}

// Controls in the iframe must restore the parent's Back button and send one exit per Escape.
const escape = f => f.window.fire('keydown', { key: 'Escape' });
for (const search of ['', '?pad', '?launch']) {
  const f = fixture(search);
  if (!search) {
    assert.equal(f.api.spdNow(), 0.5, 'Evolution keeps its own clock');
    for (let i = 0; i < 4; i++) {
      f.$('bSpeed').fire('click');
      f.$('tStory').fire('click');
      assert(f.game.story.open);
      if (i % 2) f.$('fClose').fire('click'); else escape(f);
      assert(!f.game.story.open);
      f.$('bAna').fire('click');
      assert(f.api.SYS.isOpen);
      f.$('sysInfo').fire('click');
      escape(f);
      assert(f.api.SYS.isOpen && f.$('sysNotes').inert, 'Escape dismisses only the top sheet');
      if (i % 2) f.$('sysX').fire('click'); else escape(f);
      assert(!f.api.SYS.isOpen && f.$('sys').inert);
    }
    assert.deepEqual(f.messages.map(m => m.inside), Array(8).fill([true, false]).flat());
    f.$('bSpeed').fire('click');
    escape(f);
    assert(!f.api.TS.open && f.$('time').inert);
    f.$('bLab').fire('click');
    assert(!f.$('lab').inert);
    escape(f);
    assert(f.$('lab').inert);
    f.api.STY.watch += 25;
    f.window.fire('pagehide');
    assert.equal(JSON.parse(f.saved.get('starship-story')).watch, 525);
  } else {
    assert.equal(f.api.spdNow(), 1, 'Evolution speed cannot stretch either countdown');
    f.game.catchEnd(); // Back before the renderer arrives
    let restores = 0;
    f.game.g3.v = { ready: true, dims: { sizeK: 0.9 }, catchBegin: () => ({}), catchEnd: noop,
      begin({ size }) { assert.equal(size, 0.9); restores++; } };
    f.api.embPhase(search === '?pad' ? 'pad' : 'climb');
    if (search === '?pad') {
      for (let i = 0; i < 5; i++) {
        f.game.catchBegin({});
        f.game.catchSound(true);
        f.game.catchSound(false);
        f.game.catchEnd();
        f.game.catchEnd();
      }
      assert.equal(restores, 5, 'one pad restoration per Catch session');
      f.game.catchBegin({}); // The iframe clock is paused until Catch exits.
    }
    f.$('gl').fire('webglcontextlost');
    f.$('gl').fire('webglcontextlost');
    assert.deepEqual(f.messages.map(m => m.phase), [search === '?pad' ? 'pad' : 'climb', 'fail']);
    // A stale embedded frame must not save over the newer generation in Evolution.
    f.saved.set('starship-story', '{"watch":600}');
    f.window.fire('pagehide');
    assert.deepEqual(f.writes, []);
  }
  escape(f);
  f.window.fire('keydown', { key: 'Escape', repeat: true });
  assert.equal(f.messages.filter(m => m.escape).length, 1);
}
console.log('ok   embedded exits, clock, saves, repeated pad restoration and graphics loss');

// An erase confirmation belongs only to the current opening of Time. A pending skip
// must not advance the fresh population, including on repeated deliberate restarts.
{
  const { $, game, window } = fixture();
  const click = id => $(id).fire('click');
  for (let i = 0; i < 6; i++) {
    const old = game.world;
    click('bSpeed');
    click('bReset');
    if (i % 2) window.fire('blur');
    else { click('bTimeX'); click('bSpeed'); }
    click('tSkip');
    assert(game.dbgBuild.job);
    click('bReset');
    assert.equal(game.world, old);
    click('bReset');
    assert.notEqual(game.world, old);
    assert.equal(game.dbgBuild.job, false);
    assert.equal(game.world.gen, 1);
    assert.equal(game.story.watch, 0);
  }
}
console.log('ok   repeated restart after sheet dismissal, blur and skip');

for (const type of ['pointercancel', 'lostpointercapture', 'blur', 'pagehide', 'visibilitychange', 'pointerleave']) {
  const { $, game, api, window, page, diagram } = fixture();
  if (type === 'pointerleave') {
    for (const id of ['view', 'sBar', 'fBar', 'sysTl', 'sysPid']) $(id).setPointerCapture = () => { throw Error('No capture'); };
  }
  const interrupt = target => {
    if (type === 'visibilitychange') { page.hidden = true; page.fire(type); page.hidden = false; page.fire(type); }
    else if (type === 'blur' || type === 'pagehide') window.fire(type);
    else target.fire(type);
  };
  const cv = $('view'), motions = [];
  game.g3.v = {
    ready: true, begin: noop, free: () => true, hold: on => motions.push(on ? 'hold' : 'release'), zoom: noop, twist: noop,
    pan: () => motions.push('pan'), orbit: dx => { if (dx) motions.push('orbit'); }, fling: () => motions.push('fling'),
  };
  game.g3.vis = true;
  const turn = pointerId => {
    cv.fire('pointerdown', { pointerId });
    cv.fire('pointermove', { pointerId, clientX: 115 });
    api.gxTick(0.02);
  };
  turn(1);
  interrupt(cv);
  assert.deepEqual(motions, ['hold', 'orbit', 'release'], type);
  turn(2);
  cv.fire('pointerup', { pointerId: 2 });
  cv.fire('lostpointercapture', { pointerId: 2 });
  assert.deepEqual(motions.slice(3), ['hold', 'orbit', 'release', 'fling'], type);

  const bar = $('sBar');
  bar.fire('pointerdown');
  interrupt(bar);
  bar.fire('pointerup');
  assert(!game.story.open && !$('sBub').classList.contains('on'), type);
  bar.fire('pointerdown');
  bar.fire('pointerup', { pointerId: 2 });
  assert(!game.story.open, 'only the initiating finger may travel');
  bar.fire('pointerup');
  assert.equal(game.story.skipG, 12);
  $('fBar').fire('pointerdown', { clientX: 12 });
  $('fBar').fire('pointerup', { clientX: 12 });
  assert.equal(game.story.to, 2026);
  assert.equal(game.story.skipG, null, 'selecting a new year supersedes the old trip');
  $('fBar').fire('pointerdown');
  $('fClose').fire('click');
  assert(!$('fBub').classList.contains('on'), 'leaving mid-drag clears its preview');

  $('bAna').fire('click');
  const timeline = $('sysTl');
  timeline.fire('pointerdown');
  const time = api.SYS.t;
  timeline.fire('pointermove', { clientX: 180, pointerId: 2 });
  assert.equal(api.SYS.t, time, 'another contact cannot steer the clock');
  interrupt(timeline);
  timeline.fire('pointermove', { clientX: 180 });
  assert.equal(api.SYS.t, time, type);
  const map = $('sysPid');
  map.fire('pointerdown');
  interrupt(map);
  map.fire('pointerdown', { pointerId: 2 });
  map.fire('pointermove', { pointerId: 2, clientX: 95 });
  assert.deepEqual(diagram, [20], 'one finger pans after interruption');
}
console.log('ok   interrupted camera, story and systems gestures, deliberate flicks and timeline changes');
