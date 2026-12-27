// node scripts/world/command-panel-check.mjs. Mount the real Svelte effects
// independently to control when the lazy Command window becomes available.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build, transformSync } from 'esbuild';
import { compileModule } from 'svelte/compiler';

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: compileModule(`
      export { flushSync } from 'svelte';
      export { uiStore as ui } from './src/stores/ui.svelte';
      export { gameStore as game } from './src/stores/game.svelte';
      export { careerStore as career } from './src/stores/career.svelte';
      export { timeStore as clock } from './src/stores/time.svelte';
      export { saveDesign } from './src/data/design-history';
      export * from './src/ui/command-panel.svelte';
      export const mount = callback => $effect.root(callback);
    `, { filename: 'mount.svelte.js' }).js.code,
  },
  plugins: [{
    name: 'stores',
    setup(builder) {
      builder.onLoad({ filter: /\.svelte\.ts$/ }, ({ path }) => {
        const source = transformSync(readFileSync(path, 'utf8'), { loader: 'ts', target: 'es2022' }).code;
        return { contents: compileModule(source, { filename: path }).js.code };
      });
    },
  }],
  write: false, bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
  define: {
    __DATA_MIRROR__: '""', __CELESTRAK_BASE__: '""', __SATNOGS_BASE__: '""',
    __TLE_CACHE_MAX_AGE_H__: '1', __TLE_CACHE_EVICT_AGE_H__: '24',
    __FORCED_TEXTURE_QUALITY__: '""', __FEEDBACK_TOYS__: 'true', 'import.meta.env.DEV': 'false',
  },
});
const craft = {
  name: 'Kestrel', operator: 'Lab', missionClass: 'Survey', altKm: 550, incDeg: 97.5,
  blurb: 'Optical surveyor', rationale: 'Rigid panels power the imager.',
  libraryParts: ['bus-smallsat', 'wing-rigid', 'pay-dove', 'ttc-sband'], customParts: [],
};

function fixture(mobile, blocked = false) {
  const timers = new Map(), data = new Map();
  let serial = 0;
  const page = {
    module: { exports: {} }, innerWidth: mobile ? 390 : 1366,
    location: new URL('https://test.local/earth'), URL, URLSearchParams, performance, queueMicrotask, console,
    history: { state: {}, replaceState(_, __, path) { if (path) page.location = new URL(path, page.location); } },
    document: { querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } },
    navigator: { userAgent: '' }, Element: class {}, addEventListener() {}, matchMedia: () => ({ matches: true }),
    setTimeout(fn, delay) { timers.set(++serial, { fn, delay }); return serial; },
    clearTimeout(id) { timers.delete(id); },
    get localStorage() {
      if (blocked) throw new DOMException('Blocked', 'SecurityError');
      return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
    },
  };
  page.window = page;
  runInNewContext(bundle.outputFiles[0].text, page);
  const s = page.module.exports;
  const { ui, flushSync, mount } = s;
  ui.updateMobileState();
  const overlay = mount(s.watchCommandVisibility);
  flushSync();
  const entry = s.saveDesign(craft, { shared: true });
  let tabs, unmount;
  return {
    ...s, page, get tabs() { return tabs; },
    loadCommand() {
      unmount = mount(() => { tabs = s.createCommandTabs(); });
      flushSync();
    },
    fly() { assert.ok(s.flyDesign(entry.id)); flushSync(); },
    resize(width) { page.innerWidth = width; ui.updateMobileState(); flushSync(); },
    runTour() {
      for (const [id, timer] of timers) {
        if (timer.delay !== 900) continue;
        timers.delete(id);
        timer.fn();
      }
      flushSync();
    },
    destroy() { unmount?.(); overlay(); },
  };
}

// A cold phone can change sheets before the requested chunk arrives.
{
  const f = fixture(true);
  f.ui.openMobileSheet('designer');
  f.fly();
  assert.equal(f.clock.paused, true);
  f.ui.switchMobileSheet('more');
  f.flushSync();
  f.loadCommand();
  assert.equal(f.ui.activeMobileSheet, 'more');
  assert.equal(f.game.phase, 'off');
  assert.equal(f.clock.paused, false);
  assert.equal(f.page.location.pathname, '/');
  f.destroy();
}

