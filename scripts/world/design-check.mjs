// Run with node scripts/world/design-check.mjs. Real link codec and Command
// store, isolated browser state, no Designer API, GPU or network calls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build, transformSync } from 'esbuild';
import { compileModule } from 'svelte/compiler';

const filename = 'src/stores/program.svelte.ts';
const source = transformSync(readFileSync(filename, 'utf8'), { loader: 'ts', target: 'es2022' }).code;
const bundle = await build({
  stdin: {
    resolveDir: process.cwd() + '/src/stores',
    contents: compileModule(source, { filename }).js.code + `
      export * from '../data/design-history';
      export * from '../data/design-share';
      export * from '../data/design-link';`,
  },
  bundle: true, write: false, platform: 'browser', format: 'cjs', target: 'es2022',
});

const key = 'orbital_designs';
const local = {
  name: 'Visitor', operator: 'Lab', missionClass: 'Survey', altKm: 560, incDeg: 96,
  blurb: 'Local edit', rationale: 'Measure sea ice', libraryParts: ['bus-eo', 'wing-eo'], customParts: [],
};
const shared = {
  ...local, blurb: 'From the link', libraryParts: ['bus-smallsat', 'wing-rigid'],
  customParts: [{
    id: 'special', name: 'Radiometer', cat: 'PAYLOAD', slot: 'nadir', dir: 'down',
    mass: 6, power: 4, spec: 'Test', note: 'Science', geom: { kind: 'box', w: 1, h: 2, d: 3 },
  }],
};
const original = { id: 'Visitor-123', savedAt: 123, design: local };
const copy = x => JSON.parse(JSON.stringify(x));
const active = () => true;

function tab(entries = [original], mode = 'normal') {
  const data = { [key]: JSON.stringify(entries), other: 'untouched' };
  const state = { page: 'earth' };
  const browser = {
    module: { exports: {} }, location: new URL('https://test.local/earth'),
    URL, URLSearchParams, TextEncoder, TextDecoder, CompressionStream, DecompressionStream,
    Blob, Response, btoa, atob, queueMicrotask, mode, data, writes: 0,
    history: {
      state,
      replaceState(next, _, url) {
        if (browser.mode === 'noHistory') throw new DOMException('Blocked', 'SecurityError');
        assert.equal(next, state);
        browser.location = url;
      },
    },
    get localStorage() {
      if (browser.mode === 'blocked') throw new DOMException('Blocked', 'SecurityError');
      return {
        getItem: k => data[k] ?? null,
        setItem(k, value) {
          if (browser.mode === 'full') throw new DOMException('Full', 'QuotaExceededError');
          if (k === key) browser.writes++;
          data[k] = value;
        },
      };
    },
  };
  browser.window = browser;
  runInNewContext(bundle.outputFiles[0].text, browser);
  return Object.assign(browser, browser.module.exports);
}

const t = tab();
const d = await t.encodeDesign(shared);
const link = (path = '/s') => new URL('https://test.local' + path + '?story=0&d=' + d + '#look');
t.location = link();
const incoming = await t.openDesignLink(active);
assert.equal(t.location.href, 'https://test.local/earth?story=0#look');
assert.deepEqual(copy(incoming.design), shared);
assert.deepEqual(copy(t.loadHistory()), [copy(incoming), original]);
const saved = t.data[key];
t.location = link('/');
assert.equal((await t.openDesignLink(active)).id, incoming.id);
assert.equal(t.location.href, 'https://test.local/earth?story=0#look');
assert.equal(t.writes, 1);
assert.equal(t.data[key], saved);

// Fly the exact preview. Command refreshes the fleet again at mission setup.
function checkFly(b, id) {
  const program = b.programStore;
  const chosen = program.refreshDesigns(id);
  program.choose(chosen.id);
  program.refreshDesigns();
  assert.equal(program.craft.id, chosen.id);
  assert.equal(program.craft.name, shared.name);
  assert.equal(program.craft.parts[0].id, 'bus-smallsat');
  assert.equal(new Set(program.fleet.map(c => c.id)).size, program.fleet.length);
}
checkFly(t, incoming.id);
assert.equal(t.programStore.refreshDesigns(original.id).id, 'own:Visitor');
const revised = t.saveDesign({ ...shared, blurb: 'My revision' }, { revision: incoming.id });
assert.deepEqual(copy(t.loadHistory()), [copy(revised), original]);
t.programStore.refreshDesigns();
assert.equal(t.programStore.craft.name, shared.name);
assert.equal(t.programStore.craft.parts[0].id, 'bus-smallsat');
t.location = link('/earth');
await t.openDesignLink(active);
assert.deepEqual(copy(t.loadHistory()).slice(1), [copy(revised), original]);
assert.equal(t.data.other, 'untouched');

// Older histories can have two vehicles with the same name but no separate
// Command keys. Reading them must be safe, including beside a damaged entry.
const oldCopy = { id: 'Visitor-456', savedAt: 456, design: shared };
const legacy = tab([original, oldCopy]);
checkFly(legacy, oldCopy.id);
assert.equal(legacy.writes, 0);
const chosenId = legacy.programStore.craft.id;
const edited = legacy.saveDesign({ ...shared, altKm: 702 }, { revision: oldCopy.id });
assert.equal(legacy.programStore.refreshDesigns(edited.id).id, chosenId);
assert.equal(legacy.programStore.craft.parts[0].id, 'bus-smallsat');
assert.equal(legacy.programStore.refreshDesigns(original.id).id, 'own:Visitor');
assert.deepEqual(copy(legacy.loadHistory()[1]), original);
const collision = tab([{ ...original, variantId: oldCopy.id }, { ...oldCopy, variantId: oldCopy.id }, null]);
checkFly(collision, oldCopy.id);
assert.equal(collision.writes, 0);
const assigned = tab([original, oldCopy, { ...original, id: 'other', variantId: oldCopy.id }]);
checkFly(assigned, oldCopy.id);
assert.equal(assigned.programStore.refreshDesigns('other').id, 'saved:' + oldCopy.id);

