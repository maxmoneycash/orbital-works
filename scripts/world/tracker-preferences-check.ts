/** Restore actual tracker stores from in-memory preferences, with only local fixture data. */
import assert from 'node:assert/strict';
import { defaultConfig } from '../../src/config';
import { cache, requested, SourceLoader, store, tle, visual } from '../sources/fixture';
import { ui } from './ui-fixture';

const enabled = 'orbital_sources_enabled';
const custom = 'orbital_sources_custom';
const legacy = 'orbital_tle_group';
const stations = 'celestrak:stations';

function load(values: Record<string, string>, full = false) {
  const disk = new Map(Object.entries(values));
  Object.assign(globalThis, { localStorage: {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem(key: string, value: string) {
      if (full) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      disk.set(key, value);
    },
    removeItem: (key: string) => disk.delete(key),
  } });
  store.load();
  return disk;
}

function selected(...ids: string[]) {
  assert.deepEqual([...store.enabledIds], ids);
  assert.deepEqual(store.enabledSources.map((s: { id: string }) => s.id), ids);
}

for (const raw of ['null', 'broken', '{}', '"old"', '[null]', '["celestrak:retired"]']) {
  const disk = load({ [enabled]: raw });
  selected(visual);
  assert.equal(disk.get(enabled), raw, 'reading a bad preference should not rewrite it');
}
load({ [legacy]: 'retired' });
selected(visual);
load({ [enabled]: JSON.stringify([null, 'retired', stations, stations]), [legacy]: 'starlink' });
selected(stations);
load({ [enabled]: '[]', [legacy]: 'starlink' });
selected();
const unavailable = load({ [enabled]: '["custom:missing"]', [legacy]: 'stations' });
selected(stations);
assert.equal(unavailable.get(enabled), '["custom:missing"]');
for (const [oldGroup, ids] of [['none', []], ['stations', [stations]]] as const) {
  const disk = load({ [legacy]: oldGroup });
  selected(...ids);
  assert.equal(disk.has(legacy), false);
  assert.equal(disk.get(enabled), JSON.stringify(ids));
}
console.log('ok   valid source choices override legacy groups, including an explicit globe-only choice');

const file = { id: 'custom:station', type: 'text', name: 'My station' };
const feed = { id: 'custom:feed', type: 'url', name: 'My feed', url: 'https://feed.test/data' };
const defs = [null, {}, { ...feed, id: stations }, { ...feed, url: 3 }, { ...file, name: [] },
  file, { ...file, name: 'Duplicate' }, feed, { ...feed, type: 'celestrak' }];
load({ [custom]: JSON.stringify(defs), [enabled]: JSON.stringify([file.id]) });
selected(file.id);
assert.deepEqual(store.sources.filter((s: { builtin: boolean }) => !s.builtin)
  .map((s: { name: string }) => s.name), [file.name, feed.name]);
cache.set('orbital_source_text_' + file.id, tle('Restored'));
const groups = await new SourceLoader(store).load();
assert.equal(groups?.get(file.id)?.[0]?.name, 'Restored');
requested();
console.log('ok   malformed and duplicate sources do not hide a valid import or take over a built-in ID');

const markers = defaultConfig.markerGroups;
const damaged = Object.fromEntries(markers.map(g => ['orbital_markers_' + g.id, 'null']));
const disk = load({ [legacy]: 'stations', ...damaged }, true);
selected(stations);
assert.equal(disk.get(legacy), 'stations');
assert.equal(disk.has(enabled), false);
store.load();
selected(stations);
store.disableAllSources();
store.load();
selected();
const id = store.addCustomUrl(feed.name, feed.url);
store.load();
selected(id);
assert.equal(disk.has(custom), false);
assert.equal(disk.get(legacy), 'stations');

ui.loadMarkerGroups(markers);
for (const g of markers) {
  assert.equal(ui.markerVisibility[g.id], g.defaultVisible);
  ui.setMarkerGroupVisible(g.id, !g.defaultVisible);
}
ui.loadMarkerGroups(markers);
for (const g of markers) assert.equal(ui.markerVisibility[g.id], !g.defaultVisible);
console.log('ok   full storage preserves the migration source and keeps marker and catalogue edits in this tab');

// A successful edit clears the temporary selection. A blocked storage getter
// must then give a fresh tracker its default and still allow in-tab changes.
load({});
store.enableAllSources([stations]);
Object.defineProperty(globalThis, 'localStorage', {
  get() { throw new DOMException('Blocked', 'SecurityError'); },
});
store.load();
selected(visual);
store.toggleSource(visual);
store.load();
selected();
console.log('ok   blocked storage allows turning off every source without losing the choice in this tab');
