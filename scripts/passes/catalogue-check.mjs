// Render the Passes panel against the real stores with no browser or network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, transformSync } from 'esbuild';
import { compile, compileModule } from 'svelte/compiler';

const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: [
    "export { render } from 'svelte/server';",
    "export { default as PassesWindow } from './src/ui/PassesWindow.svelte';",
    "export { default as ObserverWindow } from './src/ui/ObserverWindow.svelte';",
    "export { default as PolarPlot } from './src/ui/PolarPlot.svelte';",
    "export { beamStore as beam } from './src/stores/beam.svelte';",
    "export { timeStore as clock } from './src/stores/time.svelte';",
    "export { observerStore as observer } from './src/stores/observer.svelte';",
    "export { settingsStore as settings } from './src/stores/settings.svelte';",
    "export { uiStore as ui } from './src/stores/ui.svelte';",
    "export { sourcesStore as sources } from './src/stores/sources.svelte';",
  ].join('\n') },
  plugins: [{ name: 'passes-test', setup(builder) {
    builder.onLoad({ filter: /\.svelte\.ts$/ }, ({ path }) => {
      const source = transformSync(readFileSync(path, 'utf8'), { loader: 'ts', target: 'es2022' }).code;
      return { contents: compileModule(source, { filename: path, generate: 'server' }).js.code };
    });
    builder.onLoad({ filter: /\.svelte$/ }, ({ path }) => ({
      contents: compile(readFileSync(path, 'utf8'), { filename: path, generate: 'server' }).js.code,
    }));
  } }],
  write: false, bundle: true, platform: 'node', format: 'esm', target: 'es2022',
  define: {
    __DATA_MIRROR__: '""', __CELESTRAK_BASE__: '""', __TLE_CACHE_MAX_AGE_H__: '1',
    __TLE_CACHE_EVICT_AGE_H__: '24', __FEEDBACK_TOYS__: 'true', 'import.meta.env.DEV': 'false',
  },
});

globalThis.matchMedia = () => ({ matches: false });
const { ui, render, PassesWindow, sources, ObserverWindow, PolarPlot, beam, clock, observer, settings } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const panel = () => render(PassesWindow).body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

const visual = 'celestrak:visual';
const sat = { noradId: 99001, name: 'LOCAL' };
const pass = {
  satNoradId: sat.noradId, satName: sat.name, satColorIndex: 0,
  aosEpoch: 26365.5, losEpoch: 26365.51, durationSec: 864, maxEl: 45,
  peakMag: null, sunAlt: -12, elongation: 90,
};

for (const mobile of [false, true]) {
  ui.isMobile = mobile;
  ui.passesWindowOpen = true;
  if (mobile) ui.switchMobileSheet('passes');
  for (const tab of ['selected', 'nearby']) {
    ui.setPassesTab(tab);
    ui.nearbyPhase = 'done'; // An early request finished with zero satellites.
    ui.satelliteList = [];
    ui.passes = ui.nearbyPasses = [];
    ui.selectedSatCount = 0;
    ui.passMinEl = 0;
    sources.load();
    sources.enableAllSources([visual]); // The preceding case disabled every source in this tab.
    sources.loading = true;
    assert.match(panel(), /Loading satellites/);
    assert.doesNotMatch(panel(), /No nearby passes|Select satellites|Data sources/);
    ui.passMinEl = 15;
    assert.doesNotMatch(panel(), /No passes match/);

    sources.loading = false;
    sources.setLoadState(visual, { satCount: 0, status: 'error' });
    assert.match(panel(), /Satellite data unavailable.*Data sources/);
    sources.disableAllSources();
    assert.match(panel(), /No satellites loaded.*Data sources/);

    ui.dataSourcesOpen = true;
    assert.equal(panel().includes('Data sources'), mobile, 'only desktop can already have Data sources open');
    ui.dataSourcesOpen = false;

    // Command can provide a satellite even with all feeds disabled.
    ui.satelliteList = [sat];
    ui.passMinEl = 0;
    ui.nearbyTotalCount = ui.nearbyFilteredCount = 1;
    assert.match(panel(), tab === 'selected' ? /Select satellites/ : /No nearby passes/);
    ui.selectedSatCount = 1;
    ui.passes = ui.nearbyPasses = [pass];
    sources.loading = true;
    assert.match(panel(), /LOCAL/);
    assert.doesNotMatch(panel(), /Loading satellites/);

    // A daylight peak does not rule out a useful view later in the pass.
    ui.passes = ui.nearbyPasses = [{ ...pass, sunAlt: 4.3, peakMag: 4.73 }];
    assert.match(render(PassesWindow).body, /Sky too bright/);
    for (const visibility of ['observable', 'visible']) {
      ui.passVisibility = visibility;
      const html = render(PassesWindow).body;
      assert.match(html, /mag-mid/);
      assert.match(html, /Sun at max elevation 4.3°[\s\S]*Best magnitude in view 4.7/);
      assert.doesNotMatch(html, /Sky too bright|sun-icon|mag-daylight/);
    }
    ui.passVisibility = 'all';
  }
}
console.log('ok   both pass tabs distinguish pending, failed and empty sources and keep available rows on refresh');

for (const mobile of [false, true]) {
  ui.isMobile = mobile;
  if (mobile) ui.openMobileSheet('passes');
  settings.timezone = 'America/Los_Angeles';
  clock.epoch = ui.passListEpoch = 27001 + 8 / 24;
  // The worker started on 31 Dec UTC. This pass straddles local midnight.
  ui.nearbyPasses = [{ ...pass, aosEpoch: 26366 + 477 / 1440, losEpoch: 26366 + 484 / 1440,
    durationSec: 420, maxEl: 0.3, skyPath: [] }];
  ui.setPassesTab('nearby');
  ui.selectedPassIdx = 0;
  ui.setPassFreqRange(145.825, 145.826);
  assert.match(panel(), /145.825–145.826 MHz.*Thu 31 Dec · PST.*23:57:00.*00:04:00 \+1.*0\.3°/);
  ui.polarPlotOpen = true;
  if (mobile) ui.openMobileSheet('polar-plot');
  assert.match(render(PolarPlot).body, /Max 0\.3°[\s\S]*LIVE/);

  ui.observerWindowOpen = true;
  if (mobile) ui.switchMobileSheet('observer');
  clock.epoch = 26362.5;
  for (const [body, lat] of [['sun', 90], ['moon', -90]]) {
    observer.setLocation({ lat });
    beam.lockToBody(body);
    const html = render(ObserverWindow).body;
    const untrack = html.match(/<button[^>]*>.*?<\/button>/gs)?.find(button => button.includes('Untrack'));
    assert(untrack, body);
    assert.doesNotMatch(untrack, /disabled/);
  }
}
console.log('ok   local midnight, grazing peaks, narrow bands and releasing a set target on phone and desktop');
