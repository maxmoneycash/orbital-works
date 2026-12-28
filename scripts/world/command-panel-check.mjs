// node scripts/world/command-panel-check.mjs. Mount the real Svelte effects
// independently to control when the lazy Command window becomes available.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { build, transformSync } from 'esbuild';
import { compileModule } from 'svelte/compiler';

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: compileModule(`
      export { flushSync } from 'svelte';
      export { uiStore as ui } from './src/stores/ui.svelte';
      export { romanStore as roman } from './src/stores/roman.svelte';
      export { FLAGSHIP } from './src/game/sim';
      export { boardMission } from './src/front-door';
      export { epochToUnix } from './src/astro/epoch';
      export { gameStore as game } from './src/stores/game.svelte';
      export { careerStore as career } from './src/stores/career.svelte';
      export { timeStore as clock } from './src/stores/time.svelte';
      export { saveDesign } from './src/data/design-history';
      export * from './src/ui/command-panel.svelte';
      export const mount = callback => $effect.root(callback);
      export const observe = callback => $effect.root(() => { $effect(() => { callback(); }); });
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
const script = new Script(bundle.outputFiles[0].text);
const craft = {
  name: 'Kestrel', operator: 'Lab', missionClass: 'Survey', altKm: 550, incDeg: 97.5,
  blurb: 'Optical surveyor', rationale: 'Rigid panels power the imager.',
  libraryParts: ['bus-smallsat', 'wing-rigid', 'pay-dove', 'ttc-sband'], customParts: [],
};

function fixture(mobile, blocked = false, { data = new Map(), path = '/earth' } = {}) {
  const timers = new Map(), session = new Map();
  let serial = 0;
  const page = {
    module: { exports: {} }, innerWidth: mobile ? 390 : 1366,
    location: new URL(path, 'https://test.local'), URL, URLSearchParams, performance, queueMicrotask, console,
    history: { state: {}, replaceState(_, __, path) { if (path) page.location = new URL(path, page.location); } },
    document: { querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } },
    navigator: { userAgent: '' }, Element: class {}, addEventListener() {}, matchMedia: () => ({ matches: true }),
    setTimeout(fn, delay) { timers.set(++serial, { fn, delay }); return serial; },
    clearTimeout(id) { timers.delete(id); },
    get sessionStorage() {
      if (blocked) throw new DOMException('Blocked', 'SecurityError');
      return { getItem: k => session.get(k) ?? null, setItem: (k, v) => session.set(k, v), removeItem: k => session.delete(k) };
    },
    get localStorage() {
      if (blocked) throw new DOMException('Blocked', 'SecurityError');
      return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
    },
  };
  page.window = page;
  script.runInNewContext(page);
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
    tryFly() { return s.flyDesign(entry.id); },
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

// Only explicit desktop window changes persist. The preference is available
// before the lazy component mounts and survives a visit on a phone.
{
  const data = new Map(), key = 'orbital_command_open2';
  const first = fixture(false, false, { data });
  assert.equal(first.game.windowOpen, false);
  assert.equal(data.has(key), false);
  first.game.windowOpen = true;
  first.flushSync();
  assert.equal(data.get(key), 'true');
  first.destroy();

  for (const path of ['/earth?d=shared', '/command', '/earth?command', '/earth?m=mission']) {
    const link = fixture(false, false, { data, path });
    assert.equal(link.game.windowOpen, false, path);
    assert.equal(data.get(key), 'true');
    link.destroy();
  }
  const phone = fixture(true, false, { data });
  assert.equal(phone.ui.activeMobileSheet, null);
  phone.ui.openMobileSheet('command');
  phone.flushSync();
  phone.ui.closeMobileSheet();
  phone.flushSync();
  assert.equal(data.get(key), 'true');
  phone.destroy();

  const desktop = fixture(false, false, { data });
  assert.equal(desktop.game.windowOpen, true);
  desktop.game.windowOpen = false;
  desktop.flushSync();
  assert.equal(data.get(key), 'false');
  desktop.destroy();

  const next = fixture(false, false, { data });
  assert.equal(next.game.windowOpen, false);
  next.resize(390);
  next.fly();
  next.resize(1366);
  assert.equal(next.game.windowOpen, true);
  assert.equal(data.get(key), 'false');
  next.destroy();

  const mission = fixture(false, false, { data, path: '/command' });
  await mission.game.reopen();
  assert.equal(mission.game.windowOpen, true);
  assert.equal(data.get(key), 'false');
  mission.destroy();
}
console.log('Command desktop open and close, shared links, phone sheets and automatic reveals passed.');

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
  assert.equal(f.tryFly(), false);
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

// Keep a real, partly deployed Roman flight for reload tests. All trajectory
// reads below are local fixtures, including Try again after a failed request.
const ephemeris = JSON.parse(readFileSync('public/data/deep-space.json', 'utf8'));
const trajectory = async () => ({ ok: true, json: async () => ephemeris });
const key = 'orbital_roman_flight';
let saved;
{
  const f = fixture(false);
  f.page.fetch = trajectory;
  f.page.sessionStorage.setItem(key, 'planning');
  await f.game.reopen();
  assert.equal(f.game.phase, 'build');
  assert.equal(f.clock.paused, true);
  f.game.flyRoman(f.roman.newSim(47));
  f.roman.unfold('array');
  f.roman.tick(f.roman.sim.t + 15);
  saved = f.roman.sim.pack();
  assert.ok(f.roman.sim.deploy?.moving);
  f.destroy();
}

function interrupted() {
  const f = fixture(true);
  f.page.sessionStorage.setItem(key, saved);
  f.clock.multiplier = 60;
  return f;
}

// A failed trajectory load, or another reload while waiting, must leave the
// save usable. The existing Try again action should resume the exact flight.
{
  const f = interrupted();
  f.clock.epoch -= 10;
  const epoch = f.clock.epoch;
  f.page.fetch = async () => { throw Error('offline'); };
  const pending = f.game.reopen();
  f.flushSync();
  assert.ok(f.roman.kept === saved, 'opening overwrote the saved flight');
  await pending;
  assert.equal(f.roman.failed, true);
  assert.equal(f.game.inFlight, true);

  // A failed restore still owns the flight while the pilot browses. Career,
  // the launch pad and the Designer must all leave that flight intact.
  f.loadCommand();
  f.tabs.showCareer();
  f.career.flyDaily();
  f.game.open();
  f.boardMission();
  f.ui.openMobileSheet('designer');
  f.flushSync();
  assert.equal(f.tryFly(), false);
  assert.equal(f.ui.activeMobileSheet, 'designer');
  assert.equal(f.game.isFlagship, true);
  assert.equal(f.game.challenged, null);
  assert.equal(f.roman.restoring, true);
  f.ui.closeMobileSheet();
  f.flushSync();
  assert.equal(f.ui.activeMobileSheet, 'command');
  f.tabs.showMission();
  assert.equal(f.clock.epoch, epoch);
  assert.equal(f.clock.paused, false);
  assert.equal(f.roman.kept, saved);
  f.page.fetch = trajectory;
  await f.roman.load();
  assert.equal(f.game.phase, 'ops');
  assert.equal(f.roman.sim.pack(), saved);
  assert.ok(Math.abs(f.epochToUnix(f.clock.epoch) - f.roman.sim.t) < 0.001);
  f.game.close();
  assert.equal(f.roman.kept, null);
  assert.equal(f.clock.epoch, epoch);
  assert.equal(f.clock.multiplier, 60);
  assert.equal(f.clock.paused, false);
  f.destroy();
}

// Switching sheets hides an interrupted flight just like a running one.
// Explicitly leaving it for a new plan must cancel that particular restore.
for (const leave of [false, true]) {
  const f = interrupted();
  let release;
  f.page.fetch = () => new Promise(resolve => { release = resolve; });
  const pending = f.game.reopen();
  f.flushSync();
  if (leave) {
    // The outer phase stays in build, so disabling Fly and then enabling it
    // after Abandon must react to the pending restore itself.
    let enabled;
    const stop = f.observe(() => { enabled = f.game.canFlyDesign; });
    f.flushSync();
    assert.equal(enabled, false);
    assert.equal(f.tryFly(), false);
    f.game.close();
    assert.equal(f.roman.kept, saved);
    f.game.abandon();
    f.flushSync();
    assert.equal(enabled, true);
    assert.equal(f.roman.kept, 'planning');
    stop();
    f.game.close();
    f.game.open(f.FLAGSHIP.id);
  } else {
    f.ui.switchMobileSheet('more');
  }
  f.flushSync();
  release(await trajectory());
  await pending;
  f.flushSync();
  if (leave) {
    assert.equal(f.game.phase, 'build');
    assert.equal(f.roman.sim, null);
    assert.equal(f.roman.kept, 'planning');
    assert.equal(f.clock.paused, true);
  } else {
    assert.equal(f.ui.activeMobileSheet, 'more');
    assert.equal(f.game.phase, 'ops');
    assert.equal(f.roman.sim.pack(), saved);
    assert.equal(f.roman.kept, saved);
  }
  f.destroy();
}

// Startup can finish after a pilot has already chosen a custom spacecraft.
{
  const f = interrupted();
  f.page.fetch = trajectory;
  f.fly();
  f.game.setBuild({ altKm: 625 });
  const selected = f.game.craft, epoch = f.clock.epoch;
  await f.game.reopen();
  assert.equal(f.game.phase, 'build');
  assert.equal(f.game.isFlagship, false);
  assert.equal(f.game.craft, selected);
  assert.equal(f.game.altKm, 625);
  assert.equal(f.clock.epoch, epoch);
  assert.equal(f.clock.paused, true);
  f.destroy();
}

// A damaged save must behave like a plan from the start. Otherwise a late
// trajectory can pause the clock after the player has already left Command.
{
  const f = interrupted();
  f.page.fetch = trajectory;
  f.page.sessionStorage.setItem(key, JSON.stringify({ ...JSON.parse(saved), sky: {} }));
  const pending = f.game.reopen();
  f.flushSync();
  f.ui.switchMobileSheet('more');
  f.flushSync();
  await pending;
  assert.equal(f.ui.activeMobileSheet, 'more');
  assert.equal(f.game.phase, 'off');
  assert.equal(f.clock.paused, false);
  f.destroy();
}

// Denied tab storage must leave a new flight fully usable in memory.
{
  const f = fixture(false, true);
  f.page.fetch = trajectory;
  f.game.open(f.FLAGSHIP.id);
  await f.roman.load();
  f.game.flyRoman();
  assert.equal(f.game.phase, 'ops');
  assert.equal(f.roman.kept, null);
  f.game.close();
  assert.equal(f.clock.paused, false);
  f.destroy();
}
console.log('Roman resume, offline retry, mobile navigation, cancellation, active plan and storage checks passed.');
