// Run the real Command stores and lazy panel effects in an isolated tab.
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
      export { worldStore as world, earthAddress } from './src/stores/world.svelte';
      export { romanStore as roman } from './src/stores/roman.svelte';
      export { FLAGSHIP } from './src/game/sim';
      export { boardMission, flyMission } from './src/front-door';
      export { epochToUnix, unixToEpoch } from './src/astro/epoch';
      export { TimeSystem } from './src/simulation/time-system';
      export { gameStore as game, readChallenge } from './src/stores/game.svelte';
      export { careerStore as career, dailyFor, STEPS } from './src/stores/career.svelte';
      export { catchStore, today } from './src/stores/catch.svelte';
      export { daily } from './src/catch/run';
      export { voyageStore as voyage } from './src/stores/voyage.svelte';
      export { observerStore as observer } from './src/stores/observer.svelte';
      export { programStore as program } from './src/stores/program.svelte';
      export { timeStore as clock } from './src/stores/time.svelte';
      export { saveDesign } from './src/data/design-history';
      export { imagingAdvice } from './src/ui/command-advice';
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
export const craft = {
  name: 'Kestrel', operator: 'Lab', missionClass: 'Survey', altKm: 550, incDeg: 97.5,
  blurb: 'Optical surveyor', rationale: 'Rigid panels power the imager.',
  libraryParts: ['bus-smallsat', 'wing-rigid', 'pay-dove', 'ttc-sband'], customParts: [],
};

export function fixture(mobile, blocked = false, { data = new Map(), session = new Map(), path = '/earth', now, state = {}, still = true } = {}) {
  const timers = new Map(), intervals = new Map();
  const events = new EventTarget();
  let serial = 0;
  const page = {
    module: { exports: {} }, innerWidth: mobile ? 390 : 1366, atob, btoa,
    location: new URL(path, 'https://test.local'), URL, URLSearchParams, performance: now ? { now } : performance, queueMicrotask, console,
    history: { state, replaceState(next, _, path) { this.state = next; if (path) page.location = new URL(path, page.location); } },
    document: Object.assign(new EventTarget(), { hidden: false, querySelector: () => null, querySelectorAll: () => [], documentElement: { dataset: {} } }),
    navigator: { userAgent: '' }, Element: class {}, addEventListener: events.addEventListener.bind(events),
    matchMedia: query => ({ matches: query.includes('prefers-reduced-motion') ? still : true }),
    setTimeout(fn, delay) { timers.set(++serial, { fn, delay }); return serial; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(fn, delay) { intervals.set(++serial, { fn, delay }); return serial; },
    clearInterval(id) { intervals.delete(id); },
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
  function runTimeouts(delay) {
    for (const [id, timer] of [...timers]) {
      if (timer.delay === delay && timers.delete(id)) timer.fn();
    }
    flushSync();
  }
  return {
    ...s, page, events, get tabs() { return tabs; },
    loadCommand() {
      unmount = mount(() => { tabs = s.createCommandTabs(); });
      flushSync();
    },
    tryFly() { return s.flyDesign(entry.id); },
    fly() { assert.ok(s.flyDesign(entry.id)); flushSync(); },
    resize(width) { page.innerWidth = width; ui.updateMobileState(); flushSync(); },
    runTimeouts,
    runTour() { runTimeouts(900); },
    intervalCount(delay) { return [...intervals.values()].filter(timer => timer.delay === delay).length; },
    tickIntervals(delay) {
      for (const timer of intervals.values()) if (timer.delay === delay) timer.fn();
      flushSync();
    },
    destroy() { unmount?.(); overlay(); },
  };
}
