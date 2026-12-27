// Run `node scripts/world/storage-check.mjs`. Exercise the browser versions
// of the startup stores with isolated storage, without a renderer or network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build, transformSync } from 'esbuild';
import { compile, compileModule } from 'svelte/compiler';

const names = ['theme', 'settings', 'ui', 'beam', 'feedback', 'rotator', 'rig', 'observer', 'sources'];
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: [
      ...names.map(name => 'export { ' + name + 'Store } from "./src/stores/' + name + '.svelte.ts"'),
      'export * from "./src/data/preferences"',
      'export * from "./src/data/cache-db"',
      'export { restoreWindowOpen } from "./src/ui/shared/DraggableWindow.svelte"',
    ].join('\n'),
  },
  plugins: [{
    name: 'stores',
    setup(builder) {
      builder.onLoad({ filter: /\.svelte\.ts$/ }, ({ path }) => {
        const source = transformSync(readFileSync(path, 'utf8'), { loader: 'ts', target: 'es2022' }).code;
        return { contents: compileModule(source, { filename: path }).js.code };
      });
      builder.onLoad({ filter: /\.svelte$/ }, ({ path }) => ({
        contents: compile(readFileSync(path, 'utf8'), { filename: path }).js.code,
      }));
    },
  }],
  write: false, bundle: true, platform: 'browser', format: 'cjs', target: 'es2022',
  define: {
    __DATA_MIRROR__: '""', __CELESTRAK_BASE__: '""', __SATNOGS_BASE__: '""',
    __TLE_CACHE_MAX_AGE_H__: '1', __TLE_CACHE_EVICT_AGE_H__: '24',
    __FORCED_TEXTURE_QUALITY__: '""', __FEEDBACK_TOYS__: 'true', 'import.meta.env.DEV': 'false',
  },
});
const hintCode = [...readFileSync('index.html', 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map(match => match[1]).find(code => code.includes('loading-slow-hint'));
assert(hintCode);

function boot(mode = 'normal', values = {}) {
  const deny = () => { throw new DOMException('denied', 'SecurityError'); };
  const storage = {
    getItem(key) { if (mode === 'denied') deny(); return values[key] ?? null; },
    setItem(key, value) {
      if (mode === 'denied') deny();
      if (mode === 'full') throw new DOMException('full', 'QuotaExceededError');
      values[key] = value;
    },
    removeItem(key) { if (mode === 'denied') deny(); delete values[key]; },
  };
  const hint = { classList: { add() {} } };
  const context = {
    document: {
      documentElement: { style: { setProperty() {} }, dataset: {} },
      getElementById: id => id === 'loading-slow-hint' ? hint : null,
      querySelector: () => null, head: { appendChild() {} }, createElement: () => ({}),
    },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    navigator: { userAgent: '', connection: { downlink: 1 } },
    location: new URL('https://test.local/earth'), URL, URLSearchParams, console,
    setTimeout: fn => setTimeout(fn, 5), clearTimeout, performance, queueMicrotask,
    matchMedia: () => ({ matches: false }), module: { exports: {} },
  };
  context.window = context;
  Object.defineProperty(context, 'localStorage', { get: mode === 'blocked' ? deny : () => storage });
  runInNewContext(bundle.outputFiles[0].text, context);
  runInNewContext(hintCode, context);
  const s = context.module.exports;
  s.sourcesStore.load();
  s.themeStore.load();
  s.settingsStore.load();
  s.uiStore.loadToggles();
  s.beamStore.load();
  s.feedbackStore.load();
  s.rotatorStore.load();
  s.rigStore.load();
  s.uiStore.loadPassFilters();
  s.uiStore.loadMarkerGroups([{ id: 'test', defaultVisible: true }]);
  s.observerStore.load();
  return { s, context, hint };
}

for (const mode of ['normal', 'blocked', 'denied', 'full']) {
  const { s, hint } = boot(mode);
  assert.equal(s.settingsStore.fov, 45);
  assert.equal(s.settingsStore.fpsLimit, -1);
  assert.equal(s.uiStore.showClouds, true);
  let field;
  s.settingsStore.onFovChange = fov => { field = fov; };
  s.settingsStore.applyFov(63);
  assert.equal(field, 63);
  s.settingsStore.load();
  assert.equal(s.settingsStore.fov, 63);
  s.preferences.setItem('orbital_win_selection_open2', 'true');
  assert(s.restoreWindowOpen('selection'));
  assert(!s.restoreWindowOpen('selection'));
  s.settingsStore.onFovChange = () => { throw new Error('renderer fault'); };
  assert.throws(() => s.settingsStore.applyFov(55), /renderer fault/);
  if (mode === 'full') {
    hint.onclick();
    assert.equal(hint.onclick, null);
  }
  if (mode === 'blocked' || mode === 'denied') assert(!hint.onclick);
}
for (const bad of ['null', '{}', '[null,{}]', 'broken']) {
  const { s } = boot('normal', {
    orbital_themes_custom: bad, orbital_fov: 'broken', orbital_fps_limit: 'NaN',
    orbital_pass_horizon_mask: bad, orbital_observer: '{"lat":"wrong"}',
  });
  assert.equal(s.themeStore.customThemes.length, 0);
  assert.equal(s.settingsStore.fov, 45);
  assert.equal(s.settingsStore.fpsLimit, -1);
  assert.equal(s.uiStore.passHorizonMask.length, 0);
  assert.equal(s.observerStore.chosen, false);
}
const theme = { name: 'Night', id: 'custom:night', colorScheme: 'dark', vars: { '--bg': '#112233' } };
const values = {
  orbital_themes_custom: JSON.stringify([null, theme]), orbital_theme_active: theme.id,
  orbital_fov: '70', orbital_fps_limit: '60', orbital_clouds: 'false',
};
const healthy = boot('full', values).s;
assert.equal(healthy.themeStore.activeTheme.id, theme.id);
assert.equal(healthy.settingsStore.fov, 70);
assert.equal(healthy.settingsStore.fpsLimit, 60);
assert.equal(healthy.uiStore.showClouds, false);
healthy.settingsStore.applyFov(90);
assert.equal(values.orbital_fov, '70');

for (const mode of ['denied', 'blocked', 'stalled']) {
  const { s, context } = boot();
  const request = {};
  let closed = false;
  context.indexedDB = { open() {
    if (mode === 'denied') throw new DOMException('denied', 'SecurityError');
    if (mode === 'blocked') queueMicrotask(() => request.onblocked());
    return request;
  } };
  assert.equal(await s.cacheGet('test'), null);
  if (mode === 'denied') continue;
  const read = {};
  const store = { get() { queueMicrotask(() => read.onsuccess()); return read; } };
  request.result = { close() { closed = true; }, transaction: () => ({ objectStore: () => store }) };
  request.onsuccess();
  read.result = { data: 'recovered', ts: 1000 };
  assert.equal((await s.cacheGet('test')).data, 'recovered');
  store.get = () => ({});
  assert.equal(await s.cacheGet('test'), null);
  request.result.onversionchange();
  assert(closed);
}
console.log('Passed preference, theme, blocked storage and IndexedDB startup checks.');
