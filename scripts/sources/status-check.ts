/** Render both source surfaces against the same real store without a browser or live feeds. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, transformSync } from 'esbuild';
import { compile, compileModule } from 'svelte/compiler';
import type { SourceLoadState } from '../../src/stores/sources.svelte';

const { outputFiles } = await build({
  stdin: { resolveDir: 'src', contents: `
    export { render } from 'svelte/server';
    export { default as Stats } from './ui/StatsPanel.svelte';
    export { default as Sources } from './ui/DataSourcesWindow.svelte';
    export { uiStore as ui } from './stores/ui.svelte';
    export { sourcesStore as store } from './stores/sources.svelte';
    export { getEpochAgeInfo } from './ui/shared/source-age';
  ` },
  plugins: [{ name: 'status-fixture', setup(b) {
    b.onLoad({ filter: /\.svelte\.ts$/ }, ({ path }) => {
      const js = transformSync(readFileSync(path, 'utf8'), { loader: 'ts', target: 'es2022' });
      return { contents: compileModule(js.code, { filename: path, generate: 'server' }).js.code };
    });
    b.onLoad({ filter: /\.svelte$/ }, ({ path }) => ({
      contents: compile(readFileSync(path, 'utf8'), { filename: path, generate: 'server' }).js.code,
    }));
  } }],
  write: false, bundle: true, platform: 'node', format: 'esm', target: 'es2022',
  define: {
    __DATA_MIRROR__: '""', __CELESTRAK_BASE__: '""', __TLE_CACHE_MAX_AGE_H__: '1',
    __TLE_CACHE_EVICT_AGE_H__: '24', __FEEDBACK_TOYS__: 'true', 'import.meta.env.DEV': 'false',
  },
});

const now = Date.UTC(2026, 11, 26, 12);
Date.now = () => now;
Object.assign(globalThis, { matchMedia: () => ({ matches: false }) });
const { ui, store, render, Stats, Sources, getEpochAgeInfo } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const visual = 'celestrak:visual', stations = 'celestrak:stations', file = 'custom:local';
const fresh: SourceLoadState = { status: 'loaded', satCount: 37, fetchedAt: now, source: 'mirror' };
const stale: SourceLoadState = { ...fresh, source: 'stale-cache', fetchedAt: now - 7_200_000 };
const failed: SourceLoadState = { status: 'error', satCount: 0 };
const partial = { ...stale, partial: true };
const issues: string[] = [];
let checks = 0;
store.load();
store.sources = [...store.sources, { id: file, name: 'Local', type: 'text', builtin: false }];
for (const mobile of [false, true]) {
  ui.isMobile = mobile;
  ui.dataSourcesOpen = true;
  if (mobile) ui.switchMobileSheet('sources');
  function check(name: string, pass: boolean) {
    checks++;
    if (!pass) issues.push((mobile ? 'phone ' : 'desktop ') + name);
  }
  const hud = () => {
    const html = render(Stats).body;
    return {
      status: text(html.split('<button')[0]),
      retry: html.includes('Retry loading sources'),
      refresh: html.includes('Refresh TLE data'),
      busy: /<button [^>]*refresh-btn[^>]*disabled/.test(html),
    };
  };
  function scenario(a: SourceLoadState, b?: SourceLoadState) {
    store.enableAllSources(b ? [visual, stations] : [visual]);
    store.setLoadState(visual, a);
    if (b) store.setLoadState(stations, b);
    store.loading = a.status === 'loading';
    const rows = render(Sources).body.match(/<label\b[^>]*>.*?<\/label>/gs);
    const row = text(rows.find((html: string) => html.includes('100 Brightest'))).replace('100 Brightest', '').trim();
    return { ...hud(), row };
  }
  const cold = scenario({ status: 'loading', satCount: 0 });
  check('initial load', cold.status === 'Loading' && cold.row === 'Loading');
  const down = scenario(failed);
  check('single failure', down.status === 'Source unavailable' && down.retry);
  check('rate limit', scenario({ ...failed, rateLimited: true }).row === 'Rate limited');
  check('all failed', scenario(failed, failed).status === 'Sources unavailable');
  const fallback = scenario(stale);
  check('complete fallback', fallback.status.startsWith('Stale data') && fallback.row === '37 Stale 2h');
  const mixed = scenario(fresh, failed);
  check('one missing', mixed.status === '1 source missing' && mixed.retry);
  const missing = scenario(stale, failed);
  check('stale and missing', missing.status.startsWith('Stale · 1 missing') && missing.retry);
  const saved = scenario(partial);
  check('partial fallback', saved.status.startsWith('Partial data · stale') && saved.retry && saved.row === '37 Partial 2h');
  check('partial explanation', /part of the cached/i.test(getEpochAgeInfo({ id: visual }).tooltip));
  const livePartial = scenario({ ...fresh, fetchedAt: now - 120_000, partial: true });
  check('incomplete download', livePartial.status === 'Partial data' && livePartial.retry &&
    livePartial.row === '37 Partial 2m' && /part of the download/i.test(getEpochAgeInfo({ id: visual }).tooltip));
  check('future and stale', scenario(stale, { ...fresh, fetchedAt: now + 60_000 }).status.startsWith('Check clock'));
  const ahead = scenario({ ...partial, fetchedAt: now + 60_000 });
  check('partial and future', ahead.status.startsWith('Partial · check clock') && ahead.row === '37 Partial · check clock');
  const pending = scenario({ ...fresh, status: 'loading' });
  check('retained count', pending.busy && pending.status === 'Refreshing' && pending.row === '37 · Refreshing');
  const good = scenario(fresh, fresh);
  check('recovered', !good.status && good.refresh && !good.busy && good.row === '37');
  scenario(stale);
  store.disableAllSources();
  check('disabled', !text(render(Sources).body).includes('Stale') && !hud().status && !hud().refresh);
  store.enableAllSources([file, 'celestrak:obsolete']);
  store.setLoadState(file, failed);
  check('only known sources counted', text(render(Sources).body).includes(`1 / ${store.sources.length} enabled`));
  check('text retry', hud().retry);
  store.setLoadState(file, { status: 'loaded', satCount: 1 });
  check('text recovered', !hud().status && !hud().refresh && !hud().retry);
}
console.log(`Source status checks passed: ${checks - issues.length}/${checks}`);
assert.deepEqual(issues, []);