// The welcoming tour belongs to the visible Career tab and can start later.
{
  const f = fixture(true);
  f.ui.switchMobileSheet('command');
  f.loadCommand();
  f.ui.switchMobileSheet('more');
  f.ui.openMobileSheet('designer');
  f.flushSync();
  f.runTour();
  assert.equal(f.career.guiding, null);
  f.ui.switchMobileSheet('command');
  f.flushSync();
  f.runTour();
  assert.equal(f.career.guiding, 'find-iss');
  f.destroy();
}

// Fly from a first visit with no storage. The Back button returns to the
// design. Going back during a live mission must leave the satellite flying.
{
  const f = fixture(true, true);
  f.ui.openMobileSheet('designer');
  f.fly();
  f.loadCommand();
  f.runTour();
  assert.equal(f.tabs.view, 'mission');
  assert.equal(f.ui.activeMobileSheet, 'command');
  assert.equal(f.career.guiding, null);
  assert.equal(f.game.craft.name, craft.name);
  f.ui.closeMobileSheet();
  f.flushSync();
  assert.equal(f.ui.activeMobileSheet, 'designer');
  assert.equal(f.game.phase, 'off');
  f.fly();
  f.game.launch();
  f.ui.closeMobileSheet();
  f.flushSync();
  assert.equal(f.game.phase, 'ops');
  assert.deepEqual(Array.from(f.game.craft.parts, p => p.id), craft.libraryParts);
  f.destroy();
}

// An existing desktop plan or end screen can be showing Career. Repeating
// Fly on the same design still has to reveal the mission and Launch button.
{
  const f = fixture(false);
  f.fly();
  f.loadCommand();
  for (const phase of ['build', 'over']) {
    f.game.phase = phase;
    f.tabs.showCareer();
    f.flushSync();
    assert.equal(f.tabs.view, 'career');
    const focus = f.tabs.focus;
    f.fly();
    f.runTour();
    assert.equal(f.tabs.view, 'mission');
    assert.ok(f.tabs.focus > focus);
    assert.equal(f.game.phase, 'build');
    assert.equal(f.career.guiding, null);
  }
  f.destroy();
}
// Rotating the device changes the container, not the in-progress plan.
{
  const f = fixture(false, true);
  f.clock.multiplier = 60;
  f.fly();
  f.game.setBuild({ altKm: 625, incDeg: 82 });
  const selected = f.game.craft, epoch = f.clock.epoch, launch = f.game.buildT0;
  for (const width of [767, 768, 390]) {
    f.resize(width);
    if (!f.tabs) f.loadCommand();
    assert.equal(f.game.phase, 'build');
    assert.equal(f.game.craft, selected);
    assert.equal(f.game.altKm, 625);
    assert.equal(f.game.incDeg, 82);
    assert.equal(f.game.buildT0, launch);
    assert.equal(f.clock.epoch, epoch);
    assert.equal(f.clock.paused, true);
    assert.equal(f.game.windowOpen, true);
    assert.equal(f.ui.activeMobileSheet, width < 768 ? 'command' : null);
    assert.equal(f.ui.canGoBack, false);
  }
  f.ui.closeMobileSheet();
  f.flushSync();
  assert.equal(f.game.phase, 'off');
  assert.equal(f.clock.paused, false);
  assert.equal(f.clock.multiplier, 60);
  f.destroy();
}

// A desktop Career window alone should never take over mobile navigation.
{
  const f = fixture(false);
  f.game.windowOpen = true;
  f.flushSync();
  f.resize(390);
  assert.equal(f.ui.activeMobileSheet, null);
  f.ui.openMobileSheet('selection');
  f.resize(430);
  assert.equal(f.ui.activeMobileSheet, 'selection');
  f.destroy();
}
console.log('Designer to Command, delayed mobile load, Back, career tour, repeated Fly and rotation passed.');