// A second tab can finish a revision while the first tab is still editing.
const other = tab([original]);
const newer = other.saveDesign({ ...local, altKm: 598 }, { revision: original.id });
const first = tab([original]);
first.data[key] = other.data[key];
assert.equal(first.programStore.refreshDesigns(original.id), undefined);
const branch = first.saveDesign({ ...local, altKm: 615 }, { revision: original.id });
assert.deepEqual(copy(first.loadHistory()), [copy(branch), copy(newer)]);
assert.equal(first.programStore.refreshDesigns(newer.id).id, 'own:Visitor');
assert.notEqual(first.programStore.refreshDesigns(branch.id).id, 'own:Visitor');

for (const mode of ['blocked', 'full']) {
  const b = tab([original], mode);
  b.location = link();
  const result = await b.openDesignLink(active);
  assert.equal(result.temporary, true);
  assert.equal(b.location.href, link().href);
  assert.equal(b.data[key], JSON.stringify([original]));
  assert.equal((await b.openDesignLink(active)).id, result.id);
  assert.equal(b.loadHistory().filter(h => h.temporary).length, 1);
  checkFly(b, result.id);
  b.mode = 'normal';
  const restored = await b.openDesignLink(active);
  assert.equal(restored.id, result.id);
  assert.deepEqual(copy(b.loadHistory()), [copy(restored), original]);
  assert.equal(b.location.href, 'https://test.local/earth?story=0#look');
}

const full = tab(Array.from({ length: 10 }, (_, i) => ({
  id: 'craft-' + i, design: { ...local, name: 'Craft ' + i }, savedAt: i,
})));
// A revision can change the vehicle name. If that creates a new entry,
// protect the previous namesake even if it occupies the oldest slot.
const beforeRename = full.data[key];
const renamed = full.saveDesign({ ...shared, name: 'Craft 9' }, { revision: 'craft-0' });
assert.equal(renamed.temporary, true);
assert.equal(full.data[key], beforeRename);
assert.equal(full.loadHistory().filter(h => h.design.name === 'Craft 9').length, 2);
assert.equal(full.removeDesign(renamed.id).length, 10);

full.location = link();
const overflow = await full.openDesignLink(active);
assert.equal(overflow.temporary, true);
assert.equal(full.writes, 0);
assert.equal(full.location.href, link().href);
checkFly(full, overflow.id);
const edit = full.saveDesign({ ...shared, altKm: 800 }, { revision: overflow.id });
assert.equal(edit.temporary, true);
assert.equal(full.removeDesign(edit.id).length, 10);
assert.equal(full.writes, 0);
full.removeDesign('craft-1');
assert.equal((await full.openDesignLink(active)).temporary, undefined);
assert.equal(full.loadHistory().length, 10);

const broken = tab();
broken.data[key] = '{';
broken.location = link();
assert.equal((await broken.openDesignLink(active)).temporary, true);
assert.equal(broken.location.href, link().href);
assert.equal(broken.data[key], '{');

const stopped = tab();
stopped.location = link();
let mounted = true;
const loading = stopped.openDesignLink(() => mounted);
mounted = false;
assert.equal(await loading, undefined);
assert.equal(stopped.location.href, link().href);
const stale = stopped.openDesignLink(active);
stopped.location = new URL('https://test.local/earth?d=bad');
assert.equal(await stale, undefined);
assert.equal(await stopped.openDesignLink(active), null);
assert.equal(stopped.writes, 0);
assert.equal(stopped.location.search, '?d=bad');
stopped.location.searchParams.set('d', await t.encodeDesign({ ...shared, customParts: [null] }));
assert.equal(await stopped.openDesignLink(active), null);
assert.equal(stopped.writes, 0);

// Incomplete links or a partly readable cache must never erase a local design.
for (const change of [
  { altKm: null }, { operator: null }, { customParts: [{ id: 'incomplete' }] },
  { libraryParts: undefined, customParts: undefined }, { libraryParts: [], customParts: [] },
]) {
  stopped.location.searchParams.set('d', await t.encodeDesign({ ...shared, ...change }));
  assert.equal(await stopped.openDesignLink(active), null);
  assert.equal(stopped.writes, 0);
}
const partial = tab([original, null]);
const untouched = partial.data[key];
assert.deepEqual(copy(partial.loadHistory()), [original]);
partial.location.searchParams.set('d', await partial.encodeDesign(local));
assert.equal((await partial.openDesignLink(active)).id, original.id);
assert.equal(partial.location.searchParams.has('d'), false);
assert.deepEqual(copy(partial.loadHistory()), [original]);
assert.equal(partial.writes, 0);
partial.location = link();
assert.equal((await partial.openDesignLink(active)).temporary, true);
assert.equal(partial.data[key], untouched);
assert.equal(partial.location.href, link().href);

const locked = tab([], 'noHistory');
locked.location = link();
assert.deepEqual(copy((await locked.openDesignLink(active)).design), shared);
assert.equal(locked.location.href, link().href);
assert.equal(locked.writes, 1);
console.log('Designer links, local edits, Command selection, storage failures and teardown passed.');
